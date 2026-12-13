import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { englishLookupQuery } from '../src/dictionary-query.js';
import { extractEnglishGlossTokens, scoreEnglishEntry } from './english-dictionary.js';

export const JMDICT_SQLITE_SCHEMA_VERSION = '1';

function computePrefixUpperBound(prefix) {
  if (!prefix) return null;
  for (let i = prefix.length - 1; i >= 0; i--) {
    const code = prefix.charCodeAt(i);
    if (code < 0xffff) {
      return prefix.slice(0, i) + String.fromCharCode(code + 1);
    }
  }
  return null;
}

function hydrateEntryRow(row) {
  return {
    id: row.id,
    words: JSON.parse(row.words),
    readings: JSON.parse(row.readings),
    glosses: JSON.parse(row.glosses),
    common: Boolean(row.common),
    everyday: Boolean(row.everyday),
    frequencyRank: Number.isFinite(Number(row.frequency_rank)) ? Number(row.frequency_rank) : 99
  };
}

export async function getSourceFingerprint(entriesPath, indexPath) {
  const [entriesStat, indexStat] = await Promise.all([
    fsp.stat(entriesPath),
    fsp.stat(indexPath)
  ]);
  return `${entriesStat.size}:${Math.trunc(entriesStat.mtimeMs)}:${indexStat.size}:${Math.trunc(indexStat.mtimeMs)}`;
}

export async function isJmDictSqliteCurrent(dbPath, entriesPath, indexPath, rawPath) {
  let fingerprint;
  try {
    fingerprint = await getSourceFingerprint(entriesPath, indexPath);
  } catch {
    // If JSON sources don't exist, accept any existing valid DB.
    return fs.existsSync(dbPath);
  }
  if (!fs.existsSync(dbPath)) {
    return false;
  }
  let db = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const rows = db.prepare('SELECT key, value FROM meta').all();
    const meta = new Map(rows.map((r) => [r.key, r.value]));
    return meta.get('schema_version') === JMDICT_SQLITE_SCHEMA_VERSION
      && meta.get('source_fingerprint') === fingerprint
      && (meta.get('has_everyday') === '1' || !rawPath || !fs.existsSync(rawPath));
  } catch {
    return false;
  } finally {
    try { db?.close(); } catch {}
  }
}

export async function buildJmDictSqliteFromJson({
  entriesPath,
  indexPath,
  dbPath
}) {
  const [entriesRaw, indexRaw, fingerprint] = await Promise.all([
    fsp.readFile(entriesPath, 'utf8'),
    fsp.readFile(indexPath, 'utf8'),
    getSourceFingerprint(entriesPath, indexPath)
  ]);
  const entries = JSON.parse(entriesRaw);
  const index = JSON.parse(indexRaw);
  const firstEntry = Object.values(entries)[0];
  const hasEveryday = typeof firstEntry?.everyday === 'boolean';

  await fsp.mkdir(path.dirname(dbPath), { recursive: true });
  const tempDbPath = `${dbPath}.${process.pid}.tmp`;
  await fsp.rm(tempDbPath, { force: true });

  const db = new DatabaseSync(tempDbPath);
  try {
    db.exec(`
      PRAGMA journal_mode = OFF;
      PRAGMA synchronous = OFF;
      PRAGMA temp_store = MEMORY;
      CREATE TABLE meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE entries (
        id TEXT PRIMARY KEY,
        words TEXT NOT NULL,
        readings TEXT NOT NULL,
        glosses TEXT NOT NULL,
        common INTEGER NOT NULL DEFAULT 0,
        everyday INTEGER NOT NULL DEFAULT 0,
        frequency_rank INTEGER NOT NULL DEFAULT 99
      );
      CREATE TABLE jp_keys (
        term TEXT NOT NULL,
        entry_id TEXT NOT NULL
      );
      CREATE TABLE en_tokens (
        token TEXT NOT NULL,
        entry_id TEXT NOT NULL
      );
    `);

    const insertEntry = db.prepare(
      'INSERT INTO entries (id, words, readings, glosses, common, everyday, frequency_rank) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    const insertJpKey = db.prepare('INSERT INTO jp_keys (term, entry_id) VALUES (?, ?)');
    const insertEnToken = db.prepare('INSERT INTO en_tokens (token, entry_id) VALUES (?, ?)');
    const insertMeta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)');

    db.exec('BEGIN IMMEDIATE;');
    let entryCount = 0;
    for (const [id, entry] of Object.entries(entries)) {
      if (!entry || typeof entry !== 'object') continue;
      const entryId = String(entry.id || id);
      const words = Array.isArray(entry.words) ? entry.words : [];
      const readings = Array.isArray(entry.readings) ? entry.readings : [];
      const glosses = Array.isArray(entry.glosses) ? entry.glosses : [];
      const common = entry.common ? 1 : 0;
      const everyday = entry.everyday ? 1 : 0;
      const frequencyRank = Number.isFinite(Number(entry.frequencyRank))
        ? Math.trunc(Number(entry.frequencyRank))
        : 99;
      insertEntry.run(
        entryId,
        JSON.stringify(words),
        JSON.stringify(readings),
        JSON.stringify(glosses),
        common,
        everyday,
        frequencyRank
      );
      for (const token of extractEnglishGlossTokens(glosses)) {
        insertEnToken.run(token, entryId);
      }
      entryCount += 1;
    }

    for (const [term, ids] of Object.entries(index)) {
      if (!term || !Array.isArray(ids)) continue;
      for (const id of ids) {
        insertJpKey.run(term, String(id));
      }
    }

    insertMeta.run('schema_version', JMDICT_SQLITE_SCHEMA_VERSION);
    insertMeta.run('source_fingerprint', fingerprint);
    insertMeta.run('has_everyday', hasEveryday ? '1' : '0');
    insertMeta.run('entry_count', String(entryCount));
    db.exec('COMMIT;');

    db.exec(`
      CREATE INDEX idx_jp_keys_term ON jp_keys(term);
      CREATE INDEX idx_en_tokens_token ON en_tokens(token, entry_id);
    `);
    db.close();

    await fsp.rename(tempDbPath, dbPath);
    return { entryCount, hasEveryday };
  } catch (error) {
    try { db.close(); } catch {}
    await fsp.rm(tempDbPath, { force: true });
    throw error;
  }
}

export function openJmDictSqlite(dbPath) {
  if (!dbPath || !fs.existsSync(dbPath)) {
    return null;
  }
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const exactJpStmt = db.prepare(`
    SELECT e.id, e.words, e.readings, e.glosses, e.common, e.everyday, e.frequency_rank
    FROM jp_keys k
    INNER JOIN entries e ON e.id = k.entry_id
    WHERE k.term = ?
  `);
  const prefixJpBoundedStmt = db.prepare(`
    SELECT DISTINCT e.id, e.words, e.readings, e.glosses, e.common, e.everyday, e.frequency_rank
    FROM jp_keys k
    INNER JOIN entries e ON e.id = k.entry_id
    WHERE k.term >= ? AND k.term < ?
    ORDER BY k.term ASC
    LIMIT ?
  `);
  const prefixJpOpenStmt = db.prepare(`
    SELECT DISTINCT e.id, e.words, e.readings, e.glosses, e.common, e.everyday, e.frequency_rank
    FROM jp_keys k
    INNER JOIN entries e ON e.id = k.entry_id
    WHERE k.term >= ?
    ORDER BY k.term ASC
    LIMIT ?
  `);
  const singleEnStmt = db.prepare(`
    SELECT e.id, e.words, e.readings, e.glosses, e.common, e.everyday, e.frequency_rank
    FROM en_tokens t
    INNER JOIN entries e ON e.id = t.entry_id
    WHERE t.token = ?
  `);

  function lookupJapanese(normalized, limit = 25) {
    if (!normalized) return [];
    const exactRows = exactJpStmt.all(normalized);
    if (exactRows.length) {
      return exactRows.map(hydrateEntryRow);
    }
    if (normalized.length <= 1) {
      return [];
    }
    const upper = computePrefixUpperBound(normalized);
    const prefixRows = upper
      ? prefixJpBoundedStmt.all(normalized, upper, limit)
      : prefixJpOpenStmt.all(normalized, limit);
    return prefixRows.map(hydrateEntryRow);
  }

  function lookupEnglish(value, limit = 25) {
    const query = englishLookupQuery(value);
    if (!query) return [];
    const tokens = [...new Set(query.split(' '))];
    if (!tokens.length) return [];

    let candidateRows;
    if (tokens.length === 1) {
      candidateRows = singleEnStmt.all(tokens[0]);
    } else {
      const placeholders = tokens.map(() => '?').join(', ');
      candidateRows = db.prepare(`
        SELECT e.id, e.words, e.readings, e.glosses, e.common, e.everyday, e.frequency_rank
        FROM entries e
        WHERE e.id IN (
          SELECT entry_id
          FROM en_tokens
          WHERE token IN (${placeholders})
          GROUP BY entry_id
          HAVING COUNT(DISTINCT token) = ?
        )
      `).all(...tokens, tokens.length);
    }

    const ranked = [];
    for (const row of candidateRows) {
      const entry = hydrateEntryRow(row);
      const score = scoreEnglishEntry(entry, query, tokens);
      if (score) ranked.push({ entry, score });
    }
    return ranked
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map(({ entry }) => entry);
  }

  function close() {
    try {
      db.close();
    } catch {
      // Ignore already-closed handle.
    }
  }

  return {
    lookupJapanese,
    lookupEnglish,
    close
  };
}

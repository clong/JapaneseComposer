import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const connections = new Map();

function resolveDb(dbOrPath, options) {
  if (dbOrPath && typeof dbOrPath === 'object' && typeof dbOrPath.prepare === 'function') {
    return dbOrPath;
  }
  return openDatabase(dbOrPath, options);
}

function rollbackIfOpen(db) {
  if (!db) return;
  try {
    if (db.isTransaction === true) {
      db.exec('ROLLBACK;');
      return;
    }
    if (typeof db.isTransaction !== 'boolean') {
      db.exec('ROLLBACK;');
    }
  } catch {
    // No active transaction to roll back.
  }
}

export function openDatabase(dbPath, {
  busyTimeoutMs = Number(process.env.SQLITE_BUSY_TIMEOUT_MS) || 8000,
  foreignKeys = true
} = {}) {
  const key = dbPath === ':memory:' ? ':memory:' : path.resolve(String(dbPath));
  if (key !== ':memory:' && connections.has(key)) {
    return connections.get(key);
  }
  if (key !== ':memory:') {
    fs.mkdirSync(path.dirname(key), { recursive: true });
  }
  const db = new DatabaseSync(key);
  const boundedTimeout = Math.max(0, Math.trunc(Number(busyTimeoutMs) || 8000));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = ${boundedTimeout};
    PRAGMA foreign_keys = ${foreignKeys ? 'ON' : 'OFF'};
  `);
  if (key !== ':memory:') {
    connections.set(key, db);
  }
  return db;
}

export function closeDatabase(dbPath) {
  if (!dbPath || dbPath === ':memory:') return;
  const key = path.resolve(String(dbPath));
  const db = connections.get(key);
  if (!db) return;
  connections.delete(key);
  try {
    db.close();
  } catch {
    // Ignore already-closed connection.
  }
}

export function closeAllDatabases() {
  for (const [key, db] of connections.entries()) {
    connections.delete(key);
    try {
      db.close();
    } catch {
      // Ignore already-closed connection.
    }
  }
}

export function queryAll(dbOrPath, sql, params = []) {
  const db = resolveDb(dbOrPath);
  return db.prepare(sql).all(...params).map((row) => ({ ...row }));
}

export function queryGet(dbOrPath, sql, params = []) {
  const db = resolveDb(dbOrPath);
  const row = db.prepare(sql).get(...params);
  return row ? { ...row } : null;
}

export function execute(dbOrPath, sql, params = []) {
  const db = resolveDb(dbOrPath);
  return db.prepare(sql).run(...params);
}

export function execSql(dbOrPath, sql) {
  const db = resolveDb(dbOrPath);
  try {
    db.exec(sql);
  } catch (error) {
    rollbackIfOpen(db);
    throw error;
  }
}

export function transaction(dbPath, fn) {
  const db = resolveDb(dbPath);
  const tx = {
    db,
    queryAll: (sql, params = []) => queryAll(db, sql, params),
    queryGet: (sql, params = []) => queryGet(db, sql, params),
    execute: (sql, params = []) => execute(db, sql, params),
    execSql: (sql) => db.exec(sql)
  };
  const nested = db.isTransaction === true;
  if (!nested) {
    db.exec('BEGIN IMMEDIATE;');
  }
  try {
    const result = fn(tx);
    if (!nested) {
      db.exec('COMMIT;');
    }
    return result;
  } catch (error) {
    if (!nested) {
      rollbackIfOpen(db);
    }
    throw error;
  }
}

export function splitSqlStatements(sql) {
  const text = String(sql || '');
  const statements = [];
  let start = 0;
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inSingle) {
      if (ch === "'") {
        if (next === "'") i++;
        else inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '"') {
        if (next === '"') i++;
        else inDouble = false;
      }
      continue;
    }

    if (ch === '-' && next === '-') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === ';') {
      const piece = text.slice(start, i).trim();
      if (piece) statements.push(piece);
      start = i + 1;
    }
  }

  const tail = text.slice(start).trim();
  if (tail) statements.push(tail);
  return statements;
}

function statementReturnsRows(statement) {
  const trimmed = statement.replace(/^(?:--[^\n]*\n|\/\*[\s\S]*?\*\/|\s)+/, '');
  return /^(?:SELECT|WITH|PRAGMA|EXPLAIN)\b/i.test(trimmed) || /\bRETURNING\b/i.test(trimmed);
}

export async function runSqlite(dbPath, sql, { json = false } = {}) {
  const db = openDatabase(dbPath);
  if (!json) {
    execSql(db, sql);
    return '';
  }

  const statements = splitSqlStatements(sql);
  if (!statements.length) {
    return '[]';
  }

  if (statements.length === 1) {
    const stmt = statements[0];
    if (statementReturnsRows(stmt)) {
      return JSON.stringify(queryAll(db, stmt));
    }
    execSql(db, stmt);
    return '[]';
  }

  let rows = [];
  try {
    for (const stmt of statements) {
      if (statementReturnsRows(stmt)) {
        rows = queryAll(db, stmt);
      } else {
        db.exec(stmt);
      }
    }
    return JSON.stringify(rows);
  } catch (error) {
    rollbackIfOpen(db);
    throw error;
  }
}

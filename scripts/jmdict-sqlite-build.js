import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildJmDictSqliteFromJson } from './jmdict-sqlite.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const dataDir = path.join(root, 'data');

const entriesPath = process.env.JMDICT_ENTRIES_PATH || path.join(dataDir, 'jmdict-entries.json');
const indexPath = process.env.JMDICT_INDEX_PATH || path.join(dataDir, 'jmdict-index.json');
const dbPath = process.env.JMDICT_DB_PATH || path.join(path.dirname(entriesPath), 'jmdict.sqlite');

const result = await buildJmDictSqliteFromJson({ entriesPath, indexPath, dbPath });
console.log(`JMdict SQLite index built (${result.entryCount} entries) at ${dbPath}`);

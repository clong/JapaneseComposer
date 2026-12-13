import http from 'node:http';
import path from 'node:path';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { createReadingApi } from './reading-api.js';
import { READING_TABLE_SQL } from './reading-store.js';
import * as sqliteDb from './sqlite-db.js';
import {
  closeAllDatabases,
  execSql,
  execute,
  queryAll,
  queryGet,
  runSqlite,
  transaction
} from './sqlite-db.js';
import { englishLookupQuery } from '../src/dictionary-query.js';
import { createEnglishDictionarySearch } from './english-dictionary.js';
import {
  ASK_SYSTEM_PROMPT,
  PROOFREAD_SYSTEM_PROMPT,
  SYNTHETIC_DOCUMENT_SYSTEM_PROMPT,
  TUTOR_LESSON_PLAN_SYSTEM_PROMPT,
  TUTOR_REALTIME_SESSION_INSTRUCTIONS,
  TUTOR_SESSION_SUMMARY_SYSTEM_PROMPT,
  TUTOR_TURN_FEEDBACK_SYSTEM_PROMPT,
  VOCAB_RESOLUTION_SYSTEM_PROMPT
} from './openai-prompts.js';
import {
  buildDictionaryMeaning,
  buildFallbackVocabEntry,
  formatDictionaryCandidatesForPrompt,
  normalizeLookupText,
  parseVocabResolutionOutput,
  resolveSelectionVocabEntry
} from './vocab-resolver.js';
import {
  extractJsonObject,
  normalizeTutorAudioClips,
  normalizeTutorLessonPlan,
  normalizeTutorProfile,
  normalizeTutorSessionSummary,
  normalizeTutorSessions,
  normalizeTutorFeedback,
  normalizeTutorSpeechRate,
  normalizeTutorTranscriptionLanguage,
  normalizeTutorVoice,
  normalizeTutorVocabularyLevel,
  pruneTutorStorage,
  TUTOR_STORAGE_LIMITS
} from '../src/tutor-utils.js';
import {
  createTutorV2Service,
  isTutorSameOriginRequest,
  TUTOR_V2_DEFAULT_REALTIME_MODEL,
  TUTOR_V2_DEFAULT_REASONING_MODEL
} from './tutor-v2-server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const distDir = path.join(root, 'dist');
const dataDir = path.join(root, 'data');
const localRawDictionaryPath = process.env.JMDICT_PATH || path.join(dataDir, 'JMdict_e');
const localEntriesPath = process.env.JMDICT_ENTRIES_PATH || path.join(dataDir, 'jmdict-entries.json');
const localIndexPath = process.env.JMDICT_INDEX_PATH || path.join(dataDir, 'jmdict-index.json');
const jmdictDownloadUrl = process.env.JMDICT_DOWNLOAD_URL || 'https://ftp.edrdg.org/pub/Nihongo/JMdict_e.gz';
const vocabDbPath = process.env.VOCAB_DB_PATH || path.join(dataDir, 'vocab.sqlite');
const workspaceDbPath = process.env.WORKSPACE_DB_PATH || path.join(dataDir, 'workspace.sqlite');
const tutorV2AudioDirectory = process.env.TUTOR_AUDIO_DIR || path.join(dataDir, 'tutor-audio-v2');
const DEFAULT_OPENAI_MODEL = 'gpt-4.1';
const DEFAULT_OPENAI_REALTIME_MODEL = 'gpt-realtime-2';
const DEFAULT_OPENAI_REALTIME_VOICE = 'marin';

const SYNTHETIC_DIFFICULTIES = ['N5', 'N4', 'N3', 'N2', 'N1'];
const SYNTHETIC_CATEGORIES = [
  'News Article',
  'Fiction Novel',
  'Technical Writing',
  'Poetry',
  'Essay',
  'Diary'
];

const debugEnabled = process.env.DEV_DEBUG === '1';
const BASIC_AUTH_PASSWORD = process.env.BASIC_AUTH_PASSWORD || '';
const BASIC_AUTH_REALM = process.env.BASIC_AUTH_REALM || 'Japanese Composer';
const GOOGLE_OAUTH_CLIENT_ID = process.env.GOOGLE_OAUTH_CLIENT_ID || '';
const GOOGLE_OAUTH_CLIENT_SECRET = process.env.GOOGLE_OAUTH_CLIENT_SECRET || '';
const GOOGLE_OAUTH_REDIRECT_URI = process.env.GOOGLE_OAUTH_REDIRECT_URI || '';
const REQUIRE_GOOGLE_AUTH = process.env.REQUIRE_GOOGLE_AUTH === '1';
const ALLOWED_GOOGLE_EMAILS = new Set(
  String(process.env.ALLOWED_GOOGLE_EMAILS || '')
    .split(',')
    .map((value) => normalizeEmail(value))
    .filter(Boolean)
);
const SESSION_COOKIE_NAME = process.env.SESSION_COOKIE_NAME || 'jc_session';
const OAUTH_STATE_COOKIE_NAME = 'jc_oauth_state';
const OAUTH_PKCE_COOKIE_NAME = 'jc_oauth_pkce';
const SESSION_MAX_AGE_MS = Math.max(60 * 60 * 1000, Number(process.env.SESSION_MAX_AGE_MS) || (1000 * 60 * 60 * 24 * 30));
const MAX_WORKSPACE_DOCUMENTS = 300;
const WORKFLOW_ROLES = new Set(['student', 'teacher']);
const WORKFLOW_STATUSES = new Set(['draft', 'submitted', 'reviewed', 'revision_requested', 'final']);
const WORKFLOW_TRANSITION_ACTIONS = new Set(['submit', 'return_review', 'mark_final']);
const WORKFLOW_EVENT_ACTIONS = new Set(['share_start', 'share_update', 'submit', 'return_review', 'mark_final']);
const STUDENT_WORKFLOW_ACTIONS = new Set(['submit', 'mark_final']);
const TEACHER_WORKFLOW_ACTIONS = new Set(['return_review']);
const MAX_IMAGES_PER_DOCUMENT = 8;
const MAX_DOCUMENT_IMAGE_SOURCE_LENGTH = 500000;
const MAX_JSON_BODY_BYTES = 25 * 1024 * 1024;
const MAX_AI_TEXT_LENGTH = 24000;
const MAX_ASK_QUESTION_LENGTH = 2000;
const MAX_TRANSLATE_TEXT_LENGTH = 5000;
const OPENAI_REQUEST_TIMEOUT_MS = 45000;
const OAUTH_REQUEST_TIMEOUT_MS = 15000;
const SIMPLE_CSRF_CONTENT_TYPES = new Set([
  'text/plain',
  'application/x-www-form-urlencoded',
  'multipart/form-data'
]);
const APP_SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin'
};
const ALLOWED_WORKSPACE_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif'
]);
const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/webm',
  'audio/wav',
  'audio/wave',
  'audio/x-wav',
  'audio/ogg',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/m4a',
  'audio/aac',
  'audio/flac'
]);
const MEDIA_SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox"
};
const LOOKUP_HIT_TTL_MS = 5 * 60 * 1000;
const LOOKUP_MISS_TTL_MS = 10 * 60 * 1000;
const LOOKUP_ERROR_TTL_MS = 60 * 1000;
const JISHO_LOOKUP_TIMEOUT_MS = 2500;
const JISHO_LOOKUP_CONCURRENCY_LIMIT = 2;
const JISHO_UPSTREAM_COOLDOWN_MS = 15000;
const TRANSLATION_CACHE_TTL_MS = 5 * 60 * 1000;
const TRANSLATION_TIMEOUT_MS = 10000;
const WORKSPACE_IMAGE_PATH_PREFIX = '/api/workspace-image/';
const TUTOR_AUDIO_PATH_PREFIX = '/api/tutor-audio/';
const JAPANESE_TEXT_REGEX = /[\u3005\u3006\u3007\u303b\u3040-\u309f\u30a0-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff66-\uff9d]/;
const TUTOR_AUDIO_MAX_BYTES = Math.max(
  1024 * 1024,
  Number(process.env.TUTOR_AUDIO_MAX_BYTES) || TUTOR_STORAGE_LIMITS.maxAudioBytes
);
// The client sends fallback recordings as base64 alongside session metadata.
const MAX_TUTOR_SYNC_BYTES = MAX_JSON_BODY_BYTES
  + 4 * Math.ceil(Math.min(TUTOR_AUDIO_MAX_BYTES, TUTOR_STORAGE_LIMITS.maxAudioBytes) / 3);
const AUTH_AUDIT_THROTTLE_MS = Math.max(1000, Number(process.env.AUTH_AUDIT_THROTTLE_MS || '5000'));
const NOISY_AUTH_PATHS = new Set(['/api/auth/session', '/api/workspace']);
const authAuditEventLogState = new Map();
const rateLimitBuckets = new Map();
const lookupResponseCache = new Map();
const translationResponseCache = new Map();
let activeJishoLookupCount = 0;
let jishoUnavailableUntil = 0;

function debug(...args) {
  if (!debugEnabled) {
    return;
  }
  console.log('[dev]', ...args);
}

async function pathExists(target) {
  try {
    await fs.access(target);
    return true;
  } catch (error) {
    return false;
  }
}

async function runNodeScript(scriptPath, envOverrides = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath], {
      env: {
        ...process.env,
        ...envOverrides
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }
      reject(new Error(stderr.trim() || stdout.trim() || `Node script failed: ${scriptPath}`));
    });
  });
}

function safeConstantTimeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') {
    return false;
  }
  const leftDigest = createHash('sha256').update(left).digest();
  const rightDigest = createHash('sha256').update(right).digest();
  return timingSafeEqual(leftDigest, rightDigest);
}

async function ensureLocalDictionaryAvailable() {
  const hasEntries = await pathExists(localEntriesPath);
  const hasIndex = await pathExists(localIndexPath);
  if (hasEntries && hasIndex) {
    return;
  }

  await Promise.all([
    fs.mkdir(dataDir, { recursive: true }),
    fs.mkdir(path.dirname(localRawDictionaryPath), { recursive: true }),
    fs.mkdir(path.dirname(localEntriesPath), { recursive: true }),
    fs.mkdir(path.dirname(localIndexPath), { recursive: true })
  ]);

  if (!await pathExists(localRawDictionaryPath)) {
    console.log('Local JMdict files missing. Downloading JMdict_e.gz...');
    const response = await fetch(jmdictDownloadUrl, { signal: AbortSignal.timeout(30000) });
    if (!response.ok) {
      throw new Error(`JMdict download failed with status ${response.status}`);
    }
    const compressed = Buffer.from(await response.arrayBuffer());
    const xml = gunzipSync(compressed);
    await fs.writeFile(localRawDictionaryPath, xml);
    console.log(`Downloaded JMdict source to ${localRawDictionaryPath}`);
  }

  console.log('Generating local JMdict lookup files...');
  const buildResult = await runNodeScript(path.join(__dirname, 'jmdict-build.js'), {
    JMDICT_PATH: localRawDictionaryPath,
    JMDICT_ENTRIES_PATH: localEntriesPath,
    JMDICT_INDEX_PATH: localIndexPath
  });
  if (buildResult.stdout.trim()) {
    console.log(buildResult.stdout.trim());
  }
  if (buildResult.stderr.trim()) {
    console.warn(buildResult.stderr.trim());
  }
}

function getRequestPath(req) {
  if (!req || typeof req.url !== 'string') {
    return '/';
  }
  try {
    return new URL(req.url, 'http://localhost').pathname;
  } catch (error) {
    return req.url || '/';
  }
}

function getClientIp(req) {
  const flyIp = req.headers['fly-client-ip'];
  if (typeof flyIp === 'string' && flyIp.trim()) {
    return flyIp.trim();
  }
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.trim()) {
    return realIp.trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function checkRateLimit(bucketName, identity, limit, windowMs = 60000) {
  const now = Date.now();
  if (rateLimitBuckets.size > 2000) {
    for (const [key, entry] of rateLimitBuckets.entries()) {
      if (now >= entry.resetAt) {
        rateLimitBuckets.delete(key);
      }
    }
  }
  const key = `${bucketName}:${identity || 'unknown'}`;
  let entry = rateLimitBuckets.get(key);
  if (!entry || now >= entry.resetAt) {
    entry = { count: 0, resetAt: now + windowMs };
  }
  if (entry.count >= limit) {
    rateLimitBuckets.set(key, entry);
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000))
    };
  }
  entry.count += 1;
  rateLimitBuckets.set(key, entry);
  return { allowed: true, retryAfterSeconds: 0 };
}

function enforceRateLimit(req, res, bucketName, identity, limit, windowMs = 60000) {
  const result = checkRateLimit(bucketName, identity || getClientIp(req), limit, windowMs);
  if (!result.allowed) {
    writeJson(res, 429, { error: 'Too many requests. Please retry shortly.' }, {
      'Retry-After': String(result.retryAfterSeconds)
    });
    return false;
  }
  return true;
}

function isSameOriginApiRequest(req) {
  const headers = req?.headers;
  if (!headers) {
    return true;
  }
  if (headers['sec-fetch-site'] === 'cross-site') {
    return false;
  }
  const host = headers.host;
  if (headers.origin) {
    try {
      return new URL(headers.origin).host === host;
    } catch {
      return false;
    }
  }
  if (headers.referer && host) {
    try {
      return new URL(headers.referer).host === host;
    } catch {
      return false;
    }
  }
  return true;
}

function isNonJsonMediaEndpoint(pathname) {
  return pathname.endsWith('/connect')
    || pathname.endsWith('/audio')
    || pathname === '/api/reading/read-aloud/review';
}

function hasBlockedCsrfContentType(req, pathname) {
  if (isNonJsonMediaEndpoint(pathname)) {
    return false;
  }
  const raw = req?.headers?.['content-type'];
  if (typeof raw !== 'string' || !raw.trim()) {
    return false;
  }
  const baseType = raw.split(';')[0].trim().toLowerCase();
  return SIMPLE_CSRF_CONTENT_TYPES.has(baseType);
}

function parseBasicAuth(header) {
  if (typeof header !== 'string') {
    return null;
  }
  const [scheme, encoded] = header.split(' ');
  if (!scheme || scheme.toLowerCase() !== 'basic' || !encoded) {
    return null;
  }
  let decoded = '';
  try {
    decoded = Buffer.from(encoded, 'base64').toString('utf8');
  } catch (error) {
    return null;
  }
  const separator = decoded.indexOf(':');
  if (separator === -1) {
    return { username: '', password: decoded };
  }
  return {
    username: decoded.slice(0, separator),
    password: decoded.slice(separator + 1)
  };
}

function auditAuthEvent({ ok, reason, username, req }) {
  const now = Date.now();
  const path = getRequestPath(req);
  const method = req?.method || 'UNKNOWN';
  const user = username || 'unknown';
  if (ok && reason === 'ok' && NOISY_AUTH_PATHS.has(path)) {
    const throttleKey = `${method}:${path}:${user}`;
    const lastLog = authAuditEventLogState.get(throttleKey) || 0;
    if (now - lastLog < AUTH_AUDIT_THROTTLE_MS) {
      return;
    }
    authAuditEventLogState.set(throttleKey, now);
  }

  const timestamp = new Date().toISOString();
  const ip = getClientIp(req);
  const userAgent = typeof req.headers['user-agent'] === 'string'
    ? req.headers['user-agent']
    : '';
  const statusLabel = ok ? 'allow' : 'deny';
  const details = [
    `time=${timestamp}`,
    `ip=${ip}`,
    `method=${method}`,
    `path=${path}`,
    `user=${username || 'unknown'}`,
    `reason=${reason || 'ok'}`,
    userAgent ? `ua="${userAgent.replace(/"/g, '\\"')}"` : null
  ].filter(Boolean).join(' ');
  console.log(`[auth] ${statusLabel} ${details}`);
}

function requireBasicAuth(req, res) {
  if (!BASIC_AUTH_PASSWORD) {
    return true;
  }

  const credentials = parseBasicAuth(req.headers.authorization);
  if (!credentials || !safeConstantTimeEqual(credentials.password, BASIC_AUTH_PASSWORD)) {
    res.writeHead(401, {
      'Content-Type': 'text/plain; charset=utf-8',
      'WWW-Authenticate': `Basic realm="${BASIC_AUTH_REALM}", charset="UTF-8"`
    });
    res.end('Authentication required.');
    auditAuthEvent({
      ok: false,
      reason: credentials ? 'invalid_password' : 'missing_header',
      username: credentials?.username || '',
      req
    });
    return false;
  }

  auditAuthEvent({ ok: true, reason: 'ok', username: credentials.username, req });
  return true;
}

await Promise.all([
  fs.mkdir(dataDir, { recursive: true }),
  fs.mkdir(path.dirname(vocabDbPath), { recursive: true }),
  fs.mkdir(path.dirname(workspaceDbPath), { recursive: true }),
  fs.mkdir(tutorV2AudioDirectory, { recursive: true })
]);
debug('Data directory ready:', dataDir);

let vocabDbReady = false;
try {
  debug('Initializing vocab DB:', vocabDbPath);
  await ensureVocabDb(vocabDbPath);
  vocabDbReady = true;
  debug('Vocab DB ready.');
} catch (error) {
  console.error('Failed to initialize vocab database:', error);
}

let workspaceDbReady = false;
try {
  debug('Initializing workspace DB:', workspaceDbPath);
  await ensureWorkspaceDb(workspaceDbPath);
  workspaceDbReady = true;
  debug('Workspace DB ready.');
} catch (error) {
  console.error('Failed to initialize workspace database:', error);
}

let tutorV2Service = null;
if (workspaceDbReady) {
  try {
    tutorV2Service = createTutorV2Service({
      apiKey: process.env.OPENAI_API_KEY || '',
      realtimeModel: process.env.OPENAI_TUTOR_VOICE_MODEL || process.env.OPENAI_REALTIME_MODEL || TUTOR_V2_DEFAULT_REALTIME_MODEL,
      defaultVoice: process.env.OPENAI_REALTIME_VOICE || DEFAULT_OPENAI_REALTIME_VOICE,
      reasoningModel: process.env.OPENAI_TUTOR_REASONING_MODEL
        || process.env.OPENAI_TUTOR_REVIEW_MODEL
        || TUTOR_V2_DEFAULT_REASONING_MODEL,
      workspaceDbPath,
      audioDirectory: tutorV2AudioDirectory,
      runSqlite,
      sqlString,
      parseSqliteJson,
      writeJson,
      getActor: async (req) => {
        let user = null;
        try {
          user = await readSessionUserFromRequest(workspaceDbPath, req);
        } catch (error) {
          user = null;
        }
        if (user) {
          return user;
        }
        return REQUIRE_GOOGLE_AUTH
          ? null
          : { id: 'local', email: '', name: 'Local learner', picture: '' };
      },
      azureSpeechKey: process.env.AZURE_SPEECH_KEY || '',
      azureSpeechRegion: process.env.AZURE_SPEECH_REGION || '',
      audioMaxBytes: TUTOR_AUDIO_MAX_BYTES
    });
    await tutorV2Service.ensureSchema();
    debug('Tutor v2 service ready.');
  } catch (error) {
    tutorV2Service = null;
    console.error('Failed to initialize Tutor v2 service:', error);
  }
}

debug('Loading local dictionary...');
try {
  await ensureLocalDictionaryAvailable();
} catch (error) {
  console.error('Failed to auto-fix local JMdict files:', error?.message || error);
}
const localDictionary = await loadLocalDictionary();
const lookupEnglishDictionary = localDictionary ? createEnglishDictionarySearch(localDictionary.entries) : null;
const localLookupCache = new Map();
debug(localDictionary ? 'Local dictionary loaded.' : 'Local dictionary not found.');

const shouldBuildOnStart = process.env.BUILD_ON_START === '1'
  || (process.env.NODE_ENV !== 'production' && process.env.BUILD_ON_START !== '0')
  || !(await pathExists(path.join(distDir, '.build-complete')))
  || !(await pathExists(path.join(distDir, 'index.html')));
if (shouldBuildOnStart) {
  debug('Running build script...');
  await import('./build.js');
} else {
  debug('Using prebuilt dist/ assets.');
}

function logLookupDebug(stage, details = {}) {
  const payload = typeof details === 'object' && details !== null
    ? details
    : { value: details };
  console.log(`[lookup] ${stage}`, payload);
}

function getTimedCacheEntry(cache, key) {
  if (!key || !cache.has(key)) {
    return null;
  }
  const entry = cache.get(key);
  if (!entry || !Number.isFinite(entry.expiresAt) || entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }
  return entry;
}

function setTimedCacheEntry(cache, key, value, ttlMs) {
  if (!key) {
    return;
  }
  cache.set(key, {
    ...value,
    expiresAt: Date.now() + ttlMs
  });
}

function cacheAndWriteEmptyLookup(res, normalizedKeyword, status, reason) {
  const lookupStatus = status === 'miss' ? 'miss' : 'error';
  const body = { data: [], lookupStatus };
  setTimedCacheEntry(lookupResponseCache, normalizedKeyword, {
    status: lookupStatus,
    httpStatus: 200,
    body
  }, lookupStatus === 'miss' ? LOOKUP_MISS_TTL_MS : LOOKUP_ERROR_TTL_MS);
  if (reason) {
    logLookupDebug(reason, { normalized: normalizedKeyword, status: lookupStatus });
  }
  writeJson(res, 200, body);
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal
    });
  } finally {
    clearTimeout(timeoutId);
  }
}

function writeJson(res, statusCode, payload, headers = {}) {
  res.writeHead(statusCode, {
    ...APP_SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    ...headers
  });
  res.end(JSON.stringify(payload));
}
debug('Build complete.');

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.webp': 'image/webp',
  '.wav': 'audio/wav',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon'
};
const readingApi = createReadingApi({
  dbPath: workspaceDbPath, runSqlite, sqliteDb,
  getUser: (req, res) => requireAuthenticatedUser(workspaceDbPath, req, res),
  isDbReady: () => workspaceDbReady
});
const server = http.createServer((req, res) => {
  void handleHttpRequest(req, res).catch((error) => {
    console.error('[server] unhandled request error:', error);
    if (!res.headersSent) {
      if (error?.status === 413) {
        writeJson(res, 413, { error: 'Request body too large' });
      } else {
        writeJson(res, 500, { error: 'Internal server error' });
      }
      return;
    }
    if (!res.writableEnded) {
      res.end();
    }
  });
});

async function handleHttpRequest(req, res) {
  if (!requireBasicAuth(req, res)) {
    return;
  }
  let requestUrl;
  try {
    requestUrl = new URL(req.url || '/', 'http://localhost');
  } catch (error) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }
  const isMutatingMethod = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method || '');
  if (isMutatingMethod && requestUrl.pathname.startsWith('/api/')) {
    if (!isSameOriginApiRequest(req)) {
      writeJson(res, 403, { error: 'Cross-site request blocked' });
      return;
    }
    if (hasBlockedCsrfContentType(req, requestUrl.pathname)) {
      writeJson(res, 415, { error: 'Unsupported Content-Type' });
      return;
    }
  }
  const isPublicAuthRoute = requestUrl.pathname === '/api/auth/session'
    || requestUrl.pathname === '/api/auth/google/start'
    || requestUrl.pathname === '/api/auth/google/callback'
    || requestUrl.pathname === '/api/auth/logout';
  if (REQUIRE_GOOGLE_AUTH && requestUrl.pathname.startsWith('/api/') && !isPublicAuthRoute) {
    if (!isGoogleOauthConfigured()) {
      res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Google OAuth is not configured' }));
      return;
    }
    if (!workspaceDbReady) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Workspace database unavailable' }));
      return;
    }
    const user = await requireAuthenticatedUser(workspaceDbPath, req, res);
    if (!user) {
      return;
    }
  }
  if (await readingApi(req, res, requestUrl)) return;
  if (requestUrl.pathname === '/api/auth/session') {
    if (req.method !== 'GET') {
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Method not allowed' }));
      return;
    }
    let user = null;
    if (workspaceDbReady) {
      try {
        user = await readSessionUserFromRequest(workspaceDbPath, req);
      } catch (error) {
        user = null;
      }
    }
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      Pragma: 'no-cache',
      Vary: 'Cookie'
    });
    res.end(JSON.stringify({
      enabled: isGoogleOauthConfigured() && workspaceDbReady,
      required: REQUIRE_GOOGLE_AUTH,
      authenticated: Boolean(user),
      user: user ? {
        id: user.id,
        email: user.email,
        name: user.name,
        picture: user.picture
      } : null
    }));
    return;
  }
  if (requestUrl.pathname === '/api/auth/google/start') {
    if (req.method !== 'GET') {
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Method not allowed' }));
      return;
    }
    if (!isGoogleOauthConfigured()) {
      res.writeHead(501, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Google OAuth is not configured' }));
      return;
    }
    if (!workspaceDbReady) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Workspace database unavailable' }));
      return;
    }
    const state = createOauthStateToken();
    const pkceVerifier = createPkceVerifier();
    const pkceChallenge = createPkceChallenge(pkceVerifier);
    const location = buildGoogleOauthUrl(state, pkceChallenge);
    const secure = shouldUseSecureCookies(req);
    res.writeHead(302, {
      ...APP_SECURITY_HEADERS,
      Location: location,
      'Set-Cookie': [
        serializeCookie(OAUTH_STATE_COOKIE_NAME, state, {
          httpOnly: true,
          secure,
          sameSite: 'Lax',
          path: '/',
          maxAge: 60 * 10
        }),
        serializeCookie(OAUTH_PKCE_COOKIE_NAME, pkceVerifier, {
          httpOnly: true,
          secure,
          sameSite: 'Lax',
          path: '/',
          maxAge: 60 * 10
        })
      ]
    });
    res.end();
    return;
  }
  if (requestUrl.pathname === '/api/auth/google/callback') {
    if (req.method !== 'GET') {
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Method not allowed' }));
      return;
    }
    if (!isGoogleOauthConfigured()) {
      res.writeHead(302, { Location: buildAppUrlWithQuery(req, { auth: 'disabled' }) });
      res.end();
      return;
    }
    if (!workspaceDbReady) {
      res.writeHead(302, { Location: buildAppUrlWithQuery(req, { auth: 'db_unavailable' }) });
      res.end();
      return;
    }
    const code = requestUrl.searchParams.get('code');
    const state = requestUrl.searchParams.get('state');
    const cookies = parseCookies(req);
    const expectedState = cookies[OAUTH_STATE_COOKIE_NAME] || '';
    const codeVerifier = cookies[OAUTH_PKCE_COOKIE_NAME] || '';
    const secure = shouldUseSecureCookies(req);
    const clearOauthCookies = [
      serializeCookie(OAUTH_STATE_COOKIE_NAME, '', {
        httpOnly: true,
        secure,
        sameSite: 'Lax',
        path: '/',
        maxAge: 0
      }),
      serializeCookie(OAUTH_PKCE_COOKIE_NAME, '', {
        httpOnly: true,
        secure,
        sameSite: 'Lax',
        path: '/',
        maxAge: 0
      })
    ];
    if (!code || !state || !expectedState || !codeVerifier || !safeConstantTimeEqual(state, expectedState)) {
      res.writeHead(302, {
        ...APP_SECURITY_HEADERS,
        Location: buildAppUrlWithQuery(req, { auth: 'state_mismatch' }),
        'Set-Cookie': clearOauthCookies
      });
      res.end();
      return;
    }

    try {
      const tokenData = await exchangeGoogleOauthCode(code, codeVerifier);
      const profile = await fetchGoogleUserProfile(tokenData.access_token);
      const user = normalizeGoogleUserProfile(profile);
      if (!user) {
        throw new Error('Missing Google profile');
      }
      if (!isAllowedGoogleUser(user)) {
        throw new Error('Google account not allowed');
      }
      await upsertUser(workspaceDbPath, user);
      const sessionToken = createSessionToken();
      const sessionExpiry = Date.now() + SESSION_MAX_AGE_MS;
      await createUserSession(workspaceDbPath, user.id, sessionToken, sessionExpiry);
      const cookiesToSet = [
        serializeCookie(SESSION_COOKIE_NAME, sessionToken, {
          httpOnly: true,
          secure,
          sameSite: 'Lax',
          path: '/',
          maxAge: Math.floor(SESSION_MAX_AGE_MS / 1000)
        }),
        ...clearOauthCookies
      ];
      res.writeHead(302, {
        ...APP_SECURITY_HEADERS,
        Location: buildAppUrlWithQuery(req, { auth: 'success' }),
        'Set-Cookie': cookiesToSet
      });
      res.end();
      return;
    } catch (error) {
      const oauthFailure = classifyOauthCallbackError(error);
      console.error('[oauth] callback_failed', {
        reason: oauthFailure.reason,
        message: oauthFailure.message
      });
      res.writeHead(302, {
        ...APP_SECURITY_HEADERS,
        Location: buildAppUrlWithQuery(req, { auth: 'failed', reason: oauthFailure.reason }),
        'Set-Cookie': clearOauthCookies
      });
      res.end();
      return;
    }
  }
  if (requestUrl.pathname === '/api/auth/logout') {
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Method not allowed' }));
      return;
    }
    const secure = shouldUseSecureCookies(req);
    const currentToken = getSessionTokenFromRequest(req);
    if (workspaceDbReady && currentToken) {
      try {
        await deleteUserSession(workspaceDbPath, currentToken);
      } catch (error) {
        writeJson(res, 502, { error: 'Logout failed' });
        return;
      }
    }
    res.writeHead(200, {
      ...APP_SECURITY_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Set-Cookie': serializeCookie(SESSION_COOKIE_NAME, '', {
        httpOnly: true,
        secure,
        sameSite: 'Lax',
        path: '/',
        maxAge: 0
      })
    });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  if ((requestUrl.pathname.startsWith('/api/tutor/') || requestUrl.pathname.startsWith(TUTOR_AUDIO_PATH_PREFIX))
    && !isTutorSameOriginRequest(req)) {
    writeJson(res, 403, { error: 'Use the speaking tutor from the app.' });
    return;
  }
  if (requestUrl.pathname.startsWith('/api/tutor/v2')) {
    if (!tutorV2Service) {
      writeJson(res, 500, { error: 'Tutor v2 service unavailable' });
      return;
    }
    if (await tutorV2Service.handleRequest(req, res, requestUrl)) {
      return;
    }
  }
  if (requestUrl.pathname.startsWith(TUTOR_AUDIO_PATH_PREFIX)) {
    if (!workspaceDbReady) {
      writeJson(res, 500, { error: 'Workspace database unavailable' });
      return;
    }
    const user = await requireAuthenticatedUser(workspaceDbPath, req, res);
    if (!user) {
      return;
    }
    if (req.method !== 'GET') {
      writeJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    const parsed = parseTutorAudioPathname(requestUrl.pathname);
    if (!parsed) {
      writeJson(res, 400, { error: 'Invalid audio path' });
      return;
    }
    try {
      const row = await readTutorAudioSource(workspaceDbPath, user.id, parsed.sessionId, parsed.clipId);
      const audio = parseDataAudioSource(row?.src || '');
      if (!audio) {
        writeJson(res, 404, { error: 'Audio not found' });
        return;
      }
      res.writeHead(200, {
        'Content-Type': audio.mimeType,
        'Cache-Control': 'private, max-age=31536000',
        ...MEDIA_SECURITY_HEADERS
      });
      res.end(audio.bytes);
      return;
    } catch (error) {
      writeJson(res, 502, { error: 'Audio lookup failed' });
      return;
    }
  }
  if (requestUrl.pathname === '/api/tutor/sessions') {
    if (!workspaceDbReady) {
      writeJson(res, 500, { error: 'Workspace database unavailable' });
      return;
    }
    const user = await requireAuthenticatedUser(workspaceDbPath, req, res);
    if (!user) {
      return;
    }
    if (req.method === 'GET') {
      try {
        const tutorState = await readUserTutorState(workspaceDbPath, user.id);
        writeJson(res, 200, tutorState, {
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          Pragma: 'no-cache',
          Vary: 'Cookie'
        });
        return;
      } catch (error) {
        writeJson(res, 502, { error: 'Tutor session lookup failed' });
        return;
      }
    }
    if (req.method === 'PUT') {
      const body = await readJsonBody(req, MAX_TUTOR_SYNC_BYTES);
      try {
        const tutorState = await writeUserTutorState(workspaceDbPath, user.id, body || {});
        writeJson(res, 200, { ok: true, ...tutorState });
        return;
      } catch (error) {
        writeJson(res, 400, { error: error?.message || 'Tutor session update failed' });
        return;
      }
    }
    if (req.method === 'DELETE') {
      try {
        const result = await deleteUserTutorState(workspaceDbPath, user.id);
        writeJson(res, 200, { ok: true, updatedAt: result.updatedAt });
        return;
      } catch (error) {
        writeJson(res, 502, { error: 'Tutor session delete failed' });
        return;
      }
    }
    writeJson(res, 405, { error: 'Method not allowed' });
    return;
  }
  if (requestUrl.pathname.startsWith(WORKSPACE_IMAGE_PATH_PREFIX)) {
    if (!workspaceDbReady) {
      writeJson(res, 500, { error: 'Workspace database unavailable' });
      return;
    }
    const user = await requireAuthenticatedUser(workspaceDbPath, req, res);
    if (!user) {
      return;
    }
    if (req.method !== 'GET') {
      writeJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    const parsed = parseWorkspaceImagePathname(requestUrl.pathname);
    if (!parsed) {
      writeJson(res, 400, { error: 'Invalid image path' });
      return;
    }
    try {
      const row = await readWorkspaceImageSource(
        workspaceDbPath,
        user.id,
        parsed.documentId,
        parsed.imageId
      );
      const image = parseDataImageSource(row?.src || '');
      if (!image) {
        writeJson(res, 404, { error: 'Image not found' });
        return;
      }
      res.writeHead(200, {
        'Content-Type': image.mimeType,
        'Cache-Control': 'private, max-age=31536000',
        ...MEDIA_SECURITY_HEADERS
      });
      res.end(image.bytes);
      return;
    } catch (error) {
      writeJson(res, 502, { error: 'Image lookup failed' });
      return;
    }
  }
  if (requestUrl.pathname === '/api/workspace/document') {
    if (!workspaceDbReady) {
      writeJson(res, 500, { error: 'Workspace database unavailable' });
      return;
    }
    const user = await requireAuthenticatedUser(workspaceDbPath, req, res);
    if (!user) {
      return;
    }
    if (req.method !== 'PUT') {
      writeJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    const body = await readJsonBody(req);
    const document = body?.document;
    if (!document || typeof document !== 'object') {
      writeJson(res, 400, { error: 'Missing document' });
      return;
    }
    try {
      const result = await writeUserDocument(
        workspaceDbPath,
        user.id,
        document,
        typeof body?.activeDocumentId === 'string' ? body.activeDocumentId : ''
      );
      writeJson(res, 200, { ok: true, updatedAt: result.updatedAt });
      return;
    } catch (error) {
      writeJson(res, 502, { error: 'Workspace document update failed' });
      return;
    }
  }
  if (requestUrl.pathname.startsWith('/api/workspace/document/')) {
    if (!workspaceDbReady) {
      writeJson(res, 500, { error: 'Workspace database unavailable' });
      return;
    }
    const user = await requireAuthenticatedUser(workspaceDbPath, req, res);
    if (!user) {
      return;
    }
    if (req.method !== 'DELETE') {
      writeJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    let documentId = '';
    try {
      documentId = decodeURIComponent(requestUrl.pathname.slice('/api/workspace/document/'.length));
    } catch (error) {
      documentId = '';
    }
    if (!documentId.trim()) {
      writeJson(res, 400, { error: 'Missing document id' });
      return;
    }
    try {
      const result = await deleteUserDocument(workspaceDbPath, user.id, documentId);
      writeJson(res, 200, { ok: true, updatedAt: result.updatedAt });
      return;
    } catch (error) {
      writeJson(res, 502, { error: 'Workspace document delete failed' });
      return;
    }
  }
  if (requestUrl.pathname === '/api/workspace') {
    if (!workspaceDbReady) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Workspace database unavailable' }));
      return;
    }
    const user = await requireAuthenticatedUser(workspaceDbPath, req, res);
    if (!user) {
      return;
    }
    if (req.method === 'GET') {
      try {
        const workspace = await readUserWorkspace(workspaceDbPath, user.id);
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          Pragma: 'no-cache',
          Vary: 'Cookie'
        });
        res.end(JSON.stringify({ workspace }));
        return;
      } catch (error) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Workspace lookup failed' }));
        return;
      }
    }
    if (req.method === 'PUT') {
      const body = await readJsonBody(req);
      const workspace = normalizeWorkspacePayload(body?.workspace ?? body);
      if (!workspace) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Missing workspace' }));
        return;
      }
      try {
        const result = await writeUserWorkspace(workspaceDbPath, user.id, workspace);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, updatedAt: result.updatedAt }));
        return;
      } catch (error) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Workspace update failed' }));
        return;
      }
    }
    res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }
  if (requestUrl.pathname === '/api/vocab') {
    if (!vocabDbReady) {
      writeJson(res, 500, { error: 'Vocab database unavailable' });
      return;
    }
    let sessionUser = null;
    if (workspaceDbReady) {
      try {
        sessionUser = await readSessionUserFromRequest(workspaceDbPath, req);
      } catch (error) {
        sessionUser = null;
      }
    }
    if (REQUIRE_GOOGLE_AUTH && !sessionUser) {
      writeJson(res, 401, { error: 'Authentication required' });
      return;
    }
    const vocabUserId = sessionUser?.id || 'local';
    if (req.method === 'GET') {
      try {
        const items = await readVocabState(vocabDbPath, vocabUserId);
        writeJson(res, 200, { items }, { 'Cache-Control': 'no-store' });
      } catch (error) {
        writeJson(res, 502, { error: 'Vocab lookup failed' });
      }
      return;
    }
    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const items = normalizeVocabList(body?.items);
      try {
        await writeVocabState(vocabDbPath, vocabUserId, items);
        writeJson(res, 200, { ok: true, count: items.length });
      } catch (error) {
        writeJson(res, 502, { error: 'Vocab update failed' });
      }
      return;
    }
    if (req.method === 'DELETE') {
      const body = await readJsonBody(req);
      try {
        if (body?.all === true) {
          const existing = await readVocabState(vocabDbPath, vocabUserId);
          await writeVocabState(vocabDbPath, vocabUserId, []);
          writeJson(res, 200, { ok: true, removed: existing.length, count: 0 });
          return;
        }
        const targets = normalizeVocabDeleteTargets(body);
        if (!targets.length) {
          writeJson(res, 400, { error: 'Missing entry' });
          return;
        }
        const { items, removed } = await deleteVocabEntries(vocabDbPath, vocabUserId, targets);
        writeJson(res, 200, { ok: true, removed, count: items.length });
      } catch (error) {
        writeJson(res, 502, { error: 'Vocab delete failed' });
      }
      return;
    }
    writeJson(res, 405, { error: 'Method not allowed' });
    return;
  }
  if (requestUrl.pathname === '/api/share-user') {
    if (!workspaceDbReady) {
      writeJson(res, 500, { error: 'Workspace database unavailable' });
      return;
    }
    const sender = await requireAuthenticatedUser(workspaceDbPath, req, res);
    if (!sender) {
      return;
    }
    if (req.method !== 'POST') {
      writeJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    if (!enforceRateLimit(req, res, 'share-user', sender.id, 15, 60000)) {
      return;
    }
    const body = await readJsonBody(req);
    const request = normalizeUserShareRequest(body);
    if (!request) {
      writeJson(res, 400, { error: 'Missing recipient or document' });
      return;
    }
    if (normalizeEmail(sender.email) === request.recipientEmail) {
      writeJson(res, 400, { error: 'You cannot share to your own account' });
      return;
    }
    const recipient = await findUserByEmail(workspaceDbPath, request.recipientEmail);
    if (!recipient) {
      writeJson(res, 404, {
        error: 'Recipient not found. They need to sign in at least once first.'
      });
      return;
    }
    try {
      const result = await shareDocumentWithGoogleUser(workspaceDbPath, {
        sender,
        recipient,
        sourceDocumentId: request.sourceDocumentId,
        document: request.document
      });
      writeJson(res, 200, {
        ok: true,
        sharedDocumentId: result.sharedDocumentId,
        workflowId: result.workflowId,
        status: result.status,
        senderDocument: result.senderDocument,
        updatedAt: result.updatedAt,
        recipient: {
          id: recipient.id,
          email: recipient.email,
          name: recipient.name
        }
      });
      return;
    } catch (error) {
      const statusCode = Number.isFinite(error?.status) ? Math.trunc(error.status) : 502;
      writeJson(res, statusCode, { error: error?.message || 'Share failed' });
      return;
    }
  }
  if (requestUrl.pathname === '/api/workflow-transition') {
    if (!workspaceDbReady) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Workspace database unavailable' }));
      return;
    }
    const actor = await requireAuthenticatedUser(workspaceDbPath, req, res);
    if (!actor) {
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Method not allowed' }));
      return;
    }
    const body = await readJsonBody(req);
    const request = normalizeWorkflowTransitionRequest(body);
    if (!request) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Missing workflow action or document' }));
      return;
    }
    try {
      const result = await transitionSharedWorkflow(workspaceDbPath, {
        actor,
        action: request.action,
        sourceDocumentId: request.sourceDocumentId,
        document: request.document
      });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        ok: true,
        status: result.status,
        updatedAt: result.updatedAt,
        document: result.actorDocument
      }));
      return;
    } catch (error) {
      const statusCode = Number.isFinite(error?.status) ? Math.trunc(error.status) : 502;
      res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: error?.message || 'Workflow update failed' }));
      return;
    }
  }
  if (requestUrl.pathname === '/api/lookup') {
    const keyword = requestUrl.searchParams.get('keyword');
    if (!keyword?.trim() || keyword.length > 80) {
      writeJson(res, 400, { error: 'A keyword of up to 80 characters is required' });
      return;
    }
    const normalizedKeyword = normalizeKeyword(keyword);
    const cached = getTimedCacheEntry(lookupResponseCache, normalizedKeyword);
    if (cached) {
      logLookupDebug('cache', {
        keyword,
        normalized: normalizedKeyword,
        status: cached.status,
        count: Array.isArray(cached.body?.data) ? cached.body.data.length : 0
      });
      writeJson(res, cached.httpStatus || 200, cached.body);
      return;
    }

    try {
      if (localDictionary) {
        const localResults = lookupLocalDictionary(keyword);
        logLookupDebug('local', {
          keyword,
          normalized: normalizedKeyword,
          count: localResults.length
        });
        if (localResults.length) {
          const body = { data: localResults, lookupStatus: 'hit' };
          setTimedCacheEntry(lookupResponseCache, normalizedKeyword, {
            status: 'hit',
            httpStatus: 200,
            body
          }, LOOKUP_HIT_TTL_MS);
          writeJson(res, 200, body);
          return;
        }
      }

      if (Date.now() < jishoUnavailableUntil) {
        cacheAndWriteEmptyLookup(res, normalizedKeyword, 'error', 'fallback:jisho:cooldown');
        return;
      }
      if (activeJishoLookupCount >= JISHO_LOOKUP_CONCURRENCY_LIMIT) {
        cacheAndWriteEmptyLookup(res, normalizedKeyword, 'error', 'fallback:jisho:saturated');
        return;
      }

      logLookupDebug('fallback:jisho:start', {
        keyword,
        normalized: normalizedKeyword,
        active: activeJishoLookupCount
      });
      activeJishoLookupCount += 1;
      let response;
      try {
        response = await fetchWithTimeout(
          `https://jisho.org/api/v1/search/words?keyword=${encodeURIComponent(keyword)}`,
          {},
          JISHO_LOOKUP_TIMEOUT_MS
        );
      } catch (error) {
        jishoUnavailableUntil = Date.now() + JISHO_UPSTREAM_COOLDOWN_MS;
        throw error;
      } finally {
        activeJishoLookupCount = Math.max(0, activeJishoLookupCount - 1);
      }
      const data = await response.json().catch(() => null);
      const entries = Array.isArray(data?.data) ? data.data : [];
      logLookupDebug('fallback:jisho:done', {
        keyword,
        status: response.status,
        ok: response.ok,
        count: entries.length
      });
      const cacheStatus = response.ok
        ? (entries.length ? 'hit' : 'miss')
        : 'error';
      if (!response.ok) {
        jishoUnavailableUntil = Date.now() + JISHO_UPSTREAM_COOLDOWN_MS;
      }
      const body = response.ok && data
        ? { ...data, lookupStatus: cacheStatus }
        : { data: [], lookupStatus: 'error' };
      setTimedCacheEntry(lookupResponseCache, normalizedKeyword, {
        status: cacheStatus,
        httpStatus: response.ok ? 200 : 200,
        body
      }, cacheStatus === 'hit'
        ? LOOKUP_HIT_TTL_MS
        : (cacheStatus === 'miss' ? LOOKUP_MISS_TTL_MS : LOOKUP_ERROR_TTL_MS));
      writeJson(res, 200, body);
      return;
    } catch (error) {
      logLookupDebug('error', {
        keyword,
        message: error?.message || 'Lookup failed'
      });
      const body = { data: [], lookupStatus: 'error' };
      setTimedCacheEntry(lookupResponseCache, normalizedKeyword, {
        status: 'error',
        httpStatus: 200,
        body
      }, LOOKUP_ERROR_TTL_MS);
      writeJson(res, 200, body);
      return;
    }
  }
  if (requestUrl.pathname === '/api/vocab-resolve') {
    if (req.method !== 'POST') {
      writeJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    if (!enforceRateLimit(req, res, 'vocab-resolve', getClientIp(req), 40, 60000)) {
      return;
    }

    const body = await readJsonBody(req);
    const text = typeof body?.text === 'string' ? body.text.trim().slice(0, 400) : '';
    const lookupTarget = typeof body?.lookupTarget === 'string' ? body.lookupTarget.trim().slice(0, 200) : '';

    if (!text) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Missing text' }));
      return;
    }

    const apiKey = process.env.OPENAI_API_KEY;
    const model = process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL;

    try {
      const dictionaryEntries = collectDictionaryCandidates([lookupTarget, text]);
      const resolved = await resolveSelectionVocabEntry({
        text,
        lookupText: lookupTarget,
        dictionaryEntries,
        resolveWithModel: apiKey
          ? ({ text: selectedText, lookupText: resolvedLookupText, dictionaryEntries: candidates }) => {
              return requestOpenAiVocabResolution({
                apiKey,
                model,
                text: selectedText,
                lookupText: resolvedLookupText,
                dictionaryEntries: candidates
              });
            }
          : null
      });

      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        entry: resolved?.entry || buildFallbackVocabEntry(text),
        source: resolved?.source || 'fallback',
        model: resolved?.source === 'model' ? model : null
      }));
      return;
    } catch (error) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        entry: buildFallbackVocabEntry(text),
        source: 'fallback',
        model: null
      }));
      return;
    }
  }
  if (requestUrl.pathname === '/api/translate') {
    if (req.method !== 'POST') {
      writeJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    if (!enforceRateLimit(req, res, 'translate', getClientIp(req), 40, 60000)) {
      return;
    }

    const apiKey = process.env.GOOGLE_TRANSLATE_API_KEY;
    if (!apiKey) {
      writeJson(res, 501, { error: 'Missing GOOGLE_TRANSLATE_API_KEY' });
      return;
    }

    const body = await readJsonBody(req);
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!text) {
      writeJson(res, 400, { error: 'Missing text' });
      return;
    }
    if (text.length > MAX_TRANSLATE_TEXT_LENGTH) {
      writeJson(res, 400, { error: 'Text is too long to translate' });
      return;
    }

    try {
      const detectedLanguage = JAPANESE_TEXT_REGEX.test(text) ? 'ja' : 'en';
      const requestedTargetLanguage = ['ja', 'en'].includes(body?.targetLanguage)
        ? body.targetLanguage
        : '';
      const targetLanguage = requestedTargetLanguage || (detectedLanguage === 'en' ? 'ja' : 'en');
      const cacheKey = `${targetLanguage}:${text}`;
      const cached = getTimedCacheEntry(translationResponseCache, cacheKey);
      if (cached) {
        writeJson(res, 200, cached.body);
        return;
      }

      const translateResponse = await fetchWithTimeout(
        'https://translation.googleapis.com/language/translate/v2',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-goog-api-key': apiKey
          },
          body: JSON.stringify({ q: text, target: targetLanguage, format: 'text' })
        },
        TRANSLATION_TIMEOUT_MS
      );
      const translateData = await translateResponse.json();
      const translation = translateData?.data?.translations?.[0]?.translatedText;

      if (!translation) {
        writeJson(res, translateResponse.ok ? 502 : translateResponse.status, { error: 'Translation failed' });
        return;
      }

      const responseBody = {
        translation,
        detectedLanguage,
        targetLanguage
      };
      setTimedCacheEntry(translationResponseCache, cacheKey, {
        body: responseBody
      }, TRANSLATION_CACHE_TTL_MS);
      writeJson(res, 200, responseBody);
      return;
    } catch (error) {
      const statusCode = error?.name === 'AbortError' ? 504 : 502;
      writeJson(res, statusCode, { error: 'Translation failed' });
      return;
    }
  }
  if (requestUrl.pathname === '/api/tutor/realtime-token') {
    if (req.method !== 'POST') {
      writeJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      writeJson(res, 501, { error: 'Missing OPENAI_API_KEY' });
      return;
    }
    const body = await readJsonBody(req);
    const model = process.env.OPENAI_REALTIME_MODEL || DEFAULT_OPENAI_REALTIME_MODEL;
    const voice = normalizeTutorVoice(body?.voice || process.env.OPENAI_REALTIME_VOICE || DEFAULT_OPENAI_REALTIME_VOICE);
    const speechRate = normalizeTutorSpeechRate(body?.speechRate);
    const transcriptionLanguage = normalizeTutorTranscriptionLanguage(body?.transcriptionLanguage);
    const vocabularyLevel = normalizeTutorVocabularyLevel(body?.vocabularyLevel || body?.profile?.vocabularyLevel);
    let user = null;
    if (workspaceDbReady) {
      try {
        user = await readSessionUserFromRequest(workspaceDbPath, req);
      } catch (error) {
        user = null;
      }
    }
    const safetySeed = user?.id || getClientIp(req) || 'local-user';
    const safetyIdentifier = createHash('sha256').update(String(safetySeed)).digest('hex');
    const instructions = buildTutorRealtimeInstructions({
      topic: typeof body?.topic === 'string' ? body.topic : '',
      lessonPlan: body?.lessonPlan || null,
      profile: body?.profile || null,
      speechRate,
      vocabularyLevel
    });

    if (!enforceRateLimit(req, res, 'tutor-realtime-token', user?.id || getClientIp(req), 10, 60000)) {
      return;
    }
    try {
      const tokenResponse = await fetchWithTimeout('https://api.openai.com/v1/realtime/client_secrets', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'OpenAI-Safety-Identifier': safetyIdentifier
        },
        body: JSON.stringify({
          session: {
            type: 'realtime',
            model,
            instructions,
            max_output_tokens: 900,
            audio: {
              input: {
                transcription: {
                  model: 'gpt-realtime-whisper',
                  language: transcriptionLanguage
                },
                turn_detection: {
                  type: 'semantic_vad',
                  eagerness: 'low',
                  create_response: true,
                  interrupt_response: false
                }
              },
              output: {
                voice,
                speed: speechRate
              }
            }
          }
        })
      }, OPENAI_REQUEST_TIMEOUT_MS);
      const tokenData = await safeParseJson(tokenResponse);
      if (!tokenResponse.ok) {
        writeJson(res, tokenResponse.status, { error: tokenData?.error?.message || 'Realtime token failed' });
        return;
      }
      const value = tokenData?.value
        || tokenData?.client_secret?.value
        || tokenData?.client_secret
        || '';
      if (!value || typeof value !== 'string') {
        writeJson(res, 502, { error: 'Realtime token failed' });
        return;
      }
      const rawExpiresAt = Number(tokenData?.expires_at || tokenData?.client_secret?.expires_at);
      const expiresAt = Number.isFinite(rawExpiresAt)
        ? (rawExpiresAt > 1000000000000 ? Math.trunc(rawExpiresAt) : Math.trunc(rawExpiresAt * 1000))
        : null;
      writeJson(res, 200, {
        value,
        expiresAt,
        model,
        voice,
        speechRate,
        transcriptionLanguage,
        vocabularyLevel
      }, {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        Pragma: 'no-cache'
      });
      return;
    } catch (error) {
      writeJson(res, 502, { error: 'Realtime token failed' });
      return;
    }
  }
  if (requestUrl.pathname === '/api/tutor/lesson-plan') {
    if (req.method !== 'POST') {
      writeJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      writeJson(res, 501, { error: 'Missing OPENAI_API_KEY' });
      return;
    }
    const body = await readJsonBody(req);
    const topic = typeof body?.topic === 'string' ? body.topic.trim().slice(0, 200) : '';
    const vocabularyLevel = normalizeTutorVocabularyLevel(body?.vocabularyLevel || body?.profile?.vocabularyLevel);
    const model = process.env.OPENAI_TUTOR_REVIEW_MODEL || process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL;
    try {
      const parsed = await requestOpenAiJson({
        apiKey,
        model,
        instructions: TUTOR_LESSON_PLAN_SYSTEM_PROMPT,
        input: [
          `Requested topic: ${topic || 'open conversation'}`,
          `Vocabulary baseline: ${describeTutorVocabularyLevel(vocabularyLevel)}. Keep lesson target vocabulary at or below this ceiling.`,
          `Learner profile: ${JSON.stringify(normalizeTutorProfile({
            ...(body?.profile && typeof body.profile === 'object' ? body.profile : {}),
            vocabularyLevel
          }))}`
        ].join('\n\n'),
        maxOutputTokens: 900
      });
      const lessonPlan = normalizeTutorLessonPlan({
        ...parsed,
        topic: parsed.topic || topic,
        estimatedLevel: parsed.estimatedLevel || vocabularyLevel
      });
      if (!lessonPlan) {
        writeJson(res, 502, { error: 'Lesson plan failed' });
        return;
      }
      writeJson(res, 200, { lessonPlan, model });
      return;
    } catch (error) {
      const statusCode = Number.isFinite(error?.status) ? Math.trunc(error.status) : 502;
      writeJson(res, statusCode, { error: error?.message || 'Lesson plan failed' });
      return;
    }
  }
  if (requestUrl.pathname === '/api/tutor/turn-feedback') {
    if (req.method !== 'POST') {
      writeJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      writeJson(res, 501, { error: 'Missing OPENAI_API_KEY' });
      return;
    }
    const body = await readJsonBody(req);
    const transcript = typeof body?.transcript === 'string' ? body.transcript.trim().slice(0, 12000) : '';
    const vocabularyLevel = normalizeTutorVocabularyLevel(body?.vocabularyLevel || body?.profile?.vocabularyLevel);
    if (!transcript) {
      writeJson(res, 400, { error: 'Missing transcript' });
      return;
    }
    const model = process.env.OPENAI_TUTOR_REVIEW_MODEL || process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL;
    try {
      const parsed = await requestOpenAiJson({
        apiKey,
        model,
        instructions: TUTOR_TURN_FEEDBACK_SYSTEM_PROMPT,
        input: [
          `Learner turn transcript:\n${transcript}`,
          buildTutorContext({
            topic: typeof body?.topic === 'string' ? body.topic : '',
            lessonPlan: body?.lessonPlan || null,
            profile: body?.profile || null,
            vocabularyLevel
          }),
          `Recent turns: ${JSON.stringify(normalizeTutorSessions([{ id: 'recent', turns: body?.recentTurns || [] }])[0]?.turns || [])}`
        ].join('\n\n'),
        maxOutputTokens: 450
      });
      const feedback = normalizeTutorFeedback(parsed);
      if (!feedback) {
        writeJson(res, 502, { error: 'Feedback failed' });
        return;
      }
      writeJson(res, 200, { feedback, model });
      return;
    } catch (error) {
      const statusCode = Number.isFinite(error?.status) ? Math.trunc(error.status) : 502;
      writeJson(res, statusCode, { error: error?.message || 'Feedback failed' });
      return;
    }
  }
  if (requestUrl.pathname === '/api/tutor/session-summary') {
    if (req.method !== 'POST') {
      writeJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      writeJson(res, 501, { error: 'Missing OPENAI_API_KEY' });
      return;
    }
    const body = await readJsonBody(req);
    const session = normalizeTutorSessions([body?.session || {}])[0];
    const vocabularyLevel = normalizeTutorVocabularyLevel(body?.vocabularyLevel || body?.profile?.vocabularyLevel || session?.vocabularyLevel);
    if (!session || !session.turns.length) {
      writeJson(res, 400, { error: 'Missing session turns' });
      return;
    }
    const model = process.env.OPENAI_TUTOR_REVIEW_MODEL || process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL;
    try {
      const parsed = await requestOpenAiJson({
        apiKey,
        model,
        instructions: TUTOR_SESSION_SUMMARY_SYSTEM_PROMPT,
        input: [
          `Completed session: ${JSON.stringify(session)}`,
          `Vocabulary baseline used: ${describeTutorVocabularyLevel(vocabularyLevel)}`,
          `Existing learner profile: ${JSON.stringify(normalizeTutorProfile({
            ...(body?.profile && typeof body.profile === 'object' ? body.profile : {}),
            vocabularyLevel
          }))}`
        ].join('\n\n'),
        maxOutputTokens: 900
      });
      const summary = normalizeTutorSessionSummary(parsed);
      if (!summary) {
        writeJson(res, 502, { error: 'Summary failed' });
        return;
      }
      writeJson(res, 200, { summary, profile: summary.profileUpdate, model });
      return;
    } catch (error) {
      const statusCode = Number.isFinite(error?.status) ? Math.trunc(error.status) : 502;
      writeJson(res, statusCode, { error: error?.message || 'Summary failed' });
      return;
    }
  }
  if (requestUrl.pathname === '/api/proofread') {
    if (req.method !== 'POST') {
      writeJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    if (!enforceRateLimit(req, res, 'proofread', getClientIp(req), 20, 60000)) {
      return;
    }

    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      writeJson(res, 501, { error: 'Missing OPENAI_API_KEY' });
      return;
    }

    const body = await readJsonBody(req);
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!text) {
      writeJson(res, 400, { error: 'Missing text' });
      return;
    }
    if (text.length > MAX_AI_TEXT_LENGTH) {
      writeJson(res, 400, { error: 'Text is too long to proofread' });
      return;
    }

    const model = process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL;

    try {
      const response = await fetchWithTimeout('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model,
          store: false,
          max_output_tokens: 2400,
          instructions: PROOFREAD_SYSTEM_PROMPT,
          input: text
        })
      }, OPENAI_REQUEST_TIMEOUT_MS);

      const data = await response.json();
      if (!response.ok) {
        res.writeHead(response.status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: data?.error?.message || 'Proofreading failed' }));
        return;
      }

      const output = extractOpenAiText(data);
      if (!output) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Proofreading failed' }));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ output, model }));
      return;
    } catch (error) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Proofreading failed' }));
      return;
    }
  }
  if (requestUrl.pathname === '/api/ask') {
    if (req.method !== 'POST') {
      writeJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    if (!enforceRateLimit(req, res, 'ask', getClientIp(req), 25, 60000)) {
      return;
    }

    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      writeJson(res, 501, { error: 'Missing OPENAI_API_KEY' });
      return;
    }

    const body = await readJsonBody(req);
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    const question = typeof body?.question === 'string' ? body.question.trim() : '';
    if (!text || !question) {
      writeJson(res, 400, { error: 'Missing text or question' });
      return;
    }
    if (text.length > MAX_AI_TEXT_LENGTH || question.length > MAX_ASK_QUESTION_LENGTH) {
      writeJson(res, 400, { error: 'Selection or question is too long' });
      return;
    }

    const model = process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL;

    try {
      const response = await fetchWithTimeout('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model,
          store: false,
          max_output_tokens: 1200,
          instructions: ASK_SYSTEM_PROMPT,
          input: `Selected text:\n${text}\n\nQuestion:\n${question}`
        })
      }, OPENAI_REQUEST_TIMEOUT_MS);

      const data = await response.json();
      if (!response.ok) {
        res.writeHead(response.status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: data?.error?.message || 'Question failed' }));
        return;
      }

      const output = extractOpenAiText(data);
      if (!output) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Question failed' }));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ output, model }));
      return;
    } catch (error) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Question failed' }));
      return;
    }
  }

  if (requestUrl.pathname === '/api/synthetic-document') {
    if (req.method !== 'POST') {
      writeJson(res, 405, { error: 'Method not allowed' });
      return;
    }
    if (!enforceRateLimit(req, res, 'synthetic-document', getClientIp(req), 15, 60000)) {
      return;
    }

    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      res.writeHead(501, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Missing OPENAI_API_KEY' }));
      return;
    }

    const body = await readJsonBody(req);
    const readingDifficulty = typeof body?.readingDifficulty === 'string'
      ? body.readingDifficulty.trim()
      : '';
    const textCategory = typeof body?.textCategory === 'string'
      ? body.textCategory.trim()
      : '';
    const vocabularyEntries = Array.isArray(body?.vocabulary)
      ? body.vocabulary
      : [];

    const vocabulary = vocabularyEntries
      .map((entry, index) => {
        if (!entry || typeof entry !== 'object') {
          return null;
        }
        const word = typeof entry.word === 'string' ? entry.word.trim() : '';
        const reading = typeof entry.reading === 'string' ? entry.reading.trim() : '';
        const meaning = typeof entry.meaning === 'string' ? entry.meaning.trim() : '';
        const source = typeof entry.source === 'string' ? entry.source.trim() : '';
        const sourceDocumentId = typeof entry.sourceDocumentId === 'string'
          ? entry.sourceDocumentId.trim()
          : '';
        if (!word && !reading && !meaning) {
          return null;
        }
        return {
          id: String(index),
          word,
          reading,
          meaning,
          source,
          sourceDocumentId
        };
      })
      .filter(Boolean);

    if (!vocabulary.length) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Missing vocabulary' }));
      return;
    }

    const model = process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL;
    const safeReadingDifficulty = SYNTHETIC_DIFFICULTIES.includes(readingDifficulty)
      ? readingDifficulty
      : SYNTHETIC_DIFFICULTIES[0];
    const safeTextCategory = SYNTHETIC_CATEGORIES.includes(textCategory)
      ? textCategory
      : SYNTHETIC_CATEGORIES[0];

    const vocabularyText = vocabulary
      .map((item, index) => `${index + 1}. ${item.word} ${item.reading ? `(${item.reading})` : ''} — ${item.meaning}`)
      .join('\n');

    try {
      const response = await fetchWithTimeout('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model,
          store: false,
          max_output_tokens: 850,
          instructions: SYNTHETIC_DOCUMENT_SYSTEM_PROMPT,
          input: [
            `Reading difficulty: ${safeReadingDifficulty}`,
            `Text category: ${safeTextCategory}`,
            'Target vocabulary:',
            vocabularyText
          ].join('\n\n')
        })
      }, OPENAI_REQUEST_TIMEOUT_MS);

      const data = await response.json();
      if (!response.ok) {
        res.writeHead(response.status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: data?.error?.message || 'Synthetic document generation failed' }));
        return;
      }

      const output = extractOpenAiText(data);
      if (!output) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Synthetic document generation failed' }));
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        output,
        model,
        readingDifficulty: safeReadingDifficulty,
        textCategory: safeTextCategory
      }));
      return;
    } catch (error) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Synthetic document generation failed' }));
      return;
    }
  }

  let requestPath;
  try {
    requestPath = decodeURIComponent(requestUrl.pathname);
  } catch (error) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }
  if (requestPath.includes('\0')) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }
  const safePath = requestPath === '/' ? '/index.html' : requestPath;
  const resolvedDistDir = path.resolve(distDir);
  const filePath = path.resolve(resolvedDistDir, safePath.replace(/^\/+/, ''));

  if (filePath !== resolvedDistDir && !filePath.startsWith(`${resolvedDistDir}${path.sep}`)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  try {
    const data = await fs.readFile(filePath);
    const ext = path.extname(filePath);
    res.writeHead(200, {
      ...APP_SECURITY_HEADERS,
      'Content-Type': mimeTypes[ext] || 'application/octet-stream'
    });
    res.end(data);
  } catch (error) {
    res.writeHead(404);
    res.end('Not found');
  }
}

const port = Math.max(1, Math.min(65535, Math.trunc(Number(process.env.PORT) || 5173)));
server.listen(port, () => {
  console.log(`Dev server running at http://localhost:${port}`);
  if (localDictionary) {
    console.log('Local JMdict lookup enabled.');
  } else {
    console.log('Local JMdict lookup not found.');
  }
});

let shutdownPromise = null;
function closeTutorV2Safely() {
  return Promise.resolve(tutorV2Service?.close()).catch((error) => {
    console.error('[server] Tutor v2 close failed:', error?.message || error);
  });
}

server.on('close', () => {
  if (!shutdownPromise) {
    void closeTutorV2Safely();
  }
});

function shutdownServer(signal) {
  if (shutdownPromise) {
    return shutdownPromise;
  }
  console.log(`[server] received ${signal}, shutting down...`);
  shutdownPromise = (async () => {
    const forceExitTimer = setTimeout(() => {
      console.error('[server] forced shutdown after timeout');
      process.exit(1);
    }, 10000);
    forceExitTimer.unref?.();
    await new Promise((resolve) => {
      server.close(() => resolve());
    });
    await closeTutorV2Safely();
    closeAllDatabases();
    clearTimeout(forceExitTimer);
    process.exit(0);
  })();
  return shutdownPromise;
}

process.on('SIGTERM', () => {
  void shutdownServer('SIGTERM');
});
process.on('SIGINT', () => {
  void shutdownServer('SIGINT');
});

async function readJsonBody(req, maxBytes = MAX_JSON_BODY_BYTES) {
  const chunks = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buffer.length;
    if (totalBytes > maxBytes) {
      const error = new Error('Request body too large');
      error.status = 413;
      throw error;
    }
    chunks.push(buffer);
  }
  if (!chunks.length) {
    return null;
  }
  const data = Buffer.concat(chunks).toString('utf8');
  if (!data) {
    return null;
  }
  try {
    return JSON.parse(data);
  } catch (error) {
    return null;
  }
}

async function safeParseJson(response) {
  try {
    return await response.json();
  } catch (error) {
    return null;
  }
}

function isGoogleOauthConfigured() {
  return Boolean(
    GOOGLE_OAUTH_CLIENT_ID
      && GOOGLE_OAUTH_CLIENT_SECRET
      && GOOGLE_OAUTH_REDIRECT_URI
  );
}

function createOauthStateToken() {
  return randomBytes(18).toString('hex');
}

function createSessionToken() {
  return randomBytes(32).toString('base64url');
}

function hashToken(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

function parseCookies(req) {
  const header = req.headers.cookie;
  if (typeof header !== 'string' || !header.trim()) {
    return {};
  }
  const cookies = {};
  const parts = header.split(';');
  parts.forEach((part) => {
    const trimmed = part.trim();
    if (!trimmed) {
      return;
    }
    const separator = trimmed.indexOf('=');
    if (separator <= 0) {
      return;
    }
    const key = trimmed.slice(0, separator).trim();
    const rawValue = trimmed.slice(separator + 1);
    try {
      cookies[key] = decodeURIComponent(rawValue);
    } catch (error) {
      cookies[key] = rawValue;
    }
  });
  return cookies;
}

function serializeCookie(name, value, {
  maxAge = null,
  path = '/',
  httpOnly = true,
  secure = false,
  sameSite = 'Lax'
} = {}) {
  const parts = [
    `${name}=${encodeURIComponent(String(value))}`,
    `Path=${path}`,
    `SameSite=${sameSite}`
  ];
  if (Number.isFinite(maxAge)) {
    parts.push(`Max-Age=${Math.max(0, Math.trunc(maxAge))}`);
  }
  if (httpOnly) {
    parts.push('HttpOnly');
  }
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function shouldUseSecureCookies(req) {
  if (process.env.FORCE_SECURE_COOKIES === '1') {
    return true;
  }
  const forwardedProto = req.headers['x-forwarded-proto'];
  if (typeof forwardedProto === 'string' && forwardedProto.toLowerCase().includes('https')) {
    return true;
  }
  return Boolean(req.socket?.encrypted);
}

function getSessionTokenFromRequest(req) {
  const cookies = parseCookies(req);
  return typeof cookies[SESSION_COOKIE_NAME] === 'string'
    ? cookies[SESSION_COOKIE_NAME]
    : '';
}

function buildAppUrlWithQuery(_req, params = {}) {
  const url = new URL('http://localhost/');
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') {
      return;
    }
    url.searchParams.set(key, String(value));
  });
  return `${url.pathname}${url.search}`;
}

function createPkceVerifier() {
  return randomBytes(32).toString('base64url');
}

function createPkceChallenge(verifier) {
  return createHash('sha256').update(String(verifier)).digest('base64url');
}

function buildGoogleOauthUrl(state, codeChallenge) {
  const params = new URLSearchParams({
    client_id: GOOGLE_OAUTH_CLIENT_ID,
    redirect_uri: GOOGLE_OAUTH_REDIRECT_URI,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    prompt: 'select_account'
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

async function exchangeGoogleOauthCode(code, codeVerifier) {
  const body = new URLSearchParams({
    code,
    client_id: GOOGLE_OAUTH_CLIENT_ID,
    client_secret: GOOGLE_OAUTH_CLIENT_SECRET,
    redirect_uri: GOOGLE_OAUTH_REDIRECT_URI,
    grant_type: 'authorization_code',
    ...(codeVerifier ? { code_verifier: codeVerifier } : {})
  });
  const response = await fetchWithTimeout('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: body.toString()
  }, OAUTH_REQUEST_TIMEOUT_MS);
  const data = await safeParseJson(response);
  if (!response.ok) {
    throw new Error(data?.error_description || data?.error || 'OAuth token exchange failed');
  }
  if (typeof data?.access_token !== 'string' || !data.access_token) {
    throw new Error('Missing OAuth access token');
  }
  return data;
}

async function fetchGoogleUserProfile(accessToken) {
  const response = await fetchWithTimeout('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: {
      Authorization: `Bearer ${accessToken}`
    }
  }, OAUTH_REQUEST_TIMEOUT_MS);
  const data = await safeParseJson(response);
  if (!response.ok) {
    throw new Error(data?.error || 'OAuth user profile failed');
  }
  return data;
}

function normalizeEmail(value) {
  return typeof value === 'string'
    ? value.trim().toLowerCase()
    : '';
}

function normalizeGoogleUserProfile(profile) {
  if (!profile || typeof profile !== 'object') {
    return null;
  }
  const id = typeof profile.sub === 'string' ? profile.sub.trim().slice(0, 200) : '';
  const email = normalizeEmail(profile.email).slice(0, 320);
  const emailVerified = profile.email_verified === true || profile.email_verified === 'true';
  const name = typeof profile.name === 'string' ? profile.name.trim().slice(0, 160) : '';
  const picture = typeof profile.picture === 'string' ? profile.picture.trim().slice(0, 1000) : '';
  if (!id || !email || !emailVerified) {
    return null;
  }
  return {
    id,
    email,
    emailVerified,
    name,
    picture
  };
}

function isAllowedGoogleUser(user) {
  if (!user || !user.email) {
    return false;
  }
  if (!ALLOWED_GOOGLE_EMAILS.size) {
    return true;
  }
  return ALLOWED_GOOGLE_EMAILS.has(normalizeEmail(user.email));
}

function classifyOauthCallbackError(error) {
  const rawMessage = typeof error?.message === 'string'
    ? error.message
    : 'OAuth callback failed';
  const message = rawMessage.slice(0, 300);
  const normalized = rawMessage.toLowerCase();

  if (normalized.includes('invalid_grant')) {
    return { reason: 'invalid_grant', message };
  }
  if (normalized.includes('redirect_uri')) {
    return { reason: 'redirect_uri_mismatch', message };
  }
  if (normalized.includes('oauth token exchange')) {
    return { reason: 'token_exchange_failed', message };
  }
  if (normalized.includes('oauth user profile')) {
    return { reason: 'profile_fetch_failed', message };
  }
  if (normalized.includes('missing google profile')) {
    return { reason: 'profile_missing', message };
  }
  if (normalized.includes('google account not allowed')) {
    return { reason: 'not_allowed', message };
  }
  if (normalized.includes('sqlite3')) {
    return { reason: 'db_error', message };
  }
  return { reason: 'failed', message };
}

async function requireAuthenticatedUser(dbPath, req, res) {
  let user = null;
  try {
    user = await readSessionUserFromRequest(dbPath, req);
  } catch (error) {
    res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Authentication lookup failed' }));
    return null;
  }
  if (user) {
    return user;
  }
  res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ error: 'Authentication required' }));
  return null;
}

async function readSessionUserFromRequest(dbPath, req) {
  const token = getSessionTokenFromRequest(req);
  if (!token) {
    return null;
  }
  const tokenHash = hashToken(token);
  const now = Date.now();
  const row = queryGet(
    dbPath,
    `SELECT u.id, u.email, u.name, u.picture
     FROM user_sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?
       AND s.expires_at > ?
     LIMIT 1`,
    [tokenHash, now]
  );
  if (!row) {
    return null;
  }
  const user = {
    id: typeof row.id === 'string' ? row.id : '',
    email: typeof row.email === 'string' ? row.email : '',
    name: typeof row.name === 'string' ? row.name : '',
    picture: typeof row.picture === 'string' ? row.picture : ''
  };
  if (!isAllowedGoogleUser(user)) {
    try {
      await deleteUserSession(dbPath, token);
    } catch (error) {
      // Ignore cleanup failures and treat the session as unauthenticated.
    }
    return null;
  }
  return user;
}

async function upsertUser(dbPath, user) {
  const now = Date.now();
  execute(
    dbPath,
    `INSERT INTO users (id, email, name, picture, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       email = excluded.email,
       name = excluded.name,
       picture = excluded.picture,
       updated_at = excluded.updated_at`,
    [user.id, user.email || '', user.name || '', user.picture || '', now, now]
  );
}

async function createUserSession(dbPath, userId, sessionToken, expiresAt) {
  const now = Date.now();
  const sessionHash = hashToken(sessionToken);
  const boundedExpiry = Math.max(now + 1, Math.trunc(expiresAt));
  transaction(dbPath, (tx) => {
    tx.execute('DELETE FROM user_sessions WHERE expires_at <= ?', [now]);
    tx.execute(
      `INSERT INTO user_sessions (token_hash, user_id, created_at, expires_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(token_hash) DO UPDATE SET
         user_id = excluded.user_id,
         created_at = excluded.created_at,
         expires_at = excluded.expires_at`,
      [sessionHash, userId, now, boundedExpiry]
    );
  });
}

async function deleteUserSession(dbPath, sessionToken) {
  if (!sessionToken) {
    return;
  }
  const sessionHash = hashToken(sessionToken);
  execute(dbPath, 'DELETE FROM user_sessions WHERE token_hash = ?', [sessionHash]);
}

function extractOpenAiText(payload) {
  if (!payload) {
    return '';
  }
  if (typeof payload.output_text === 'string') {
    return payload.output_text.trim();
  }
  if (!Array.isArray(payload.output)) {
    return '';
  }
  const parts = [];
  payload.output.forEach((item) => {
    if (item?.type !== 'message') {
      return;
    }
    const content = Array.isArray(item.content) ? item.content : [];
    content.forEach((part) => {
      if (part?.type === 'output_text' && typeof part.text === 'string') {
        parts.push(part.text);
      }
    });
  });
  return parts.join('\n').trim();
}

function describeTutorSpeechRate(value) {
  const speechRate = normalizeTutorSpeechRate(value);
  if (speechRate < 0.85) {
    return `${speechRate.toFixed(2)}x, speak slowly and clearly`;
  }
  if (speechRate > 1.15) {
    return `${speechRate.toFixed(2)}x, keep articulation clear while speaking faster`;
  }
  return `${speechRate.toFixed(2)}x, natural speed`;
}

function describeTutorVocabularyLevel(value) {
  const vocabularyLevel = normalizeTutorVocabularyLevel(value);
  const descriptions = {
    N5: 'basic beginner vocabulary only; avoid advanced nouns, idioms, abstract phrases, and long compounds',
    N4: 'upper beginner vocabulary; keep words common and concrete',
    N3: 'lower intermediate vocabulary; introduce only one mildly challenging word at a time',
    N2: 'upper intermediate vocabulary; avoid specialized or literary words unless requested',
    N1: 'advanced vocabulary is allowed, but keep explanations concise'
  };
  return `${vocabularyLevel}, ${descriptions[vocabularyLevel]}`;
}

function buildTutorContext({
  topic = '',
  lessonPlan = null,
  profile = null,
  speechRate = 1,
  vocabularyLevel = null
} = {}) {
  const normalizedProfile = normalizeTutorProfile({
    ...(profile && typeof profile === 'object' ? profile : {}),
    vocabularyLevel: vocabularyLevel || profile?.vocabularyLevel
  });
  const normalizedLessonPlan = normalizeTutorLessonPlan(lessonPlan || {});
  const normalizedVocabularyLevel = normalizeTutorVocabularyLevel(vocabularyLevel || normalizedProfile.vocabularyLevel);
  const lines = [
    `Topic: ${typeof topic === 'string' && topic.trim() ? topic.trim().slice(0, 200) : 'open conversation'}`,
    `Learner profile: ${JSON.stringify(normalizedProfile)}`,
    `Vocabulary baseline: ${describeTutorVocabularyLevel(normalizedVocabularyLevel)}. Treat this as a hard ceiling unless the learner explicitly asks for harder Japanese.`,
    `Speech rate preference: ${describeTutorSpeechRate(speechRate)}`
  ];
  if (normalizedLessonPlan) {
    lines.push(`Lesson plan: ${JSON.stringify(normalizedLessonPlan)}`);
  }
  return lines.join('\n');
}

function buildTutorRealtimeInstructions({
  topic = '',
  lessonPlan = null,
  profile = null,
  speechRate = 1,
  vocabularyLevel = null
} = {}) {
  return [
    TUTOR_REALTIME_SESSION_INSTRUCTIONS,
    '',
    'Current session context:',
    buildTutorContext({ topic, lessonPlan, profile, speechRate, vocabularyLevel })
  ].join('\n');
}

async function requestOpenAiJson({
  apiKey,
  model,
  instructions,
  input,
  maxOutputTokens = 900
}) {
  const response = await fetchWithTimeout('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      store: false,
      max_output_tokens: maxOutputTokens,
      instructions,
      input
    })
  }, OPENAI_REQUEST_TIMEOUT_MS);
  const data = await safeParseJson(response);
  if (!response.ok) {
    throw createHttpError(response.status, data?.error?.message || 'OpenAI request failed');
  }
  const output = extractOpenAiText(data);
  const parsed = extractJsonObject(output);
  if (!parsed) {
    throw createHttpError(502, 'OpenAI returned invalid JSON');
  }
  return parsed;
}

async function requestOpenAiVocabResolution({
  apiKey,
  model,
  text,
  lookupText,
  dictionaryEntries
}) {
  if (!apiKey) {
    return null;
  }

  const input = [
    `Selected text: ${text}`,
    lookupText ? `Lookup target: ${lookupText}` : '',
    `Dictionary candidates:\n${formatDictionaryCandidatesForPrompt(dictionaryEntries, 6)}`
  ]
    .filter(Boolean)
    .join('\n\n');

  try {
    const response = await fetchWithTimeout('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        store: false,
        max_output_tokens: 180,
        instructions: VOCAB_RESOLUTION_SYSTEM_PROMPT,
        input
      })
    }, OPENAI_REQUEST_TIMEOUT_MS);
    const data = await safeParseJson(response);
    if (!response.ok) {
      debug('OpenAI vocab resolution failed:', response.status, data?.error?.message || '');
      return null;
    }
    return parseVocabResolutionOutput(extractOpenAiText(data), text);
  } catch (error) {
    debug('OpenAI vocab resolution request errored:', error);
    return null;
  }
}

function sqlString(value) {
  return `'${String(value).replace(/\0/g, '').replace(/'/g, "''")}'`;
}

async function ensureVocabDb(dbPath) {
  const sql = `
    CREATE TABLE IF NOT EXISTS vocab_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      payload TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    INSERT INTO vocab_state (id, payload, updated_at)
    VALUES (1, '[]', 0)
    ON CONFLICT(id) DO NOTHING;
    CREATE TABLE IF NOT EXISTS user_vocab_state (
      user_id TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `;
  execSql(dbPath, sql);
}

async function ensureWorkspaceDb(dbPath) {
  const sql = `
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL DEFAULT '',
      picture TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS user_sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id);
    CREATE INDEX IF NOT EXISTS idx_user_sessions_expires ON user_sessions(expires_at);
    CREATE TABLE IF NOT EXISTS user_workspaces (
      user_id TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS shared_workflows (
      workflow_id TEXT PRIMARY KEY,
      student_user_id TEXT NOT NULL,
      teacher_user_id TEXT NOT NULL,
      student_document_id TEXT NOT NULL,
      teacher_document_id TEXT NOT NULL,
      status TEXT NOT NULL,
      version INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (student_user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (teacher_user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_shared_workflows_student ON shared_workflows(student_user_id);
    CREATE INDEX IF NOT EXISTS idx_shared_workflows_teacher ON shared_workflows(teacher_user_id);
    CREATE TABLE IF NOT EXISTS user_workspace_images (
      user_id TEXT NOT NULL,
      document_id TEXT NOT NULL,
      image_id TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      src TEXT NOT NULL,
      width INTEGER,
      height INTEGER,
      added_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, document_id, image_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_user_workspace_images_document
      ON user_workspace_images(user_id, document_id);
    ${READING_TABLE_SQL}
    CREATE TABLE IF NOT EXISTS user_tutor_sessions (
      user_id TEXT PRIMARY KEY,
      payload TEXT NOT NULL,
      profile TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS user_tutor_audio (
      user_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      clip_id TEXT NOT NULL,
      turn_id TEXT NOT NULL,
      speaker TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      src TEXT NOT NULL,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      byte_length INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, session_id, clip_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_user_tutor_audio_session
      ON user_tutor_audio(user_id, session_id);
  `;
  execSql(dbPath, sql);
}

function normalizeShareVocabList(items) {
  if (!Array.isArray(items)) {
    return [];
  }
  const now = Date.now();
  return items
    .slice(0, 500)
    .map((item) => {
      if (!item || typeof item !== 'object') {
        return null;
      }
      const word = typeof item.word === 'string' ? item.word.slice(0, 120) : '';
      const reading = typeof item.reading === 'string' ? item.reading.slice(0, 120) : '';
      const meaning = typeof item.meaning === 'string' ? item.meaning.slice(0, 400) : '';
      const addedAt = Number.isFinite(item.addedAt) ? Math.trunc(item.addedAt) : now;
      if (!word && !reading && !meaning) {
        return null;
      }
      return {
        word,
        reading,
        meaning,
        addedAt
      };
    })
    .filter(Boolean);
}

function normalizeShareQuestionList(items) {
  if (!Array.isArray(items)) {
    return [];
  }
  const now = Date.now();
  return items
    .slice(0, 500)
    .map((item) => {
      if (!item || typeof item !== 'object') {
        return null;
      }
      const selectedText = typeof item.selectedText === 'string' ? item.selectedText.slice(0, 4000) : '';
      const question = typeof item.question === 'string' ? item.question.slice(0, 2000) : '';
      const answer = typeof item.answer === 'string' ? item.answer.slice(0, 20000) : '';
      const createdAt = Number.isFinite(item.createdAt) ? Math.trunc(item.createdAt) : now;
      if (!selectedText && !question && !answer) {
        return null;
      }
      return {
        selectedText,
        question,
        answer,
        createdAt
      };
    })
    .filter(Boolean);
}

function createHttpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function normalizeWorkflowRole(role, fallback = '') {
  if (typeof role !== 'string') {
    return fallback;
  }
  const normalized = role.trim();
  if (WORKFLOW_ROLES.has(normalized)) {
    return normalized;
  }
  return fallback;
}

function normalizeWorkflowStatus(status, fallback = 'draft') {
  if (typeof status !== 'string') {
    return fallback;
  }
  const normalized = status.trim();
  if (WORKFLOW_STATUSES.has(normalized)) {
    return normalized;
  }
  return fallback;
}

function normalizeWorkflowAction(action, fallback = '') {
  if (typeof action !== 'string') {
    return fallback;
  }
  const normalized = action.trim();
  if (WORKFLOW_TRANSITION_ACTIONS.has(normalized)) {
    return normalized;
  }
  return fallback;
}

function normalizeWorkflowEventAction(action, fallback = '') {
  if (typeof action !== 'string') {
    return fallback;
  }
  const normalized = action.trim();
  if (WORKFLOW_EVENT_ACTIONS.has(normalized)) {
    return normalized;
  }
  return fallback;
}

function normalizeWorkflowEvents(entries) {
  if (!Array.isArray(entries)) {
    return [];
  }
  const now = Date.now();
  return entries
    .slice(-80)
    .map((entry, index) => {
      if (!entry || typeof entry !== 'object') {
        return null;
      }
      const action = normalizeWorkflowEventAction(entry.action);
      if (!action) {
        return null;
      }
      const createdAt = Number.isFinite(entry.createdAt)
        ? Math.trunc(entry.createdAt)
        : now;
      return {
        id: typeof entry.id === 'string' && entry.id.trim()
          ? entry.id.trim().slice(0, 80)
          : `event_${createdAt}_${index}`,
        action,
        status: normalizeWorkflowStatus(entry.status, 'draft'),
        actorUserId: typeof entry.actorUserId === 'string'
          ? entry.actorUserId.trim().slice(0, 200)
          : '',
        actorEmail: normalizeEmail(entry.actorEmail).slice(0, 320),
        actorName: typeof entry.actorName === 'string'
          ? entry.actorName.trim().slice(0, 160)
          : '',
        actorRole: normalizeWorkflowRole(entry.actorRole, ''),
        createdAt
      };
    })
    .filter(Boolean);
}

function normalizeDocumentWorkflow(workflow) {
  if (!workflow || typeof workflow !== 'object') {
    return null;
  }
  const id = typeof workflow.id === 'string'
    ? workflow.id.trim().slice(0, 120)
    : '';
  if (!id) {
    return null;
  }
  const lastTransitionAt = Number.isFinite(workflow.lastTransitionAt)
    ? Math.trunc(workflow.lastTransitionAt)
    : null;
  const version = Number.isFinite(workflow.version)
    ? Math.max(1, Math.trunc(workflow.version))
    : 1;
  return {
    id,
    role: normalizeWorkflowRole(workflow.role, ''),
    status: normalizeWorkflowStatus(workflow.status, 'draft'),
    ownerUserId: typeof workflow.ownerUserId === 'string'
      ? workflow.ownerUserId.trim().slice(0, 200)
      : '',
    ownerEmail: normalizeEmail(workflow.ownerEmail).slice(0, 320),
    ownerName: typeof workflow.ownerName === 'string'
      ? workflow.ownerName.trim().slice(0, 160)
      : '',
    partnerUserId: typeof workflow.partnerUserId === 'string'
      ? workflow.partnerUserId.trim().slice(0, 200)
      : '',
    partnerEmail: normalizeEmail(workflow.partnerEmail).slice(0, 320),
    partnerName: typeof workflow.partnerName === 'string'
      ? workflow.partnerName.trim().slice(0, 160)
      : '',
    lastTransitionAt,
    lastActorUserId: typeof workflow.lastActorUserId === 'string'
      ? workflow.lastActorUserId.trim().slice(0, 200)
      : '',
    lastActorEmail: normalizeEmail(workflow.lastActorEmail).slice(0, 320),
    lastActorName: typeof workflow.lastActorName === 'string'
      ? workflow.lastActorName.trim().slice(0, 160)
      : '',
    lastActorRole: normalizeWorkflowRole(workflow.lastActorRole, ''),
    version,
    events: normalizeWorkflowEvents(workflow.events)
  };
}

function createWorkflowId(leftUserId, rightUserId, sourceDocumentId) {
  const users = [String(leftUserId || ''), String(rightUserId || '')].sort();
  const digest = createHash('sha256')
    .update(`${users[0]}:${users[1]}:${String(sourceDocumentId || '')}`)
    .digest('hex');
  return `workflow_${digest.slice(0, 24)}`;
}

function createWorkflowParticipantDocumentId(workflowId, userId) {
  const digest = createHash('sha256')
    .update(`${String(workflowId || '')}:${String(userId || '')}`)
    .digest('hex');
  return `shared_${digest.slice(0, 24)}`;
}

function createWorkflowEvent({
  action,
  status,
  actor,
  actorRole,
  createdAt
}) {
  const now = Number.isFinite(createdAt) ? Math.trunc(createdAt) : Date.now();
  return {
    id: `event_${randomBytes(6).toString('hex')}`,
    action: normalizeWorkflowEventAction(action),
    status: normalizeWorkflowStatus(status, 'draft'),
    actorUserId: typeof actor?.id === 'string' ? actor.id.slice(0, 200) : '',
    actorEmail: normalizeEmail(actor?.email).slice(0, 320),
    actorName: typeof actor?.name === 'string' ? actor.name.slice(0, 160) : '',
    actorRole: normalizeWorkflowRole(actorRole, ''),
    createdAt: now
  };
}

function appendWorkflowEvent(existingEvents, event) {
  const events = normalizeWorkflowEvents(existingEvents);
  if (!event || !event.action) {
    return events;
  }
  const next = [...events, event];
  return next.slice(-80);
}

function isSameWorkflowSnapshot(currentWorkflow, incomingWorkflow) {
  if (!currentWorkflow || !incomingWorkflow) {
    return false;
  }
  return currentWorkflow.id === incomingWorkflow.id
    && currentWorkflow.version === incomingWorkflow.version
    && currentWorkflow.status === incomingWorkflow.status;
}

function hasPendingWorkflowEdits(document, workflow) {
  if (!document || !workflow) {
    return false;
  }
  const documentUpdatedAt = Number.isFinite(document.updatedAt)
    ? Math.trunc(document.updatedAt)
    : 0;
  const workflowTransitionAt = Number.isFinite(workflow.lastTransitionAt)
    ? Math.trunc(workflow.lastTransitionAt)
    : 0;
  return documentUpdatedAt > workflowTransitionAt;
}

function resolveWorkflowStatusForAction(action) {
  if (action === 'submit') {
    return 'submitted';
  }
  if (action === 'return_review') {
    return 'reviewed';
  }
  if (action === 'mark_final') {
    return 'final';
  }
  return 'draft';
}

function createWorkspaceDocumentId() {
  return `doc_${Date.now().toString(36)}_${randomBytes(8).toString('hex')}`;
}

function createWorkspaceAssetId(prefix = 'asset') {
  const safePrefix = typeof prefix === 'string' && prefix.trim() ? prefix.trim() : 'asset';
  return `${safePrefix}_${Date.now().toString(36)}_${randomBytes(8).toString('hex')}`;
}

function normalizeWorkspaceDocumentImages(images) {
  if (!Array.isArray(images)) {
    return [];
  }
  const now = Date.now();
  const seenIds = new Set();
  return images
    .slice(0, MAX_IMAGES_PER_DOCUMENT)
    .map((image) => {
      if (!image || typeof image !== 'object') {
        return null;
      }
      let id = typeof image.id === 'string' ? image.id.trim().slice(0, 160) : '';
      if (!id || seenIds.has(id)) {
        id = createWorkspaceAssetId('img');
      }
      seenIds.add(id);
      const src = typeof image.src === 'string'
        ? image.src.trim()
        : (typeof image.dataUrl === 'string' ? image.dataUrl.trim() : '');
      const isStoredImageSource = Boolean(parseWorkspaceImagePathname(src));
      const isAllowedDataImage = isAllowedWorkspaceDataImageSource(src);
      if (
        (!isAllowedDataImage && !isStoredImageSource)
        || (!isStoredImageSource && src.length > MAX_DOCUMENT_IMAGE_SOURCE_LENGTH)
      ) {
        return null;
      }
      const name = typeof image.name === 'string' ? image.name.trim().slice(0, 180) : '';
      const width = Number.isFinite(image.width) ? Math.max(1, Math.trunc(image.width)) : null;
      const height = Number.isFinite(image.height) ? Math.max(1, Math.trunc(image.height)) : null;
      const addedAt = Number.isFinite(image.addedAt) ? Math.trunc(image.addedAt) : now;
      return {
        id,
        name,
        src,
        width,
        height,
        addedAt
      };
    })
    .filter(Boolean);
}

function normalizeWorkspaceDocumentList(entries) {
  if (!Array.isArray(entries)) {
    return [];
  }
  const now = Date.now();
  const seenIds = new Set();
  return entries
    .slice(0, 300)
    .map((entry) => {
      if (!entry || typeof entry !== 'object') {
        return null;
      }
      let id = typeof entry.id === 'string' ? entry.id.trim().slice(0, 120) : '';
      if (!id || seenIds.has(id)) {
        id = createWorkspaceDocumentId();
      }
      seenIds.add(id);
      const title = typeof entry.title === 'string' ? entry.title.slice(0, 200) : '';
      const text = typeof entry.text === 'string' ? entry.text.slice(0, 20000) : '';
      const images = normalizeWorkspaceDocumentImages(entry.images);
      const vocab = normalizeShareVocabList(entry.vocab);
      const questions = normalizeShareQuestionList(entry.questions);
      const correctionsBaseText = typeof entry.correctionsBaseText === 'string'
        ? entry.correctionsBaseText.slice(0, 20000)
        : text;
      const proofreadContent = typeof entry.proofreadContent === 'string'
        ? entry.proofreadContent.slice(0, 120000)
        : '';
      const proofreadUpdatedAt = Number.isFinite(entry.proofreadUpdatedAt)
        ? Math.trunc(entry.proofreadUpdatedAt)
        : null;
      const workflow = normalizeDocumentWorkflow(entry.workflow);
      const sharedByUserId = typeof entry.sharedByUserId === 'string'
        ? entry.sharedByUserId.trim().slice(0, 200)
        : '';
      const sharedByEmail = normalizeEmail(entry.sharedByEmail).slice(0, 320);
      const sharedByName = typeof entry.sharedByName === 'string'
        ? entry.sharedByName.trim().slice(0, 160)
        : '';
      const sharedSourceId = typeof entry.sharedSourceId === 'string'
        ? entry.sharedSourceId.trim().slice(0, 120)
        : '';
      const sharedAt = Number.isFinite(entry.sharedAt)
        ? Math.trunc(entry.sharedAt)
        : null;
      const createdAt = Number.isFinite(entry.createdAt) ? Math.trunc(entry.createdAt) : now;
      const updatedAt = Number.isFinite(entry.updatedAt) ? Math.trunc(entry.updatedAt) : createdAt;
      return {
        id,
        title,
        text,
        images,
        vocab,
        questions,
        correctionsBaseText,
        proofreadContent,
        proofreadUpdatedAt,
        workflow,
        sharedByUserId,
        sharedByEmail,
        sharedByName,
        sharedSourceId,
        sharedAt,
        createdAt,
        updatedAt
      };
    })
    .filter(Boolean);
}

function normalizeWorkspacePayload(payload) {
  if (!payload || typeof payload !== 'object') {
    return null;
  }
  const documents = normalizeWorkspaceDocumentList(payload.documents);
  const requestedActiveId = typeof payload.activeDocumentId === 'string'
    ? payload.activeDocumentId.trim()
    : '';
  const activeDocumentId = requestedActiveId && documents.some((doc) => doc.id === requestedActiveId)
    ? requestedActiveId
    : (documents[0]?.id || '');
  const updatedAt = Number.isFinite(payload.updatedAt)
    ? Math.trunc(payload.updatedAt)
    : Date.now();
  return {
    documents,
    activeDocumentId,
    updatedAt
  };
}

function normalizeUserShareRequest(body) {
  if (!body || typeof body !== 'object') {
    return null;
  }
  const recipientEmail = normalizeEmail(body.recipientEmail).slice(0, 320);
  const sourceDocumentId = typeof body.sourceDocumentId === 'string'
    ? body.sourceDocumentId.trim().slice(0, 120)
    : '';
  const documentInput = body.document;
  if (!recipientEmail || !documentInput || typeof documentInput !== 'object') {
    return null;
  }
  const normalizedDocument = normalizeWorkspaceDocumentList([
    {
      ...documentInput,
      id: sourceDocumentId || documentInput.id || createWorkspaceDocumentId()
    }
  ])[0];
  if (!normalizedDocument) {
    return null;
  }
  return {
    recipientEmail,
    sourceDocumentId: sourceDocumentId || normalizedDocument.id,
    document: normalizedDocument
  };
}

function normalizeWorkflowTransitionRequest(body) {
  if (!body || typeof body !== 'object') {
    return null;
  }
  const action = normalizeWorkflowAction(body.action);
  const sourceDocumentId = typeof body.sourceDocumentId === 'string'
    ? body.sourceDocumentId.trim().slice(0, 120)
    : '';
  const documentInput = body.document;
  if (!action || !sourceDocumentId || !documentInput || typeof documentInput !== 'object') {
    return null;
  }
  const normalizedDocument = normalizeWorkspaceDocumentList([
    {
      ...documentInput,
      id: sourceDocumentId
    }
  ])[0];
  if (!normalizedDocument) {
    return null;
  }
  return {
    action,
    sourceDocumentId,
    document: normalizedDocument
  };
}

function createSharedDocumentId(senderUserId, recipientUserId, sourceDocumentId) {
  const digest = createHash('sha256')
    .update(`${senderUserId}:${recipientUserId}:${sourceDocumentId}`)
    .digest('hex');
  return `shared_${digest.slice(0, 24)}`;
}

async function findUserByEmail(dbPath, email) {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail) {
    return null;
  }
  const row = queryGet(
    dbPath,
    'SELECT id, email, name, picture FROM users WHERE lower(email) = ? LIMIT 1',
    [normalizedEmail]
  );
  if (!row) {
    return null;
  }
  return {
    id: typeof row.id === 'string' ? row.id : '',
    email: typeof row.email === 'string' ? row.email : '',
    name: typeof row.name === 'string' ? row.name : '',
    picture: typeof row.picture === 'string' ? row.picture : ''
  };
}

async function findUserById(dbPath, id) {
  const userId = typeof id === 'string' ? id.trim() : '';
  if (!userId) {
    return null;
  }
  const row = queryGet(
    dbPath,
    'SELECT id, email, name, picture FROM users WHERE id = ? LIMIT 1',
    [userId]
  );
  if (!row) {
    return null;
  }
  return {
    id: typeof row.id === 'string' ? row.id : '',
    email: typeof row.email === 'string' ? row.email : '',
    name: typeof row.name === 'string' ? row.name : '',
    picture: typeof row.picture === 'string' ? row.picture : ''
  };
}

function readSharedWorkflowRow(tx, workflowId) {
  if (!workflowId) return null;
  return tx.queryGet(
    `SELECT workflow_id, student_user_id, teacher_user_id, student_document_id,
            teacher_document_id, status, version, created_at, updated_at
     FROM shared_workflows
     WHERE workflow_id = ?
     LIMIT 1`,
    [workflowId]
  );
}

function upsertSharedWorkflowRow(tx, {
  workflowId,
  studentUserId,
  teacherUserId,
  studentDocumentId,
  teacherDocumentId,
  status,
  version,
  createdAt,
  updatedAt
}) {
  tx.execute(
    `INSERT INTO shared_workflows (
       workflow_id, student_user_id, teacher_user_id, student_document_id,
       teacher_document_id, status, version, created_at, updated_at
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(workflow_id) DO UPDATE SET
       student_document_id = excluded.student_document_id,
       teacher_document_id = excluded.teacher_document_id,
       status = excluded.status,
       version = excluded.version,
       updated_at = excluded.updated_at`,
    [
      workflowId,
      studentUserId,
      teacherUserId,
      studentDocumentId,
      teacherDocumentId,
      status,
      Math.max(1, Math.trunc(version || 1)),
      Math.trunc(createdAt || updatedAt || Date.now()),
      Math.trunc(updatedAt || Date.now())
    ]
  );
}

function findLegacyVerifiedWorkflow(tx, workflowId, actorId, actorDoc, partnerId) {
  if (!workflowId || !actorId || !partnerId || actorId === partnerId) {
    return null;
  }
  const partnerWorkspace = readUserWorkspaceTx(tx, partnerId);
  const partnerDocuments = normalizeWorkspaceDocumentList(partnerWorkspace?.documents);
  const partnerDoc = partnerDocuments.find((entry) => entry.workflow?.id === workflowId);
  if (!partnerDoc?.workflow || !actorDoc?.workflow) {
    return null;
  }
  const actorWf = normalizeDocumentWorkflow(actorDoc.workflow);
  const partnerWf = normalizeDocumentWorkflow(partnerDoc.workflow);
  if (!actorWf || !partnerWf) {
    return null;
  }
  const actorIsStudent = actorWf.role === 'student' && partnerWf.role === 'teacher' && actorWf.ownerUserId === actorId && partnerWf.ownerUserId === actorId;
  const actorIsTeacher = actorWf.role === 'teacher' && partnerWf.role === 'student' && actorWf.ownerUserId === partnerId && partnerWf.ownerUserId === partnerId;
  if (!actorIsStudent && !actorIsTeacher) {
    return null;
  }
  const studentUserId = actorIsStudent ? actorId : partnerId;
  const teacherUserId = actorIsStudent ? partnerId : actorId;
  const studentDocumentId = actorIsStudent ? actorDoc.id : partnerDoc.id;
  const teacherDocumentId = actorIsStudent ? partnerDoc.id : actorDoc.id;
  const version = Math.max(actorWf.version || 1, partnerWf.version || 1);
  const status = normalizeWorkflowStatus(actorWf.status || partnerWf.status, 'submitted');
  const now = Date.now();
  upsertSharedWorkflowRow(tx, {
    workflowId,
    studentUserId,
    teacherUserId,
    studentDocumentId,
    teacherDocumentId,
    status,
    version,
    createdAt: Math.min(actorDoc.createdAt || now, partnerDoc.createdAt || now),
    updatedAt: now
  });
  return readSharedWorkflowRow(tx, workflowId);
}

async function shareDocumentWithGoogleUser(dbPath, {
  sender,
  recipient,
  sourceDocumentId,
  document
}) {
  const now = Date.now();
  const normalizedDocument = normalizeWorkspaceDocumentList([
    { ...document, id: sourceDocumentId }
  ])[0];
  if (!normalizedDocument) {
    throw createHttpError(400, 'Invalid document payload');
  }

  return transaction(dbPath, (tx) => {
    const senderWorkspace = readUserWorkspaceTx(tx, sender.id);
    const senderDocuments = normalizeWorkspaceDocumentList(senderWorkspace?.documents);
    const senderIndex = senderDocuments.findIndex((entry) => entry.id === sourceDocumentId);
    const senderExistingDoc = senderIndex >= 0 ? senderDocuments[senderIndex] : null;
    const senderExistingWorkflow = senderExistingDoc
      ? normalizeDocumentWorkflow(senderExistingDoc.workflow)
      : null;

    const incomingWorkflow = normalizeDocumentWorkflow(normalizedDocument.workflow);
    const requestedWorkflowId = senderExistingWorkflow?.id || incomingWorkflow?.id || '';
    let authoritativeWorkflow = requestedWorkflowId ? readSharedWorkflowRow(tx, requestedWorkflowId) : null;
    if (!authoritativeWorkflow && requestedWorkflowId && senderExistingDoc) {
      authoritativeWorkflow = findLegacyVerifiedWorkflow(
        tx,
        requestedWorkflowId,
        sender.id,
        senderExistingDoc,
        recipient.id
      );
    }

    const isWorkflowUpdate = Boolean(authoritativeWorkflow);
    if (incomingWorkflow?.id && !authoritativeWorkflow && senderExistingWorkflow?.id !== incomingWorkflow.id) {
      throw createHttpError(403, 'Invalid or unauthorized workflow');
    }

    if (isWorkflowUpdate) {
      if (authoritativeWorkflow.student_user_id !== sender.id) {
        throw createHttpError(403, 'Only students can update an active submission');
      }
      if (authoritativeWorkflow.teacher_user_id !== recipient.id) {
        throw createHttpError(403, 'Workflow recipient does not match this submission');
      }
      if (authoritativeWorkflow.status !== 'submitted') {
        throw createHttpError(409, 'This review changed. Refresh before updating the submission.');
      }
      if (incomingWorkflow && !isSameWorkflowSnapshot(senderExistingWorkflow, incomingWorkflow)) {
        throw createHttpError(409, 'This review changed. Refresh before updating the submission.');
      }
    }

    const recipientWorkspace = readUserWorkspaceTx(tx, recipient.id);
    const recipientDocuments = normalizeWorkspaceDocumentList(recipientWorkspace?.documents);
    const workflowId = authoritativeWorkflow?.workflow_id
      || createWorkflowId(sender.id, recipient.id, sourceDocumentId);
    const recipientIndex = recipientDocuments.findIndex((entry) => entry.workflow?.id === workflowId);
    const recipientExistingWorkflow = recipientIndex >= 0
      ? normalizeDocumentWorkflow(recipientDocuments[recipientIndex]?.workflow)
      : null;

    if (isWorkflowUpdate) {
      const compareSnapshot = incomingWorkflow || senderExistingWorkflow;
      if (compareSnapshot && !isSameWorkflowSnapshot(recipientExistingWorkflow, compareSnapshot)) {
        throw createHttpError(409, 'This review changed. Refresh before updating the submission.');
      }
      if (hasPendingWorkflowEdits(recipientDocuments[recipientIndex], recipientExistingWorkflow)) {
        throw createHttpError(409, 'The reviewer has unsent edits. Ask them to return the review before updating the submission.');
      }
    }

    // Never evict recipient's existing documents when adding a new shared copy.
    if (recipientIndex === -1 && recipientDocuments.length >= MAX_WORKSPACE_DOCUMENTS) {
      throw createHttpError(409, 'Recipient workspace has reached its document limit.');
    }

    const ownerUserId = sender.id;
    const ownerEmail = normalizeEmail(sender.email).slice(0, 320);
    const ownerName = (typeof sender.name === 'string' ? sender.name : '').slice(0, 160);
    const senderRole = 'student';
    const recipientRole = 'teacher';
    const nextStatus = 'submitted';
    const nextVersion = authoritativeWorkflow
      ? Math.max(1, Math.trunc(authoritativeWorkflow.version) + 1)
      : 1;
    const baseEvents = senderExistingWorkflow?.events || [];
    const workflowEvent = createWorkflowEvent({
      action: isWorkflowUpdate ? 'share_update' : 'share_start',
      status: nextStatus,
      actor: sender,
      actorRole: senderRole,
      createdAt: now
    });
    const workflowEvents = appendWorkflowEvent(baseEvents, workflowEvent);

    const senderWorkflow = normalizeDocumentWorkflow({
      id: workflowId,
      role: senderRole,
      status: nextStatus,
      ownerUserId,
      ownerEmail,
      ownerName,
      partnerUserId: recipient.id,
      partnerEmail: normalizeEmail(recipient.email).slice(0, 320),
      partnerName: typeof recipient.name === 'string' ? recipient.name.slice(0, 160) : '',
      lastTransitionAt: now,
      lastActorUserId: sender.id,
      lastActorEmail: ownerEmail,
      lastActorName: ownerName,
      lastActorRole: senderRole,
      version: nextVersion,
      events: workflowEvents
    });

    const recipientWorkflow = normalizeDocumentWorkflow({
      ...senderWorkflow,
      role: recipientRole,
      partnerUserId: sender.id,
      partnerEmail: ownerEmail,
      partnerName: ownerName
    });

    const senderCreatedAt = senderIndex >= 0 && Number.isFinite(senderDocuments[senderIndex]?.createdAt)
      ? Math.trunc(senderDocuments[senderIndex].createdAt)
      : now;
    const senderDocument = {
      ...normalizedDocument,
      id: sourceDocumentId,
      workflow: senderWorkflow,
      sharedSourceId: sourceDocumentId,
      sharedAt: now,
      createdAt: senderCreatedAt,
      updatedAt: now,
      correctionsBaseText: normalizedDocument.text
    };
    if (senderIndex === -1) {
      senderDocuments.unshift(senderDocument);
    } else {
      senderDocuments.splice(senderIndex, 1, senderDocument);
    }

    const senderActiveDocumentId = typeof senderWorkspace?.activeDocumentId === 'string'
      ? senderWorkspace.activeDocumentId
      : '';
    writeUserWorkspaceTx(tx, sender.id, {
      documents: senderDocuments,
      activeDocumentId: senderActiveDocumentId && senderDocuments.some((entry) => entry.id === senderActiveDocumentId)
        ? senderActiveDocumentId
        : sourceDocumentId,
      updatedAt: now
    }, { trustWorkflow: true });

    const sharedDocumentId = recipientIndex >= 0
      ? recipientDocuments[recipientIndex].id
      : (authoritativeWorkflow?.teacher_document_id || createWorkflowParticipantDocumentId(workflowId, recipient.id));
    const recipientCreatedAt = recipientIndex >= 0 && Number.isFinite(recipientDocuments[recipientIndex]?.createdAt)
      ? Math.trunc(recipientDocuments[recipientIndex].createdAt)
      : now;
    const senderDocumentForRecipient = hydrateDocumentImageSourcesTx(tx, sender.id, senderDocument);
    const sharedDocument = {
      ...senderDocumentForRecipient,
      id: sharedDocumentId,
      workflow: recipientWorkflow,
      sharedByUserId: sender.id,
      sharedByEmail: ownerEmail,
      sharedByName: ownerName,
      sharedSourceId: sourceDocumentId,
      sharedAt: now,
      createdAt: recipientCreatedAt,
      updatedAt: now,
      correctionsBaseText: senderDocumentForRecipient.text
    };

    if (recipientIndex === -1) {
      recipientDocuments.unshift(sharedDocument);
    } else {
      recipientDocuments.splice(recipientIndex, 1, sharedDocument);
    }

    const recipientActiveDocumentId = typeof recipientWorkspace?.activeDocumentId === 'string'
      ? recipientWorkspace.activeDocumentId
      : '';
    writeUserWorkspaceTx(tx, recipient.id, {
      documents: recipientDocuments,
      activeDocumentId: recipientActiveDocumentId && recipientDocuments.some((entry) => entry.id === recipientActiveDocumentId)
        ? recipientActiveDocumentId
        : (recipientDocuments[0]?.id || ''),
      updatedAt: now
    }, { trustWorkflow: true });

    upsertSharedWorkflowRow(tx, {
      workflowId,
      studentUserId: sender.id,
      teacherUserId: recipient.id,
      studentDocumentId: sourceDocumentId,
      teacherDocumentId: sharedDocumentId,
      status: nextStatus,
      version: nextVersion,
      createdAt: authoritativeWorkflow?.created_at || now,
      updatedAt: now
    });

    return {
      sharedDocumentId,
      workflowId,
      status: nextStatus,
      senderDocument,
      updatedAt: now
    };
  });
}

async function transitionSharedWorkflow(dbPath, {
  actor,
  action,
  sourceDocumentId,
  document
}) {
  const now = Date.now();
  const normalizedAction = normalizeWorkflowAction(action);
  if (!normalizedAction) {
    throw createHttpError(400, 'Invalid workflow action');
  }
  const actorInputDocument = normalizeWorkspaceDocumentList([
    { ...document, id: sourceDocumentId }
  ])[0];
  if (!actorInputDocument) {
    throw createHttpError(400, 'Invalid document payload');
  }

  return transaction(dbPath, (tx) => {
    const actorWorkspace = readUserWorkspaceTx(tx, actor.id);
    const actorDocuments = normalizeWorkspaceDocumentList(actorWorkspace?.documents);
    const actorIndex = actorDocuments.findIndex((entry) => entry.id === sourceDocumentId);
    const existingActorDocument = actorIndex >= 0 ? actorDocuments[actorIndex] : null;
    if (!existingActorDocument) {
      throw createHttpError(404, 'Document not found');
    }

    const storedWorkflow = normalizeDocumentWorkflow(existingActorDocument.workflow);
    const workflowId = storedWorkflow?.id || '';
    if (!workflowId) {
      throw createHttpError(400, 'This document is not in a shared workflow');
    }

    let authoritativeWorkflow = readSharedWorkflowRow(tx, workflowId);
    if (!authoritativeWorkflow && storedWorkflow?.partnerUserId) {
      authoritativeWorkflow = findLegacyVerifiedWorkflow(
        tx,
        workflowId,
        actor.id,
        existingActorDocument,
        storedWorkflow.partnerUserId
      );
    }
    if (!authoritativeWorkflow) {
      throw createHttpError(403, 'You are not authorized for this workflow');
    }

    const actorIsStudent = authoritativeWorkflow.student_user_id === actor.id;
    const actorIsTeacher = authoritativeWorkflow.teacher_user_id === actor.id;
    if (!actorIsStudent && !actorIsTeacher) {
      throw createHttpError(403, 'You are not part of this workflow');
    }

    const actorRole = actorIsStudent ? 'student' : 'teacher';
    if (actorRole === 'student' && !STUDENT_WORKFLOW_ACTIONS.has(normalizedAction)) {
      throw createHttpError(403, 'Only submit/finalize actions are allowed for students');
    }
    if (actorRole === 'teacher' && !TEACHER_WORKFLOW_ACTIONS.has(normalizedAction)) {
      throw createHttpError(403, 'Only teacher return action is allowed');
    }

    const clientWorkflow = normalizeDocumentWorkflow(actorInputDocument.workflow);
    if (
      clientWorkflow?.version
      && Math.trunc(clientWorkflow.version) !== Math.trunc(authoritativeWorkflow.version)
    ) {
      throw createHttpError(409, 'This review changed. Refresh before continuing.');
    }

    const partnerUserId = actorIsStudent
      ? authoritativeWorkflow.teacher_user_id
      : authoritativeWorkflow.student_user_id;
    const partnerRow = tx.queryGet(
      'SELECT id, email, name, picture FROM users WHERE id = ? LIMIT 1',
      [partnerUserId]
    );
    if (!partnerRow) {
      throw createHttpError(404, 'Workflow partner not found');
    }
    const partner = {
      id: typeof partnerRow.id === 'string' ? partnerRow.id : '',
      email: typeof partnerRow.email === 'string' ? partnerRow.email : '',
      name: typeof partnerRow.name === 'string' ? partnerRow.name : '',
      picture: typeof partnerRow.picture === 'string' ? partnerRow.picture : ''
    };

    const partnerWorkspace = readUserWorkspaceTx(tx, partner.id);
    const partnerDocuments = normalizeWorkspaceDocumentList(partnerWorkspace?.documents);
    const expectedPartnerDocId = actorIsStudent
      ? authoritativeWorkflow.teacher_document_id
      : authoritativeWorkflow.student_document_id;
    const partnerIndex = partnerDocuments.findIndex(
      (entry) => entry.workflow?.id === workflowId || entry.id === expectedPartnerDocId
    );
    if (partnerIndex === -1 && partnerDocuments.length >= MAX_WORKSPACE_DOCUMENTS) {
      throw createHttpError(409, 'Partner workspace has reached its document limit.');
    }

    const ownerUserId = authoritativeWorkflow.student_user_id;
    const ownerEmail = actorIsStudent
      ? normalizeEmail(actor.email).slice(0, 320)
      : normalizeEmail(partner.email).slice(0, 320);
    const ownerName = actorIsStudent
      ? (typeof actor.name === 'string' ? actor.name.slice(0, 160) : '')
      : (typeof partner.name === 'string' ? partner.name.slice(0, 160) : '');
    const nextStatus = resolveWorkflowStatusForAction(normalizedAction);
    const nextVersion = Math.max(1, Math.trunc(authoritativeWorkflow.version) + 1);
    const workflowEvent = createWorkflowEvent({
      action: normalizedAction,
      status: nextStatus,
      actor,
      actorRole,
      createdAt: now
    });
    const workflowEvents = appendWorkflowEvent(storedWorkflow?.events, workflowEvent);

    const actorWorkflow = normalizeDocumentWorkflow({
      id: workflowId,
      role: actorRole,
      status: nextStatus,
      ownerUserId,
      ownerEmail,
      ownerName,
      partnerUserId: partner.id,
      partnerEmail: normalizeEmail(partner.email).slice(0, 320),
      partnerName: typeof partner.name === 'string' ? partner.name.slice(0, 160) : '',
      lastTransitionAt: now,
      lastActorUserId: actor.id,
      lastActorEmail: normalizeEmail(actor.email).slice(0, 320),
      lastActorName: typeof actor.name === 'string' ? actor.name.slice(0, 160) : '',
      lastActorRole: actorRole,
      version: nextVersion,
      events: workflowEvents
    });

    const partnerRole = actorRole === 'student' ? 'teacher' : 'student';
    const partnerWorkflow = normalizeDocumentWorkflow({
      ...actorWorkflow,
      role: partnerRole,
      partnerUserId: actor.id,
      partnerEmail: normalizeEmail(actor.email).slice(0, 320),
      partnerName: typeof actor.name === 'string' ? actor.name.slice(0, 160) : ''
    });

    const actorDocument = {
      ...existingActorDocument,
      ...actorInputDocument,
      id: sourceDocumentId,
      workflow: actorWorkflow,
      sharedByUserId: actorRole === 'teacher' ? actor.id : (existingActorDocument.sharedByUserId || ''),
      sharedByEmail: actorRole === 'teacher'
        ? normalizeEmail(actor.email).slice(0, 320)
        : (existingActorDocument.sharedByEmail || ''),
      sharedByName: actorRole === 'teacher'
        ? (typeof actor.name === 'string' ? actor.name.slice(0, 160) : '')
        : (existingActorDocument.sharedByName || ''),
      sharedSourceId: sourceDocumentId,
      sharedAt: now,
      createdAt: Number.isFinite(existingActorDocument?.createdAt)
        ? Math.trunc(existingActorDocument.createdAt)
        : now,
      updatedAt: now
    };
    if (actorRole === 'student') {
      actorDocument.correctionsBaseText = actorDocument.text;
    }

    actorDocuments.splice(actorIndex, 1, actorDocument);
    const actorActiveDocumentId = typeof actorWorkspace?.activeDocumentId === 'string'
      ? actorWorkspace.activeDocumentId
      : '';
    writeUserWorkspaceTx(tx, actor.id, {
      documents: actorDocuments,
      activeDocumentId: actorActiveDocumentId && actorDocuments.some((entry) => entry.id === actorActiveDocumentId)
        ? actorActiveDocumentId
        : sourceDocumentId,
      updatedAt: now
    }, { trustWorkflow: true });

    const partnerDocumentId = partnerIndex >= 0
      ? partnerDocuments[partnerIndex].id
      : (expectedPartnerDocId || createWorkflowParticipantDocumentId(workflowId, partner.id));
    const partnerCreatedAt = partnerIndex >= 0 && Number.isFinite(partnerDocuments[partnerIndex]?.createdAt)
      ? Math.trunc(partnerDocuments[partnerIndex].createdAt)
      : now;
    const actorDocumentForPartner = hydrateDocumentImageSourcesTx(tx, actor.id, actorDocument);
    const partnerDocument = {
      ...actorDocumentForPartner,
      id: partnerDocumentId,
      workflow: partnerWorkflow,
      sharedByUserId: actor.id,
      sharedByEmail: normalizeEmail(actor.email).slice(0, 320),
      sharedByName: typeof actor.name === 'string' ? actor.name.slice(0, 160) : '',
      sharedSourceId: sourceDocumentId,
      sharedAt: now,
      createdAt: partnerCreatedAt,
      updatedAt: now
    };
    if (actorRole === 'student') {
      partnerDocument.correctionsBaseText = partnerDocument.text;
    }

    if (partnerIndex === -1) {
      partnerDocuments.unshift(partnerDocument);
    } else {
      partnerDocuments.splice(partnerIndex, 1, partnerDocument);
    }

    const partnerActiveDocumentId = typeof partnerWorkspace?.activeDocumentId === 'string'
      ? partnerWorkspace.activeDocumentId
      : '';
    writeUserWorkspaceTx(tx, partner.id, {
      documents: partnerDocuments,
      activeDocumentId: partnerActiveDocumentId && partnerDocuments.some((entry) => entry.id === partnerActiveDocumentId)
        ? partnerActiveDocumentId
        : (partnerDocuments[0]?.id || ''),
      updatedAt: now
    }, { trustWorkflow: true });

    upsertSharedWorkflowRow(tx, {
      workflowId,
      studentUserId: authoritativeWorkflow.student_user_id,
      teacherUserId: authoritativeWorkflow.teacher_user_id,
      studentDocumentId: actorIsStudent ? sourceDocumentId : partnerDocumentId,
      teacherDocumentId: actorIsStudent ? partnerDocumentId : sourceDocumentId,
      status: nextStatus,
      version: nextVersion,
      createdAt: authoritativeWorkflow.created_at,
      updatedAt: now
    });

    return {
      status: nextStatus,
      updatedAt: now,
      actorDocument
    };
  });
}

function parseSqliteJson(stdout) {
  if (!stdout || !stdout.trim()) {
    return [];
  }
  try {
    const parsed = JSON.parse(stdout);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    return [];
  }
}

function readUserWorkspaceTx(tx, userId) {
  const row = tx.queryGet(
    'SELECT payload, updated_at FROM user_workspaces WHERE user_id = ? LIMIT 1',
    [userId]
  );
  if (!row || typeof row.payload !== 'string') {
    return null;
  }
  let parsed = null;
  try {
    parsed = JSON.parse(row.payload);
  } catch (error) {
    parsed = null;
  }
  const normalized = normalizeWorkspacePayload(parsed);
  if (!normalized) {
    return null;
  }
  const rowUpdatedAt = Number(row.updated_at);
  if (Number.isFinite(rowUpdatedAt)) {
    normalized.updatedAt = Math.trunc(rowUpdatedAt);
  }
  return normalized;
}

async function readUserWorkspace(dbPath, userId) {
  return readUserWorkspaceTx({ queryGet: (sql, params) => queryGet(dbPath, sql, params) }, userId);
}

function createWorkspaceImageUrl(documentId, imageId) {
  return `${WORKSPACE_IMAGE_PATH_PREFIX}${encodeURIComponent(documentId)}/${encodeURIComponent(imageId)}`;
}

function isAllowedWorkspaceDataImageSource(src) {
  if (typeof src !== 'string') {
    return false;
  }
  const match = src.trim().match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,/i);
  if (!match) {
    return false;
  }
  return ALLOWED_WORKSPACE_IMAGE_MIME_TYPES.has(match[1].toLowerCase());
}

function parseWorkspaceImagePathname(pathname) {
  if (typeof pathname !== 'string' || !pathname.startsWith(WORKSPACE_IMAGE_PATH_PREFIX)) {
    return null;
  }
  if (pathname.includes('?') || pathname.includes('#') || pathname.includes('\0')) {
    return null;
  }
  const rawParts = pathname.slice(WORKSPACE_IMAGE_PATH_PREFIX.length).split('/');
  if (rawParts.length !== 2) {
    return null;
  }
  const parts = rawParts.map((part) => {
    try {
      return decodeURIComponent(part);
    } catch (error) {
      return '';
    }
  });
  const documentId = (parts[0] || '').trim();
  const imageId = (parts[1] || '').trim();
  if (
    !documentId
    || !imageId
    || documentId === '.'
    || documentId === '..'
    || imageId === '.'
    || imageId === '..'
    || documentId.includes('/')
    || documentId.includes('\\')
    || documentId.includes('\0')
    || imageId.includes('/')
    || imageId.includes('\\')
    || imageId.includes('\0')
  ) {
    return null;
  }
  return { documentId, imageId };
}

function parseDataImageSource(src) {
  const source = typeof src === 'string' ? src.trim() : '';
  const match = source.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/is);
  if (!match) {
    return null;
  }
  const mimeType = match[1].toLowerCase();
  if (!ALLOWED_WORKSPACE_IMAGE_MIME_TYPES.has(mimeType)) {
    return null;
  }
  try {
    return {
      mimeType,
      bytes: Buffer.from(match[2], 'base64')
    };
  } catch (error) {
    return null;
  }
}

function readWorkspaceImageSourceTx(tx, userId, documentId, imageId) {
  return tx.queryGet(
    `SELECT name, src, width, height, added_at
     FROM user_workspace_images
     WHERE user_id = ? AND document_id = ? AND image_id = ?
     LIMIT 1`,
    [userId, documentId, imageId]
  );
}

async function readWorkspaceImageSource(dbPath, userId, documentId, imageId) {
  return readWorkspaceImageSourceTx(
    { queryGet: (sql, params) => queryGet(dbPath, sql, params) },
    userId,
    documentId,
    imageId
  );
}

function upsertWorkspaceImageTx(tx, userId, documentId, image) {
  const now = Date.now();
  const width = Number.isFinite(image.width) ? Math.max(1, Math.trunc(image.width)) : null;
  const height = Number.isFinite(image.height) ? Math.max(1, Math.trunc(image.height)) : null;
  const addedAt = Number.isFinite(image.addedAt) ? Math.trunc(image.addedAt) : now;
  tx.execute(
    `INSERT INTO user_workspace_images (
       user_id, document_id, image_id, name, src, width, height, added_at, updated_at
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, document_id, image_id) DO UPDATE SET
       name = excluded.name,
       src = excluded.src,
       width = excluded.width,
       height = excluded.height,
       added_at = excluded.added_at,
       updated_at = excluded.updated_at`,
    [userId, documentId, image.id, image.name || '', image.src, width, height, addedAt, now]
  );
}

function pruneWorkspaceDocumentImagesTx(tx, userId, documentId, imageIds) {
  const ids = Array.isArray(imageIds) ? imageIds.filter(Boolean) : [];
  if (!ids.length) {
    tx.execute(
      'DELETE FROM user_workspace_images WHERE user_id = ? AND document_id = ?',
      [userId, documentId]
    );
    return;
  }
  const placeholders = ids.map(() => '?').join(', ');
  tx.execute(
    `DELETE FROM user_workspace_images
     WHERE user_id = ? AND document_id = ? AND image_id NOT IN (${placeholders})`,
    [userId, documentId, ...ids]
  );
}

function pruneOrphanedWorkspaceImagesTx(tx, userId, activeDocumentIds) {
  const ids = Array.isArray(activeDocumentIds) ? activeDocumentIds.filter(Boolean) : [];
  if (!ids.length) {
    tx.execute('DELETE FROM user_workspace_images WHERE user_id = ?', [userId]);
    return;
  }
  const placeholders = ids.map(() => '?').join(', ');
  tx.execute(
    `DELETE FROM user_workspace_images
     WHERE user_id = ? AND document_id NOT IN (${placeholders})`,
    [userId, ...ids]
  );
}

function persistWorkspaceImagesTx(tx, userId, workspace) {
  const documents = [];
  for (const document of workspace.documents || []) {
    const images = [];
    for (const image of document.images || []) {
      if (!image?.id || !image?.src) {
        continue;
      }
      if (image.src.startsWith('data:image/')) {
        upsertWorkspaceImageTx(tx, userId, document.id, image);
        images.push({
          ...image,
          src: createWorkspaceImageUrl(document.id, image.id)
        });
      } else if (image.src.startsWith(WORKSPACE_IMAGE_PATH_PREFIX)) {
        images.push(image);
      }
    }
    pruneWorkspaceDocumentImagesTx(
      tx,
      userId,
      document.id,
      images.map((image) => image.id)
    );
    documents.push({
      ...document,
      images
    });
  }
  pruneOrphanedWorkspaceImagesTx(tx, userId, documents.map((document) => document.id));
  return {
    ...workspace,
    documents
  };
}

function hydrateDocumentImageSourcesTx(tx, userId, document) {
  if (!document || !Array.isArray(document.images) || !document.images.length) {
    return document;
  }
  const images = [];
  for (const image of document.images) {
    const parsed = parseWorkspaceImagePathname(image?.src || '');
    if (!parsed) {
      images.push(image);
      continue;
    }
    const row = readWorkspaceImageSourceTx(tx, userId, parsed.documentId, parsed.imageId);
    if (!row?.src) {
      images.push(image);
      continue;
    }
    images.push({
      ...image,
      src: row.src
    });
  }
  return {
    ...document,
    images
  };
}

function createTutorAudioUrl(sessionId, clipId) {
  return `${TUTOR_AUDIO_PATH_PREFIX}${encodeURIComponent(sessionId)}/${encodeURIComponent(clipId)}`;
}

function parseTutorAudioPathname(pathname) {
  if (typeof pathname !== 'string' || !pathname.startsWith(TUTOR_AUDIO_PATH_PREFIX)) {
    return null;
  }
  if (pathname.includes('?') || pathname.includes('#') || pathname.includes('\0')) {
    return null;
  }
  const rawParts = pathname.slice(TUTOR_AUDIO_PATH_PREFIX.length).split('/');
  if (rawParts.length !== 2) {
    return null;
  }
  const parts = rawParts.map((part) => {
    try {
      return decodeURIComponent(part);
    } catch (error) {
      return '';
    }
  });
  const sessionId = (parts[0] || '').trim();
  const clipId = (parts[1] || '').trim();
  if (
    !sessionId
    || !clipId
    || sessionId === '.'
    || sessionId === '..'
    || clipId === '.'
    || clipId === '..'
    || sessionId.includes('/')
    || sessionId.includes('\\')
    || sessionId.includes('\0')
    || clipId.includes('/')
    || clipId.includes('\\')
    || clipId.includes('\0')
  ) {
    return null;
  }
  return { sessionId, clipId };
}

function parseDataAudioSource(src) {
  const source = typeof src === 'string' ? src.trim() : '';
  const match = source.match(/^data:(audio\/[a-zA-Z0-9.+-]+)(?:;\s*codecs=[a-zA-Z0-9_.-]+)?;base64,(.+)$/is);
  if (!match) {
    return null;
  }
  const baseMime = match[1].toLowerCase();
  if (!ALLOWED_AUDIO_MIME_TYPES.has(baseMime)) {
    return null;
  }
  try {
    return {
      mimeType: baseMime,
      bytes: Buffer.from(match[2], 'base64')
    };
  } catch (error) {
    return null;
  }
}

async function readTutorAudioSource(dbPath, userId, sessionId, clipId) {
  return queryGet(
    dbPath,
    `SELECT speaker, mime_type, src, duration_ms, byte_length, created_at
     FROM user_tutor_audio
     WHERE user_id = ? AND session_id = ? AND clip_id = ?
     LIMIT 1`,
    [userId, sessionId, clipId]
  );
}

function readTutorAudioMetadataTx(tx, userId) {
  return tx.queryAll(
    `SELECT session_id, clip_id, turn_id, speaker, mime_type, duration_ms, byte_length, created_at
     FROM user_tutor_audio
     WHERE user_id = ?
     ORDER BY created_at DESC`,
    [userId]
  ).map((row) => ({
    id: typeof row?.clip_id === 'string' ? row.clip_id : '',
    sessionId: typeof row?.session_id === 'string' ? row.session_id : '',
    turnId: typeof row?.turn_id === 'string' ? row.turn_id : '',
    speaker: typeof row?.speaker === 'string' ? row.speaker : '',
    mimeType: typeof row?.mime_type === 'string' ? row.mime_type : 'audio/webm',
    durationMs: Number.isFinite(Number(row?.duration_ms)) ? Math.trunc(Number(row.duration_ms)) : 0,
    byteLength: Number.isFinite(Number(row?.byte_length)) ? Math.trunc(Number(row.byte_length)) : 0,
    src: createTutorAudioUrl(
      typeof row?.session_id === 'string' ? row.session_id : '',
      typeof row?.clip_id === 'string' ? row.clip_id : ''
    ),
    createdAt: Number.isFinite(Number(row?.created_at)) ? Math.trunc(Number(row.created_at)) : Date.now()
  }));
}

function upsertTutorAudioTx(tx, userId, clip) {
  const parsed = parseDataAudioSource(clip.src);
  if (!parsed) {
    return false;
  }
  const now = Date.now();
  const byteLength = parsed.bytes.length || clip.byteLength || 0;
  tx.execute(
    `INSERT INTO user_tutor_audio (
       user_id, session_id, clip_id, turn_id, speaker, mime_type, src,
       duration_ms, byte_length, created_at, updated_at
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id, session_id, clip_id) DO UPDATE SET
       turn_id = excluded.turn_id,
       speaker = excluded.speaker,
       mime_type = excluded.mime_type,
       src = excluded.src,
       duration_ms = excluded.duration_ms,
       byte_length = excluded.byte_length,
       created_at = excluded.created_at,
       updated_at = excluded.updated_at`,
    [
      userId,
      clip.sessionId,
      clip.id,
      clip.turnId,
      clip.speaker,
      parsed.mimeType || clip.mimeType || 'audio/webm',
      clip.src,
      Math.max(0, Math.trunc(clip.durationMs || 0)),
      Math.max(0, Math.trunc(byteLength)),
      Math.max(0, Math.trunc(clip.createdAt || now)),
      now
    ]
  );
  return true;
}

function pruneTutorAudioTx(tx, userId, clips) {
  const normalized = normalizeTutorAudioClips(clips);
  if (!normalized.length) {
    tx.execute('DELETE FROM user_tutor_audio WHERE user_id = ?', [userId]);
    return;
  }
  const clauses = normalized.map(() => '(session_id = ? AND clip_id = ?)');
  const params = [userId];
  normalized.forEach((clip) => {
    params.push(clip.sessionId, clip.id);
  });
  tx.execute(
    `DELETE FROM user_tutor_audio WHERE user_id = ? AND NOT (${clauses.join(' OR ')})`,
    params
  );
}

function normalizeTutorStatePayload(body) {
  if (!body || typeof body !== 'object') {
    return null;
  }
  const sessions = normalizeTutorSessions(body.sessions);
  const profile = normalizeTutorProfile(body.profile);
  const audioClips = normalizeTutorAudioClips(body.audioClips);
  const pruned = pruneTutorStorage(sessions, audioClips, {
    maxAudioBytes: TUTOR_AUDIO_MAX_BYTES
  });
  return {
    sessions: pruned.sessions,
    profile,
    audioClips: pruned.audioClips
  };
}

async function readUserTutorState(dbPath, userId) {
  const row = queryGet(
    dbPath,
    'SELECT payload, profile, updated_at FROM user_tutor_sessions WHERE user_id = ? LIMIT 1',
    [userId]
  );
  let sessions = [];
  let profile = normalizeTutorProfile({});
  let updatedAt = Date.now();
  if (row) {
    try {
      sessions = normalizeTutorSessions(JSON.parse(row.payload || '[]'));
    } catch (error) {
      sessions = [];
    }
    try {
      profile = normalizeTutorProfile(JSON.parse(row.profile || '{}'));
    } catch (error) {
      profile = normalizeTutorProfile({});
    }
    const rowUpdatedAt = Number(row.updated_at);
    if (Number.isFinite(rowUpdatedAt)) {
      updatedAt = Math.trunc(rowUpdatedAt);
    }
  }
  const audioClips = normalizeTutorAudioClips(
    readTutorAudioMetadataTx({ queryAll: (sql, params) => queryAll(dbPath, sql, params) }, userId)
  );
  const pruned = pruneTutorStorage(sessions, audioClips, {
    maxAudioBytes: TUTOR_AUDIO_MAX_BYTES
  });
  return {
    sessions: pruned.sessions,
    profile,
    audioClips: pruned.audioClips,
    updatedAt
  };
}

async function writeUserTutorState(dbPath, userId, payload) {
  const normalized = normalizeTutorStatePayload(payload);
  if (!normalized) {
    throw new Error('Invalid tutor payload');
  }
  const now = Date.now();
  return transaction(dbPath, (tx) => {
    const existingAudio = readTutorAudioMetadataTx(tx, userId);
    const existingByKey = new Map(existingAudio.map((clip) => [`${clip.sessionId}:${clip.id}`, clip]));
    const mergedAudio = normalized.audioClips.map((clip) => {
      if (clip.src.startsWith(TUTOR_AUDIO_PATH_PREFIX)) {
        return {
          ...(existingByKey.get(`${clip.sessionId}:${clip.id}`) || clip),
          ...clip
        };
      }
      return clip;
    });
    const pruned = pruneTutorStorage(normalized.sessions, mergedAudio, {
      maxAudioBytes: TUTOR_AUDIO_MAX_BYTES
    });

    for (const clip of pruned.audioClips) {
      if (clip.src.startsWith('data:audio/')) {
        upsertTutorAudioTx(tx, userId, clip);
      }
    }
    pruneTutorAudioTx(tx, userId, pruned.audioClips);

    tx.execute(
      `INSERT INTO user_tutor_sessions (user_id, payload, profile, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         payload = excluded.payload,
         profile = excluded.profile,
         updated_at = excluded.updated_at`,
      [userId, JSON.stringify(pruned.sessions), JSON.stringify(normalized.profile), now, now]
    );
    return {
      sessions: pruned.sessions,
      profile: normalized.profile,
      audioClips: pruned.audioClips.map((clip) => ({
        ...clip,
        src: createTutorAudioUrl(clip.sessionId, clip.id)
      })),
      updatedAt: now
    };
  });
}

async function deleteUserTutorState(dbPath, userId) {
  transaction(dbPath, (tx) => {
    tx.execute('DELETE FROM user_tutor_audio WHERE user_id = ?', [userId]);
    tx.execute('DELETE FROM user_tutor_sessions WHERE user_id = ?', [userId]);
  });
  return { updatedAt: Date.now() };
}

function sanitizeClientWorkflows(existingDocuments, incomingDocuments) {
  const existingById = new Map(
    normalizeWorkspaceDocumentList(existingDocuments).map((doc) => [doc.id, doc])
  );
  return incomingDocuments.map((doc) => {
    const existing = existingById.get(doc.id);
    return {
      ...doc,
      workflow: existing?.workflow ? normalizeDocumentWorkflow(existing.workflow) : null
    };
  });
}

function writeUserWorkspaceTx(tx, userId, workspace, { trustWorkflow = false } = {}) {
  const normalized = normalizeWorkspacePayload(workspace);
  if (!normalized) {
    throw new Error('Invalid workspace payload');
  }
  const now = Date.now();
  const updatedAt = Number.isFinite(normalized.updatedAt)
    ? Math.trunc(normalized.updatedAt)
    : now;
  const existingWorkspace = trustWorkflow ? null : readUserWorkspaceTx(tx, userId);
  const securedWorkspace = trustWorkflow
    ? normalized
    : {
        ...normalized,
        documents: sanitizeClientWorkflows(existingWorkspace?.documents, normalized.documents)
      };
  const storedWorkspace = persistWorkspaceImagesTx(tx, userId, securedWorkspace);
  const payload = JSON.stringify({
    ...storedWorkspace,
    updatedAt
  });
  tx.execute(
    `INSERT INTO user_workspaces (user_id, payload, created_at, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       payload = excluded.payload,
       updated_at = excluded.updated_at`,
    [userId, payload, now, updatedAt]
  );
  return { updatedAt };
}

async function writeUserWorkspace(dbPath, userId, workspace) {
  return transaction(dbPath, (tx) => writeUserWorkspaceTx(tx, userId, workspace, { trustWorkflow: false }));
}

async function writeUserDocument(dbPath, userId, document, activeDocumentId = '') {
  const normalizedDocument = normalizeWorkspaceDocumentList([document])[0];
  if (!normalizedDocument) {
    throw new Error('Invalid document payload');
  }
  const now = Date.now();
  return transaction(dbPath, (tx) => {
    const workspace = readUserWorkspaceTx(tx, userId);
    const documents = normalizeWorkspaceDocumentList(workspace?.documents);
    const index = documents.findIndex((entry) => entry.id === normalizedDocument.id);
    if (index === -1) {
      documents.unshift({ ...normalizedDocument, workflow: null });
    } else {
      const existing = documents[index];
      const createdAt = Number.isFinite(existing?.createdAt)
        ? Math.trunc(existing.createdAt)
        : normalizedDocument.createdAt;
      documents.splice(index, 1, {
        ...normalizedDocument,
        workflow: existing?.workflow ? normalizeDocumentWorkflow(existing.workflow) : null,
        createdAt
      });
    }
    const requestedActiveId = typeof activeDocumentId === 'string' ? activeDocumentId.trim() : '';
    const currentActiveId = typeof workspace?.activeDocumentId === 'string' ? workspace.activeDocumentId : '';
    const nextActiveDocumentId = requestedActiveId && documents.some((entry) => entry.id === requestedActiveId)
      ? requestedActiveId
      : (currentActiveId && documents.some((entry) => entry.id === currentActiveId)
        ? currentActiveId
        : normalizedDocument.id);
    return writeUserWorkspaceTx(tx, userId, {
      documents,
      activeDocumentId: nextActiveDocumentId,
      updatedAt: now
    }, { trustWorkflow: true });
  });
}

async function deleteUserDocument(dbPath, userId, documentId) {
  const normalizedDocumentId = typeof documentId === 'string' ? documentId.trim() : '';
  if (!normalizedDocumentId) {
    throw new Error('Missing document id');
  }
  const now = Date.now();
  return transaction(dbPath, (tx) => {
    const workspace = readUserWorkspaceTx(tx, userId);
    const documents = normalizeWorkspaceDocumentList(workspace?.documents)
      .filter((entry) => entry.id !== normalizedDocumentId);
    pruneWorkspaceDocumentImagesTx(tx, userId, normalizedDocumentId, []);
    const currentActiveId = typeof workspace?.activeDocumentId === 'string' ? workspace.activeDocumentId : '';
    const activeDocumentId = currentActiveId && documents.some((entry) => entry.id === currentActiveId)
      ? currentActiveId
      : (documents[0]?.id || '');
    return writeUserWorkspaceTx(tx, userId, {
      documents,
      activeDocumentId,
      updatedAt: now
    }, { trustWorkflow: true });
  });
}

function normalizeVocabList(items, { defaultAddedAt } = {}) {
  if (!Array.isArray(items)) {
    return [];
  }
  const fallbackAddedAt = Number.isFinite(defaultAddedAt) ? defaultAddedAt : Date.now();
  return items
    .map((item) => {
      if (!item || typeof item !== 'object') {
        return null;
      }
      const word = typeof item.word === 'string' ? item.word : '';
      const reading = typeof item.reading === 'string' ? item.reading : '';
      const meaning = typeof item.meaning === 'string' ? item.meaning : '';
      const addedAt = Number.isFinite(item.addedAt) ? Math.trunc(item.addedAt) : fallbackAddedAt;
      if (!word && !reading && !meaning) {
        return null;
      }
      return {
        word,
        reading,
        meaning,
        addedAt
      };
    })
    .filter(Boolean);
}

function normalizeVocabDeleteTargets(body) {
  const rawItems = Array.isArray(body?.items)
    ? body.items
    : [body?.entry ?? body];
  return rawItems
    .map((item) => {
      if (!item || typeof item !== 'object') {
        return null;
      }
      const word = typeof item.word === 'string' ? item.word : '';
      const reading = typeof item.reading === 'string' ? item.reading : '';
      const meaning = typeof item.meaning === 'string' ? item.meaning : '';
      const addedAt = Number.isFinite(item.addedAt) ? Math.trunc(item.addedAt) : null;
      if (!word && !reading) {
        return null;
      }
      return {
        word,
        reading,
        meaning,
        addedAt
      };
    })
    .filter(Boolean);
}

function isSameVocabEntry(entry, target) {
  if (!entry || !target) {
    return false;
  }
  if ((entry.word || '') !== target.word) {
    return false;
  }
  if ((entry.reading || '') !== target.reading) {
    return false;
  }
  if (Number.isFinite(target.addedAt)) {
    return Number.isFinite(entry.addedAt) && entry.addedAt === target.addedAt;
  }
  return true;
}

function readVocabStateTx(tx, userId = 'local') {
  const owner = String(userId || 'local');
  let row = tx.queryGet(
    'SELECT payload FROM user_vocab_state WHERE user_id = ? LIMIT 1',
    [owner]
  );
  if (!row && owner === 'local') {
    row = tx.queryGet('SELECT payload FROM vocab_state WHERE id = 1 LIMIT 1');
  }
  if (!row || typeof row.payload !== 'string') {
    return [];
  }
  try {
    const parsed = JSON.parse(row.payload);
    return normalizeVocabList(parsed, { defaultAddedAt: 0 });
  } catch (error) {
    return [];
  }
}

function writeVocabStateTx(tx, userId = 'local', items = []) {
  const owner = String(userId || 'local');
  const payload = JSON.stringify(items);
  const updatedAt = Date.now();
  tx.execute(
    `INSERT INTO user_vocab_state (user_id, payload, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       payload = excluded.payload,
       updated_at = excluded.updated_at`,
    [owner, payload, updatedAt]
  );
}

async function deleteVocabEntries(dbPath, userId, targets) {
  return transaction(dbPath, (tx) => {
    const items = readVocabStateTx(tx, userId);
    if (!targets.length || !items.length) {
      return { items, removed: 0 };
    }
    let next = items;
    targets.forEach((target) => {
      next = next.filter((entry) => !isSameVocabEntry(entry, target));
    });
    const removed = items.length - next.length;
    if (removed) {
      writeVocabStateTx(tx, userId, next);
    }
    return { items: next, removed };
  });
}

async function readVocabState(dbPath, userId = 'local') {
  return readVocabStateTx({ queryGet: (sql, params) => queryGet(dbPath, sql, params) }, userId);
}

async function writeVocabState(dbPath, userId = 'local', items = []) {
  transaction(dbPath, (tx) => {
    writeVocabStateTx(tx, userId, items);
  });
}

async function loadLocalDictionary() {
  try {
    const [entriesRaw, indexRaw] = await Promise.all([
      fs.readFile(localEntriesPath, 'utf8'),
      fs.readFile(localIndexPath, 'utf8')
    ]);
    let entries = JSON.parse(entriesRaw);
    let index = JSON.parse(indexRaw);
    if (typeof Object.values(entries)[0]?.everyday !== 'boolean' && await pathExists(localRawDictionaryPath)) {
      try {
        console.log('Refreshing local dictionary metadata for English lookup…');
        await runNodeScript(path.join(__dirname, 'jmdict-build.js'), {
          JMDICT_PATH: localRawDictionaryPath, JMDICT_ENTRIES_PATH: localEntriesPath, JMDICT_INDEX_PATH: localIndexPath
        });
        entries = JSON.parse(await fs.readFile(localEntriesPath, 'utf8'));
        index = JSON.parse(await fs.readFile(localIndexPath, 'utf8'));
      } catch {
        console.warn('Could not refresh dictionary word-frequency metadata; using the existing entries.');
      }
    }
    const keys = Object.keys(index);
    return { entries, index, keys };
  } catch (error) {
    return null;
  }
}

const japaneseCharRange =
  '\u3005\u3006\u3007\u303b\u3040-\u309f\u30a0-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff66-\uff9d';
const japaneseEdgeRegex = new RegExp(`^[^${japaneseCharRange}]+|[^${japaneseCharRange}]+$`, 'g');

function normalizeKeyword(keyword) {
  return englishLookupQuery(keyword) || normalizeLookupText(keyword);
}

function lookupLocalDictionary(keyword) {
  if (!localDictionary) {
    return [];
  }
  const normalized = normalizeKeyword(keyword);
  if (!normalized) {
    return [];
  }
  if (localLookupCache.has(normalized)) {
    return localLookupCache.get(normalized);
  }

  const english = englishLookupQuery(normalized);
  let entryIds = localDictionary.index[normalized];
  if (!english && !entryIds && normalized.length > 1) {
    const results = new Set();
    for (const key of localDictionary.keys) {
      if (key.startsWith(normalized)) {
        const ids = localDictionary.index[key] || [];
        ids.forEach((id) => results.add(id));
      }
      if (results.size >= 25) {
        break;
      }
    }
    entryIds = Array.from(results);
  }

  const entries = english
    ? lookupEnglishDictionary(english)
    : (entryIds || []).map((id) => localDictionary.entries[id]).filter(Boolean);
  const data = entries.map((entry) => ({
    japanese: buildJapaneseForms(entry),
    senses: [{ english_definitions: entry.glosses || [] }]
  }));

  localLookupCache.set(normalized, data);
  return data;
}

function collectDictionaryCandidates(queries, limit = 8) {
  const seen = new Set();
  const items = [];

  queries
    .map((query) => normalizeKeyword(query || ''))
    .filter(Boolean)
    .forEach((query) => {
      const entries = lookupLocalDictionary(query);
      entries.forEach((entry) => {
        if (items.length >= limit) {
          return;
        }
        const key = buildDictionaryCandidateKey(entry);
        if (seen.has(key)) {
          return;
        }
        seen.add(key);
        items.push(entry);
      });
    });

  return items;
}

function buildDictionaryCandidateKey(entry) {
  const forms = (Array.isArray(entry?.japanese) ? entry.japanese : [])
    .map((form) => `${form?.word || ''}:${form?.reading || ''}`)
    .join('|');
  return `${forms}::${buildDictionaryMeaning(entry)}`;
}

function buildJapaneseForms(entry) {
  const forms = [];
  const readings = entry.readings || [];
  const words = entry.words || [];

  if (words.length) {
    const primaryReading = readings[0] || '';
    words.forEach((word) => {
      forms.push({ word, reading: primaryReading });
    });
  } else {
    readings.forEach((reading) => {
      forms.push({ reading });
    });
  }

  return forms;
}

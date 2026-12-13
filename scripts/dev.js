import http from 'node:http';
import path from 'node:path';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { createReadingApi } from './reading-api.js';
import { READING_TABLE_SQL } from './reading-store.js';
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
const SESSION_MAX_AGE_MS = Math.max(60 * 60 * 1000, Number(process.env.SESSION_MAX_AGE_MS) || (1000 * 60 * 60 * 24 * 30));
const WORKFLOW_ROLES = new Set(['student', 'teacher']);
const WORKFLOW_STATUSES = new Set(['draft', 'submitted', 'reviewed', 'revision_requested', 'final']);
const WORKFLOW_TRANSITION_ACTIONS = new Set(['submit', 'return_review', 'mark_final']);
const WORKFLOW_EVENT_ACTIONS = new Set(['share_start', 'share_update', 'submit', 'return_review', 'mark_final']);
const STUDENT_WORKFLOW_ACTIONS = new Set(['submit', 'mark_final']);
const TEACHER_WORKFLOW_ACTIONS = new Set(['return_review']);
const MAX_IMAGES_PER_DOCUMENT = 8;
const MAX_DOCUMENT_IMAGE_SOURCE_LENGTH = 500000;
const MAX_JSON_BODY_BYTES = 25 * 1024 * 1024;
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
const sqliteQueues = new Map();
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
  dbPath: workspaceDbPath, runSqlite,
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
    const location = buildGoogleOauthUrl(state);
    const secure = shouldUseSecureCookies(req);
    res.writeHead(302, {
      Location: location,
      'Set-Cookie': serializeCookie(OAUTH_STATE_COOKIE_NAME, state, {
        httpOnly: true,
        secure,
        sameSite: 'Lax',
        path: '/',
        maxAge: 60 * 10
      })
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
    if (!code || !state || !expectedState || !safeConstantTimeEqual(state, expectedState)) {
      const secure = shouldUseSecureCookies(req);
      res.writeHead(302, {
        Location: buildAppUrlWithQuery(req, { auth: 'state_mismatch' }),
        'Set-Cookie': serializeCookie(OAUTH_STATE_COOKIE_NAME, '', {
          httpOnly: true,
          secure,
          sameSite: 'Lax',
          path: '/',
          maxAge: 0
        })
      });
      res.end();
      return;
    }

    try {
      const tokenData = await exchangeGoogleOauthCode(code);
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
      const secure = shouldUseSecureCookies(req);
      const cookiesToSet = [
        serializeCookie(SESSION_COOKIE_NAME, sessionToken, {
          httpOnly: true,
          secure,
          sameSite: 'Lax',
          path: '/',
          maxAge: Math.floor(SESSION_MAX_AGE_MS / 1000)
        }),
        serializeCookie(OAUTH_STATE_COOKIE_NAME, '', {
          httpOnly: true,
          secure,
          sameSite: 'Lax',
          path: '/',
          maxAge: 0
        })
      ];
      res.writeHead(302, {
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
      const secure = shouldUseSecureCookies(req);
      res.writeHead(302, {
        Location: buildAppUrlWithQuery(req, { auth: 'failed', reason: oauthFailure.reason }),
        'Set-Cookie': serializeCookie(OAUTH_STATE_COOKIE_NAME, '', {
          httpOnly: true,
          secure,
          sameSite: 'Lax',
          path: '/',
          maxAge: 0
        })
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
        // Ignore logout cleanup failures.
      }
    }
    res.writeHead(200, {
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
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Vocab database unavailable' }));
      return;
    }
    if (req.method === 'GET') {
      try {
        const items = await readVocabState(vocabDbPath);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ items }));
      } catch (error) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Vocab lookup failed' }));
      }
      return;
    }
    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const items = normalizeVocabList(body?.items);
      try {
        await writeVocabState(vocabDbPath, items);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, count: items.length }));
      } catch (error) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Vocab update failed' }));
      }
      return;
    }
    if (req.method === 'DELETE') {
      const body = await readJsonBody(req);
      try {
        if (body?.all === true) {
          const existing = await readVocabState(vocabDbPath);
          await writeVocabState(vocabDbPath, []);
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ ok: true, removed: existing.length, count: 0 }));
          return;
        }
        const targets = normalizeVocabDeleteTargets(body);
        if (!targets.length) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: 'Missing entry' }));
          return;
        }
        const { items, removed } = await deleteVocabEntries(vocabDbPath, targets);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, removed, count: items.length }));
      } catch (error) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Vocab delete failed' }));
      }
      return;
    }
    res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Method not allowed' }));
    return;
  }
  if (requestUrl.pathname === '/api/share-user') {
    if (!workspaceDbReady) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Workspace database unavailable' }));
      return;
    }
    const sender = await requireAuthenticatedUser(workspaceDbPath, req, res);
    if (!sender) {
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Method not allowed' }));
      return;
    }
    const body = await readJsonBody(req);
    const request = normalizeUserShareRequest(body);
    if (!request) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Missing recipient or document' }));
      return;
    }
    if (normalizeEmail(sender.email) === request.recipientEmail) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'You cannot share to your own account' }));
      return;
    }
    const recipient = await findUserByEmail(workspaceDbPath, request.recipientEmail);
    if (!recipient) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        error: 'Recipient not found. They need to sign in at least once first.'
      }));
      return;
    }
    try {
      const result = await shareDocumentWithGoogleUser(workspaceDbPath, {
        sender,
        recipient,
        sourceDocumentId: request.sourceDocumentId,
        document: request.document
      });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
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
      }));
      return;
    } catch (error) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Share failed' }));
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
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Method not allowed' }));
      return;
    }

    const body = await readJsonBody(req);
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    const lookupTarget = typeof body?.lookupTarget === 'string' ? body.lookupTarget.trim() : '';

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

    try {
      const tokenResponse = await fetch('https://api.openai.com/v1/realtime/client_secrets', {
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
      });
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
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Method not allowed' }));
      return;
    }

    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      res.writeHead(501, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Missing OPENAI_API_KEY' }));
      return;
    }

    const body = await readJsonBody(req);
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!text) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Missing text' }));
      return;
    }

    const model = process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL;

    try {
      const response = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model,
          instructions: PROOFREAD_SYSTEM_PROMPT,
          input: text
        })
      });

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
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Method not allowed' }));
      return;
    }

    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey) {
      res.writeHead(501, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Missing OPENAI_API_KEY' }));
      return;
    }

    const body = await readJsonBody(req);
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    const question = typeof body?.question === 'string' ? body.question.trim() : '';
    if (!text || !question) {
      res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Missing text or question' }));
      return;
    }

    const model = process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL;

    try {
      const response = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model,
          instructions: ASK_SYSTEM_PROMPT,
          input: `Selected text:\n${text}\n\nQuestion:\n${question}`
        })
      });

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
      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Method not allowed' }));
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
      const response = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model,
          max_output_tokens: 850,
          instructions: SYNTHETIC_DOCUMENT_SYSTEM_PROMPT,
          input: [
            `Reading difficulty: ${safeReadingDifficulty}`,
            `Text category: ${safeTextCategory}`,
            'Target vocabulary:',
            vocabularyText
          ].join('\n\n')
        })
      });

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
      'Content-Type': mimeTypes[ext] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff'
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

function buildGoogleOauthUrl(state) {
  const params = new URLSearchParams({
    client_id: GOOGLE_OAUTH_CLIENT_ID,
    redirect_uri: GOOGLE_OAUTH_REDIRECT_URI,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    access_type: 'offline',
    include_granted_scopes: 'true',
    prompt: 'select_account'
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

async function exchangeGoogleOauthCode(code) {
  const body = new URLSearchParams({
    code,
    client_id: GOOGLE_OAUTH_CLIENT_ID,
    client_secret: GOOGLE_OAUTH_CLIENT_SECRET,
    redirect_uri: GOOGLE_OAUTH_REDIRECT_URI,
    grant_type: 'authorization_code'
  });
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: body.toString()
  });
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
  const response = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
    headers: {
      Authorization: `Bearer ${accessToken}`
    }
  });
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
  const sql = `
    SELECT u.id, u.email, u.name, u.picture
    FROM user_sessions s
    INNER JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ${sqlString(tokenHash)}
      AND s.expires_at > ${now}
    LIMIT 1;
  `;
  const stdout = await runSqlite(dbPath, sql, { json: true });
  const rows = parseSqliteJson(stdout);
  if (!rows.length) {
    return null;
  }
  const row = rows[0] || {};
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
  const sql = `
    INSERT INTO users (id, email, name, picture, created_at, updated_at)
    VALUES (
      ${sqlString(user.id)},
      ${sqlString(user.email || '')},
      ${sqlString(user.name || '')},
      ${sqlString(user.picture || '')},
      ${now},
      ${now}
    )
    ON CONFLICT(id) DO UPDATE SET
      email = excluded.email,
      name = excluded.name,
      picture = excluded.picture,
      updated_at = excluded.updated_at;
  `;
  await runSqlite(dbPath, sql);
}

async function createUserSession(dbPath, userId, sessionToken, expiresAt) {
  const now = Date.now();
  const sessionHash = hashToken(sessionToken);
  const sql = `
    DELETE FROM user_sessions WHERE expires_at <= ${now};
    INSERT INTO user_sessions (token_hash, user_id, created_at, expires_at)
    VALUES (
      ${sqlString(sessionHash)},
      ${sqlString(userId)},
      ${now},
      ${Math.max(now + 1, Math.trunc(expiresAt))}
    )
    ON CONFLICT(token_hash) DO UPDATE SET
      user_id = excluded.user_id,
      created_at = excluded.created_at,
      expires_at = excluded.expires_at;
  `;
  await runSqlite(dbPath, sql);
}

async function deleteUserSession(dbPath, sessionToken) {
  if (!sessionToken) {
    return;
  }
  const sessionHash = hashToken(sessionToken);
  const sql = `
    DELETE FROM user_sessions
    WHERE token_hash = ${sqlString(sessionHash)};
  `;
  await runSqlite(dbPath, sql);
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
  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      max_output_tokens: maxOutputTokens,
      instructions,
      input
    })
  });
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
    const response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        max_output_tokens: 180,
        instructions: VOCAB_RESOLUTION_SYSTEM_PROMPT,
        input
      })
    });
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

async function runSqlite(dbPath, sql, { json = false } = {}) {
  const queueKey = path.resolve(dbPath);
  const previous = sqliteQueues.get(queueKey) || Promise.resolve();
  const current = previous.then(() => runSqliteProcess(dbPath, sql, { json }));
  const tail = current.catch(() => {});
  sqliteQueues.set(queueKey, tail);
  tail.finally(() => {
    if (sqliteQueues.get(queueKey) === tail) {
      sqliteQueues.delete(queueKey);
    }
  });
  return await current;
}

async function runSqliteProcess(dbPath, sql, { json = false } = {}) {
  const timeoutMs = Math.max(1000, Number(process.env.SQLITE_TIMEOUT_MS) || 12000);
  const requestedBusyTimeoutMs = Number(process.env.SQLITE_BUSY_TIMEOUT_MS) || 8000;
  const busyTimeoutMs = Math.max(0, Math.min(requestedBusyTimeoutMs, timeoutMs - 500));
  const args = [
    '-safe',
    '-cmd',
    `.timeout ${busyTimeoutMs}`,
    ...(json ? ['-json'] : []),
    '-bail',
    dbPath
  ];
  const preview = sql.replace(/\s+/g, ' ').trim().slice(0, 160);
  debug('sqlite3 start', { dbPath, json, timeoutMs, busyTimeoutMs, sql: preview });
  return await new Promise((resolve, reject) => {
    const child = spawn('sqlite3', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let killTimer = null;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch (error) {
          // Process may have already exited.
        }
      }, 2000);
      killTimer.unref?.();
    }, timeoutMs);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');

    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });

    child.on('error', (error) => {
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      debug('sqlite3 error', error?.message || error);
      reject(error);
    });

    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      if (timedOut) {
        const error = new Error('sqlite3 timed out');
        error.code = 'ETIMEDOUT';
        error.signal = signal;
        debug('sqlite3 error', error.message);
        reject(error);
        return;
      }
      if (code !== 0) {
        const stderrMessage = stderr.trim();
        const error = new Error(
          stderrMessage
            ? `sqlite3 exited with code ${code}: ${stderrMessage}`
            : `sqlite3 exited with code ${code}`
        );
        error.code = code;
        error.stderr = stderrMessage;
        error.sqlPreview = preview;
        debug('sqlite3 error', error.message);
        reject(error);
        return;
      }
      if (stderr.trim()) {
        debug('sqlite3 stderr', stderr.trim());
      }
      debug('sqlite3 done');
      resolve(stdout);
    });

    if (child.stdin) {
      child.stdin.on('error', (error) => {
        if (error?.code !== 'EPIPE') {
          debug('sqlite3 stdin error', error?.message || error);
        }
      });
      child.stdin.write(sql);
      child.stdin.end();
    }
  });
}

async function ensureVocabDb(dbPath) {
  const sql = `
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS vocab_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      payload TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    INSERT INTO vocab_state (id, payload, updated_at)
    VALUES (1, '[]', 0)
    ON CONFLICT(id) DO NOTHING;
  `;
  await runSqlite(dbPath, sql);
}

async function ensureWorkspaceDb(dbPath) {
  const sql = `
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA foreign_keys = ON;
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
  await runSqlite(dbPath, sql);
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
  const sql = `
    SELECT id, email, name, picture
    FROM users
    WHERE lower(email) = ${sqlString(normalizedEmail)}
    LIMIT 1;
  `;
  const stdout = await runSqlite(dbPath, sql, { json: true });
  const rows = parseSqliteJson(stdout);
  if (!rows.length) {
    return null;
  }
  return {
    id: typeof rows[0]?.id === 'string' ? rows[0].id : '',
    email: typeof rows[0]?.email === 'string' ? rows[0].email : '',
    name: typeof rows[0]?.name === 'string' ? rows[0].name : '',
    picture: typeof rows[0]?.picture === 'string' ? rows[0].picture : ''
  };
}

async function findUserById(dbPath, id) {
  const userId = typeof id === 'string' ? id.trim() : '';
  if (!userId) {
    return null;
  }
  const sql = `
    SELECT id, email, name, picture
    FROM users
    WHERE id = ${sqlString(userId)}
    LIMIT 1;
  `;
  const stdout = await runSqlite(dbPath, sql, { json: true });
  const rows = parseSqliteJson(stdout);
  if (!rows.length) {
    return null;
  }
  return {
    id: typeof rows[0]?.id === 'string' ? rows[0].id : '',
    email: typeof rows[0]?.email === 'string' ? rows[0].email : '',
    name: typeof rows[0]?.name === 'string' ? rows[0].name : '',
    picture: typeof rows[0]?.picture === 'string' ? rows[0].picture : ''
  };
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

  const incomingWorkflow = normalizeDocumentWorkflow(normalizedDocument.workflow);
  const workflowId = incomingWorkflow?.id || createWorkflowId(sender.id, recipient.id, sourceDocumentId);
  const ownerUserId = incomingWorkflow?.ownerUserId || sender.id;
  const ownerEmail = (incomingWorkflow?.ownerEmail || normalizeEmail(sender.email)).slice(0, 320);
  const ownerName = (incomingWorkflow?.ownerName || (typeof sender.name === 'string' ? sender.name : '')).slice(0, 160);
  const senderRole = ownerUserId === sender.id ? 'student' : 'teacher';
  const recipientRole = senderRole === 'student' ? 'teacher' : 'student';
  const isWorkflowUpdate = Boolean(incomingWorkflow?.id);
  if (isWorkflowUpdate && senderRole !== 'student') {
    throw createHttpError(403, 'Only students can update an active submission');
  }
  if (isWorkflowUpdate && incomingWorkflow.status !== 'submitted') {
    throw createHttpError(409, 'This review changed. Refresh before updating the submission.');
  }
  const nextStatus = senderRole === 'student'
    ? 'submitted'
    : normalizeWorkflowStatus(incomingWorkflow?.status, 'reviewed');
  const nextVersion = Number.isFinite(incomingWorkflow?.version)
    ? Math.max(1, Math.trunc(incomingWorkflow.version) + 1)
    : 1;
  const workflowEvent = createWorkflowEvent({
    action: incomingWorkflow?.id ? 'share_update' : 'share_start',
    status: nextStatus,
    actor: sender,
    actorRole: senderRole,
    createdAt: now
  });
  const workflowEvents = appendWorkflowEvent(incomingWorkflow?.events, workflowEvent);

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
    lastActorEmail: normalizeEmail(sender.email).slice(0, 320),
    lastActorName: typeof sender.name === 'string' ? sender.name.slice(0, 160) : '',
    lastActorRole: senderRole,
    version: nextVersion,
    events: workflowEvents
  });

  const recipientWorkflow = normalizeDocumentWorkflow({
    ...senderWorkflow,
    role: recipientRole,
    partnerUserId: sender.id,
    partnerEmail: normalizeEmail(sender.email).slice(0, 320),
    partnerName: typeof sender.name === 'string' ? sender.name.slice(0, 160) : ''
  });

  const senderWorkspace = await readUserWorkspace(dbPath, sender.id);
  const senderDocuments = normalizeWorkspaceDocumentList(senderWorkspace?.documents);
  const senderIndex = senderDocuments.findIndex((entry) => entry.id === sourceDocumentId);
  const senderExistingWorkflow = senderIndex >= 0
    ? normalizeDocumentWorkflow(senderDocuments[senderIndex]?.workflow)
    : null;
  if (isWorkflowUpdate && !isSameWorkflowSnapshot(senderExistingWorkflow, incomingWorkflow)) {
    throw createHttpError(409, 'This review changed. Refresh before updating the submission.');
  }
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
    updatedAt: now
  };
  if (senderRole === 'student') {
    senderDocument.correctionsBaseText = senderDocument.text;
  }
  if (senderIndex === -1) {
    senderDocuments.unshift(senderDocument);
  } else {
    senderDocuments.splice(senderIndex, 1, senderDocument);
  }

  const senderActiveDocumentId = typeof senderWorkspace?.activeDocumentId === 'string'
    ? senderWorkspace.activeDocumentId
    : '';
  await writeUserWorkspace(dbPath, sender.id, {
    documents: senderDocuments,
    activeDocumentId: senderActiveDocumentId && senderDocuments.some((entry) => entry.id === senderActiveDocumentId)
      ? senderActiveDocumentId
      : sourceDocumentId,
    updatedAt: now
  });

  const recipientWorkspace = await readUserWorkspace(dbPath, recipient.id);
  const recipientDocuments = normalizeWorkspaceDocumentList(recipientWorkspace?.documents);
  const recipientIndex = recipientDocuments.findIndex((entry) => entry.workflow?.id === workflowId);
  const recipientExistingWorkflow = recipientIndex >= 0
    ? normalizeDocumentWorkflow(recipientDocuments[recipientIndex]?.workflow)
    : null;
  if (isWorkflowUpdate && !isSameWorkflowSnapshot(recipientExistingWorkflow, incomingWorkflow)) {
    throw createHttpError(409, 'This review changed. Refresh before updating the submission.');
  }
  if (isWorkflowUpdate && hasPendingWorkflowEdits(recipientDocuments[recipientIndex], recipientExistingWorkflow)) {
    throw createHttpError(409, 'The reviewer has unsent edits. Ask them to return the review before updating the submission.');
  }
  const sharedDocumentId = recipientIndex >= 0
    ? recipientDocuments[recipientIndex].id
    : createWorkflowParticipantDocumentId(workflowId, recipient.id);
  const recipientCreatedAt = recipientIndex >= 0 && Number.isFinite(recipientDocuments[recipientIndex]?.createdAt)
    ? Math.trunc(recipientDocuments[recipientIndex].createdAt)
    : now;
  const senderDocumentForRecipient = await hydrateDocumentImageSources(dbPath, sender.id, senderDocument);
  const sharedDocument = {
    ...senderDocumentForRecipient,
    id: sharedDocumentId,
    workflow: recipientWorkflow,
    sharedByUserId: sender.id,
    sharedByEmail: normalizeEmail(sender.email).slice(0, 320),
    sharedByName: typeof sender.name === 'string' ? sender.name.slice(0, 160) : '',
    sharedSourceId: sourceDocumentId,
    sharedAt: now,
    createdAt: recipientCreatedAt,
    updatedAt: now
  };
  if (senderRole === 'student') {
    sharedDocument.correctionsBaseText = sharedDocument.text;
  }

  if (recipientIndex === -1) {
    recipientDocuments.unshift(sharedDocument);
  } else {
    recipientDocuments.splice(recipientIndex, 1, sharedDocument);
  }

  const recipientActiveDocumentId = typeof recipientWorkspace?.activeDocumentId === 'string'
    ? recipientWorkspace.activeDocumentId
    : '';
  await writeUserWorkspace(dbPath, recipient.id, {
    documents: recipientDocuments,
    activeDocumentId: recipientActiveDocumentId && recipientDocuments.some((entry) => entry.id === recipientActiveDocumentId)
      ? recipientActiveDocumentId
      : (recipientDocuments[0]?.id || ''),
    updatedAt: now
  });

  return {
    sharedDocumentId,
    workflowId,
    status: nextStatus,
    senderDocument,
    updatedAt: now
  };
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

  const actorWorkspace = await readUserWorkspace(dbPath, actor.id);
  const actorDocuments = normalizeWorkspaceDocumentList(actorWorkspace?.documents);
  const actorIndex = actorDocuments.findIndex((entry) => entry.id === sourceDocumentId);
  const existingActorDocument = actorIndex >= 0 ? actorDocuments[actorIndex] : null;
  if (!existingActorDocument) {
    throw createHttpError(404, 'Document not found');
  }

  const actorDocument = {
    ...existingActorDocument,
    ...actorInputDocument,
    id: sourceDocumentId,
    createdAt: actorIndex >= 0 && Number.isFinite(existingActorDocument?.createdAt)
      ? Math.trunc(existingActorDocument.createdAt)
      : now,
    updatedAt: now
  };
  const workflow = normalizeDocumentWorkflow(existingActorDocument?.workflow || actorInputDocument.workflow);
  if (!workflow || !workflow.id) {
    throw createHttpError(400, 'This document is not in a shared workflow');
  }

  const declaredActorRole = normalizeWorkflowRole(workflow.role, '');
  let actorIsOwner = workflow.ownerUserId && workflow.ownerUserId === actor.id;
  let actorIsPartner = workflow.partnerUserId && workflow.partnerUserId === actor.id;
  if (!actorIsOwner && !actorIsPartner && declaredActorRole === 'student') {
    actorIsOwner = true;
  }
  if (!actorIsOwner && !actorIsPartner && declaredActorRole === 'teacher') {
    actorIsPartner = true;
  }
  if (!actorIsOwner && !actorIsPartner && actorInputDocument) {
    const sharedByUserId = actorInputDocument.sharedByUserId || workflow.lastActorUserId || '';
    if (sharedByUserId) {
      if (sharedByUserId === actor.id) {
        actorIsPartner = true;
      } else if (!declaredActorRole) {
        actorIsOwner = true;
      }
    }
  }
  if (!actorIsOwner && !actorIsPartner) {
    throw createHttpError(403, 'You are not part of this workflow');
  }

  const actorRole = actorIsOwner ? 'student' : 'teacher';
  if (actorRole === 'student' && !STUDENT_WORKFLOW_ACTIONS.has(normalizedAction)) {
    throw createHttpError(403, 'Only submit/finalize actions are allowed for students');
  }
  if (actorRole === 'teacher' && !TEACHER_WORKFLOW_ACTIONS.has(normalizedAction)) {
    throw createHttpError(403, 'Only teacher return action is allowed');
  }

  const partnerUserId = actorIsOwner
    ? (workflow.partnerUserId || workflow.lastActorUserId || actorInputDocument?.sharedByUserId || '')
    : (workflow.ownerUserId || actorInputDocument?.sharedByUserId || '');
  if (!partnerUserId) {
    throw createHttpError(400, 'Workflow partner is missing');
  }
  const partner = await findUserById(dbPath, partnerUserId);
  if (!partner) {
    throw createHttpError(404, 'Workflow partner not found');
  }

  const ownerUserId = actorRole === 'student'
    ? actor.id
    : (workflow.ownerUserId || partner.id);
  const ownerEmail = actorRole === 'student'
    ? normalizeEmail(actor.email).slice(0, 320)
    : (workflow.ownerEmail || normalizeEmail(partner.email)).slice(0, 320);
  const ownerName = actorRole === 'student'
    ? (typeof actor.name === 'string' ? actor.name.slice(0, 160) : '')
    : (workflow.ownerName || (typeof partner.name === 'string' ? partner.name.slice(0, 160) : '')).slice(0, 160);
  const nextStatus = resolveWorkflowStatusForAction(normalizedAction);
  const nextVersion = Number.isFinite(workflow.version)
    ? Math.max(1, Math.trunc(workflow.version) + 1)
    : 1;
  const workflowEvent = createWorkflowEvent({
    action: normalizedAction,
    status: nextStatus,
    actor,
    actorRole,
    createdAt: now
  });
  const workflowEvents = appendWorkflowEvent(workflow.events, workflowEvent);

  const actorWorkflow = normalizeDocumentWorkflow({
    id: workflow.id,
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

  actorDocument.workflow = actorWorkflow;
  actorDocument.sharedByUserId = actorRole === 'teacher' ? actor.id : (actorDocument.sharedByUserId || '');
  actorDocument.sharedByEmail = actorRole === 'teacher'
    ? normalizeEmail(actor.email).slice(0, 320)
    : (actorDocument.sharedByEmail || '');
  actorDocument.sharedByName = actorRole === 'teacher'
    ? (typeof actor.name === 'string' ? actor.name.slice(0, 160) : '')
    : (actorDocument.sharedByName || '');
  actorDocument.sharedSourceId = sourceDocumentId;
  actorDocument.sharedAt = now;
  if (actorRole === 'student') {
    actorDocument.correctionsBaseText = actorDocument.text;
  }

  if (actorIndex === -1) {
    actorDocuments.unshift(actorDocument);
  } else {
    actorDocuments.splice(actorIndex, 1, actorDocument);
  }

  const actorActiveDocumentId = typeof actorWorkspace?.activeDocumentId === 'string'
    ? actorWorkspace.activeDocumentId
    : '';
  await writeUserWorkspace(dbPath, actor.id, {
    documents: actorDocuments,
    activeDocumentId: actorActiveDocumentId && actorDocuments.some((entry) => entry.id === actorActiveDocumentId)
      ? actorActiveDocumentId
      : sourceDocumentId,
    updatedAt: now
  });

  const partnerWorkspace = await readUserWorkspace(dbPath, partner.id);
  const partnerDocuments = normalizeWorkspaceDocumentList(partnerWorkspace?.documents);
  const partnerIndex = partnerDocuments.findIndex((entry) => entry.workflow?.id === workflow.id);
  const partnerDocumentId = partnerIndex >= 0
    ? partnerDocuments[partnerIndex].id
    : createWorkflowParticipantDocumentId(workflow.id, partner.id);
  const partnerCreatedAt = partnerIndex >= 0 && Number.isFinite(partnerDocuments[partnerIndex]?.createdAt)
    ? Math.trunc(partnerDocuments[partnerIndex].createdAt)
    : now;
  const actorDocumentForPartner = await hydrateDocumentImageSources(dbPath, actor.id, actorDocument);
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
  await writeUserWorkspace(dbPath, partner.id, {
    documents: partnerDocuments,
    activeDocumentId: partnerActiveDocumentId && partnerDocuments.some((entry) => entry.id === partnerActiveDocumentId)
      ? partnerActiveDocumentId
      : (partnerDocuments[0]?.id || ''),
    updatedAt: now
  });

  return {
    status: nextStatus,
    updatedAt: now,
    actorDocument
  };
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

async function readUserWorkspace(dbPath, userId) {
  const sql = `
    SELECT payload, updated_at
    FROM user_workspaces
    WHERE user_id = ${sqlString(userId)}
    LIMIT 1;
  `;
  const stdout = await runSqlite(dbPath, sql, { json: true });
  const rows = parseSqliteJson(stdout);
  if (!rows.length) {
    return null;
  }
  const payload = rows[0]?.payload;
  if (typeof payload !== 'string') {
    return null;
  }
  let parsed = null;
  try {
    parsed = JSON.parse(payload);
  } catch (error) {
    parsed = null;
  }
  const normalized = normalizeWorkspacePayload(parsed);
  if (!normalized) {
    return null;
  }
  const rowUpdatedAt = Number(rows[0]?.updated_at);
  if (Number.isFinite(rowUpdatedAt)) {
    normalized.updatedAt = Math.trunc(rowUpdatedAt);
  }
  return normalized;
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

async function readWorkspaceImageSource(dbPath, userId, documentId, imageId) {
  const sql = `
    SELECT name, src, width, height, added_at
    FROM user_workspace_images
    WHERE user_id = ${sqlString(userId)}
      AND document_id = ${sqlString(documentId)}
      AND image_id = ${sqlString(imageId)}
    LIMIT 1;
  `;
  const stdout = await runSqlite(dbPath, sql, { json: true });
  const rows = parseSqliteJson(stdout);
  return rows[0] || null;
}

async function upsertWorkspaceImage(dbPath, userId, documentId, image) {
  const now = Date.now();
  const width = Number.isFinite(image.width) ? Math.max(1, Math.trunc(image.width)) : 'NULL';
  const height = Number.isFinite(image.height) ? Math.max(1, Math.trunc(image.height)) : 'NULL';
  const addedAt = Number.isFinite(image.addedAt) ? Math.trunc(image.addedAt) : now;
  const sql = `
    INSERT INTO user_workspace_images (
      user_id, document_id, image_id, name, src, width, height, added_at, updated_at
    )
    VALUES (
      ${sqlString(userId)},
      ${sqlString(documentId)},
      ${sqlString(image.id)},
      ${sqlString(image.name || '')},
      ${sqlString(image.src)},
      ${width},
      ${height},
      ${addedAt},
      ${now}
    )
    ON CONFLICT(user_id, document_id, image_id) DO UPDATE SET
      name = excluded.name,
      src = excluded.src,
      width = excluded.width,
      height = excluded.height,
      added_at = excluded.added_at,
      updated_at = excluded.updated_at;
  `;
  await runSqlite(dbPath, sql);
}

async function pruneWorkspaceDocumentImages(dbPath, userId, documentId, imageIds) {
  const ids = Array.isArray(imageIds) ? imageIds.filter(Boolean) : [];
  const keepClause = ids.length
    ? `AND image_id NOT IN (${ids.map((id) => sqlString(id)).join(', ')})`
    : '';
  const sql = `
    DELETE FROM user_workspace_images
    WHERE user_id = ${sqlString(userId)}
      AND document_id = ${sqlString(documentId)}
      ${keepClause};
  `;
  await runSqlite(dbPath, sql);
}

async function persistWorkspaceImages(dbPath, userId, workspace) {
  const documents = [];
  for (const document of workspace.documents || []) {
    const images = [];
    for (const image of document.images || []) {
      if (!image?.id || !image?.src) {
        continue;
      }
      if (image.src.startsWith('data:image/')) {
        await upsertWorkspaceImage(dbPath, userId, document.id, image);
        images.push({
          ...image,
          src: createWorkspaceImageUrl(document.id, image.id)
        });
      } else if (image.src.startsWith(WORKSPACE_IMAGE_PATH_PREFIX)) {
        images.push(image);
      }
    }
    await pruneWorkspaceDocumentImages(
      dbPath,
      userId,
      document.id,
      images.map((image) => image.id)
    );
    documents.push({
      ...document,
      images
    });
  }
  return {
    ...workspace,
    documents
  };
}

async function hydrateDocumentImageSources(dbPath, userId, document) {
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
    const row = await readWorkspaceImageSource(dbPath, userId, parsed.documentId, parsed.imageId);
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
  const sql = `
    SELECT speaker, mime_type, src, duration_ms, byte_length, created_at
    FROM user_tutor_audio
    WHERE user_id = ${sqlString(userId)}
      AND session_id = ${sqlString(sessionId)}
      AND clip_id = ${sqlString(clipId)}
    LIMIT 1;
  `;
  const stdout = await runSqlite(dbPath, sql, { json: true });
  const rows = parseSqliteJson(stdout);
  return rows[0] || null;
}

async function readTutorAudioMetadata(dbPath, userId) {
  const sql = `
    SELECT session_id, clip_id, turn_id, speaker, mime_type, duration_ms, byte_length, created_at
    FROM user_tutor_audio
    WHERE user_id = ${sqlString(userId)}
    ORDER BY created_at DESC;
  `;
  const stdout = await runSqlite(dbPath, sql, { json: true });
  return parseSqliteJson(stdout).map((row) => ({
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

async function upsertTutorAudio(dbPath, userId, clip) {
  const parsed = parseDataAudioSource(clip.src);
  if (!parsed) {
    return false;
  }
  const now = Date.now();
  const byteLength = parsed.bytes.length || clip.byteLength || 0;
  const sql = `
    INSERT INTO user_tutor_audio (
      user_id, session_id, clip_id, turn_id, speaker, mime_type, src,
      duration_ms, byte_length, created_at, updated_at
    )
    VALUES (
      ${sqlString(userId)},
      ${sqlString(clip.sessionId)},
      ${sqlString(clip.id)},
      ${sqlString(clip.turnId)},
      ${sqlString(clip.speaker)},
      ${sqlString(parsed.mimeType || clip.mimeType || 'audio/webm')},
      ${sqlString(clip.src)},
      ${Math.max(0, Math.trunc(clip.durationMs || 0))},
      ${Math.max(0, Math.trunc(byteLength))},
      ${Math.max(0, Math.trunc(clip.createdAt || now))},
      ${now}
    )
    ON CONFLICT(user_id, session_id, clip_id) DO UPDATE SET
      turn_id = excluded.turn_id,
      speaker = excluded.speaker,
      mime_type = excluded.mime_type,
      src = excluded.src,
      duration_ms = excluded.duration_ms,
      byte_length = excluded.byte_length,
      created_at = excluded.created_at,
      updated_at = excluded.updated_at;
  `;
  await runSqlite(dbPath, sql);
  return true;
}

async function pruneTutorAudio(dbPath, userId, clips) {
  const normalized = normalizeTutorAudioClips(clips);
  const keepClauses = normalized.map((clip) => {
    return `(session_id = ${sqlString(clip.sessionId)} AND clip_id = ${sqlString(clip.id)})`;
  });
  const keepClause = keepClauses.length ? `AND NOT (${keepClauses.join(' OR ')})` : '';
  const sql = `
    DELETE FROM user_tutor_audio
    WHERE user_id = ${sqlString(userId)}
      ${keepClause};
  `;
  await runSqlite(dbPath, sql);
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
  const sql = `
    SELECT payload, profile, updated_at
    FROM user_tutor_sessions
    WHERE user_id = ${sqlString(userId)}
    LIMIT 1;
  `;
  const stdout = await runSqlite(dbPath, sql, { json: true });
  const rows = parseSqliteJson(stdout);
  let sessions = [];
  let profile = normalizeTutorProfile({});
  let updatedAt = Date.now();
  if (rows.length) {
    try {
      sessions = normalizeTutorSessions(JSON.parse(rows[0]?.payload || '[]'));
    } catch (error) {
      sessions = [];
    }
    try {
      profile = normalizeTutorProfile(JSON.parse(rows[0]?.profile || '{}'));
    } catch (error) {
      profile = normalizeTutorProfile({});
    }
    const rowUpdatedAt = Number(rows[0]?.updated_at);
    if (Number.isFinite(rowUpdatedAt)) {
      updatedAt = Math.trunc(rowUpdatedAt);
    }
  }
  const audioClips = normalizeTutorAudioClips(await readTutorAudioMetadata(dbPath, userId));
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
  const existingAudio = await readTutorAudioMetadata(dbPath, userId);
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
      await upsertTutorAudio(dbPath, userId, clip);
    }
  }
  await pruneTutorAudio(dbPath, userId, pruned.audioClips);

  const sql = `
    INSERT INTO user_tutor_sessions (user_id, payload, profile, created_at, updated_at)
    VALUES (
      ${sqlString(userId)},
      ${sqlString(JSON.stringify(pruned.sessions))},
      ${sqlString(JSON.stringify(normalized.profile))},
      ${now},
      ${now}
    )
    ON CONFLICT(user_id) DO UPDATE SET
      payload = excluded.payload,
      profile = excluded.profile,
      updated_at = excluded.updated_at;
  `;
  await runSqlite(dbPath, sql);
  return {
    sessions: pruned.sessions,
    profile: normalized.profile,
    audioClips: pruned.audioClips.map((clip) => ({
      ...clip,
      src: createTutorAudioUrl(clip.sessionId, clip.id)
    })),
    updatedAt: now
  };
}

async function deleteUserTutorState(dbPath, userId) {
  const sql = `
    DELETE FROM user_tutor_audio WHERE user_id = ${sqlString(userId)};
    DELETE FROM user_tutor_sessions WHERE user_id = ${sqlString(userId)};
  `;
  await runSqlite(dbPath, sql);
  return { updatedAt: Date.now() };
}

async function writeUserWorkspace(dbPath, userId, workspace) {
  const normalized = normalizeWorkspacePayload(workspace);
  if (!normalized) {
    throw new Error('Invalid workspace payload');
  }
  const now = Date.now();
  const updatedAt = Number.isFinite(normalized.updatedAt)
    ? Math.trunc(normalized.updatedAt)
    : now;
  const storedWorkspace = await persistWorkspaceImages(dbPath, userId, normalized);
  const payload = JSON.stringify({
    ...storedWorkspace,
    updatedAt
  });
  const sql = `
    INSERT INTO user_workspaces (user_id, payload, created_at, updated_at)
    VALUES (
      ${sqlString(userId)},
      ${sqlString(payload)},
      ${now},
      ${updatedAt}
    )
    ON CONFLICT(user_id) DO UPDATE SET
      payload = excluded.payload,
      updated_at = excluded.updated_at;
  `;
  await runSqlite(dbPath, sql);
  return { updatedAt };
}

async function writeUserDocument(dbPath, userId, document, activeDocumentId = '') {
  const normalizedDocument = normalizeWorkspaceDocumentList([document])[0];
  if (!normalizedDocument) {
    throw new Error('Invalid document payload');
  }
  const now = Date.now();
  const workspace = await readUserWorkspace(dbPath, userId);
  const documents = normalizeWorkspaceDocumentList(workspace?.documents);
  const index = documents.findIndex((entry) => entry.id === normalizedDocument.id);
  if (index === -1) {
    documents.unshift(normalizedDocument);
  } else {
    const createdAt = Number.isFinite(documents[index]?.createdAt)
      ? Math.trunc(documents[index].createdAt)
      : normalizedDocument.createdAt;
    documents.splice(index, 1, {
      ...normalizedDocument,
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
  return await writeUserWorkspace(dbPath, userId, {
    documents,
    activeDocumentId: nextActiveDocumentId,
    updatedAt: now
  });
}

async function deleteUserDocument(dbPath, userId, documentId) {
  const normalizedDocumentId = typeof documentId === 'string' ? documentId.trim() : '';
  if (!normalizedDocumentId) {
    throw new Error('Missing document id');
  }
  const now = Date.now();
  const workspace = await readUserWorkspace(dbPath, userId);
  const documents = normalizeWorkspaceDocumentList(workspace?.documents)
    .filter((entry) => entry.id !== normalizedDocumentId);
  await pruneWorkspaceDocumentImages(dbPath, userId, normalizedDocumentId, []);
  const currentActiveId = typeof workspace?.activeDocumentId === 'string' ? workspace.activeDocumentId : '';
  const activeDocumentId = currentActiveId && documents.some((entry) => entry.id === currentActiveId)
    ? currentActiveId
    : (documents[0]?.id || '');
  return await writeUserWorkspace(dbPath, userId, {
    documents,
    activeDocumentId,
    updatedAt: now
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

async function deleteVocabEntries(dbPath, targets) {
  const items = await readVocabState(dbPath);
  if (!targets.length || !items.length) {
    return { items, removed: 0 };
  }
  let next = items;
  targets.forEach((target) => {
    next = next.filter((entry) => !isSameVocabEntry(entry, target));
  });
  const removed = items.length - next.length;
  if (removed) {
    await writeVocabState(dbPath, next);
  }
  return { items: next, removed };
}

async function readVocabState(dbPath) {
  const sql = 'SELECT payload FROM vocab_state WHERE id = 1;';
  const stdout = await runSqlite(dbPath, sql, { json: true });
  if (!stdout.trim()) {
    return [];
  }
  try {
    const rows = JSON.parse(stdout);
    const payload = rows?.[0]?.payload;
    if (typeof payload !== 'string') {
      return [];
    }
    const parsed = JSON.parse(payload);
    return normalizeVocabList(parsed, { defaultAddedAt: 0 });
  } catch (error) {
    return [];
  }
}

async function writeVocabState(dbPath, items) {
  const payload = JSON.stringify(items);
  const updatedAt = Date.now();
  const sql = `
    INSERT INTO vocab_state (id, payload, updated_at)
    VALUES (1, ${sqlString(payload)}, ${updatedAt})
    ON CONFLICT(id) DO UPDATE SET
      payload = excluded.payload,
      updated_at = excluded.updated_at;
  `;
  await runSqlite(dbPath, sql);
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

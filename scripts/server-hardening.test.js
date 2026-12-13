import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createBuildFixture } from './build-fixture.js';
import { promises as fs } from 'node:fs';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import {
  createTutorV2Service,
  isPathWithinDirectory,
  sanitizeAudioMimeType,
  sanitizeId
} from './tutor-v2-server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

function runSqliteCli(dbPath, sql, { json = false } = {}) {
  return new Promise((resolve, reject) => {
    const args = ['-safe', '-cmd', '.timeout 5000', ...(json ? ['-json'] : []), '-bail', dbPath];
    const child = spawn('sqlite3', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(stderr.trim() || `sqlite3 exited with ${code}`));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(sql);
  });
}

function sqlString(value) {
  return `'${String(value).replace(/\0/g, '').replace(/'/g, "''")}'`;
}

function parseSqliteJson(stdout) {
  const trimmed = String(stdout || '').trim();
  return trimmed ? JSON.parse(trimmed) : [];
}

function createMockResponse() {
  const res = {
    statusCode: 0,
    headers: {},
    body: Buffer.alloc(0),
    writeHead(statusCode, headers = {}) {
      this.statusCode = statusCode;
      this.headers = Object.fromEntries(
        Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value])
      );
    },
    end(payload = '') {
      this.body = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload));
    }
  };
  return res;
}

function createMockRequest({ method = 'GET', url = '/', headers = {}, body = '' }) {
  const buffer = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
  const stream = Readable.from(buffer.length ? [buffer] : []);
  stream.method = method;
  stream.url = url;
  stream.headers = { host: 'localhost:5173', origin: 'http://localhost:5173', ...headers };
  return stream;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitForServer(port, child, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  let exited = false;
  let exitInfo = '';
  child.once('exit', (code, signal) => {
    exited = true;
    exitInfo = `code=${code} signal=${signal}`;
  });
  while (Date.now() < deadline) {
    if (exited) {
      throw new Error(`Server exited early (${exitInfo})`);
    }
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/auth/session`);
      if (response.status > 0) {
        return;
      }
    } catch (error) {
      // Retry until ready.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Timed out waiting for server to start');
}

function rawHttpRequest({ port, method = 'GET', path: reqPath = '/', headers = {}, chunks = [] }) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      method,
      path: reqPath,
      headers
    }, (res) => {
      const parts = [];
      res.on('data', (chunk) => parts.push(chunk));
      res.on('end', () => {
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(parts).toString('utf8')
        });
      });
    });
    req.on('error', reject);
    if (chunks.length) {
      let index = 0;
      const sendNext = () => {
        if (index >= chunks.length) {
          req.end();
          return;
        }
        req.write(chunks[index++], () => {
          setTimeout(sendNext, 5);
        });
      };
      sendNext();
    } else {
      req.end();
    }
  });
}

test('Tutor v2 path and MIME helpers reject traversal and non-audio types', () => {
  const sanitized = sanitizeId('../../etc/passwd');
  assert.ok(!sanitized.includes('..'));
  assert.ok(!sanitized.includes('/'));
  assert.ok(!sanitized.includes('\\'));
  assert.equal(sanitizeId('..', 'fallback'), 'fallback');
  assert.equal(sanitizeId('.', 'fallback'), 'fallback');
  assert.equal(sanitizeId('session_abc-1.2'), 'session_abc-1.2');

  assert.equal(sanitizeAudioMimeType('audio/webm; codecs=opus'), 'audio/webm; codecs=opus');
  assert.equal(sanitizeAudioMimeType('AUDIO/WAV'), 'audio/wav');
  assert.equal(sanitizeAudioMimeType('text/html'), '');
  assert.equal(sanitizeAudioMimeType('image/svg+xml'), '');

  assert.equal(isPathWithinDirectory('/tmp/tutor-audio', '/tmp/tutor-audio/u1/s1/clip.webm'), true);
  assert.equal(isPathWithinDirectory('/tmp/tutor-audio', '/tmp/tutor-audio-evil/clip.webm'), false);
  assert.equal(isPathWithinDirectory('/tmp/tutor-audio', '/tmp/tutor-audio/../secret.txt'), false);
});

test('Tutor v2 audio endpoints block non-audio uploads, set security headers, and handle bad URLs', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jc-tutor-hardening-'));
  const dbPath = path.join(tempDir, 'workspace.sqlite');
  const audioDir = path.join(tempDir, 'audio');
  try {
    await runSqliteCli(dbPath, `
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        name TEXT NOT NULL,
        picture TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);

    const service = createTutorV2Service({
      apiKey: 'test-key',
      workspaceDbPath: dbPath,
      audioDirectory: audioDir,
      runSqlite: runSqliteCli,
      sqlString,
      parseSqliteJson,
      writeJson(res, status, payload, headers = {}) {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
        res.end(JSON.stringify(payload));
      },
      getActor: async () => ({ id: 'user_1', email: 'u@example.com', name: 'Tester', picture: '' }),
      logger: { warn() {}, error() {} }
    });
    await service.ensureSchema();

    const invoke = async ({ method, path: pathname, headers, body }) => {
      const req = createMockRequest({ method, url: pathname, headers, body });
      const res = createMockResponse();
      await service.handleRequest(req, res, new URL(pathname, 'http://localhost:5173'));
      return res;
    };

    // Create a session.
    const createRes = await invoke({
      method: 'POST',
      path: '/api/tutor/v2/sessions',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'guided' })
    });
    assert.equal(createRes.statusCode, 201);
    const { session } = JSON.parse(createRes.body.toString('utf8'));
    assert.ok(session?.id);

    // Reject HTML payload masquerading as audio upload.
    const badUpload = await invoke({
      method: 'POST',
      path: `/api/tutor/v2/turns/turn_1/audio?sessionId=${encodeURIComponent(session.id)}&speaker=user`,
      headers: { 'content-type': 'text/html' },
      body: '<script>alert(1)</script>'
    });
    assert.equal(badUpload.statusCode, 415);

    // Accept valid audio upload and verify sandbox + nosniff headers on download.
    const goodUpload = await invoke({
      method: 'POST',
      path: `/api/tutor/v2/turns/turn_1/audio?sessionId=${encodeURIComponent(session.id)}&speaker=user`,
      headers: { 'content-type': 'audio/webm; codecs=opus' },
      body: Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x02])
    });
    assert.equal(goodUpload.statusCode, 201);
    const { clip } = JSON.parse(goodUpload.body.toString('utf8'));
    assert.ok(clip?.id);

    const download = await invoke({
      method: 'GET',
      path: `/api/tutor/v2/audio/${encodeURIComponent(clip.id)}`
    });
    assert.equal(download.statusCode, 200);
    assert.equal(download.headers['content-type'], 'audio/webm; codecs=opus');
    assert.equal(download.headers['x-content-type-options'], 'nosniff');
    assert.equal(download.headers['content-security-policy'], "default-src 'none'; sandbox");

    // Malformed percent-encoding returns 400 rather than crashing or 500.
    const badUrl = await invoke({
      method: 'GET',
      path: '/api/tutor/v2/sessions/%'
    });
    assert.equal(badUrl.statusCode, 400);

    await service.close();
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('SQLite CLI safe-mode and NUL-byte stripping prevent line-truncation injection', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jc-sqlite-safe-'));
  const dbPath = path.join(tempDir, 'test.sqlite');
  try {
    await runSqliteCli(dbPath, 'CREATE TABLE items (a TEXT, b TEXT);');
    const maliciousA = 'hello\0ignored';
    const maliciousB = "'; DROP TABLE items; --";
    await runSqliteCli(dbPath, `
      INSERT INTO items (a, b) VALUES (
        ${sqlString(maliciousA)},
        ${sqlString(maliciousB)}
      );
    `);
    const rows = parseSqliteJson(await runSqliteCli(dbPath, 'SELECT a, b FROM items;', { json: true }));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].a, 'helloignored');
    assert.equal(rows[0].b, "'; DROP TABLE items; --");
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('Production rebuilds incomplete assets once, handles requests, and exits cleanly on SIGTERM', async (t) => {
  const tempDir = await createBuildFixture(t);
  const entriesPath = path.join(tempDir, 'jmdict-entries.json');
  const indexPath = path.join(tempDir, 'jmdict-index.json');
  const vocabDbPath = path.join(tempDir, 'vocab.sqlite');
  const workspaceDbPath = path.join(tempDir, 'workspace.sqlite');
  const tutorAudioDir = path.join(tempDir, 'tutor-audio-v2');
  const port = await getFreePort();
  let child = null;

  try {
    // A clean checkout has index.html without the generated chunks.
    const htmlPath = path.join(tempDir, 'dist/index.html');
    await fs.mkdir(path.dirname(htmlPath));
    await fs.writeFile(htmlPath, 'incomplete');

    await fs.writeFile(entriesPath, JSON.stringify({
      '1': { words: ['日本語'], readings: ['にほんご'], glosses: ['Japanese'], everyday: true }
    }));
    await fs.writeFile(indexPath, JSON.stringify({ '日本語': ['1'] }));

    const startServer = () => spawn(process.execPath, [path.join(tempDir, 'scripts/dev.js')], {
      env: {
        ...process.env,
        NODE_ENV: 'production',
        BUILD_ON_START: '',
        SESSION_COOKIE_NAME: 'jc_session',
        TUTOR_AUDIO_MAX_BYTES: '',
        PORT: String(port),
        VOCAB_DB_PATH: vocabDbPath,
        WORKSPACE_DB_PATH: workspaceDbPath,
        TUTOR_AUDIO_DIR: tutorAudioDir,
        JMDICT_PATH: path.join(tempDir, 'JMdict_e'),
        JMDICT_ENTRIES_PATH: entriesPath,
        JMDICT_INDEX_PATH: indexPath,
        BASIC_AUTH_PASSWORD: '',
        REQUIRE_GOOGLE_AUTH: '0'
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    child = startServer();
    await waitForServer(port, child);
    await fs.access(path.join(tempDir, 'dist/.build-complete'));
    const assets = await fs.readdir(path.join(tempDir, 'dist/assets'));
    assert.ok(assets.some(name => /^chunk-.*\.js$/.test(name)));
    const indexStatBefore = await fs.stat(htmlPath);
    const stopped = once(child, 'exit');
    child.kill('SIGTERM');
    assert.deepEqual(await stopped, [0, null]);

    child = startServer();
    await waitForServer(port, child);
    const indexStatAfter = await fs.stat(htmlPath);
    assert.equal(indexStatAfter.mtimeMs, indexStatBefore.mtimeMs);

    // Malformed percent-encoding must return 400 and NOT crash the server.
    const badPathRes = await rawHttpRequest({ port, path: '/%' });
    assert.equal(badPathRes.statusCode, 400);

    // Static traversal attempts must not leak files outside dist/.
    const traversalRes = await rawHttpRequest({ port, path: '/%2e%2e/package.json' });
    assert.ok(traversalRes.statusCode === 403 || traversalRes.statusCode === 404);
    assert.ok(!traversalRes.body.includes('"japanese-composer"'));

    // Server is still alive and serves static assets with nosniff.
    const rootRes = await rawHttpRequest({ port, path: '/' });
    assert.equal(rootRes.statusCode, 200);
    assert.equal(rootRes.headers['x-content-type-options'], 'nosniff');

    // Split multi-byte UTF-8 JSON body across TCP chunks must decode without corruption.
    const vocabPayload = Buffer.from(JSON.stringify({
      items: [{ word: '日本語テスト', reading: 'にほんごてすと', meaning: 'Japanese test' }]
    }), 'utf8');
    const splitPoint = vocabPayload.indexOf(Buffer.from('日本語テスト', 'utf8')) + 2; // middle of first 3-byte kanji
    const splitRes = await rawHttpRequest({
      port,
      method: 'POST',
      path: '/api/vocab',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(vocabPayload.length)
      },
      chunks: [vocabPayload.subarray(0, splitPoint), vocabPayload.subarray(splitPoint)]
    });
    assert.equal(splitRes.statusCode, 200);
    const saved = JSON.parse(splitRes.body);
    assert.equal(saved.ok, true);
    assert.equal(saved.count, 1);

    const readBackRes = await rawHttpRequest({ port, path: '/api/vocab' });
    assert.equal(readBackRes.statusCode, 200);
    const readBack = JSON.parse(readBackRes.body);
    assert.equal(readBack.items?.[0]?.word, '日本語テスト');

    const sessionToken = 'test-session-token-12345';
    const tokenHash = createHash('sha256').update(sessionToken).digest('hex');
    const now = Date.now();
    await runSqliteCli(workspaceDbPath, `
      INSERT INTO users (id, email, name, picture, created_at, updated_at)
      VALUES ('u_test', 'tester@example.com', 'Tester', '', ${now}, ${now});
      INSERT INTO user_sessions (token_hash, user_id, created_at, expires_at)
      VALUES (${sqlString(tokenHash)}, 'u_test', ${now}, ${now + 3600000});
    `);

    // Two fallback recordings fit the audio budget but exceed 25 MiB after base64 encoding.
    const byteLength = 10 * 1024 * 1024;
    const src = 'data:audio/webm;base64,' + Buffer.alloc(byteLength).toString('base64');
    const sessions = [{ id: 'session1' }, { id: 'session2' }];
    const tutorBody = Buffer.from(JSON.stringify({
      sessions,
      audioClips: sessions.map(({ id }) => ({
        sessionId: id, turnId: 'turn', id: 'clip', speaker: 'user', byteLength, src
      }))
    }));
    assert.ok(tutorBody.length > 25 * 1024 * 1024);
    const tutorSave = await rawHttpRequest({
      port, method: 'PUT', path: '/api/tutor/sessions',
      headers: {
        'Content-Type': 'application/json', 'Content-Length': String(tutorBody.length),
        Cookie: `jc_session=${sessionToken}`
      },
      chunks: [tutorBody]
    });
    assert.equal(tutorSave.statusCode, 200);
    assert.equal(JSON.parse(tutorSave.body).audioClips.length, 2);
    const stored = await runSqliteCli(workspaceDbPath,
      "SELECT sum(byte_length) FROM user_tutor_audio WHERE user_id = 'u_test';");
    assert.equal(Number(stored), 2 * byteLength);

    // Workspace images must drop SVG payloads and serve allowed raster images with sandbox + nosniff.
    const tinyPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const svgBase64 = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>').toString('base64');
    const workspacePutBody = JSON.stringify({
      workspace: {
        activeDocumentId: 'doc_img_test',
        documents: [{
          id: 'doc_img_test',
          title: 'Image security test',
          text: 'Hello',
          updatedAt: now,
          images: [
            { id: 'img_svg', name: 'xss.svg', src: `data:image/svg+xml;base64,${svgBase64}` },
            { id: 'img_png', name: 'ok.png', src: `data:image/png;base64,${tinyPngBase64}` }
          ]
        }]
      }
    });
    const wsPutRes = await rawHttpRequest({
      port,
      method: 'PUT',
      path: '/api/workspace',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(Buffer.byteLength(workspacePutBody)),
        Cookie: `jc_session=${sessionToken}`
      },
      chunks: [Buffer.from(workspacePutBody)]
    });
    assert.equal(wsPutRes.statusCode, 200);

    const svgFetch = await rawHttpRequest({
      port,
      path: '/api/workspace-image/doc_img_test/img_svg',
      headers: { Cookie: `jc_session=${sessionToken}` }
    });
    assert.equal(svgFetch.statusCode, 404);

    const pngFetch = await rawHttpRequest({
      port,
      path: '/api/workspace-image/doc_img_test/img_png',
      headers: { Cookie: `jc_session=${sessionToken}` }
    });
    assert.equal(pngFetch.statusCode, 200);
    assert.equal(pngFetch.headers['content-type'], 'image/png');
    assert.equal(pngFetch.headers['x-content-type-options'], 'nosniff');
    assert.equal(pngFetch.headers['content-security-policy'], "default-src 'none'; sandbox");

    // SIGTERM shuts down cleanly with exit code 0.
    const exitPromise = once(child, 'exit');
    child.kill('SIGTERM');
    assert.deepEqual(await exitPromise, [0, null]);
    child = null;
  } finally {
    if (child && child.exitCode === null) {
      child.kill('SIGKILL');
    }
  }
});

test('Deployment and CI configuration harden runtime, volume paths, Docker context, and test gating', async () => {
  const [dockerfile, dockerignore, flyToml, workflow] = await Promise.all([
    fs.readFile(path.join(root, 'Dockerfile'), 'utf8'),
    fs.readFile(path.join(root, '.dockerignore'), 'utf8'),
    fs.readFile(path.join(root, 'fly.toml'), 'utf8'),
    fs.readFile(path.join(root, '.github/workflows/fly-deploy.yml'), 'utf8')
  ]);

  assert.match(dockerfile, /^FROM node:22-slim/m);
  assert.match(dockerfile, /RUN npm run build/);
  assert.match(dockerfile, /ENV TUTOR_AUDIO_DIR=\/data\/tutor-audio-v2/);
  assert.match(dockerfile, /ENV JMDICT_PATH=\/data\/JMdict_e/);
  assert.match(dockerfile, /ENV JMDICT_ENTRIES_PATH=\/data\/jmdict-entries\.json/);
  assert.match(dockerfile, /ENV JMDICT_INDEX_PATH=\/data\/jmdict-index\.json/);
  assert.match(dockerfile, /setpriv/);

  assert.match(dockerignore, /^data\/?$/m);
  assert.match(dockerignore, /^dist\/?$/m);
  assert.match(dockerignore, /^\.env$/m);

  assert.match(flyToml, /FORCE_SECURE_COOKIES\s*=\s*'1'/);

  assert.match(workflow, /npm test/);
  assert.match(workflow, /needs:\s*test/);
});

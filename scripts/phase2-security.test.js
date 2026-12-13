import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { Readable } from 'node:stream';
import { createBuildFixture } from './build-fixture.js';
import * as sqliteDb from './sqlite-db.js';
import { createReadingStore, READING_TABLE_SQL } from './reading-store.js';
import { createReadAloudApi } from './read-aloud-api.js';
import { createReadingSession } from '../src/reading-model.js';
import { parseReadingArticles } from './reading-source.js';
import { articleHtml } from './reading-fixtures.js';
import { createTutorV2Service, isTutorSameOriginRequest } from './tutor-v2-server.js';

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
      if (response.status > 0) return;
    } catch {
      // Retry until ready.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('Timed out waiting for server to start');
}

function httpRequest({ port, method = 'GET', path: reqPath = '/', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const payload = body === null
      ? null
      : (Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8'));
    const reqHeaders = {
      ...(payload && !headers['Content-Type'] && !headers['content-type']
        ? { 'Content-Type': 'application/json' }
        : {}),
      ...(payload ? { 'Content-Length': String(payload.length) } : {}),
      ...headers
    };
    const req = http.request({
      host: '127.0.0.1',
      port,
      method,
      path: reqPath,
      headers: reqHeaders
    }, (res) => {
      const parts = [];
      res.on('data', (chunk) => parts.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(parts).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch {}
        resolve({ statusCode: res.statusCode, headers: res.headers, body: text, json });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test('native node:sqlite layer enforces foreign keys, atomic rollback, and parameterized queries', async (t) => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jc-sqlite-db-'));
  const dbPath = path.join(tempDir, 'test.sqlite');
  t.after(async () => {
    sqliteDb.closeDatabase(dbPath);
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  sqliteDb.execSql(dbPath, `
    CREATE TABLE parents (id TEXT PRIMARY KEY);
    CREATE TABLE children (
      id TEXT PRIMARY KEY,
      parent_id TEXT NOT NULL,
      note TEXT NOT NULL,
      FOREIGN KEY (parent_id) REFERENCES parents(id) ON DELETE CASCADE
    );
    ${READING_TABLE_SQL}
    CREATE TABLE users (id TEXT PRIMARY KEY);
  `);

  // Foreign keys are enforced at runtime on every connection.
  assert.throws(() => {
    sqliteDb.execute(dbPath, 'INSERT INTO children (id, parent_id, note) VALUES (?, ?, ?)', ['c1', 'missing', 'hi']);
  }, /FOREIGN KEY/i);

  // Transaction rolls back atomically on failure and leaves connection clean.
  sqliteDb.execute(dbPath, 'INSERT INTO parents (id) VALUES (?)', ['p1']);
  assert.throws(() => {
    sqliteDb.transaction(dbPath, (tx) => {
      tx.execute('INSERT INTO children (id, parent_id, note) VALUES (?, ?, ?)', ['c1', 'p1', 'ok']);
      tx.execute('INSERT INTO children (id, parent_id, note) VALUES (?, ?, ?)', ['c1', 'p1', 'duplicate']);
    });
  }, /UNIQUE/i);
  assert.deepEqual(sqliteDb.queryAll(dbPath, 'SELECT * FROM children'), []);

  // Parameterized insert safely preserves SQL metacharacters and blocks NUL-byte injection.
  const sqlInjectionText = "a'; DROP TABLE children; --";
  sqliteDb.execute(dbPath, 'INSERT INTO children (id, parent_id, note) VALUES (?, ?, ?)', ['c2', 'p1', sqlInjectionText]);
  const stored = sqliteDb.queryGet(dbPath, 'SELECT note FROM children WHERE id = ?', ['c2']);
  assert.equal(stored.note, sqlInjectionText);

  const nulInjectionText = "a'\0; DROP TABLE children; --";
  sqliteDb.execute(dbPath, 'INSERT INTO children (id, parent_id, note) VALUES (?, ?, ?)', ['c3', 'p1', nulInjectionText]);
  const storedNul = sqliteDb.queryGet(dbPath, 'SELECT note FROM children WHERE id = ?', ['c3']);
  assert.ok(storedNul && storedNul.note.startsWith("a'"));
  assert.equal(sqliteDb.queryAll(dbPath, 'SELECT id FROM children').length, 2);

  // Cascade delete works because PRAGMA foreign_keys = ON is active.
  sqliteDb.execute(dbPath, 'DELETE FROM parents WHERE id = ?', ['p1']);
  assert.deepEqual(sqliteDb.queryAll(dbPath, 'SELECT * FROM children'), []);

  // Reading store works natively with parameterized sqliteDb transactions and revision conflicts.
  sqliteDb.execute(dbPath, 'INSERT INTO users (id) VALUES (?), (?)', ['alice', 'bob']);
  const store = createReadingStore({ dbPath, runSqlite: sqliteDb.runSqlite, sqliteDb });
  const [article] = parseReadingArticles(articleHtml);
  const session = createReadingSession(article, 'native-session');
  const created = await store.write('alice', session.id, session, 0);
  assert.equal(created.revision, 1);
  await assert.rejects(
    store.write('alice', session.id, session, 0),
    (err) => err.status === 409 && err.current?.revision === 1
  );
  const updated = await store.write('alice', session.id, { ...session, mode: 'en-ja' }, 1);
  assert.equal(updated.revision, 2);
  assert.equal((await store.get('alice', session.id)).session.mode, 'en-ja');
  assert.equal(await store.get('bob', session.id), null);
});

test('server enforces workflow authority, prevents recipient eviction, isolates per-user vocab, blocks CSRF, and sets OAuth PKCE', async (t) => {
  const tempDir = await createBuildFixture(t);
  const entriesPath = path.join(tempDir, 'jmdict-entries.json');
  const indexPath = path.join(tempDir, 'jmdict-index.json');
  const vocabDbPath = path.join(tempDir, 'vocab.sqlite');
  const workspaceDbPath = path.join(tempDir, 'workspace.sqlite');
  const tutorAudioDir = path.join(tempDir, 'tutor-audio-v2');
  const port = await getFreePort();
  let child = null;

  t.after(async () => {
    if (child && child.exitCode === null) {
      child.kill('SIGKILL');
    }
    sqliteDb.closeDatabase(workspaceDbPath);
    sqliteDb.closeDatabase(vocabDbPath);
  });

  await fs.writeFile(entriesPath, JSON.stringify({
    '1': { words: ['猫'], readings: ['ねこ'], glosses: ['cat'], everyday: true }
  }));
  await fs.writeFile(indexPath, JSON.stringify({ '猫': ['1'] }));

  child = spawn(process.execPath, [path.join(tempDir, 'scripts/dev.js')], {
    env: {
      ...process.env,
      NODE_ENV: 'production',
      BUILD_ON_START: '',
      SESSION_COOKIE_NAME: 'jc_session',
      PORT: String(port),
      VOCAB_DB_PATH: vocabDbPath,
      WORKSPACE_DB_PATH: workspaceDbPath,
      TUTOR_AUDIO_DIR: tutorAudioDir,
      JMDICT_PATH: path.join(tempDir, 'JMdict_e'),
      JMDICT_ENTRIES_PATH: entriesPath,
      JMDICT_INDEX_PATH: indexPath,
      BASIC_AUTH_PASSWORD: '',
      REQUIRE_GOOGLE_AUTH: '0',
      GOOGLE_OAUTH_CLIENT_ID: 'test-client-id',
      GOOGLE_OAUTH_CLIENT_SECRET: 'test-client-secret',
      GOOGLE_OAUTH_REDIRECT_URI: `http://127.0.0.1:${port}/api/auth/google/callback`
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  await waitForServer(port, child);

  const now = Date.now();
  const seedUser = (id, email, name, token) => {
    const hash = createHash('sha256').update(token).digest('hex');
    sqliteDb.execute(
      workspaceDbPath,
      'INSERT INTO users (id, email, name, picture, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      [id, email, name, '', now, now]
    );
    sqliteDb.execute(
      workspaceDbPath,
      'INSERT INTO user_sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
      [hash, id, now, now + 3600_000]
    );
    return { Cookie: `jc_session=${token}` };
  };

  const aliceCookie = seedUser('u_alice', 'alice@example.com', 'Alice', 'tok_alice_123');
  const bobCookie = seedUser('u_bob', 'bob@example.com', 'Bob', 'tok_bob_123');
  const malloryCookie = seedUser('u_mallory', 'mallory@example.com', 'Mallory', 'tok_mallory_123');
  sqliteDb.closeDatabase(workspaceDbPath);

  // 1. CSRF / Same-Origin and Content-Type protections across mutating endpoints.
  const crossOriginPost = await httpRequest({
    port,
    method: 'POST',
    path: '/api/vocab',
    headers: { ...aliceCookie, Origin: 'https://evil.example' },
    body: { items: [{ word: '悪', reading: 'あく', meaning: 'evil' }] }
  });
  assert.equal(crossOriginPost.statusCode, 403);

  const crossSiteFetch = await httpRequest({
    port,
    method: 'PUT',
    path: '/api/workspace',
    headers: { ...aliceCookie, 'Sec-Fetch-Site': 'cross-site' },
    body: { workspace: { documents: [], activeDocumentId: '' } }
  });
  assert.equal(crossSiteFetch.statusCode, 403);

  const textPlainCsrf = await httpRequest({
    port,
    method: 'POST',
    path: '/api/vocab',
    headers: { ...aliceCookie, 'Content-Type': 'text/plain' },
    body: JSON.stringify({ items: [{ word: '猫', reading: 'ねこ', meaning: 'cat' }] })
  });
  assert.equal(textPlainCsrf.statusCode, 415);

  // 2. OAuth start emits PKCE S256 challenge + cookie and omits unused offline scope.
  const oauthStart = await httpRequest({ port, method: 'GET', path: '/api/auth/google/start' });
  assert.equal(oauthStart.statusCode, 302);
  const authLocation = new URL(oauthStart.headers.location);
  assert.equal(authLocation.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(authLocation.searchParams.get('code_challenge'));
  assert.equal(authLocation.searchParams.get('access_type'), null);
  const setCookies = Array.isArray(oauthStart.headers['set-cookie'])
    ? oauthStart.headers['set-cookie'].join('\n')
    : String(oauthStart.headers['set-cookie'] || '');
  assert.match(setCookies, /jc_oauth_state=/);
  assert.match(setCookies, /jc_oauth_pkce=/);

  // 3. Per-user /api/vocab isolation.
  const aliceVocabPost = await httpRequest({
    port,
    method: 'POST',
    path: '/api/vocab',
    headers: aliceCookie,
    body: { items: [{ word: '猫', reading: 'ねこ', meaning: 'cat' }] }
  });
  assert.equal(aliceVocabPost.statusCode, 200);

  const bobVocabInitial = await httpRequest({ port, path: '/api/vocab', headers: bobCookie });
  assert.equal(bobVocabInitial.statusCode, 200);
  assert.deepEqual(bobVocabInitial.json.items, []);

  await httpRequest({
    port,
    method: 'POST',
    path: '/api/vocab',
    headers: bobCookie,
    body: { items: [{ word: '犬', reading: 'いぬ', meaning: 'dog' }] }
  });
  await httpRequest({
    port,
    method: 'DELETE',
    path: '/api/vocab',
    headers: bobCookie,
    body: { all: true }
  });
  const aliceVocabAfterBobWipe = await httpRequest({ port, path: '/api/vocab', headers: aliceCookie });
  assert.equal(aliceVocabAfterBobWipe.json.items.length, 1);
  assert.equal(aliceVocabAfterBobWipe.json.items[0].word, '猫');

  // 4. Forged client workflow metadata is stripped on PUT /api/workspace and blocked on /api/workflow-transition.
  const forgedDoc = {
    id: 'doc_forged',
    title: 'Forged',
    text: 'Injected text',
    updatedAt: now,
    workflow: {
      id: 'wf_forged_1',
      role: 'student',
      status: 'submitted',
      ownerUserId: 'u_mallory',
      partnerUserId: 'u_bob',
      version: 1
    }
  };
  const malloryPut = await httpRequest({
    port,
    method: 'PUT',
    path: '/api/workspace',
    headers: malloryCookie,
    body: { workspace: { activeDocumentId: 'doc_forged', documents: [forgedDoc] } }
  });
  assert.equal(malloryPut.statusCode, 200);

  const malloryWs = await httpRequest({ port, path: '/api/workspace', headers: malloryCookie });
  assert.equal(malloryWs.json.workspace.documents[0].workflow, null);

  const forgedTransition = await httpRequest({
    port,
    method: 'POST',
    path: '/api/workflow-transition',
    headers: malloryCookie,
    body: { action: 'submit', sourceDocumentId: 'doc_forged', document: forgedDoc }
  });
  assert.ok(forgedTransition.statusCode === 400 || forgedTransition.statusCode === 403);

  const bobWsAfterForgery = await httpRequest({ port, path: '/api/workspace', headers: bobCookie });
  assert.equal(bobWsAfterForgery.json.workspace, null);

  // 5. Legitimate share + teacher return + stale version conflict + outsider hijack blocked.
  const tinyPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const aliceDoc = {
    id: 'doc_essay',
    title: 'Essay',
    text: '今日は晴れです。',
    updatedAt: now,
    images: [{ id: 'img_1', name: 'pic.png', src: `data:image/png;base64,${tinyPngBase64}` }]
  };
  await httpRequest({
    port,
    method: 'PUT',
    path: '/api/workspace',
    headers: aliceCookie,
    body: { workspace: { activeDocumentId: 'doc_essay', documents: [aliceDoc] } }
  });

  const shareRes = await httpRequest({
    port,
    method: 'POST',
    path: '/api/share-user',
    headers: aliceCookie,
    body: { recipientEmail: 'bob@example.com', sourceDocumentId: 'doc_essay', document: aliceDoc }
  });
  assert.equal(shareRes.statusCode, 200);
  const { workflowId, sharedDocumentId } = shareRes.json;
  assert.ok(workflowId);
  assert.ok(sharedDocumentId);

  // Outsider Mallory cannot hijack Alice's real workflowId.
  const hijackShare = await httpRequest({
    port,
    method: 'POST',
    path: '/api/share-user',
    headers: malloryCookie,
    body: {
      recipientEmail: 'bob@example.com',
      sourceDocumentId: 'doc_forged',
      document: { ...forgedDoc, workflow: { ...forgedDoc.workflow, id: workflowId } }
    }
  });
  assert.equal(hijackShare.statusCode, 403);

  // Bob returns review (version 1 -> 2).
  const bobWs = await httpRequest({ port, path: '/api/workspace', headers: bobCookie });
  const bobSharedDoc = bobWs.json.workspace.documents.find((d) => d.id === sharedDocumentId);
  assert.ok(bobSharedDoc);
  const returnRes = await httpRequest({
    port,
    method: 'POST',
    path: '/api/workflow-transition',
    headers: bobCookie,
    body: {
      action: 'return_review',
      sourceDocumentId: sharedDocumentId,
      document: { ...bobSharedDoc, text: '今日はいい天気です。' }
    }
  });
  assert.equal(returnRes.statusCode, 200);
  assert.equal(returnRes.json.status, 'reviewed');
  assert.equal(returnRes.json.document.workflow.version, 2);

  // Stale version conflict returns 409.
  const staleTransition = await httpRequest({
    port,
    method: 'POST',
    path: '/api/workflow-transition',
    headers: aliceCookie,
    body: {
      action: 'mark_final',
      sourceDocumentId: 'doc_essay',
      document: { ...aliceDoc, workflow: { ...shareRes.json.senderDocument.workflow, version: 1 } }
    }
  });
  assert.equal(staleTransition.statusCode, 409);

  // Current version succeeds (2 -> 3).
  const aliceWsNow = await httpRequest({ port, path: '/api/workspace', headers: aliceCookie });
  const aliceCurrentDoc = aliceWsNow.json.workspace.documents.find((d) => d.id === 'doc_essay');
  const finalRes = await httpRequest({
    port,
    method: 'POST',
    path: '/api/workflow-transition',
    headers: aliceCookie,
    body: { action: 'mark_final', sourceDocumentId: 'doc_essay', document: aliceCurrentDoc }
  });
  assert.equal(finalRes.statusCode, 200);
  assert.equal(finalRes.json.status, 'final');
  assert.equal(finalRes.json.document.workflow.version, 3);

  // 6. Orphaned workspace images are pruned when a document is removed via PUT /api/workspace.
  const imgBefore = await httpRequest({
    port,
    path: '/api/workspace-image/doc_essay/img_1',
    headers: aliceCookie
  });
  assert.equal(imgBefore.statusCode, 200);
  await httpRequest({
    port,
    method: 'PUT',
    path: '/api/workspace',
    headers: aliceCookie,
    body: { workspace: { activeDocumentId: '', documents: [] } }
  });
  const imgAfter = await httpRequest({
    port,
    path: '/api/workspace-image/doc_essay/img_1',
    headers: aliceCookie
  });
  assert.equal(imgAfter.statusCode, 404);

  // 7. Sharing into a 300-doc full recipient workspace returns 409 (not 502) and evicts nothing.
  const fullDocs = Array.from({ length: 300 }, (_, i) => ({
    id: `bob_doc_${i}`,
    title: `Doc ${i}`,
    text: `Body ${i}`,
    updatedAt: now - i
  }));
  const bobFill = await httpRequest({
    port,
    method: 'PUT',
    path: '/api/workspace',
    headers: bobCookie,
    body: { workspace: { activeDocumentId: 'bob_doc_0', documents: fullDocs } }
  });
  assert.equal(bobFill.statusCode, 200);

  const evictAttempt = await httpRequest({
    port,
    method: 'POST',
    path: '/api/share-user',
    headers: aliceCookie,
    body: {
      recipientEmail: 'bob@example.com',
      sourceDocumentId: 'doc_overflow',
      document: { id: 'doc_overflow', title: 'Spam', text: 'Overflow', updatedAt: now }
    }
  });
  assert.equal(evictAttempt.statusCode, 409);

  const bobAfterOverflow = await httpRequest({ port, path: '/api/workspace', headers: bobCookie });
  assert.equal(bobAfterOverflow.json.workspace.documents.length, 300);
  assert.ok(bobAfterOverflow.json.workspace.documents.some((d) => d.id === 'bob_doc_299'));

  // Graceful shutdown.
  const exitPromise = new Promise((resolve) => child.once('exit', (code) => resolve(code)));
  child.kill('SIGTERM');
  assert.equal(await exitPromise, 0);
  child = null;
});

test('Read-Aloud API keys rate limits by Fly/forwarded IP, separates media reads, and blocks cross-site requests', async () => {
  const api = createReadAloudApi({
    aloud: {
      audio: async () => ({ bytes: Buffer.from('ID3mockmp3'), version: 'v1' }),
      transcriptionSession: async () => ({ value: 'secret', expiresAt: Date.now() + 60000 })
    }
  });
  const makeReq = ({ method, headers = {}, body = '{}' }) => {
    const req = Readable.from([Buffer.from(body)]);
    req.method = method;
    req.headers = { host: 'app.example', ...headers };
    req.socket = { remoteAddress: '10.0.0.1' };
    return req;
  };
  const makeRes = () => ({
    status: 0,
    writableEnded: false,
    writeHead(status) { this.status = status; },
    end() { this.writableEnded = true; }
  });
  const send = (res, status) => { res.status = status; res.writableEnded = true; };
  const readJson = async () => ({});

  // Cross-site request blocked.
  await assert.rejects(
    api(makeReq({ method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } }), makeRes(), 'read-aloud/transcription-session', readJson, send),
    (err) => err.status === 403
  );

  // Exhaust user A's AI bucket (30/min) behind shared proxy IP 10.0.0.1.
  for (let i = 0; i < 30; i++) {
    const res = makeRes();
    await api(makeReq({ method: 'POST', headers: { 'fly-client-ip': '198.51.100.1' } }), res, 'read-aloud/transcription-session', readJson, send);
    assert.equal(res.status, 200);
  }
  await assert.rejects(
    api(makeReq({ method: 'POST', headers: { 'fly-client-ip': '198.51.100.1' } }), makeRes(), 'read-aloud/transcription-session', readJson, send),
    (err) => err.status === 429
  );

  // User B behind the exact same proxy socket IP is NOT blocked!
  const userBRes = makeRes();
  await api(makeReq({ method: 'POST', headers: { 'fly-client-ip': '198.51.100.2' } }), userBRes, 'read-aloud/transcription-session', readJson, send);
  assert.equal(userBRes.status, 200);

  // Media range reads for User A still work in their separate media bucket.
  const mediaRes = makeRes();
  await api(makeReq({ method: 'GET', headers: { 'fly-client-ip': '198.51.100.1' } }), mediaRes, 'articles/nhkeasier-123/audio', readJson, send);
  assert.equal(mediaRes.status, 200);
});

test('Tutor v2 same-origin helper checks Referer and structured OpenAI requests send store: false', async (t) => {
  assert.equal(isTutorSameOriginRequest({ headers: { host: 'app.example', referer: 'https://evil.example/x' } }), false);
  assert.equal(isTutorSameOriginRequest({ headers: { host: 'app.example', referer: 'https://app.example/tutor' } }), true);

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jc-tutor-store-false-'));
  const dbPath = path.join(tempDir, 'workspace.sqlite');
  const audioDir = path.join(tempDir, 'audio');
  t.after(async () => {
    sqliteDb.closeDatabase(dbPath);
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  sqliteDb.execSql(dbPath, `
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL DEFAULT '',
      picture TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  const capturedBodies = [];
  const service = createTutorV2Service({
    apiKey: 'test-key',
    workspaceDbPath: dbPath,
    audioDirectory: audioDir,
    runSqlite: sqliteDb.runSqlite,
    sqlString: (v) => `'${String(v).replace(/\0/g, '').replace(/'/g, "''")}'`,
    parseSqliteJson: (s) => (s && s.trim() ? JSON.parse(s) : []),
    writeJson(res, status, payload) {
      res.statusCode = status;
      res.body = JSON.stringify(payload);
    },
    getActor: async () => ({ id: 'u1', email: 'u1@example.com', name: 'U1', picture: '' }),
    fetchImpl: async (_url, init) => {
      capturedBodies.push(JSON.parse(init.body));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          output_text: JSON.stringify({
            taskCompleted: true,
            taskScore: 0.85,
            dimensions: {
              taskCompletion: 0.85,
              fluency: 0.8,
              grammarAccuracy: 0.85,
              vocabularyRange: 0.8,
              pronunciationIntelligibility: 0.85,
              pragmaticAppropriateness: 0.85
            },
            evidenceQuote: 'おはようございます',
            strengths: ['Clear greeting'],
            corrections: [],
            targetSkillIds: ['a1_greetings'],
            nextStepHint: 'Continue',
            confidence: 0.85,
            estimatedLevel: 'A1'
          })
        })
      };
    },
    logger: { warn() {}, error() {} }
  });
  await service.ensureSchema();

  const invoke = async (method, pathname, body) => {
    const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
    req.method = method;
    req.url = pathname;
    req.headers = { host: 'app.example', origin: 'https://app.example', 'content-type': 'application/json' };
    const res = { statusCode: 0, body: '', writeHead(s) { this.statusCode = s; }, end(b) { this.body = b; } };
    await service.handleRequest(req, res, new URL(pathname, 'https://app.example'));
    return res;
  };

  const created = await invoke('POST', '/api/tutor/v2/sessions', { mode: 'guided' });
  const { session } = JSON.parse(created.body);
  const assessed = await invoke('POST', '/api/tutor/v2/turns/turn_1/assessment', {
    sessionId: session.id,
    transcript: 'おはようございます'
  });
  assert.equal(assessed.statusCode, 200);
  assert.ok(capturedBodies.length >= 1);
  assert.equal(capturedBodies[0].store, false);
  await service.close();
});

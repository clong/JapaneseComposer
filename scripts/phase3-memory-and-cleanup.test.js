import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { Readable } from 'node:stream';
import { createBuildFixture } from './build-fixture.js';
import * as sqliteDb from './sqlite-db.js';
import { createEnglishDictionarySearch } from './english-dictionary.js';
import {
  buildJmDictSqliteFromJson,
  isJmDictSqliteCurrent,
  openJmDictSqlite
} from './jmdict-sqlite.js';
import { createTutorLiveAudioBuffer } from './tutor-live-server.js';
import { createTutorV2Service } from './tutor-v2-server.js';
import { advanceLessonState, buildDiagnosticBlueprint } from '../src/tutor-v2.js';
import { connectTutorV2WebRtc } from '../src/tutor-v2-transport.js';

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

async function waitForServer(port, child, timeoutMs = 10000) {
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

test('SQLite JMdict index matches in-memory Japanese exact/prefix and English gloss ranking', async (t) => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jc-jmdict-sqlite-'));
  const entriesPath = path.join(tempDir, 'jmdict-entries.json');
  const indexPath = path.join(tempDir, 'jmdict-index.json');
  const dbPath = path.join(tempDir, 'jmdict.sqlite');
  let dictionary = null;
  t.after(async () => {
    dictionary?.close();
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  const entries = {
    '100': {
      id: '100',
      words: ['食べる'],
      readings: ['たべる'],
      glosses: ['to eat', 'to live on'],
      common: true,
      everyday: true,
      frequencyRank: 1
    },
    '101': {
      id: '101',
      words: ['食べ物'],
      readings: ['たべもの'],
      glosses: ['food', 'things to eat'],
      common: true,
      everyday: true,
      frequencyRank: 2
    },
    '102': {
      id: '102',
      words: ['食う'],
      readings: ['くう'],
      glosses: ['to eat (rough)', 'to bite'],
      common: false,
      everyday: false,
      frequencyRank: 45
    },
    '103': {
      id: '103',
      words: ['図書館'],
      readings: ['としょかん'],
      glosses: ['library', 'public reading room'],
      common: true,
      everyday: true,
      frequencyRank: 3
    },
    '104': {
      id: '104',
      words: ['電子図書館'],
      readings: ['でんしとしょかん'],
      glosses: ['digital library', 'electronic library'],
      common: false,
      everyday: false,
      frequencyRank: 60
    }
  };
  const index = {
    '食べる': ['100'],
    'たべる': ['100'],
    '食べ物': ['101'],
    'たべもの': ['101'],
    '食う': ['102'],
    'くう': ['102'],
    '図書館': ['103'],
    'としょかん': ['103'],
    '電子図書館': ['104'],
    'でんしとしょかん': ['104']
  };

  await fs.writeFile(entriesPath, JSON.stringify(entries), 'utf8');
  await fs.writeFile(indexPath, JSON.stringify(index), 'utf8');

  assert.equal(await isJmDictSqliteCurrent(dbPath, entriesPath, indexPath), false);

  const built = await buildJmDictSqliteFromJson({ entriesPath, indexPath, dbPath });
  assert.equal(built.entryCount, 5);
  assert.equal(built.hasEveryday, true);
  assert.equal(await isJmDictSqliteCurrent(dbPath, entriesPath, indexPath), true);

  dictionary = openJmDictSqlite(dbPath);
  const inMemoryEnglish = createEnglishDictionarySearch(entries);

  // Exact Japanese match.
  const exactJp = dictionary.lookupJapanese('食べる');
  assert.deepEqual(exactJp.map((entry) => entry.id), ['100']);

  // Prefix Japanese match (length >= 2) and no prefix scan for 1-char miss.
  const prefixJp = dictionary.lookupJapanese('たべ');
  assert.deepEqual(prefixJp.map((entry) => entry.id).sort(), ['100', '101']);
  assert.deepEqual(dictionary.lookupJapanese('た'), []);

  // English single-word & multi-word rankings match in-memory search identically.
  for (const query of ['eat', 'library', 'digital library', 'public reading']) {
    const sqliteIds = dictionary.lookupEnglish(query).map((entry) => entry.id);
    const memoryIds = inMemoryEnglish(query).map((entry) => entry.id);
    assert.deepEqual(sqliteIds, memoryIds, `Ranking mismatch for English query "${query}"`);
  }

  // Fingerprint invalidation when source JSON changes.
  dictionary.close();
  dictionary = null;
  await fs.writeFile(entriesPath, `${JSON.stringify(entries)}\n`, 'utf8');
  assert.equal(await isJmDictSqliteCurrent(dbPath, entriesPath, indexPath), false);
});

test('legacy JMdict stays current until the raw dictionary is available for a metadata upgrade', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'jc-legacy-dict-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const entriesPath = path.join(root, 'entries.json');
  const indexPath = path.join(root, 'index.json');
  const dbPath = path.join(root, 'dictionary.sqlite');
  const rawPath = path.join(root, 'JMdict_e');
  const entries = { 1: { id: '1', words: ['猫'], readings: ['ねこ'], glosses: ['cat'] } };
  await fs.writeFile(entriesPath, JSON.stringify(entries));
  await fs.writeFile(indexPath, JSON.stringify({ 猫: ['1'] }));
  await buildJmDictSqliteFromJson({ dbPath, entriesPath, indexPath });
  const current = () => isJmDictSqliteCurrent(dbPath, entriesPath, indexPath, rawPath);
  assert.equal(await current(), true);
  await fs.writeFile(rawPath, '<JMdict/>');
  assert.equal(await current(), false);
  entries[1].everyday = true;
  await fs.writeFile(entriesPath, JSON.stringify(entries));
  await buildJmDictSqliteFromJson({ dbPath, entriesPath, indexPath });
  assert.equal(await current(), true);
});

test('Tutor v2 evicts completed and idle controllers, resets Live audio totals on clear, guards reasoning model, rejects incomplete/refused structured responses, and gates benchmarks', async (t) => {
  // 1. Live audio buffer clear() resets byte totals so recording resumes after clearing.
  let nowMs = 1000;
  const audioBuffer = createTutorLiveAudioBuffer({ maxBytes: 4800, now: () => nowMs });
  const chunk = Buffer.alloc(4800, 11).toString('base64');
  audioBuffer.append({ type: 'session.input_audio.append', audio: chunk });
  assert.ok(audioBuffer.wav('user', 0, 200));
  audioBuffer.clear();
  assert.equal(audioBuffer.wav('user', 0, 200), null);
  nowMs = 2000;
  audioBuffer.append({ type: 'session.input_audio.append', audio: chunk });
  const afterClearWav = audioBuffer.wav('user', 900, 1200);
  assert.ok(afterClearWav);
  assert.equal(afterClearWav.toString('ascii', 0, 4), 'RIFF');

  // 2. benchmark_ blueprints follow diagnostic progression (no repair routing, tracks diagnosticPassCount).
  const diagTemplate = buildDiagnosticBlueprint({});
  const benchmarkBlueprint = {
    ...diagTemplate,
    mission: { ...diagTemplate.mission, id: 'benchmark_monthly' }
  };
  const nextBenchState = advanceLessonState({
    blueprint: benchmarkBlueprint,
    state: { activityIndex: 0, status: 'active' },
    assessment: {
      turnId: 'turn_bench_1',
      intent: 'answer',
      understood: true,
      taskCompleted: true,
      taskScore: 0.9,
      correction: {
        required: true,
        requiresRepair: true,
        corrected: 'カフェに行きます',
        confidence: 0.95
      }
    }
  });
  assert.equal(nextBenchState.repairRequired, false);
  assert.equal(nextBenchState.diagnosticPassCount, 1);

  // 3. Tutor v2 service controller eviction, reasoning model guard, refusal/incomplete rejection, and benchmark gating.
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jc-tutor-phase3-'));
  const dbPath = path.join(tempDir, 'workspace.sqlite');
  t.after(async () => {
    sqliteDb.closeDatabase(dbPath);
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  sqliteDb.execSql(dbPath, `
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT,
      name TEXT,
      picture TEXT,
      created_at INTEGER,
      updated_at INTEGER
    );
  `);

  const createServiceForModel = (reasoningModel, fetchImpl) => createTutorV2Service({
    apiKey: 'test-key',
    reasoningModel,
    realtimeModel: 'gpt-realtime-mini',
    workspaceDbPath: dbPath,
    audioDirectory: path.join(tempDir, 'audio'),
    runSqlite: async (targetDbPath, sql, options) => sqliteDb.runSqlite(targetDbPath, sql, options),
    sqlString: (value) => `'${String(value ?? '').replaceAll("'", "''")}'`,
    parseSqliteJson: (raw) => JSON.parse(raw || '[]'),
    writeJson: (res, statusCode, body) => {
      res.statusCode = statusCode;
      res.body = body;
    },
    getActor: async () => ({ id: 'user_phase3', email: 'phase3@example.com' }),
    fetchImpl,
    logger: { warn() {}, error() {} }
  });

  const invoke = async (service, urlPath, method = 'GET', body = '') => {
    const req = Readable.from([Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))]);
    req.method = method;
    req.headers = { origin: 'http://localhost', host: 'localhost' };
    const res = {
      statusCode: 0,
      body: null,
      writeHead(code) { this.statusCode = code; },
      end(data) { this.body = data; }
    };
    await service.handleRequest(req, res, new URL(urlPath, 'http://localhost'));
    return res;
  };

  // Non-reasoning model (gpt-4.1) omits `reasoning` and incomplete/refused payloads fall back cleanly.
  const gpt41Requests = [];
  let gpt41Mode = 'incomplete';
  const gpt41Service = createServiceForModel('gpt-4.1', async (_url, options) => {
    const parsed = JSON.parse(options.body);
    gpt41Requests.push(parsed);
    if (gpt41Mode === 'incomplete') {
      return new Response(JSON.stringify({
        status: 'incomplete',
        output: [{ content: [{ type: 'output_text', text: JSON.stringify({ taskCompleted: true, taskScore: 0.99, transcriptConfidence: 0.99 }) }] }]
      }));
    }
    if (gpt41Mode === 'refusal') {
      return new Response(JSON.stringify({
        status: 'completed',
        output: [{
          content: [
            { type: 'refusal', refusal: 'Cannot assess.' },
            { type: 'output_text', text: JSON.stringify({ taskCompleted: true, taskScore: 0.99, transcriptConfidence: 0.99 }) }
          ]
        }]
      }));
    }
    return new Response(JSON.stringify({
      status: 'completed',
      output: [{
        content: [{
          type: 'output_text',
          text: JSON.stringify({
            transcriptConfidence: 0.95,
            taskCompleted: true,
            taskScore: 0.9,
            dimensions: { fluency: 0.8, accuracy: 0.8, vocabulary: 0.8, comprehension: 0.8, pragmatics: 0.8 },
            masteryEvidence: [],
            correction: {
              required: true,
              category: 'particle',
              learnerUtterance: 'カフェで行きます',
              corrected: 'カフェに行きます',
              explanation: 'Use に for destination.',
              confidence: 0.95
            },
            nextPedagogicalAction: 'repair',
            directorNote: 'Prompt repair.'
          })
        }]
      }]
    }));
  });

  await gpt41Service.ensureSchema();
  try {
    // Benchmark session: verify reasoning omitted, incomplete rejected, refusal rejected, and valid correction suppressed on benchmark_.
    const createdBench = await invoke(gpt41Service, '/api/tutor/v2/benchmark', 'POST', '{}');
    assert.equal(createdBench.statusCode, 201);
    const benchId = createdBench.body.session.id;
    assert.equal(gpt41Service.getActiveControllerCount(), 1);

    gpt41Mode = 'incomplete';
    const incompleteAssess = await invoke(gpt41Service, '/api/tutor/v2/turns/t1/assessment', 'POST', {
      sessionId: benchId,
      transcript: 'カフェで行きます'
    });
    assert.equal(incompleteAssess.statusCode, 200);
    assert.equal('reasoning' in gpt41Requests[0], false, 'gpt-4.1 must not receive reasoning parameter');
    assert.equal(incompleteAssess.body.assessment.taskScore, 0.65, 'Incomplete response must fall back instead of accepting partial score');
    assert.equal(incompleteAssess.body.assessment.transcriptConfidence, 0.55);

    gpt41Mode = 'refusal';
    const refusalAssess = await invoke(gpt41Service, '/api/tutor/v2/turns/t2/assessment', 'POST', {
      sessionId: benchId,
      transcript: 'カフェで行きます'
    });
    assert.equal(refusalAssess.statusCode, 200);
    assert.equal(refusalAssess.body.assessment.taskScore, 0.65, 'Refused response must fall back instead of accepting output');
    assert.equal(refusalAssess.body.assessment.transcriptConfidence, 0.55);

    gpt41Mode = 'valid';
    const benchAssess = await invoke(gpt41Service, '/api/tutor/v2/turns/t3/assessment', 'POST', {
      sessionId: benchId,
      transcript: 'カフェで行きます'
    });
    assert.equal(benchAssess.statusCode, 200);
    assert.equal(benchAssess.body.assessment.taskScore, 0.9);
    assert.equal(benchAssess.body.assessment.correction.required, false, 'Benchmark sessions must suppress corrections');

    // The browser records assistant audio by response ID, while captions use item IDs.
    sqliteDb.execSql(dbPath, `
      INSERT INTO user_tutor_turns_v2
        (user_id, session_id, turn_id, role, response_id, transcript, started_at, updated_at)
      SELECT user_id, session_id, 'item1', 'assistant', 'response1', 'こんにちは', 1, 1
      FROM user_tutor_sessions_v2;
    `);
    const uploaded = await invoke(gpt41Service,
      `/api/tutor/v2/turns/response1/audio?sessionId=${benchId}&speaker=assistant`, 'POST', 'audio');
    assert.equal(uploaded.statusCode, 201);

    // Completing the session evicts its controller from memory.
    const ended = await invoke(gpt41Service, `/api/tutor/v2/sessions/${benchId}/end`, 'POST', '{}');
    assert.equal(ended.statusCode, 200);
    assert.equal(gpt41Service.getActiveControllerCount(), 0);

    // Reading a completed session does NOT re-cache it in controllers.
    const fetchedCompleted = await invoke(gpt41Service, `/api/tutor/v2/sessions/${benchId}`, 'GET');
    assert.equal(fetchedCompleted.statusCode, 200);
    const history = await invoke(gpt41Service, '/api/tutor/v2/sessions');
    for (const session of [fetchedCompleted.body.session, history.body.sessions[0]]) {
      assert.equal(session.turns[0].transcript, 'こんにちは');
      assert.deepEqual(session.turns[0].audioClipIds, [uploaded.body.clip.id]);
      assert.equal(session.audioClips[0].id, uploaded.body.clip.id);
    }
    assert.equal(gpt41Service.getActiveControllerCount(), 0);

    // Abandoned active session with no open socket is evicted by evictIdleControllers().
    const abandoned = await invoke(gpt41Service, '/api/tutor/v2/sessions', 'POST', '{}');
    assert.equal(abandoned.statusCode, 201);
    assert.equal(gpt41Service.getActiveControllerCount(), 1);
    gpt41Service.evictIdleControllers(Date.now() + 20 * 60 * 1000);
    assert.equal(gpt41Service.getActiveControllerCount(), 0);
  } finally {
    await gpt41Service.close();
  }

  // Reasoning model (gpt-5-mini) DOES send `reasoning: { effort: 'low' }`.
  const gpt5Requests = [];
  const gpt5Service = createServiceForModel('gpt-5-mini', async (_url, options) => {
    gpt5Requests.push(JSON.parse(options.body));
    return new Response(JSON.stringify({
      status: 'completed',
      output: [{
        content: [{
          type: 'output_text',
          text: JSON.stringify({
            transcriptConfidence: 0.9,
            taskCompleted: true,
            taskScore: 0.85,
            dimensions: { fluency: 0.8, accuracy: 0.8, vocabulary: 0.8, comprehension: 0.8, pragmatics: 0.8 },
            masteryEvidence: [],
            correction: { required: false, category: 'none', learnerUtterance: '', corrected: '', explanation: '', confidence: 0 },
            nextPedagogicalAction: 'advance',
            directorNote: 'Good job.'
          })
        }]
      }]
    }));
  });

  try {
    const created = await invoke(gpt5Service, '/api/tutor/v2/sessions', 'POST', '{}');
    assert.equal(created.statusCode, 201);
    const sessionId = created.body.session.id;
    await invoke(gpt5Service, '/api/tutor/v2/turns/t1/assessment', 'POST', {
      sessionId,
      transcript: 'こんにちは'
    });
    assert.deepEqual(gpt5Requests[0].reasoning, { effort: 'low' });
  } finally {
    await gpt5Service.close();
  }
});

test('Tutor WebRTC transport aborts ICE gathering and fails fast on failed peerConnection', async () => {
  function createFakePeerConnection({ initialIceState = 'gathering' } = {}) {
    return class FakePeerConnection extends EventTarget {
      constructor() {
        super();
        this.iceGatheringState = initialIceState;
        this.connectionState = 'new';
        this.localDescription = null;
        this.closed = false;
        this.channel = new EventTarget();
        this.channel.closed = false;
        this.channel.close = () => {
          this.channel.closed = true;
          this.channel.dispatchEvent(new Event('close'));
        };
        FakePeerConnection.lastInstance = this;
      }
      createDataChannel() { return this.channel; }
      addTrack() {}
      async createOffer() { return { type: 'offer', sdp: 'v=0\r\noffer' }; }
      async setLocalDescription(desc) { this.localDescription = desc; }
      async setRemoteDescription() {}
      close() { this.closed = true; }
    };
  }

  // Case 1: AbortSignal cancels stalled ICE gathering cleanly and stops mic tracks.
  let stoppedTracks = 0;
  let spuriousCloseCount = 0;
  const abortController = new AbortController();
  const FakePc1 = createFakePeerConnection({ initialIceState: 'gathering' });
  const icePromise = connectTutorV2WebRtc({
    sessionId: 'sess_abort',
    model: 'gpt-realtime-mini',
    signal: abortController.signal,
    onDataChannelClose: () => { spuriousCloseCount += 1; },
    mediaDevices: {
      getUserMedia: async () => ({
        getAudioTracks: () => [{ stop: () => { stoppedTracks += 1; } }],
        getTracks: () => [{ stop: () => { stoppedTracks += 1; } }]
      })
    },
    PeerConnection: FakePc1,
    connectSdp: async () => 'v=0\r\nanswer'
  });
  setTimeout(() => abortController.abort(), 15);
  await assert.rejects(icePromise, { name: 'AbortError' });
  assert.equal(stoppedTracks, 1);
  assert.equal(spuriousCloseCount, 0);
  assert.equal(FakePc1.lastInstance.closed, true);

  // Case 2: Live model peerConnection failure before session.started rejects immediately.
  let stoppedTracks2 = 0;
  let spuriousCloseCount2 = 0;
  const FakePc2 = createFakePeerConnection({ initialIceState: 'complete' });
  const startedAt = Date.now();
  const livePromise = connectTutorV2WebRtc({
    sessionId: 'sess_fail',
    model: 'gpt-live-1',
    onDataChannelClose: () => { spuriousCloseCount2 += 1; },
    mediaDevices: {
      getUserMedia: async () => ({
        getAudioTracks: () => [{ stop: () => { stoppedTracks2 += 1; } }],
        getTracks: () => [{ stop: () => { stoppedTracks2 += 1; } }]
      })
    },
    PeerConnection: FakePc2,
    connectSdp: async () => {
      setTimeout(() => {
        FakePc2.lastInstance.connectionState = 'failed';
        FakePc2.lastInstance.dispatchEvent(new Event('connectionstatechange'));
      }, 15);
      return 'v=0\r\nanswer';
    }
  });
  await assert.rejects(livePromise, /failed before startup completed/);
  assert.ok(Date.now() - startedAt < 2000, 'Expected fast failure instead of 20s startup timeout');
  assert.equal(stoppedTracks2, 1);
  assert.equal(spuriousCloseCount2, 0);
});

test('Live dev server builds SQLite JMdict out-of-process, serves lookups, and returns 404 for retired Tutor v1 AI routes', async (t) => {
  const fixture = await createBuildFixture(t);
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jc-phase3-srv-'));
  const entriesPath = path.join(tempDir, 'jmdict-entries.json');
  const indexPath = path.join(tempDir, 'jmdict-index.json');
  const jmdictDbPath = path.join(tempDir, 'jmdict.sqlite');
  const workspaceDbPath = path.join(tempDir, 'workspace.sqlite');
  const readingDbPath = path.join(tempDir, 'reading.sqlite');
  const tutorAudioDir = path.join(tempDir, 'tutor-audio');

  const miniEntries = {
    '1': {
      id: '1',
      words: ['猫'],
      readings: ['ねこ'],
      glosses: ['cat', 'kitty'],
      common: true,
      everyday: true,
      frequencyRank: 1
    },
    '2': {
      id: '2',
      words: ['子猫'],
      readings: ['こねこ'],
      glosses: ['kitten', 'baby cat'],
      common: true,
      everyday: true,
      frequencyRank: 5
    },
    '3': {
      id: '3',
      words: ['ねこ鍋'],
      readings: ['ねこなべ'],
      glosses: ['cat in a pot'],
      common: false,
      everyday: false,
      frequencyRank: 50
    }
  };
  const miniIndex = {
    '猫': ['1'],
    'ねこ': ['1'],
    '子猫': ['2'],
    'こねこ': ['2'],
    'ねこ鍋': ['3'],
    'ねこなべ': ['3']
  };
  await fs.writeFile(entriesPath, JSON.stringify(miniEntries), 'utf8');
  await fs.writeFile(indexPath, JSON.stringify(miniIndex), 'utf8');

  const port = await getFreePort();
  const child = spawn(process.execPath, ['scripts/dev.js'], {
    cwd: fixture,
    env: {
      ...process.env,
      PORT: String(port),
      VOCAB_DB_PATH: path.join(tempDir, 'vocab.sqlite'),
      JMDICT_ENTRIES_PATH: entriesPath,
      JMDICT_INDEX_PATH: indexPath,
      JMDICT_DB_PATH: jmdictDbPath,
      JMDICT_PATH: path.join(tempDir, 'missing-JMdict_e'),
      WORKSPACE_DB_PATH: workspaceDbPath,
      READING_DB_PATH: readingDbPath,
      TUTOR_AUDIO_DIR: tutorAudioDir,
      OPENAI_API_KEY: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  t.after(async () => {
    if (child.exitCode === null) {
      child.kill('SIGTERM');
      await new Promise((resolve) => child.once('exit', resolve));
    }
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  await waitForServer(port, child);
  await fs.access(path.join(fixture, 'dist', '.build-complete'));
  await fs.access(path.join(tempDir, 'vocab.sqlite'));

  // Exact Japanese lookup via SQLite JMdict.
  const jpRes = await httpRequest({
    port,
    method: 'GET',
    path: `/api/lookup?keyword=${encodeURIComponent('猫')}`
  });
  assert.equal(jpRes.statusCode, 200);
  assert.equal(jpRes.json.data?.[0]?.japanese?.[0]?.word, '猫');
  assert.equal(jpRes.json.data?.[0]?.japanese?.[0]?.reading, 'ねこ');
  assert.ok(jpRes.json.data?.[0]?.senses?.[0]?.english_definitions?.includes('cat'));

  // Prefix Japanese lookup via SQLite JMdict.
  const prefixRes = await httpRequest({
    port,
    method: 'GET',
    path: `/api/lookup?keyword=${encodeURIComponent('ねこな')}`
  });
  assert.equal(prefixRes.statusCode, 200);
  assert.equal(prefixRes.json.data?.[0]?.japanese?.[0]?.word, 'ねこ鍋');

  // English gloss lookup via SQLite JMdict.
  const enRes = await httpRequest({
    port,
    method: 'GET',
    path: `/api/lookup?keyword=${encodeURIComponent('kitten')}`
  });
  assert.equal(enRes.statusCode, 200);
  assert.equal(enRes.json.data?.[0]?.japanese?.[0]?.word, '子猫');
  assert.equal(enRes.json.data?.[0]?.japanese?.[0]?.reading, 'こねこ');

  // Confirm jmdict.sqlite was created on disk.
  const dbStat = await fs.stat(jmdictDbPath);
  assert.ok(dbStat.size > 0);

  // Confirm all 4 retired Tutor v1 AI routes return 404.
  for (const retiredPath of [
    '/api/tutor/realtime-token',
    '/api/tutor/lesson-plan',
    '/api/tutor/turn-feedback',
    '/api/tutor/session-summary'
  ]) {
    const res = await httpRequest({
      port,
      method: 'POST',
      path: retiredPath,
      headers: { Origin: `http://127.0.0.1:${port}` },
      body: {}
    });
    assert.equal(res.statusCode, 404, `Expected 404 for retired route ${retiredPath}`);
  }
});

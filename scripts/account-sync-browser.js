// Run with node scripts/account-sync-browser.js. All HTTP responses are local fixtures.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { createBuildFixture } from './build-fixture.js';

test('sign-out waits for edits, retries failed writes and restores guest audio and theme', async t => {
  const root = await createBuildFixture(t);
  await promisify(execFile)(process.execPath, [path.join(root, 'scripts/build.js')]);
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ colorScheme: 'light' });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const events = [];
  let signedIn = false;
  let releaseWrite;
  const held = new Promise(resolve => { releaseWrite = resolve; });
  await page.route('**/*', async route => {
    const request = route.request();
    const { origin, pathname } = new URL(request.url());
    if (origin !== 'http://localhost') return route.abort();
    if (pathname === '/') return route.fulfill({ path: path.join(root, 'dist/index.html') });
    if (pathname.startsWith('/assets/')) return route.fulfill({ path: path.join(root, 'dist', pathname) });
    if (pathname === '/api/auth/session') {
      return route.fulfill({ json: { enabled: true, authenticated: signedIn, user: signedIn ? { id: 'a' } : null } });
    }
    if (pathname === '/api/workspace' && request.method() === 'GET') {
      return route.fulfill({ json: { workspace: { activeDocumentId: 'd', documents: [{ id: 'd', text: 'Start' }] } } });
    }
    if (pathname === '/api/workspace/document' && request.method() === 'PUT') {
      events.push(request.postDataJSON().document.text);
      if (events.length === 1) await held;
      if (events.length === 2) return route.fulfill({ status: 503, json: { error: 'Save failed' } });
    }
    if (pathname === '/api/auth/logout') {
      events.push('logout');
      signedIn = false;
    }
    return route.fulfill({ json: {} });
  });

  await page.goto('http://localhost/');
  await page.locator('#auth-google:not([hidden])').waitFor();
  await page.locator('#theme-toggle').click();
  await page.evaluate(async () => {
    const clip = { sessionId: 'guest', id: 'clip', turnId: 'turn', speaker: 'user', src: 'idb://guest/clip' };
    const session = { id: 'guest', turns: [{ id: 'turn', role: 'user', audioClipIds: ['clip'] }] };
    localStorage.setItem('jc_tutor_sessions', JSON.stringify({ sessions: [session], audioClips: [clip] }));
    const blob = await (await fetch('/assets/tutor/preview-ja.wav')).blob();
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('jc_tutor_audio', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('clips', { keyPath: 'key' });
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const tx = request.result.transaction('clips', 'readwrite');
        tx.objectStore('clips').put({ key: 'guest:clip', blob });
        tx.oncomplete = () => { request.result.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
    });
  });

  signedIn = true;
  await page.reload();
  const input = page.locator('#composer-input');
  const logout = page.locator('#auth-logout');
  const hidePage = () => page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide')));
  await page.waitForFunction(() => document.querySelector('#composer-input').value === 'Start');
  assert.equal(await page.locator('body').getAttribute('data-theme'), 'dark');
  const firstWrite = page.waitForRequest(req => req.method() === 'PUT' && req.url().endsWith('/workspace/document'));
  await input.fill('First');
  await hidePage();
  await firstWrite;
  await input.fill('Latest');
  await logout.click();
  assert.equal(await logout.isDisabled(), true);
  assert.deepEqual(events, ['First']);
  releaseWrite();
  await page.locator('#auth-sync-status').filter({ hasText: 'retry' }).waitFor();
  assert.deepEqual(events, ['First', 'Latest']);
  assert.equal(await input.inputValue(), 'Latest');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('jc_documents:a'))[0].text), 'Latest');
  await Promise.all([page.waitForEvent('domcontentloaded'), logout.click()]);
  await page.locator('#auth-google:not([hidden])').waitFor();
  assert.deepEqual(events, ['First', 'Latest', 'Latest', 'logout']);
  assert.equal(await page.evaluate(() => localStorage.getItem('jc_documents:a')), null);

  await page.locator('#page-nav-tutor').click();
  await page.locator('#tutor-view-sessions').click();
  await page.evaluate(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = async function () {
      this.muted = true;
      await play.call(this);
      if (this.src.startsWith('blob:')) window.guestClipPlayed = true;
    };
  });
  await page.locator('[data-clip-id="clip"]').click();
  await page.waitForFunction(() => window.guestClipPlayed);

  // Sign out directly after typing, before the normal save timer fires.
  signedIn = true;
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#composer-input').value === 'Start');
  await input.fill('Before debounce');
  assert.equal(events.length, 4);
  await Promise.all([page.waitForEvent('domcontentloaded'), logout.click()]);
  assert.deepEqual(events.slice(4), ['Before debounce', 'logout']);
  await page.locator('#auth-google:not([hidden])').waitFor();

  // A background save must use the encoded body size and retain a rejected keepalive for sign-out.
  signedIn = true;
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#composer-input').value === 'Start');
  await page.evaluate(() => {
    const send = window.fetch;
    window.backgroundWrites = [];
    window.fetch = async (url, options) => {
      if (url === '/api/workspace/document' && options?.method === 'PUT') {
        window.backgroundWrites.push(options.keepalive);
        if (options.keepalive) throw new TypeError('Offline during background save');
      }
      return send(url, options);
    };
  });
  const large = '語'.repeat(22000);
  const saved = page.waitForResponse(res => res.request().method() === 'PUT' && res.url().endsWith('/workspace/document'));
  await input.fill(large);
  await hidePage();
  await saved;
  assert.equal(events.at(-1), large);
  await input.fill('Offline edit');
  await hidePage();
  await page.locator('#auth-sync-status').filter({ hasText: 'Offline during background save' }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.backgroundWrites), [false, true]);
  await Promise.all([page.waitForEvent('domcontentloaded'), logout.click()]);
  assert.deepEqual(events.slice(-2), ['Offline edit', 'logout']);
  assert.deepEqual(errors, []);
});

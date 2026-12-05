// Wyze answering a full login with a bare HTTP error instead of an error message:
// 400 for a wrong password, 429 when it limits logins. Seen from the real Wyze in 1.4.0,
// where every status check then tried to log in again.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { PyWorker } from '../dist/pyWorker.js';
import { fakeWyze, PYTHON, HELPERS, sleep } from './setup.mjs';

const W = fakeWyze();
const workers = [];
const NICK = "Robby O'Vac";
function worker(secrets = () => W.secrets()) {
  const w = new PyWorker({ python: PYTHON, script: path.join(HELPERS, 'wyze_worker.py'), secrets, timeoutMs: 20_000, log: () => {} });
  workers.push(w);
  return w;
}
const attempts = () => W.read().login_attempts ?? 0;
after(() => { workers.forEach((w) => w.stop()); W.cleanup(); });
beforeEach(() => {   // every test starts without a saved login or a recorded failure
  for (const f of [W.tokenFile, `${W.tokenFile}.loginfail`]) {
    fs.rmSync(f, { force: true });
  }
  W.set({ login_fault: null, retry_after: null });
});

test('HTTP 400 at login: a clear failure, then no more logins for 15 min', async () => {
  W.set({ login_fault: 'http400' });
  const w = worker();
  const r = await w.request('getVacuumStatus', [NICK]);
  assert.equal(r.stderr, 'Wyze login failed: Wyze refused the login (HTTP 400). Check the username, password, Key Id, ' +
    'Api Key and 2FA seed (or their files)');
  const n = attempts();
  for (let i = 0; i < 3; i++) {
    assert.match((await w.request('getVacuumStatus', [NICK])).stderr, /\(HTTP 400\).*\(not retrying for 15 min, or until the plugin settings change\)/);
  }
  assert.equal(attempts(), n, 'no login tried while paused');
});

test('HTTP 400 at login: changed settings are tried at once', async () => {
  W.set({ login_fault: 'http400' });
  assert.match((await worker().request('getVacuumStatus', [NICK])).stderr, /HTTP 400/);
  W.set({ login_fault: null });
  const r = await worker(() => ({ ...W.secrets(), WYZE_KEY_ID: 'another-key-id' })).request('getVacuumStatus', [NICK]);
  assert.equal(r.ok, true, r.stderr);
});

test('HTTP 429 at login: waits as long as Wyze asks, then logs in', async () => {
  W.set({ login_fault: 'http429', retry_after: 3 });
  const w = worker();
  assert.equal((await w.request('getVacuumStatus', [NICK])).stderr,
    'Wyze is limiting logins after too many recent attempts (HTTP 429); trying again in 3 s');
  const n = attempts();
  assert.match((await w.request('getVacuumStatus', [NICK])).stderr, /\(HTTP 429\) \(not retrying for [123] s\)$/);
  assert.equal(attempts(), n, 'paused, not retried');
  W.set({ login_fault: null });
  await sleep(3200);
  const r = await w.request('getVacuumStatus', [NICK]);
  assert.equal(r.ok, true, r.stderr);
  assert.equal(attempts(), n + 1);
  assert.equal(fs.existsSync(`${W.tokenFile}.loginfail`), false, 'a good login clears the pause');
});

test('HTTP 429 without a usable Retry-After: a one-minute pause, not 15 min', async () => {
  for (const retryAfter of [null, 'soon', 0, 99999]) {
    fs.rmSync(`${W.tokenFile}.loginfail`, { force: true });
    W.set({ login_fault: 'http429', retry_after: retryAfter });
    assert.match((await worker().request('getVacuumStatus', [NICK])).stderr, /trying again in 60 s$/, String(retryAfter));
    assert.equal(JSON.parse(fs.readFileSync(`${W.tokenFile}.loginfail`, 'utf8')).wait, 60);
  }
});

test('server errors and network trouble at login are not paused: tried again at the next request', async () => {
  for (const fault of ['http503', 'network']) {
    W.set({ login_fault: fault });
    const w = worker();
    assert.equal((await w.request('getVacuumStatus', [NICK])).ok, false, fault);
    const n = attempts();
    await w.request('getVacuumStatus', [NICK]);
    assert.equal(attempts(), n + 1, `${fault}: tried again`);
    assert.equal(fs.existsSync(`${W.tokenFile}.loginfail`), false, `${fault}: no pause recorded`);
  }
});

test('a pause file from 1.4.0 (no "wait") still means 15 min', async () => {
  W.set({ login_fault: 'http400' });
  await worker().request('getVacuumStatus', [NICK]);
  const f = `${W.tokenFile}.loginfail`;
  const old = JSON.parse(fs.readFileSync(f, 'utf8'));
  delete old.wait;
  fs.writeFileSync(f, JSON.stringify(old));
  assert.match((await worker().request('getVacuumStatus', [NICK])).stderr, /not retrying for 15 min/);
});

// The pause file, for tests that move a recorded pause into the past.
const failFile = () => `${W.tokenFile}.loginfail`;
const readFail = () => JSON.parse(fs.readFileSync(failFile(), 'utf8'));
function endPause() {
  const d = readFail();
  fs.writeFileSync(failFile(), JSON.stringify({ ...d, at: Date.now() / 1000 - d.wait - 1 }));
}

test('the whole pause is kept, even a short one (no rounding off the end)', async () => {
  // 1.4.1's first draft rounded the start down and the rest down too: a 2 s pause lasted
  // under a second, a 1 s pause not at all.
  W.set({ login_fault: 'http429', retry_after: 2 });
  const w = worker();
  assert.match((await w.request('getVacuumStatus', [NICK])).stderr, /trying again in 2 s$/);
  const n = attempts();
  assert.match((await w.request('getVacuumStatus', [NICK])).stderr, /not retrying for [12] s\)$/);
  assert.equal(attempts(), n);
});

test('429s in a row without Retry-After: the pause doubles, up to 15 min', async () => {
  W.set({ login_fault: 'http429' });
  const w = worker();
  const waits = [];
  for (let i = 0; i < 6; i++) {
    await w.request('getVacuumStatus', [NICK]);
    waits.push(readFail().wait);
    endPause();
  }
  assert.deepEqual(waits, [60, 120, 240, 480, 900, 900]);
  // A 429 long after the last one starts again at a minute
  fs.writeFileSync(failFile(), JSON.stringify({ ...readFail(), at: Date.now() / 1000 - 3600 }));
  await w.request('getVacuumStatus', [NICK]);
  assert.equal(readFail().wait, 60);
});

test('a 429 pause is kept when the settings change (it is about how often, not what)', async () => {
  W.set({ login_fault: 'http429', retry_after: 30 });
  await worker().request('getVacuumStatus', [NICK]);
  const n = attempts();
  const r = await worker(() => ({ ...W.secrets(), WYZE_KEY_ID: 'another-key-id' })).request('getVacuumStatus', [NICK]);
  assert.match(r.stderr, /\(HTTP 429\) \(not retrying for \d+ s\)$/);
  assert.equal(attempts(), n);
});

test('Retry-After as an HTTP date is understood', async () => {
  W.set({ login_fault: 'http429', retry_after: new Date(Date.now() + 10_000).toUTCString() });
  assert.match((await worker().request('getVacuumStatus', [NICK])).stderr, /trying again in (9|10|11) s$/);
  const wait = readFail().wait;
  assert.ok(wait > 8 && wait <= 11, String(wait));
});

test('minutes are rounded up: 120 s is "2 min", 300 s "5 min"', async () => {
  for (const [retryAfter, shown] of [[120, '2 min'], [300, '5 min']]) {
    fs.rmSync(failFile(), { force: true });
    W.set({ login_fault: 'http429', retry_after: retryAfter });
    assert.match((await worker().request('getVacuumStatus', [NICK])).stderr, new RegExp(`trying again in ${shown}$`));
  }
});

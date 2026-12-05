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
  W.set({ login_fault: 'http429', retry_after: 2 });
  const w = worker();
  assert.equal((await w.request('getVacuumStatus', [NICK])).stderr,
    'Wyze is limiting logins after too many recent attempts (HTTP 429); trying again in 2 s');
  const n = attempts();
  assert.match((await w.request('getVacuumStatus', [NICK])).stderr, /\(HTTP 429\) \(not retrying for [12] s/);
  assert.equal(attempts(), n, 'paused, not retried');
  W.set({ login_fault: null });
  await sleep(2200);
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

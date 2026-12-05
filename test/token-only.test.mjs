// The Python helper running on a saved login alone (no login settings), against the fake Wyze cloud.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { PyWorker } from '../dist/pyWorker.js';
import { fakeWyze, PYTHON, HELPERS } from './setup.mjs';

const W = fakeWyze();
const workers = [];
const NICK = "Robby O'Vac";
const noLogin = () => ({ WYZE_EMAIL: '', WYZE_PASSWORD: '', WYZE_KEY_ID: '', WYZE_API_KEY: '', WYZE_TOTP_KEY: '', WYZE_TOKEN_FILE: W.tokenFile });
function worker(secrets) {
  const w = new PyWorker({ python: PYTHON, script: path.join(HELPERS, 'wyze_worker.py'), secrets, timeoutMs: 20_000, log: () => {} });
  workers.push(w);
  return w;
}
after(() => { workers.forEach((w) => w.stop()); W.cleanup(); });

test('a saved login is used and refreshed without any login settings', async () => {
  assert.equal((await worker(() => W.secrets()).request('getVacuumStatus', [NICK])).ok, true, 'first login saves the tokens');
  const logins = W.read().logins;
  const w = worker(noLogin);
  assert.equal((await w.request('getVacuumStatus', [NICK])).ok, true);
  W.set({ valid_access: 'expired-by-test' });
  const r = await w.request('getVacuumStatus', [NICK]);
  assert.equal(r.ok, true, r.stderr);
  assert.equal(W.read().logins, logins, 'no full login');
});

test('Wyze refusing the saved login with no login settings: says what to enter, sends nothing', async () => {
  const w = worker(noLogin);
  W.set({ valid_access: 'expired-by-test', refresh_fault: 'http401', events: [] });
  const logins = W.read().logins;
  const r = await w.request('vacuumStartClean', [NICK]);
  assert.equal(r.ok, false);
  assert.equal(r.stderr, 'Wyze ended the saved login and a new login is needed. Fix or enter username, password, key_id, api_key ' +
    'in the plugin settings (password and api_key may also be given as files) and restart the plugin.');
  assert.deepEqual([W.read().logins, W.events()], [logins, []]);
  W.set({ refresh_fault: null });
});

test('the saved login is kept after a refusal, so a later good refresh still works', async () => {
  const w = worker(noLogin);
  W.set({ valid_access: 'expired-by-test', refresh_fault: 'http401' });
  assert.equal((await w.request('getVacuumStatus', [NICK])).ok, false);
  assert.ok(fs.existsSync(W.tokenFile), 'tokens not deleted');
  W.set({ refresh_fault: null });
  const r = await w.request('getVacuumStatus', [NICK]);
  assert.equal(r.ok, true, r.stderr);
});

test('a password file that can\'t be read is named as such, even with the other settings present', async () => {
  const w = worker(() => ({ ...W.secrets(''), WYZE_UNREADABLE: 'password' }));
  W.set({ valid_access: 'expired-by-test', refresh_fault: 'http401' });
  const r = await w.request('getVacuumStatus', [NICK]);
  assert.equal(r.stderr, 'Wyze ended the saved login and a new login is needed. Fix or enter passwordFile (can\'t be read, ' +
    'see the plugin\'s startup log) in the plugin settings and restart the plugin.');
  W.set({ refresh_fault: null });
});

test('a refused refresh with the login settings present still logs in (no change)', async () => {
  const w = worker(() => W.secrets());
  W.set({ valid_access: 'expired-by-test', refresh_fault: 'http401' });
  const logins = W.read().logins;
  const r = await w.request('getVacuumStatus', [NICK]);
  assert.equal(r.ok, true, r.stderr);
  assert.equal(W.read().logins, logins + 1);
  W.set({ refresh_fault: null });
});

test('no saved login and no settings: the plain "missing" message, as before', async () => {
  fs.rmSync(W.tokenFile, { force: true });
  const r = await worker(noLogin).request('getVacuumStatus', [NICK]);
  assert.equal(r.stderr, 'Missing Wyze settings: username, password, key_id, api_key');
});

// The long-running Python helper (src/pyWorker.ts + py_helpers/wyze_worker.py) against the fake Wyze cloud.
import { inflateSync } from 'node:zlib';
import { pack, wyzeMap } from './wyze-map.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import { spawnSync } from 'child_process';
import path from 'path';
import { PyWorker } from '../dist/pyWorker.js';
import { fakeWyze, PYTHON, HELPERS, sleep } from './setup.mjs';

const W = fakeWyze();
const logs = [];
const workers = [];
const NICK = "Robby O'Vac";
function worker(password = 'pw', timeoutMs = 20_000) {
  const w = new PyWorker({ python: PYTHON, script: path.join(HELPERS, 'wyze_worker.py'), secrets: () => W.secrets(password),
    timeoutMs, log: (m) => logs.push(m) });
  workers.push(w);
  return w;
}
after(() => { workers.forEach((w) => w.stop()); W.cleanup(); });

test('status with parts and the clean\'s time and area; unusable figures are left out', async () => {
  W.set({ parts: { filter: 12, side_brush: '7', main_brush: -1 }, clean_time: 24, clean_size: 'x' });
  const r = await worker().request('getVacuumStatus', [NICK]);
  assert.equal(r.stdout, 'VacuumMode.IDLE:90:True:None:None:None::None:filter,12,150;side_brush,7,200:24::\n');
  W.set({ parts: null, clean_time: null, clean_size: null });
});

test('recent cleans: only as many as asked, newest first; a slow or odd answer is given up quickly', async () => {
  process.env.WYZE_RECORDS_TIME_LIMIT = '1';
  const w = worker();
  const ask = () => w.request('getVacuumRecords', [NICK, '2']);
  W.set({ records: [1, 3, 2].map((t) => ({ timeBegin: t, cleanTime: t, cleanSize: 100 })) });
  assert.deepEqual(await ask(), { ok: true, stdout: '3:3:100:::\n2:2:100:::\n', stderr: '' });
  W.set({ records_hold: 8 });
  const began = Date.now();
  assert.match((await ask()).stderr, /no answer within 1 s/);
  assert.ok(Date.now() - began < 5000);
  W.set({ records_hold: 0, records: null });
  assert.match((await ask()).stderr, /no cleaning history/);
  assert.equal((await w.request('getVacuumStatus', [NICK])).ok, true, 'the helper goes on');
  delete process.env.WYZE_RECORDS_TIME_LIMIT;
});

test('live map: the floor as a picture, its names, dock and path, y downwards; anything else is an error', async () => {
  const w = worker();
  const ask = async (live_map) => {
    W.set({ live_map });
    return w.request('getVacuumLiveMap', [NICK]);
  };
  const r = await ask(wyzeMap({ clean: 77, uploaded: 1234, path: [[0.5, 0.5, 0], [1, 1.25, 1]] }));
  assert.equal(r.ok, true, r.stderr);
  const { picture, ...map } = JSON.parse(r.stdout);
  assert.deepEqual(map, { left: 0, top: -2.05, width: 4, height: 2.05, rooms: [['Kitchen', 1, -1], ['Den', 3, -1]], dock: [0.5, -0.5],
    clean: 77, path: [[0.5, -0.5, 0], [1, -1.25, 1]], pose: 2, place: [1, -1.25], uploaded: 1234 });
  const png = Buffer.from(picture, 'base64');
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [80, 41]);
  const data = png.indexOf('IDAT');
  const rows = inflateSync(png.subarray(data + 4, data + 4 + png.readUInt32BE(data - 4)));
  const at = (row, column) => rows[row * 81 + 1 + column];
  assert.deepEqual([at(0, 0), at(20, 5), at(2, 77), at(38, 77)], [3, 1, 2, 1], 'wall, floor, the unexplored corner on top');
  const colours = png.subarray(png.indexOf('tRNS') + 4);
  assert.deepEqual([...colours.subarray(0, 4)], [0, 255, 255, 255], 'outside is see-through');
  const plain = JSON.parse((await ask(wyzeMap())).stdout);
  assert.deepEqual([plain.path, plain.place, plain.pose], [[], null, 0]);

  const wrong = [null, '', 'nonsense', pack(Buffer.from('nonsense')), pack(Buffer.alloc(6_100_000)), wyzeMap({ grid: Buffer.alloc(9) }), wyzeMap({ grid: Buffer.alloc(104 * 90) }), wyzeMap({ grid: Buffer.alloc(5000, 11), across: 5000, down: 1 }), 7, {}];
  for (const live_map of wrong) {
    const bad = await ask(live_map);
    assert.equal(bad.ok, false);
    assert.match(bad.stderr, /no current map|can't be read/);
  }
});

test('position: in metres, y downwards; "none" when Wyze gives none', async () => {
  const w = worker();
  const ask = async (position) => {
    W.set({ position });
    return (await w.request('getVacuumPosition', [NICK])).stdout.trim();
  };
  const here = { x: 1.23456, y: 0.5, task_id: 77, pose_id: 9, is_show: 1 };
  assert.equal(await ask([here]), '1.23:-0.5:9:77:1');
  assert.equal(await ask([{ ...here, y: -2, is_show: 0 }]), '1.23:2.0:9:77:0');
  assert.equal(await ask([{ ...here, y: 0 }]), '1.23:0.0:9:77:1');
  for (const none of [null, [], [null], 'x', [{ ...here, x: null }], [{ ...here, x: 1e9 }], [{ ...here, pose_id: undefined }]]) {
    assert.equal(await ask(none), 'none', JSON.stringify(none));
  }
});

test('room: worked out from the position and the map in every status check', async () => {
  const w = worker();
  const at = async (x, y, more = {}) => {
    W.set({ position: [{ x, y, task_id: 1, pose_id: 1, is_show: 1, ...more.position }], live_map: more.map === undefined ? wyzeMap() : more.map, live_map_name: more.floor ?? 'Main Floor' });
    const r = await w.request('getVacuumStatus', [NICK]);
    assert.equal(r.ok, true, r.stderr);
    return r.stdout.trimEnd().split(':').slice(11).join(':');
  };
  assert.equal(await at(1, 1), 'Kitchen\tMain Floor');
  assert.equal(await at(3, 1, { floor: ' Up:  stairs ' }), 'Den\tUp: stairs');
  assert.equal(await at(0.02, 1), 'Kitchen\tMain Floor', 'on the wall');
  assert.equal(await at(3.65, 1.85), 'Den\tMain Floor', 'by the corner not explored');
  assert.equal(await at(1, 1, { position: { is_show: 0 } }), '', 'only driving');
  assert.equal(await at(1.98, 0.02), 'Kitchen\tMain Floor', 'on the wall, more of the kitchen around');
  assert.equal(await at(-0.9, -0.9), '', 'outside');
  for (const [x, y] of [[-500, 1], [500, 1], [null, 1], ['nan', 1], ['inf', 1]]) {
    assert.equal(await at(x, y), '', `${x}`);
  }
  assert.equal(await at(1, 1, { map: null }), '');
  assert.equal(await at(1, 1, { map: 'nonsense' }), '');
  W.set({ position: null });
  assert.match((await w.request('getVacuumStatus', [NICK])).stdout, /::\n$/);
});

test('map of a past clean: a picture only, not too large, over https, and its link is never shown', async () => {
  process.env.WYZE_RECORDS_TIME_LIMIT = '1';
  const link = 'https://maps.example/plan?signature=secret';
  const PNG = '\x89PNG\r\n\x1a\nx';
  const w = worker();
  const ask = async (files, more = {}) => {
    W.set({ records: [{ timeBegin: 7, map_img_big_url: more.link ?? link }], files, files_hold: more.hold ?? 0 });
    return w.request('getVacuumRunMap', [NICK, '7']);
  };
  assert.equal((await ask({ [link]: PNG })).ok, true);
  assert.equal((await ask({ [link]: { to: '/other' }, 'https://maps.example/other': PNG })).ok, true, 'a redirect');
  const refused = [
    [{}],
    [{ [link]: 403 }],
    [{ [link]: '<html>signed out</html>' }],
    [{ [link]: PNG + 'x'.repeat(4_000_000) }],
    [{ 'http://maps.example/plan': PNG }, { link: 'http://maps.example/plan' }],
    [{ [link]: { to: 'http://127.0.0.1/internal' }, 'http://127.0.0.1/internal': PNG }],
    [{ [link]: { to: link } }],
  ];
  for (const [files, more] of refused) {
    const r = await ask(files, more);
    assert.equal(r.ok, false, JSON.stringify(files).slice(0, 80));
    assert.match(r.stderr, /no map picture/);
  }
  const began = Date.now();
  assert.match((await ask({ [link]: PNG }, { hold: 6 })).stderr, /no answer within 1 s/);
  assert.ok(Date.now() - began < 4000, 'the time limit holds, also over several addresses');
  W.set({ files_hold: 0, files: { [link]: PNG }, records_paged: true, records: [...Array.from({ length: 9 }, (_, i) => ({ timeBegin: 100 + i })), { timeBegin: 7, map_img_big_url: link }] });
  assert.equal((await w.request('getVacuumRunMap', [NICK, '7'])).ok, true, 'newer cleans since');
  assert.equal((await w.request('getVacuumRunMap', [NICK, '8'])).ok, false, 'another clean');
  assert.ok(!JSON.stringify(logs).includes('maps.example'), 'nor in the log');
  W.set({ records_paged: false });
  delete process.env.WYZE_RECORDS_TIME_LIMIT;
});

test('status, refused command, unknown command, usage error', async () => {
  const w = worker();
  assert.deepEqual(await w.request('getVacuumStatus', [NICK]), { ok: true, stdout: 'VacuumMode.IDLE:90:True:None:None:None::None::::\n', stderr: '' });
  assert.deepEqual(await w.request('vacuumPauseSweep', [NICK]), { ok: false, stdout: '', stderr: 'RoboVac is docked (not sweeping)....' });
  assert.equal((await w.request('nope', [])).stderr, "Unknown helper command 'nope'");
  assert.match((await w.request('vacuumSetSuction', ['x'])).stderr, /^USAGE: vacuumSetSuction.py/);
  W.set({ suction: 'quiet', battery: 42 });
  assert.equal((await w.request('getVacuumStatus', [NICK])).stdout, 'VacuumMode.IDLE:42:True:None:quiet:None::None::::\n');
  // Wyze's connection state and when it last changed (seconds since the epoch)
  W.set({ online: false, online_since: 1762149619 });
  assert.equal((await w.request('getVacuumStatus', [NICK])).stdout, 'VacuumMode.IDLE:42:True:None:quiet:False:1762149619:None::::\n');
  W.set({ online: true });
  assert.match((await w.request('getVacuumStatus', [NICK])).stdout, /:quiet:True:1762149619:None::::\n$/);
  W.set({ online: null });   // reported without a value: unknown, treated as online
  assert.match((await w.request('getVacuumStatus', [NICK])).stdout, /:quiet:None::None::::\n$/);
});

test('a warning logged by wyze-sdk does not turn a successful command into a failure', async () => {
  const w = worker();
  W.set({ sdk_warning: true, mode: 'SWEEPING' });
  const status = await w.request('getVacuumStatus', [NICK]);
  W.clearEvents();
  const pause = await w.request('vacuumPauseSweep', [NICK]);
  W.set({ sdk_warning: false, mode: 'IDLE' });
  assert.equal(status.ok, true, status.stderr);
  assert.match(status.stdout, /^VacuumMode.SWEEPING:/);
  assert.equal(pause.ok, true, pause.stderr);
  assert.deepEqual(W.events(), ['pause']);
});

test('rooms are tab-separated, so names may contain ":"', async () => {
  const r = await worker().request('getVacuumFloors', [NICK]);
  assert.deepEqual(r.stdout.trim().split('\n'),
    ['*Entire Floor*\tMain Floor', 'Kitchen\tMain Floor', 'Living Room\tMain Floor', 'Den: East\tMain Floor', '*Entire Floor*\tUp: stairs', 'Bed\tUp: stairs', 'Kitchen\tUp: stairs']);
});

test('requests sent together are all answered, in order', async () => {
  const w = worker();
  const rs = await Promise.all(['getVacuumFloors', 'getVacuumStatus', 'getVacuumDeviceList'].map((c, i) => w.request(c, i === 2 ? [] : [NICK])));
  assert.deepEqual(rs.map((r) => r.ok), [true, true, true]);
  assert.equal(rs[2].stdout.trim(), `${NICK}:JA_RO2_TEST`);
});

test('credentials are not in the worker\'s environment, command line or the log', async () => {
  const w = worker();
  await w.request('getVacuumStatus', [NICK]);
  const pid = w['child'].pid;
  if (fs.existsSync(`/proc/${pid}/environ`)) {
    assert.equal(fs.readFileSync(`/proc/${pid}/environ`, 'utf8').includes('SECRET-API-KEY-123'), false);
    assert.equal(fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('SECRET-API-KEY-123'), false);
  }
  assert.equal(logs.some((l) => l.includes('SECRET-API-KEY-123')), false);
});

test('a hung request times out and the next one gets a fresh worker', async () => {
  const w = worker('pw', 3000);
  await w.request('getVacuumStatus', [NICK]);
  const pid = w['child'].pid;
  fs.rmSync(W.tokenFile + '.devices.json', { force: true });   // make the next call list devices (which hangs)
  W.set({ hold: 6 });
  const r = await w.request('getVacuumDeviceList', []);
  assert.equal(r.ok, false);
  assert.match(r.stderr, /No answer from the Wyze helper within 3 s/);
  W.set({ hold: 0 });
  const r2 = await w.request('getVacuumStatus', [NICK]);
  assert.equal(r2.ok, true);
  assert.notEqual(w['child'].pid, pid);
});

test('the timeout counts only the time a request is being worked on, not time waiting behind others', async () => {
  const w = worker('pw', 3000);
  await w.request('getVacuumStatus', [NICK]);
  const pid = w['child'].pid;
  W.set({ hold: 2 });   // each device listing takes 2 s: two in a row take 4 s, more than the 3 s timeout
  const listing = () => { fs.rmSync(W.tokenFile + '.devices.json', { force: true }); return w.request('getVacuumDeviceList', []); };
  const [a, b] = await Promise.all([listing(), listing()]);
  W.set({ hold: 0 });
  assert.deepEqual([a.ok, b.ok], [true, true], `${a.stderr} ${b.stderr}`);
  assert.equal(w['child'].pid, pid, 'no restart');
});

test('a timed-out request does not take the requests waiting behind it down with it', async () => {
  const w = worker('pw', 3000);
  await w.request('getVacuumStatus', [NICK]);
  fs.rmSync(W.tokenFile + '.devices.json', { force: true });
  W.set({ hold: 6 });
  const hung = w.request('getVacuumDeviceList', []);
  const next = w.request('getVacuumStatus', [NICK]);
  await sleep(1000);
  W.set({ hold: 0 });
  assert.equal((await hung).ok, false);
  assert.equal((await next).ok, true, 'sent to the new worker');
});

test('a crashed worker is started again on the next request', async () => {
  const w = worker();
  await w.request('getVacuumStatus', [NICK]);
  process.kill(w['child'].pid, 'SIGKILL');
  await sleep(300);
  assert.equal((await w.request('getVacuumStatus', [NICK])).ok, true);
});

test('stop() ends the worker; later requests fail cleanly', async () => {
  const w = worker();
  await w.request('getVacuumStatus', [NICK]);
  const child = w['child'];
  w.stop();
  await sleep(1000);
  assert.equal(child.exitCode, 0);
  assert.equal((await w.request('getVacuumStatus', [NICK])).stderr, 'The plugin is shutting down');
});

test('expired token is refreshed once, not a new login', async () => {
  const w = worker();
  await w.request('getVacuumStatus', [NICK]);
  const before = W.read();
  W.set({ valid_access: 'expired-by-test' });
  assert.equal((await w.request('getVacuumStatus', [NICK])).ok, true);
  assert.equal(W.read().logins, before.logins);
  assert.equal(W.read().refreshes, (before.refreshes ?? 0) + 1);
});

test('a login that cannot be saved (disk full, read-only) is kept in memory: no password login per request', async () => {
  const blocker = path.join(W.dir, 'not-a-folder');
  fs.writeFileSync(blocker, 'x');   // the token file's folder can't be created, even as root
  const w = new PyWorker({ python: PYTHON, script: path.join(HELPERS, 'wyze_worker.py'),
    secrets: () => ({ ...W.secrets(), WYZE_TOKEN_FILE: path.join(blocker, 'tokens.json') }), timeoutMs: 20_000, log: (m) => logs.push(m) });
  workers.push(w);
  const n = logs.length;
  const before = W.read().logins ?? 0;
  for (let i = 0; i < 3; i++) {
    const r = await w.request('getVacuumStatus', [NICK]);
    assert.equal(r.ok, true, r.stderr);
  }
  assert.equal(W.read().logins, before + 1, 'one login, then the tokens in memory');
  W.set({ valid_access: 'expired-by-test' });
  const refreshes = W.read().refreshes ?? 0;
  assert.equal((await w.request('getVacuumStatus', [NICK])).ok, true);
  assert.deepEqual([W.read().logins, W.read().refreshes], [before + 1, refreshes + 1], 'refreshed, not a new login');
  assert.equal(logs.slice(n).filter((l) => l.includes('Could not save the Wyze login')).length, 1, 'said once');
});

test('a tokenFile in an existing folder leaves that folder\'s permissions alone; files are owner-only', async () => {
  const dir = path.join(W.dir, 'shared');
  fs.mkdirSync(dir, { mode: 0o755 });
  fs.chmodSync(dir, 0o755);
  const tokenFile = path.join(dir, 'tokens.json');
  const w = new PyWorker({ python: PYTHON, script: path.join(HELPERS, 'wyze_worker.py'),
    secrets: () => ({ ...W.secrets(), WYZE_TOKEN_FILE: tokenFile }), timeoutMs: 20_000, log: (m) => logs.push(m) });
  workers.push(w);
  assert.equal((await w.request('getVacuumStatus', [NICK])).ok, true);
  assert.equal(fs.statSync(dir).mode & 0o777, 0o755, 'folder not locked down');
  assert.equal(fs.statSync(tokenFile).mode & 0o777, 0o600);
  const own = path.join(W.dir, 'new', 'wyze-robovac');   // a folder the plugin creates: owner-only
  const w2 = new PyWorker({ python: PYTHON, script: path.join(HELPERS, 'wyze_worker.py'),
    secrets: () => ({ ...W.secrets(), WYZE_TOKEN_FILE: path.join(own, 'tokens.json') }), timeoutMs: 20_000, log: (m) => logs.push(m) });
  workers.push(w2);
  assert.equal((await w2.request('getVacuumStatus', [NICK])).ok, true);
  assert.equal(fs.statSync(own).mode & 0o777, 0o700);
});

test('a refresh Wyze refuses (error code or HTTP 401) leads to a password login; a network error or 503 does not', async () => {
  const w = worker();
  assert.equal((await w.request('getVacuumStatus', [NICK])).ok, true);
  const expire = (fault) => W.set({ valid_access: 'expired-by-test', refresh_fault: fault });
  for (const fault of ['network', 'http503']) {
    expire(fault);
    const logins = W.read().logins;
    const r = await w.request('getVacuumStatus', [NICK]);
    assert.equal(r.ok, false, fault);
    assert.equal(W.read().logins, logins, `no password login after ${fault}`);
  }
  expire('http401');
  const logins = W.read().logins;
  const r = await w.request('getVacuumStatus', [NICK]);
  assert.equal(r.ok, true, r.stderr);
  assert.equal(W.read().logins, logins + 1, 'refused refresh: one password login');
  W.set({ refresh_fault: null });
});

test('wrong password: clear error, then no retry for 15 min', async () => {
  fs.rmSync(W.tokenFile, { force: true });
  const w = worker('wrong');
  assert.equal((await w.request('getVacuumStatus', [NICK])).stderr, 'Wyze login failed: The username or password is incorrect.');
  const logins = W.read().logins;
  assert.match((await w.request('getVacuumStatus', [NICK])).stderr, /not retrying for 15 min/);
  assert.equal(W.read().logins, logins);
  w.stop();
  fs.rmSync(W.tokenFile + '.loginfail', { force: true });
  assert.equal((await worker('pw').request('getVacuumStatus', [NICK])).ok, true);
});

test('a failed command with a valid saved vacuum ID is not sent twice', async () => {
  const r = spawnSync(PYTHON, ['-c', `
import sys; sys.path.insert(0, ${JSON.stringify(HELPERS)})
import wyze_auth
from wyze_sdk.errors import WyzeApiError
n = [0]
def body(c):
    n[0] += 1; wyze_auth.find_vacuum_mac(c, "${NICK}"); raise WyzeApiError("device busy", {"code": 3000})
try:
    wyze_auth.run(body)
except SystemExit:
    pass
print(n[0])`], { env: { ...process.env, ...W.secrets() }, encoding: 'utf8' });
  assert.equal(r.stdout.trim(), '1');
  assert.equal(r.stderr.trim(), 'Got an error: device busy');
});

test('a stale saved vacuum ID is looked up again', async () => {
  fs.writeFileSync(W.tokenFile + '.devices.json', JSON.stringify({ [NICK]: 'JA_RO2_OLD' }));
  assert.equal((await worker().request('getVacuumStatus', [NICK])).ok, true);
  assert.equal(JSON.parse(fs.readFileSync(W.tokenFile + '.devices.json', 'utf8'))[NICK], 'JA_RO2_TEST');
});

test('helper scripts still work when run by hand', () => {
  const r = spawnSync(PYTHON, [path.join(HELPERS, 'getVacuumStatus.py'), NICK], { env: { ...process.env, ...W.secrets() }, encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^VacuumMode\.IDLE:/);
});

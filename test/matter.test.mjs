// The plugin as Home sees it: a real Matter server node (strict validation) with the
// vacuum device, driven through the plugin's command handlers, against the fake Wyze cloud.
import { wyzeMap } from './wyze-map.mjs';
import './v4only.cjs';
import '@matter/nodejs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { Environment } from '@matter/general';
import { ServerNode } from '@matter/node';
import { DeviceTypeId, VendorId } from '@matter/types/datatype';
import { AnsiLogger, LogLevel } from 'matterbridge/logger';
import initializePlugin from '../dist/index.js';
import { fakeWyze, PYTHON, ROOT, sleep } from './setup.mjs';

// Short waits for the floor-switch retry in vacuumStartSweep.py.
process.env.WYZE_MAP_SWITCH_POLL = '0.2';
process.env.WYZE_MAP_SWITCH_WAIT = '2';

const W = fakeWyze();
const S = { Stopped: 0, Running: 1, Paused: 2, Error: 3, SeekingCharger: 64, Charging: 65, Docked: 66 };
const CLEAN = { 1: 'Standard', 3: 'Quiet', 4: 'Strong' };
const RVC_CLEAN_MODE = 0x55;
const SERVICE_AREA = 0x150;
const lines = [];
let server, p, dev, log, cfg, mbForTests;

const op = () => dev.state.rvcOperationalState.operationalState;
const runMode = () => dev.state.rvcRunMode.currentMode;
const areas = () => dev.state.serviceArea.supportedAreas.map((a) => `${a.areaId}:${a.areaInfo.locationInfo.locationName}@${a.mapId}`);
async function poll(state) {   // the vacuum changes; the next status check runs
  if (state) {
    W.set(state);
  }
  await p.getStatus();
}

before(async () => {
  const env = Environment.default;
  env.vars.set('path.root', path.join(W.dir, 'matter'));
  env.vars.set('runtime.signals', false);
  env.vars.set('endpoint.validation', 'strict');
  env.vars.set('log.level', 5);
  server = await ServerNode.create({
    id: 'WyzeTest', environment: env, network: { port: 5540 + Math.floor(Math.random() * 400) },
    productDescription: { name: 'WyzeTest', deviceType: DeviceTypeId(0x0074), vendorId: VendorId(0xfff1), productId: 0x8000 },
    basicInformation: { vendorId: VendorId(0xfff1), vendorName: 'Test', productId: 0x8000, productName: 'WyzeTest', nodeLabel: 'WyzeTest',
      hardwareVersion: 1, softwareVersion: 1 },
  });
  const home = path.join(W.dir, 'home');
  const mb = {
    systemInformation: { interfaceName: 'eth0', macAddress: 'aa:bb:cc:dd:ee:ff', ipv4Address: '', ipv6Address: '', nodeVersion: '22', hostname: 'pi',
      user: 'mb', osType: 'Linux', osRelease: '6', osPlatform: 'linux', osArch: 'arm', totalMemory: '0', freeMemory: '0', constrainedMemory: '0',
      systemUptime: '0', processUptime: '0', cpuUsage: '0', processCpuUsage: '0', rss: '0', heapTotal: '0', heapUsed: '0' },
    uuid: '0', rootDirectory: home, homeDirectory: home, matterbridgeDirectory: path.join(home, '.matterbridge'),
    matterbridgePluginDirectory: path.join(home, 'Matterbridge'), matterbridgeCertDirectory: path.join(home, '.mattercert'),
    globalModulesDirectory: path.join(home, 'node_modules'), matterbridgeVersion: '3.11.1', matterbridgeLatestVersion: '3.11.1',
    matterbridgeDevVersion: '3.11.1', frontendVersion: '3.11.1', bridgeMode: 'bridge', restartMode: 'none', virtualMode: 'disabled',
    aggregatorVendorId: 0xfff1, aggregatorVendorName: 'Matterbridge', aggregatorProductId: 0x8000, aggregatorProductName: 'MB',
  };
  log = new AnsiLogger({ logName: 'WyzeTest', logLevel: LogLevel.DEBUG });
  for (const lvl of ['info', 'debug', 'notice', 'warn', 'error']) {
    log[lvl] = (...a) => { lines.push(`${lvl}: ${a.map(String).join(' ')}`); };
  }
  cfg = { name: 'matterbridge-wyze-robovac-plus', type: 'DynamicPlatform', whiteList: [], blackList: [], enableServerRvc: true,
    username: 'me', password: 'pw', key_id: 'k', api_key: 'a', totpKey: '', busyStatusCheckRefreshInterval: 45,
    idleStatusCheck1RefreshInterval: 300, idleStatusCheck2RefreshInterval: 60, pythonPath: PYTHON, tokenFile: W.tokenFile,
    path2py_stubs: '/nonexistent', debugLevel: 1 };   // old settings: must be ignored
  mbForTests = mb;
  p = initializePlugin(mb, log, cfg);
  p.registerDevice = async (d) => { dev = d; await server.add(d); };
  p.ready = Promise.resolve();
  p.clearSelect = async () => {};
  p.setSelectDevice = () => {};
  p.validateDevice = () => true;
  p.startStatusLoop = async () => {};   // tests drive status checks themselves
  await p.onStart('test');
});

after(async () => {
  p.stopping = true;
  await p.onShutdown('test end').catch(() => {});
  await server.close().catch(() => {});
  W.cleanup();
});

test('device passes strict Matter validation; rooms and floors from Wyze', () => {
  assert.ok(dev, 'device registered');
  // No "*Entire Floor*" in the list, but IDs as before it was hidden (1 and 5 were the floors).
  assert.deepEqual(areas(), ['2:Kitchen@1', '3:Living Room@1', '4:Den: East@1', '6:Bed@2', '7:Kitchen@2']);
  assert.deepEqual(dev.state.serviceArea.supportedMaps.map((m) => m.name), ['Main Floor', 'Up: stairs']);
  assert.equal(cfg.debugLevel, undefined);
  assert.equal(cfg.path2py_stubs, undefined);
});

test('every Wyze mode maps to the right Home state', async () => {
  p.commandGraceUntil = 0;
  const cases = [
    [{ mode: 'SWEEPING', battery: 80, charging: false }, S.Running, 2, 45],
    [{ mode: 'PAUSE' }, S.Paused, 2, 45],
    [{ mode: 'RETURNING_TO_CHARGE' }, S.SeekingCharger, 1, 45],
    [{ mode: 'DOCKED_NOT_COMPLETE', battery: 30, charging: true }, S.Charging, 2, 60],
    [{ mode: 'IDLE', battery: 55, charging: true }, S.Charging, 1, 60],
    [{ mode: 'IDLE', battery: 100, charging: true }, S.Docked, 1, 300],
    [{ mode: 'CLEANING', battery: 99, charging: false }, S.Running, 2, 45],
  ];
  for (const [state, opState, mode, interval] of cases) {
    await poll(state);
    assert.deepEqual([op(), runMode(), p.statusRefreshInterval], [opState, mode, interval], JSON.stringify(state));
  }
});

test('a Wyze fault shows as a Home error, but not once docked', async () => {
  await poll({ mode: 'SWEEPING', charging: false, fault: 'COLLISION_EXCEPTION' });
  assert.equal(op(), S.Error);
  assert.equal(dev.state.rvcOperationalState.operationalError.errorStateId, 65);   // Stuck
  await poll({ mode: 'IDLE', charging: true });
  assert.notEqual(op(), S.Error);
  await poll({ fault: null });
});

test('status page: GET api/vacuum shows what Home shows; nothing else is served', async () => {
  const page = () => p.onFetch('GET', 'vacuum');
  // Exactly these fields: no setting, login detail or token can be part of the answer.
  const KEYS = ['battery', 'charging', 'checkedAt', 'clean', 'fault', 'floors', 'parts', 'problem', 'ready', 'records', 'runMode', 'state', 'suction', 'totals', 'version'];

  await poll({ mode: 'SWEEPING', battery: 80, charging: false, suction: 'quiet', fault: null });
  let s = await page();
  assert.deepEqual(Object.keys(s).sort(), KEYS);
  assert.deepEqual([s.ready, s.state, s.battery, s.charging, s.suction, s.problem, s.fault], [true, 'cleaning', 80, 'not charging', 'Quiet', null, null]);
  assert.equal(s.runMode, dev.state.rvcRunMode.supportedModes.find((m) => m.mode === runMode()).label);
  assert.ok(Date.now() - s.checkedAt < 5000, 'checked just now');
  assert.match(s.version, /^\d+\.\d+\.\d+/);
  assert.deepEqual(s.floors.map((f) => [f.name, f.rooms.map((r) => r.name)]),
    [['Main Floor', ['Kitchen', 'Living Room', 'Den: East']], ['Up: stairs', ['Bed', 'Kitchen']]]);
  const json = JSON.stringify(s);
  for (const secret of [W.tokenFile, 'password', 'api_key', 'key_id', 'totp', 'token']) {
    assert.ok(!json.includes(secret), `no ${secret} in the answer`);
  }

  await dev.setAttribute('ServiceArea', 'selectedAreas', [3, 6], log);
  s = await page();
  assert.deepEqual(s.floors.flatMap((f) => f.rooms.filter((r) => r.selected).map((r) => r.name)), ['Living Room', 'Bed']);
  await dev.setAttribute('ServiceArea', 'selectedAreas', [], log);

  await poll({ mode: 'IDLE', battery: 55, charging: true });
  assert.deepEqual([(await page()).state, (await page()).charging], ['charging', 'charging']);
  await poll({ mode: 'IDLE', battery: 100, charging: true });
  assert.deepEqual([(await page()).state, (await page()).charging], ['docked', 'full']);

  await poll({ mode: 'SWEEPING', charging: false, fault: 'COLLISION_EXCEPTION' });
  s = await page();
  assert.deepEqual([s.state, s.fault], ['error', 'COLLISION_EXCEPTION']);
  assert.equal(s.problem, dev.state.rvcOperationalState.operationalError.errorStateDetails);
  assert.ok(s.problem.length > 0);

  await poll({ mode: 'PAUSE', battery: 12, charging: false, online: false, online_since: 1762149619 });   // the fault is still reported
  s = await page();
  assert.deepEqual([s.state, s.fault], ['offline', null], 'a fault from before going offline is not shown');
  assert.match(s.problem, /offline/);
  await poll({ mode: 'IDLE', battery: 60, charging: true, online: true });   // docked, Wyze still reports the fault
  s = await page();
  assert.deepEqual([s.state, s.fault, s.problem], ['charging', null, null], 'nor one Home ignores on the dock');
  await poll({ fault: null });
  await poll({ mode: 'IDLE', battery: 90, charging: true, online: true });
  assert.equal((await page()).state, 'charging');

  // A battery level no status check has given (the first one found the vacuum offline): none, not 0%.
  p.batteryKnown = false;
  assert.deepEqual([(await page()).battery, (await page()).charging], [null, null]);
  p.batteryKnown = true;
  // A fault that is no fault ('0', 'VacuumFaultCode.None') is never shown, even in an error state.
  for (const none of ['0', 'VacuumFaultCode.None']) {
    const keep = p.fault;
    p.fault = none;
    await dev.setAttribute('RvcOperationalState', 'operationalState', S.Error, log);
    assert.equal((await page()).fault, null, none);
    p.fault = keep;
  }
  await poll({ mode: 'IDLE', battery: 90, charging: true, online: true });

  // Read-only: any other method or path gets nothing.
  for (const [method, path] of [['POST', 'vacuum'], ['PUT', 'vacuum'], ['DELETE', 'vacuum'], ['GET', 'devices'], ['GET', undefined]]) {
    assert.equal(await p.onFetch(method, path, {}, { mode: 'SWEEPING' }), undefined, `${method} ${path}`);
  }

  // The device's config button in Matterbridge's Devices list opens the page.
  assert.equal(dev.configUrl, './plugins/matterbridge-wyze-robovac-plus/?device=vacuum');
});

test('status page: hours left on the parts, and none made up when Wyze reports none', async () => {
  const page = () => p.onFetch('GET', 'vacuum');
  assert.deepEqual((await page()).parts, []);
  await poll({ mode: 'IDLE', battery: 90, charging: true, parts: { filter: 12, side_brush: 205 } });
  const parts = [{ name: 'HEPA filter', hoursLeft: 138, lasts: 150 }, { name: 'Edge brush', hoursLeft: 0, lasts: 200 }];
  assert.deepEqual((await page()).parts, parts);
  await poll({ parts: {} });
  assert.deepEqual((await page()).parts, parts, 'an answer without them keeps the last ones');
  await poll({ parts: { filter: 'x', main_brush: -1, side_brush: 0 } });
  assert.deepEqual((await page()).parts, [{ name: 'Edge brush', hoursLeft: 200, lasts: 200 }]);
});

test("status page: the running clean's time and area, never the last clean's", async () => {
  const clean = async (state) => { await poll(state); return (await p.onFetch('GET', 'vacuum')).clean; };
  assert.equal(await clean({ mode: 'IDLE', battery: 100, charging: true, clean_time: 48, clean_size: 5760 }), null, 'docked: the last clean');
  assert.equal(await clean({ mode: 'SWEEPING', charging: false }), null, 'just started: Wyze still reports the last clean');
  assert.deepEqual(await clean({ clean_time: 1, clean_size: 145 }), { minutes: 1, squareMetres: 1.45 });
  assert.deepEqual(await clean({ clean_time: 48, clean_size: 5760 }), { minutes: 48, squareMetres: 57.6 }, 'as long as the last one: still this one');
  assert.deepEqual(await clean({ mode: 'PAUSE', clean_size: null }), { minutes: 48, squareMetres: null });
  assert.deepEqual(await clean({ mode: 'RETURNING_TO_CHARGE', clean_size: 5800 }), { minutes: 48, squareMetres: 58 });
  assert.equal(await clean({ online: false, online_since: 1762149619 }), null);
  assert.equal(await clean({ mode: 'IDLE', online: true, charging: true }), null);
  assert.equal(await clean({ mode: 'SWEEPING', charging: false, clean_time: null, clean_size: null }), null, 'not reported');
  await poll({ mode: 'IDLE', battery: 90, charging: true });
});

test("status page: the last clean's figures stay out when cleans follow each other or Wyze was lost", async () => {
  const clean = async (state) => { await poll(state); return (await p.onFetch('GET', 'vacuum')).clean; };
  const forget = () => Object.assign(p, { lastFigures: [], figuresBefore: [], figureIsNew: [], wasReturning: false });
  const A = { minutes: 48, squareMetres: 57.6 };
  const startA = async () => {
    await poll({ mode: 'IDLE', battery: 90, charging: true, clean_time: 3, clean_size: 300, online: true });
    assert.deepEqual(await clean({ mode: 'SWEEPING', charging: false, clean_time: 48, clean_size: 5760 }), A);
  };
  // Another clean started in the Wyze app on the way back, never seen on the dock.
  await startA();
  assert.deepEqual(await clean({ mode: 'RETURNING_TO_CHARGE' }), A);
  assert.equal(await clean({ mode: 'SWEEPING' }), null);
  assert.deepEqual(await clean({ clean_time: 0 }), { minutes: 0, squareMetres: null }, 'only the figure that is new');
  assert.deepEqual(await clean({ clean_time: 1, clean_size: 90 }), { minutes: 1, squareMetres: 0.9 });
  // Offline during one clean, back during the next.
  await startA();
  await poll({ online: false, online_since: 1762149619 });
  assert.equal(await clean({ online: true }), null);
  // Wyze not answering for a while.
  await startA();
  W.set({ info_error: true });
  for (let i = 0; i < 3; i++) await poll();
  assert.deepEqual([(await p.onFetch('GET', 'vacuum')).state, await clean()], ['unreachable', null]);
  assert.equal(await clean({ info_error: false }), null);
  // An answer without figures just after the start.
  await poll({ mode: 'IDLE', charging: true });
  assert.equal(await clean({ mode: 'SWEEPING', charging: false, clean_time: null, clean_size: null }), null);
  assert.equal(await clean({ clean_time: 48, clean_size: 5760 }), null);
  // The plugin restarted during a clean.
  forget();
  assert.equal(await clean(), null);
  assert.deepEqual(await clean({ clean_time: 49, clean_size: 5800 }), { minutes: 49, squareMetres: 58 });
  // Recharging during a run, then on: still the same clean.
  assert.equal(await clean({ mode: 'DOCKED_NOT_COMPLETE', battery: 30, charging: true }), null, 'not while charging');
  assert.deepEqual(await clean({ mode: 'SWEEPING', charging: false }), { minutes: 49, squareMetres: 58 });
  // A new run started from Home while the last one is paused.
  await poll({ mode: 'PAUSE' });
  p.newRoomsSelected = true;
  await p.doSweeping();
  assert.equal(await clean({ mode: 'SWEEPING' }), null);
  await poll({ mode: 'IDLE', battery: 90, charging: true });
});

const rec = (timeBegin, cleanTime, cleanSize) => ({ timeBegin, cleanTime, cleanSize, model: 'secret' });
const records = async () => (await p.onFetch('GET', 'vacuum')).records.map((r) => r.startedAt / 1000);
const DOCKED = { mode: 'IDLE', battery: 100, charging: true };
const OUT = { mode: 'SWEEPING', battery: 80, charging: false };
// As after a start of the plugin.
const RECORDS_AT_START = { records: undefined, recordsTries: 3, recordsOwed: 0, recordsUpTo: undefined, lastRecordsRead: 0,
  lastFigures: [], figuresBefore: [], figureIsNew: [], wasRunning: false, wasReturning: false };
// What the status loop does at each check; how many times it asked for the cleans.
async function rounds(n, state) {
  p.commandGraceUntil = 0;
  if (state) W.set(state);
  const before = W.events().filter((e) => e === 'records').length;
  for (let i = 0; i < n; i++) {
    await p.getStatus();
    if (p.recordsDue()) await p.refreshRecords();
  }
  return W.events().filter((e) => e === 'records').length - before;
}

test('recent cleans: a fresh plugin asks at its first check, once if the last clean is listed', async () => {
  const fresh = initializePlugin(mbForTests, log, cfg);
  await fresh.onShutdown('test');   // before the check: left open, a failure would never end the run
  assert.deepEqual([fresh.records, fresh.recordsTries], [undefined, 3]);
  Object.assign(p, RECORDS_AT_START);
  assert.equal(await rounds(4, { ...DOCKED, clean_time: 24, clean_size: 2880, records: [rec(100, 1, null), rec(200, 24, 2880), rec(0, 9, 9), rec('x', 9, 9)] }), 1);
  assert.deepEqual((await p.onFetch('GET', 'vacuum')).records, [{ startedAt: 200000, minutes: 24, squareMetres: 28.8, map: false, kind: '', startedBy: '' }, { startedAt: 100000, minutes: 1, squareMetres: null, map: false, kind: '', startedBy: '' }]);
  Object.assign(p, RECORDS_AT_START);
  assert.equal(await rounds(4, { records: [] }), 1, 'none yet is an answer too');
  assert.deepEqual(await records(), []);
  Object.assign(p, RECORDS_AT_START);
  assert.equal(await rounds(1, { ...OUT, records: [rec(200, 24, 2880)] }), 1, 'also when it starts during a clean');
  // Started just after a clean Wyze doesn't list yet.
  Object.assign(p, RECORDS_AT_START);
  assert.equal(await rounds(1, { ...DOCKED, clean_time: 7, clean_size: 700 }), 1);
  assert.equal(await rounds(3, { records: [rec(200, 24, 2880), rec(300, 7, 700)] }), 1);
  assert.deepEqual(await records(), [300, 200]);
});

test('recent cleans: read after each clean, wherever it ends, until all are listed; three times at most', async () => {
  assert.equal(await rounds(3, OUT), 0, 'not during it');
  assert.equal(await rounds(1, DOCKED), 1, 'due once back, also with the figures of the one before');
  assert.equal(await rounds(1), 1, 'not listed yet');
  W.set({ records: [rec(300, 7, 700), rec(400, 7, 700)] });
  assert.equal(await rounds(3), 1);
  assert.deepEqual(await records(), [400, 300]);
  // Never listed.
  await rounds(1, OUT);
  assert.equal(await rounds(6, DOCKED), 3);
  // Still due when the next clean starts: waits until that one is over.
  await rounds(1, OUT);
  assert.equal(await rounds(1, DOCKED), 1);
  assert.equal(await rounds(2, OUT), 0);
  assert.equal(await rounds(6, DOCKED), 3);
  // One that came and went between two checks.
  assert.equal(await rounds(2, { clean_time: 2, clean_size: 100, records: [rec(400, 7, 700), rec(500, 2, 100)] }), 1);
  // Two in a row without docking; the second is listed later.
  await rounds(1, OUT);
  await rounds(1, { mode: 'RETURNING_TO_CHARGE' });
  await rounds(1, OUT);
  assert.equal(await rounds(1, { ...DOCKED, records: [rec(500, 2, 100), rec(600, 3, 300)] }), 1);
  assert.equal(await rounds(3, { records: [rec(500, 2, 100), rec(600, 3, 300), rec(700, 4, 400)] }), 1);
  assert.deepEqual(await records(), [700, 600, 500]);
  // Stopped away from the dock.
  await rounds(1, OUT);
  assert.equal(await rounds(2, { mode: 'IDLE', charging: false, status: 'STANDBY', records: [rec(700, 4, 400), rec(800, 5, 500)] }), 1);
  await rounds(1, { ...DOCKED, status: null });
  // Figures that come and go are no clean.
  assert.equal(await rounds(1, { clean_size: null }) + await rounds(1, { clean_size: 100 }) + await rounds(1, { clean_time: null }) + await rounds(1, { clean_time: 2 }), 0);
});

test('recent cleans: trouble with them keeps the old list and touches nothing else', async () => {
  const old = await records();
  for (const trouble of [{ records_error: true }, { records: null }]) {
    await rounds(1, OUT);
    assert.equal(await rounds(5, { ...DOCKED, ...trouble }), 3);
    assert.deepEqual(await records(), old, JSON.stringify(trouble));
    assert.deepEqual([op(), p.statusFailures], [S.Docked, 0]);
    W.set({ records_error: false });
  }
  // Not readable at startup: tried again after an hour.
  Object.assign(p, RECORDS_AT_START);
  assert.equal(await rounds(6), 3);
  p.lastRecordsRead -= 61 * 60_000;
  W.set({ records: [rec(900, 2, 100)] });
  assert.equal(await rounds(3), 1);
  assert.deepEqual(await records(), [900]);
  // Wyze not answering at all: not asked, and no tries used up.
  Object.assign(p, RECORDS_AT_START);
  assert.equal(await rounds(2, { info_error: true }), 0);
  assert.equal(await rounds(2, { info_error: false }), 1);
});

test('recent cleans: totals and maps; a map is asked of Wyze when opened, once, and only for a listed clean', async () => {
  const LINK = 'https://maps.example/plan?signature=secret';
  const PNG = '\x89PNG\r\n\x1a\npicture';
  const withMap = (t, link) => ({ ...rec(t, 9, 900), map_img_big_url: link });
  const map = (started) => p.onFetch('GET', 'run-map', { started: String(started) });
  const asked = () => W.events().filter((e) => e === 'records').length;
  Object.assign(p, RECORDS_AT_START);
  await rounds(1, { ...DOCKED, clean_time: 9, clean_size: 900, totals: { total: 36, cleanTime: 683, cleanSize: 51971 }, files: { [LINK]: PNG },
    records: [rec(100, 1, 100), withMap(200, LINK), withMap(300, 'https://maps.example/gone'), withMap(400, 'file:///etc/passwd')] });
  const page = await p.onFetch('GET', 'vacuum');
  assert.deepEqual(page.totals, { cleans: 36, minutes: 683, squareMetres: 519.71 });
  assert.deepEqual(page.records.map((r) => r.map), [true, true, true, false]);
  assert.ok(!JSON.stringify(page).includes('maps.example'), 'no link to a plan of the home');

  const before = asked();
  const [one, two] = await Promise.all([map(200000), map(200000)]);
  assert.equal(Buffer.from(one.picture, 'base64').toString('latin1'), PNG);
  assert.deepEqual([two, await map(200000)], [one, one]);
  assert.equal(asked() - before, 1, 'asked once');
  assert.equal(await map(100000), undefined, 'has no map');
  assert.equal(await map(999000), undefined, 'not listed');
  assert.equal(await map('200000; x'), undefined);
  assert.equal(await p.onFetch('GET', 'run-map'), undefined);
  assert.equal(await p.onFetch('POST', 'run-map', { started: '200000' }), undefined);

  assert.deepEqual([await map(300000), await map(400000)], [{ picture: null }, { picture: null }]);
  W.set({ files: { [LINK]: PNG, 'https://maps.example/gone': '\xff\xd8\xffjpeg' } });
  assert.notEqual((await map(300000)).picture, null, 'a failure is not remembered');

  // Several opened at once: a command waits for one map at most.
  p.runMaps.clear();
  W.set({ files_hold: 1 });
  const began = Date.now();
  const maps = [map(200000), map(300000)];
  await sleep(100);
  await p.getStatus();
  assert.ok(Date.now() - began < 1900, 'ahead of the second map');
  await Promise.all(maps);
  W.set({ files_hold: 0 });

  await rounds(1, OUT);
  await rounds(1, { ...DOCKED, totals: null, records: [withMap(300, 'https://maps.example/gone'), rec(500, 9, 900)] });
  assert.equal((await p.onFetch('GET', 'vacuum')).totals, null);
  assert.notEqual((await map(200000)).picture, null, 'one the page still shows after a new clean moved the list on');

  // Not kept without end.
  const kept = Array.from({ length: 40 }, (_, i) => [i, Promise.resolve({ picture: 'x' })]);
  p.runMaps = new Map(kept);
  W.set({ files: { [LINK]: PNG }, records: [withMap(200, LINK)] });
  await map(200000);
  assert.equal(p.runMaps.size, 30);
  assert.ok(p.runMaps.has(200000));
});

test('live map: Wyze is asked only while the page asks, during a clean, and not too often', async () => {
  const live = async () => (await p.onFetch('GET', 'live-map')).map;
  const asked = () => ['position', 'live_map'].map((e) => W.events().filter((x) => x === e).length);
  const since = (before) => asked().map((n, i) => n - before[i]);
  const at = (pose, x, more = {}) => ({ position: [{ x, y: 1, task_id: 77, pose_id: pose, is_show: 1, ...more }] });
  W.set({ live_map: wyzeMap({ clean: 77 }), ...at(5, 1) });
  await rounds(1, DOCKED);
  let before = asked();
  assert.equal(await live(), null, 'docked');
  await rounds(2, OUT);
  assert.deepEqual(since(before), [0, 0], 'a clean nobody watches');

  const all = await Promise.all([live(), live(), live()]);
  assert.deepEqual(since(before), [1, 1], 'three pages, one look');
  assert.deepEqual(all.map((m) => m.vacuum.at), Array(3).fill([1, -1]));
  assert.deepEqual(all[0].rooms.map((r) => r.name), ['Kitchen', 'Den']);
  await live();
  assert.deepEqual(since(before), [1, 1], 'too soon');
  W.set(at(9, 2));
  p.liveDue = 0;
  assert.deepEqual((await live()).path, [[[1, -1], [2, -1]]]);
  assert.deepEqual(since(before), [2, 1], 'the map only now and then');
  p.liveDue = p.liveMapDue = 0;
  await live();
  assert.deepEqual(since(before), [3, 2]);

  // Stuck: no position. Then Wyze doesn't answer: what is known stays, and it is asked less often.
  W.set({ position: null });
  p.liveDue = 0;
  assert.deepEqual((await live()).vacuum.at, [2, -1]);
  assert.ok(p.liveDue - Date.now() > 10_000);
  const said = [];
  const { myLogger } = p;
  p.myLogger = (text) => said.push(text);
  W.set({ position_error: true });
  for (const wait of [0, 25_000, 25_000]) {   // soon again after the first failure
    p.liveDue = 0;
    assert.deepEqual((await live()).vacuum.at, [2, -1]);
    assert.ok(p.liveDue - Date.now() > wait && p.liveDue - Date.now() < wait + 6000, String(p.liveDue - Date.now()));
  }
  W.set({ position_error: false, live_map: null, ...at(12, 3) });
  for (const _ of [1, 2]) {
    p.liveDue = p.liveMapDue = 0;
    assert.deepEqual((await live()).vacuum.at, [3, -1], 'without a new map the old one goes on');
    assert.ok(p.liveMapDue - Date.now() < 31_000, 'a failed map is asked for again soon');
  }
  p.myLogger = myLogger;
  assert.deepEqual(said.map((s) => /the vacuum's (\w+) for/.exec(s)?.[1]), ['position', 'map'], 'each failure once');

  // Wyze stops answering status checks for a while: nothing is shown, but the path is kept.
  const { statusFailures } = p;
  p.statusFailures = 99;
  assert.equal(await live(), null);
  p.statusFailures = statusFailures;
  assert.equal((await live()).path.length, 1);

  // Different requests of the page go to the helper one at a time.
  const py = p.py;
  let running = 0, most = 0;
  p.py = async (...args) => {
    most = Math.max(most, ++running);
    try { return await py.apply(p, args); } finally { running--; }
  };
  p.liveDue = p.liveMapDue = 0;
  W.set({ live_map: wyzeMap({ clean: 77 }) });
  p.knownCleans.set(9000, false);
  await Promise.all([live(), p.onFetch('GET', 'cleans', { before: '9000' }), live()]);
  p.py = py;
  assert.equal(most, 1);

  // The next clean starts afresh, also right after this one.
  W.set(at(1, 1, { task_id: 78 }));
  before = asked();
  p.liveDue = 0;
  const next = await live();
  assert.deepEqual([next.path, next.vacuum.at, since(before)], [[], [1, -1], [1, 1]]);

  // And when nobody looked while it was docked in between, with no position yet; an answer
  // still on its way from the old clean doesn't count for the new one.
  W.set({ ...at(5, 3, { task_id: 78 }), hold: 0 });
  p.liveDue = 0;
  const late = live();
  p.forgetLive();
  await late;
  assert.deepEqual([p.live, p.liveDue, p.liveMapDue], [undefined, 0, 0]);
  await live();
  assert.notEqual(p.live, undefined);
  await rounds(1, DOCKED);
  assert.equal(p.live, undefined);
  W.set({ position: null });
  await rounds(1, OUT);
  assert.equal((await live()).vacuum, null);
  await rounds(1, DOCKED);
  assert.equal(await live(), null);
  assert.equal(await p.onFetch('POST', 'live-map'), undefined);
});

test('recent cleans: what was cleaned and how it was started', async () => {
  Object.assign(p, RECORDS_AT_START);
  const kinds = [{ cleanType: 2, cleanTypeText: 'House Vacuuming', launchTypeText: 'Manual' }, { cleanType: 9, launchTypeText: null },
    { cleanType: 77, cleanTypeText: ' Spot:\n cleaning ', launchTypeText: 'Timer: 7:30' }, { cleanTypeText: 5 }];
  await rounds(1, { ...DOCKED, records: kinds.map((k, i) => ({ ...rec(900 - i, 1, 100), ...k })) });
  assert.deepEqual((await p.onFetch('GET', 'vacuum')).records.map((r) => [r.kind, r.startedBy]),
    [['Whole home', 'Manual'], ['Chosen rooms', ''], ['Spot cleaning', 'Timer 7 30'], ['', '']]);
});

test('older cleans: 15 at a time before one the page has, with their maps, to the end', async () => {
  const LINK = 'https://maps.example/old';
  const all = Array.from({ length: 36 }, (_, i) => ({ ...rec(1_700_000_000 + i * 100_000, i + 1, 100), map_img_big_url: LINK }));
  const start = (n) => all[n].timeBegin * 1000;
  const older = async (before) => (await p.onFetch('GET', 'cleans', { before: String(before) }))?.records;
  for (const how of [true, 'no time']) {
    Object.assign(p, RECORDS_AT_START, { knownCleans: new Map(), runMaps: new Map() });
    await rounds(1, { ...DOCKED, records: all, records_paged: how, files: { [LINK]: '\x89PNG\r\n\x1a\nold' }, clean_time: 36, clean_size: 100 });
    assert.deepEqual((await records()).map((s) => s * 1000), [35, 34, 33, 32, 31].map(start));
    assert.equal(await older(start(5)), undefined, 'not one the page was given');
    assert.equal(await p.onFetch('GET', 'cleans'), undefined);
    assert.equal(await p.onFetch('POST', 'cleans', { before: String(start(31)) }), undefined);
    const second = await older(start(31));
    assert.deepEqual(second.map((r) => r.startedAt), Array.from({ length: 15 }, (_, i) => start(30 - i)), String(how));
    assert.deepEqual(Object.keys(second[0]).sort(), ['kind', 'map', 'minutes', 'squareMetres', 'startedAt', 'startedBy']);
    const third = await older(start(16));
    assert.deepEqual(third.map((r) => r.startedAt), Array.from({ length: 15 }, (_, i) => start(15 - i)));
    assert.deepEqual((await older(start(1))).map((r) => r.startedAt), [start(0)]);
    assert.deepEqual(await older(start(0)), []);
    assert.notEqual((await p.onFetch('GET', 'run-map', { started: String(start(3)) })).picture, null, 'the map of an old one');
    assert.deepEqual((await records()).length, 5, 'the latest stay as they are');
  }
  // However often it is asked for, one request; and different ones go to the helper one at a time.
  const py = p.py;
  let running = 0, most = 0, calls = 0;
  p.py = async (...args) => {
    calls++;
    most = Math.max(most, ++running);
    try { return await py.apply(p, args); } finally { running--; }
  };
  try {
    await Promise.all([31, 31, 31, 16, 1].map((n) => older(start(n))));
  } finally {
    p.py = py;
  }
  assert.deepEqual([calls, most, p.olderAsked.size], [3, 1, 0]);

  W.set({ records_error: true });
  assert.equal(await older(start(31)), null);
  W.set({ records_error: false, records_paged: false });
});

test('recent cleans: the status loop reads them', async () => {
  Object.assign(p, RECORDS_AT_START);
  W.set({ records: [rec(1000, 2, 100)] });
  delete p.startStatusLoop;
  p.stopping = false;
  const loop = p.startStatusLoop();
  await sleep(1500);
  p.stopping = true;
  p.pokeStatusLoop = true;
  await loop;
  p.stopping = false;
  assert.deepEqual(await records(), [1000]);
  await poll({ mode: 'IDLE', battery: 90, charging: true });
});

test('status page: names the room of a one-room run, also after a pause, and none of several', async () => {
  const rooms = async () => (await p.onFetch('GET', 'vacuum')).floors.flatMap((f) => f.rooms.filter((r) => r.current).map((r) => r.name));
  p.commandGraceUntil = 0;
  await poll({ mode: 'IDLE', battery: 90, charging: true });
  await dev.commandHandler.executeHandler('selectAreas', { request: { newAreas: [3] } });
  await p.doSweeping();
  await poll({ mode: 'SWEEPING', charging: false });
  assert.deepEqual(await rooms(), ['Living Room']);
  await poll({ mode: 'PAUSE' });
  await p.doSweeping(undefined, undefined, true);
  await poll({ mode: 'SWEEPING' });
  assert.deepEqual(await rooms(), ['Living Room']);
  p.commandGraceUntil = 0;
  await poll({ mode: 'IDLE', charging: true });
  assert.deepEqual(await rooms(), []);
  await dev.commandHandler.executeHandler('selectAreas', { request: { newAreas: [2, 3] } });
  await p.doSweeping();
  await poll({ mode: 'SWEEPING', charging: false });
  assert.deepEqual(await rooms(), []);
  p.commandGraceUntil = 0;
  await dev.setAttribute('ServiceArea', 'selectedAreas', [], log);
  await poll({ mode: 'IDLE', battery: 90, charging: true });
});

test('start cleaning one room, including a name with ":"', async () => {
  await poll({ mode: 'IDLE', battery: 90, charging: true });
  W.clearEvents();
  await dev.commandHandler.executeHandler('selectAreas', { request: { newAreas: [4] } });
  await p.doSweeping();
  assert.deepEqual(W.events(), ['set_map:1', 'sweep:[13]']);
  assert.deepEqual([op(), runMode()], [S.Running, 2]);
});

test('rooms on two floors: one floor is cleaned and the rest is named in a warning', async () => {
  await poll({ mode: 'IDLE', charging: true });
  W.clearEvents();
  await dev.commandHandler.executeHandler('selectAreas', { request: { newAreas: [2, 6] } });
  await p.doSweeping();
  assert.deepEqual(W.events(), ['set_map:1', 'sweep:[11]']);
  assert.ok(lines.some((l) => l.startsWith('warn:') && l.includes("only rooms on 'Main Floor'") && l.endsWith('skipped: Bed')));
});

test('a room on another floor: switches the floor, then sweeps that floor\'s room', async () => {
  await poll({ mode: 'IDLE', charging: true });
  W.set({ current_map: 0 });
  W.clearEvents();
  await dev.commandHandler.executeHandler('selectAreas', { request: { newAreas: [6] } });   // Bed, upstairs
  await p.doSweeping();
  assert.deepEqual(W.events(), ['set_map:2', 'sweep:[21]']);
});

test('Wyze reporting the old floor for a moment after the switch: waits, then sweeps the right room', async () => {
  await poll({ mode: 'IDLE', charging: true });
  W.set({ current_map: 0, map_lag: 2 });
  W.clearEvents();
  await dev.commandHandler.executeHandler('selectAreas', { request: { newAreas: [6] } });
  await p.doSweeping();
  assert.deepEqual(W.events(), ['set_map:2', 'sweep:[21]']);
});

test('rooms that never show up on the current map: nothing is started, Home shows the real state', async () => {
  await poll({ mode: 'IDLE', charging: true });
  W.set({ current_map: 0, map_lag: 1000 });
  W.clearEvents();
  await dev.commandHandler.executeHandler('selectAreas', { request: { newAreas: [6] } });
  await p.doSweeping();
  assert.deepEqual(W.events(), ['set_map:2']);
  assert.ok(lines.some((l) => l.includes('not on the vacuum\'s current map')), 'the log says why');
  assert.equal(p.pokeStatusLoop, true);
  W.set({ map_lag: 0 });
});

// Run modes for Alexa, which has no room list: one per floor and per room. Commands go
// through Matterbridge's own run-mode server, as a controller's would.
const modes = () => dev.state.rvcRunMode.supportedModes.map((m) => `${m.mode}:${m.label}`);
const RUN = { dock: 1, clean: 2, mainAll: 10, kitchen: 11, living: 12, den: 13, upAll: 14, bed: 15, upKitchen: 16 };
const runModeFile = () => path.join(path.dirname(W.tokenFile), 'run-modes.json');
const savedModes = () => JSON.parse(fs.readFileSync(runModeFile(), 'utf8'));
async function runModeCommand(newMode) {
  W.clearEvents();
  await dev.invokeBehaviorCommand('rvcRunMode', 'changeToMode', { newMode });
}
async function waitForEvent(prefix) {   // starts run in the background: wait for the Wyze call
  for (let i = 0; i < 100 && !W.events().some((e) => e.startsWith(prefix)); i++) {
    await sleep(100);
  }
  await sleep(300);
}
async function docked() {
  p.commandGraceUntil = 0;
  await poll({ mode: 'IDLE', battery: 90, charging: true, current_map: 0, fault: null });
  assert.equal(runMode(), RUN.dock);
}

test('run modes: Dock, Clean, then Clean All and Clean <room> per floor, numbers saved', () => {
  assert.deepEqual(modes(), ['1:Dock', '2:Clean', '10:Clean All (Main Floor)', '11:Clean Kitchen (Main Floor)',
    '12:Clean Living Room', '13:Clean Den: East', '14:Clean All (Up: stairs)', '15:Clean Bed', '16:Clean Kitchen (Up: stairs)']);
  const tags = dev.state.rvcRunMode.supportedModes.map((m) => m.modeTags.map((t) => t.value).join());
  assert.deepEqual(tags, ['16384', ...Array(8).fill('16385')]);   // Idle, then Cleaning
  const saved = savedModes();
  assert.deepEqual(saved.modes['Up: stairs\tBed'], { mode: RUN.bed, label: 'Clean Bed' });
  assert.equal(saved.modes['Main Floor\t*Entire Floor*'].mode, RUN.mainAll);
});

test('run modes: numbers kept when rooms are added; gone rooms dropped; duplicates offered once', () => {
  const backup = { rooms: p.rooms, areaIds: new Map(p.areaIds), file: fs.readFileSync(runModeFile(), 'utf8'), shown: p.lastShownMode };
  const build = (rooms) => {
    p.rooms = rooms;
    p.setupSupportedAreas();
    return Object.fromEntries(p.buildRunModes().map((x) => [x.label, x.mode]));
  };
  let m = build(['*Entire Floor*\tMain Floor', 'Hall\tMain Floor', 'Den: East\tMain Floor', 'Kitchen\tMain Floor',
    '*Entire Floor*\tUp: stairs', 'Bed\tUp: stairs']);
  assert.deepEqual([m['Clean Kitchen'], m['Clean Den: East'], m['Clean Bed'], m['Clean Hall']], [RUN.kitchen, RUN.den, RUN.bed, 17]);
  assert.equal(savedModes().modes['Main Floor\tLiving Room'], undefined, 'a room gone from Wyze frees its number');
  m = build(['*Entire Floor*\tMain Floor', 'Bath\tMain Floor', 'Bath\tMain Floor', 'All\tMain Floor']);
  assert.deepEqual(Object.keys(m), ['Dock', 'Clean', 'Clean All', 'Clean Bath', 'Clean All (2)']);   // one Bath; "All" kept apart
  assert.equal(p.supportedAreas.length, 2, 'the two Baths are one area');
  assert.equal(p.constructor.modeText('Clean ' + 'é'.repeat(40)).length, 35, '64 bytes of UTF-8 (6 + 29 two-byte characters), whole characters');
  fs.writeFileSync(runModeFile(), backup.file);   // back to the device's list
  p.lastShownMode = backup.shown;
  p.areaIds.clear();
  backup.areaIds.forEach((v, k) => p.areaIds.set(k, v));
  build(backup.rooms);
  assert.deepEqual(savedModes().modes['Up: stairs\tBed'].mode, RUN.bed);
});

test('run modes: a corrupt run-modes.json is renumbered with a warning', () => {
  const file = fs.readFileSync(runModeFile(), 'utf8');
  fs.writeFileSync(runModeFile(), '{ not json');
  const n = lines.length;
  assert.deepEqual(p.readRunModeFile().modes, {});
  assert.ok(lines.slice(n).some((l) => l.startsWith('warn:') && l.includes('may need to be set up again')));
  fs.writeFileSync(runModeFile(), file);
});

test('run mode "Clean <room>" from the dock: switches floor, sweeps that room, shows the mode while cleaning', async () => {
  await docked();
  await runModeCommand(RUN.bed);
  await waitForEvent('sweep');
  assert.deepEqual(W.events(), ['set_map:2', 'sweep:[21]']);
  assert.deepEqual([op(), runMode()], [S.Running, RUN.bed]);
  assert.equal(savedModes().lastShown, RUN.bed, 'remembered for the next start');
  p.commandGraceUntil = 0;
  await poll({ mode: 'SWEEPING', charging: false });
  assert.equal(runMode(), RUN.bed, 'still shows "Clean Bed"');
  await poll({ mode: 'RETURNING_TO_CHARGE' });
  assert.equal(runMode(), RUN.dock);
  assert.equal(savedModes().lastShown, RUN.dock);
  await poll({ mode: 'SWEEPING' });   // a run started in the Wyze app
  assert.equal(runMode(), RUN.clean);
  await docked();
});

test('run mode "Clean All" cleans that whole floor; the room with a shared name has its own mode', async () => {
  await docked();
  await runModeCommand(RUN.upAll);
  await waitForEvent('sweep');
  assert.deepEqual(W.events(), ['set_map:2', 'sweep:[]']);
  await docked();
  await runModeCommand(RUN.upKitchen);
  await waitForEvent('sweep');
  assert.deepEqual(W.events(), ['set_map:2', 'sweep:[22]']);
  await docked();
});

test('run modes: another cleaning mode while busy is refused and nothing is sent', async () => {
  await docked();
  await runModeCommand(RUN.bed);
  await waitForEvent('sweep');
  for (const other of [RUN.kitchen, RUN.clean]) {
    await runModeCommand(other);
    await sleep(500);
    assert.deepEqual(W.events(), []);
    assert.equal(runMode(), RUN.bed, 'Matterbridge refused the change as well');
  }
  assert.ok(lines.some((l) => l.includes("'Clean Kitchen (Main Floor)' not started: the vacuum is busy with 'Clean Bed'")));
  await docked();
});

test('run modes: the same room mode while paused resumes the run', async () => {
  await docked();
  await runModeCommand(RUN.den);
  await waitForEvent('sweep');
  p.commandGraceUntil = 0;
  await poll({ mode: 'PAUSE', charging: false });
  assert.deepEqual([op(), runMode()], [S.Paused, RUN.den]);
  await runModeCommand(RUN.den);
  await waitForEvent('clean');
  assert.deepEqual(W.events().filter((e) => e !== 'list'), ['clean'], 'resumed, not a new run');
  assert.equal(runMode(), RUN.den);
  await docked();
});

test('run modes: a room gone from the Wyze app does nothing and the real state comes back', async () => {
  await docked();
  const area = p.supportedAreas.find((a) => a.areaInfo.locationInfo.locationName === 'Living Room');
  p.supportedAreas = p.supportedAreas.filter((a) => a !== area);   // as after a room refresh
  await runModeCommand(RUN.living);
  await sleep(500);
  assert.deepEqual(W.events(), []);
  assert.ok(lines.some((l) => l.includes("'Clean Living Room' not started: that room is no longer in the Wyze app")));
  assert.equal(p.pokeStatusLoop, true);
  await poll();
  assert.deepEqual([op(), runMode()], [S.Charging, RUN.dock], 'the real state: docked and charging');
  p.supportedAreas.splice(1, 0, area);
});

test('"Clean" uses the rooms picked in Home; all of a floor\'s rooms, or none, clean the whole floor', async () => {
  await docked();
  await dev.commandHandler.executeHandler('selectAreas', { request: { newAreas: [2, 3, 4] } });
  await p.doSweeping();
  assert.deepEqual(W.events().slice(-1), ['sweep:[]']);
  await docked();
  W.clearEvents();
  await dev.commandHandler.executeHandler('selectAreas', { request: { newAreas: [] } });
  await p.doSweeping();
  assert.deepEqual(W.events(), ['set_map:1', 'sweep:[]']);
  await docked();
});

test('pause and resume follow Matterbridge\'s rules: nothing is sent while docked', async () => {
  await docked();
  W.clearEvents();
  await dev.invokeBehaviorCommand('rvcOperationalState', 'resume', {});   // e.g. Alexa "resume" while docked
  await dev.invokeBehaviorCommand('rvcOperationalState', 'pause', {});
  await sleep(500);
  assert.deepEqual(W.events(), []);
  assert.equal(runMode(), RUN.dock);
});

test('resume of a paused room run: resumes it even with rooms just picked in Home', async () => {
  await docked();
  await runModeCommand(RUN.den);
  await waitForEvent('sweep');
  p.commandGraceUntil = 0;
  await poll({ mode: 'PAUSE', charging: false });
  await dev.commandHandler.executeHandler('selectAreas', { request: { newAreas: [2] } });   // picked for the next run
  W.clearEvents();
  await dev.invokeBehaviorCommand('rvcOperationalState', 'resume', {});
  await waitForEvent('clean');
  assert.deepEqual(W.events().filter((e) => e !== 'list'), ['clean'], 'resumed, not a new run of the picked room');
  assert.equal(runMode(), RUN.den);
  p.newRoomsSelected = false;
  await docked();
  assert.equal(dev.state.serviceArea.currentArea, null, 'no current room once docked');
});

test('the room being cleaned: worked out at each status check, for Home and the page', async () => {
  await docked();
  const area = () => dev.state.serviceArea.currentArea;
  const shown = async () => (await p.onFetch('GET', 'vacuum')).floors.flatMap((f) => f.rooms.filter((r) => r.current).map((r) => `${r.name}, ${f.name}`));
  const id = (room, floor) => p.supportedAreas.find((a) => p.roomFullName(a.areaId) === room && p.floorFullName(a.mapId) === floor).areaId;
  const clean = { mode: 'SWEEPING', charging: false, live_map: wyzeMap({ rooms: [['Kitchen', 1, 1], ['Den: East', 3, 1]] }), live_map_name: 'Main Floor' };
  const at = (x, is_show = 1) => ({ position: [{ x, y: 1, task_id: 5, pose_id: 1, is_show }] });

  // Started in the Wyze app.
  await poll({ ...clean, ...at(1) });
  assert.deepEqual([area(), await shown()], [id('Kitchen', 'Main Floor'), ['Kitchen, Main Floor']]);
  await poll(at(3));
  assert.deepEqual([area(), await shown()], [id('Den: East', 'Main Floor'), ['Den: East, Main Floor']]);
  await poll(at(1, 0));
  assert.deepEqual(await shown(), ['Den: East, Main Floor'], 'only driving through the kitchen');
  await poll({ mode: 'PAUSE', position: null });
  assert.deepEqual([area(), await shown()], [id('Den: East', 'Main Floor'), ['Den: East, Main Floor']], 'paused there');
  await poll({ mode: 'SWEEPING', live_map_name: 'Up: stairs', ...at(1) });
  assert.equal(area(), id('Kitchen', 'Up: stairs'), 'the kitchen on the other floor');
  await poll({ live_map_name: 'Renamed', ...at(1) });
  assert.equal(area(), id('Kitchen', 'Up: stairs'), 'two kitchens, unknown floor: no guess');
  await poll(at(3));
  assert.equal(area(), id('Den: East', 'Main Floor'), 'only one floor has it');
  await poll({ mode: 'RETURNING_TO_CHARGE', ...at(1) });
  assert.deepEqual([area(), await shown()], [null, []], 'on its way home');
  await docked();
  assert.deepEqual([area(), await shown()], [null, []]);

  // One room started from Home: a step into the next room doesn't count.
  await runModeCommand(RUN.den);
  await waitForEvent('sweep');
  assert.deepEqual(await shown(), ['Den: East, Main Floor']);
  p.commandGraceUntil = 0;
  await poll({ ...clean, ...at(1) });
  assert.deepEqual([area(), await shown()], [id('Den: East', 'Main Floor'), ['Den: East, Main Floor']]);
  await docked();

  // Several rooms from Home: the first one picked, until the vacuum is known to be in one.
  await dev.commandHandler.executeHandler('selectAreas', { request: { newAreas: [2, 4] } });
  await p.doSweeping();
  assert.deepEqual([area(), await shown()], [2, []]);
  await poll({ ...clean, ...at(3) });
  assert.deepEqual(await shown(), [], 'not from an answer older than the command');
  p.commandGraceUntil = 0;
  await poll();
  assert.deepEqual([area(), await shown()], [4, ['Den: East, Main Floor']]);

  // Paused, and resumed from Home: the same room, at once.
  await poll({ mode: 'PAUSE', position: null });
  await dev.invokeBehaviorCommand('rvcOperationalState', 'resume', {});
  await waitForEvent('clean');
  await sleep(300);
  assert.deepEqual([area(), await shown()], [4, ['Den: East, Main Floor']]);
  p.commandGraceUntil = 0;

  // Never a room Home doesn't list.
  const areas = p.supportedAreas;
  p.supportedAreas = [...areas, { ...areas[0], areaId: 99 }];
  p.fullNames.set('area:99', 'Attic');
  await poll({ mode: 'SWEEPING', live_map: wyzeMap({ rooms: [['Attic', 1, 1]] }), ...at(1) });
  assert.equal(area(), null);
  p.supportedAreas = areas;
  p.fullNames.delete('area:99');
  await docked();

  // A new clean doesn't start in the last one's room, nor does it keep the one room of a run from Home.
  await poll({ ...clean, ...at(3) });
  await dev.commandHandler.executeHandler('selectAreas', { request: { newAreas: [2, 3] } });
  await poll({ mode: 'PAUSE', position: null });   // a start while it cleans is refused
  await p.doSweeping();
  assert.deepEqual([area(), await shown()], [2, []]);
  await docked();
  await runModeCommand(RUN.den);
  await waitForEvent('sweep');
  p.commandGraceUntil = 0;
  await poll({ ...clean, ...at(1) });
  assert.equal(area(), 4, 'one step into the kitchen');
  await poll();
  assert.deepEqual([area(), await shown()], [2, ['Kitchen, Main Floor']], 'started in the Wyze app since');
  await poll({ mode: 'RETURNING_TO_CHARGE', position: null });
  await poll({ ...clean, position: null });
  assert.deepEqual([area(), await shown()], [null, []], 'cleaning again without having docked');

  // Charging in the middle of a clean, and back after being offline: no room until one is known again.
  await poll({ ...clean, ...at(1) });
  assert.equal(area(), 2);
  await poll({ mode: 'DOCKED_NOT_COMPLETE', charging: true });
  assert.equal(area(), null);
  await poll({ ...clean, ...at(1) });
  assert.equal(area(), 2);
  await poll({ online: false });
  await poll({ online: true, position: null });
  assert.deepEqual([area(), await shown()], [null, []]);
  W.set({ position: null, live_map: null });
  await docked();
});

test('two starts in quick succession send one run', async () => {
  await docked();
  await dev.commandHandler.executeHandler('selectAreas', { request: { newAreas: [4] } });
  W.clearEvents();
  await Promise.all([p.doSweeping(), p.doSweeping()]);
  assert.deepEqual(W.events().filter((e) => e.startsWith('sweep')), ['sweep:[13]']);
  assert.ok(lines.some((l) => l.includes('A start is already being sent')));
  await docked();
});

test('a clean-mode change never reaches the run-mode handler', async () => {
  W.clearEvents();
  await dev.commandHandler.executeHandler('RvcCleanMode.changeToMode', { request: { newMode: 3 } });   // Quiet
  assert.deepEqual(W.events().map((e) => e.split(':')[0]), ['suction']);
  p.suctionGraceUntil = 0;
});

test('intervals: documented limits apply to hand-edited settings', () => {
  const saved = { ...p.config };
  Object.assign(p.config, { busyStatusCheckRefreshInterval: 5, idleStatusCheck1RefreshInterval: 99999, idleStatusCheck2RefreshInterval: 'x' });
  assert.deepEqual([p.interval('busyStatusCheckRefreshInterval'), p.interval('idleStatusCheck1RefreshInterval'),
    p.interval('idleStatusCheck2RefreshInterval')], [25, 3600, 60]);
  Object.assign(p.config, saved);
});

test('dock: handler returns at once, state is not undone by an early poll', async () => {
  await poll({ mode: 'SWEEPING', charging: false });
  const t0 = Date.now();
  await dev.commandHandler.executeHandler('RvcOperationalState.goHome', { request: {} });
  assert.ok(Date.now() - t0 < 10_000);
  await dev.setAttribute('RvcOperationalState', 'operationalState', S.SeekingCharger, log);   // what Matterbridge does next
  await poll();   // Wyze still says SWEEPING
  assert.equal(op(), S.SeekingCharger);
  p.commandGraceUntil = 0;
  await poll({ mode: 'RETURNING_TO_CHARGE' });
  assert.deepEqual([op(), runMode()], [S.SeekingCharger, 1]);
});

test('run mode Idle while cleaning sends the vacuum to its dock', async () => {
  p.commandGraceUntil = 0;
  await poll({ mode: 'SWEEPING', charging: false });
  W.clearEvents();
  await dev.commandHandler.executeHandler('RvcRunMode.changeToMode', { request: { newMode: 1 } });
  assert.deepEqual(W.events(), ['dock']);
});

test('a refused command has the real state shown at the next check', async () => {
  p.commandGraceUntil = 0;
  await poll({ mode: 'IDLE', charging: true });
  await dev.commandHandler.executeHandler('RvcOperationalState.pause', { request: {} });   // Wyze: "docked"
  assert.deepEqual([p.commandGraceUntil, p.pokeStatusLoop, p.lastAppliedState], [0, true, '']);
  await dev.setAttribute('RvcOperationalState', 'operationalState', S.Paused, log);       // what Matterbridge does next
  await poll();
  assert.equal(op(), S.Charging);
});

test('a missing battery reading keeps the last value', async () => {
  await poll({ battery: 70 });
  await poll({ battery: null });
  assert.equal(dev.state.powerSource.batPercentRemaining, 140);
});

test('overlapping status checks share one Wyze request', async () => {
  let runs = 0;
  const orig = p.py.bind(p);
  p.py = async (s, a) => { if (s === 'getVacuumStatus.py') { runs++; } return orig(s, a); };
  await Promise.all([p.getStatus(), p.getStatus(), p.getStatus()]);
  p.py = orig;
  assert.equal(runs, 1);
});

test('low-battery warning only away from the dock', async () => {
  p.commandGraceUntil = 0;
  const level = { 0: 'OK', 1: 'Warning', 2: 'Critical' };
  for (const [battery, charging, expected] of [[50, false, 'OK'], [20, false, 'Warning'], [10, false, 'Critical'], [5, true, 'OK']]) {
    await poll({ mode: charging ? 'IDLE' : 'SWEEPING', battery, charging });
    assert.equal(level[dev.state.powerSource.batChargeLevel], expected, `${battery}% ${charging ? 'docked' : 'away'}`);
  }
  await poll({ mode: 'SWEEPING', battery: 100, charging: false });
  assert.notEqual(dev.state.powerSource.batChargeState, 2);   // "full" only on the dock
});

test('suction level follows the Wyze app; Home choices survive a lagging poll', async () => {
  p.commandGraceUntil = 0;
  const mode = () => CLEAN[dev.state.rvcCleanMode.currentMode];
  await poll({ mode: 'IDLE', battery: 90, charging: true, suction: 'quiet' });
  assert.equal(mode(), 'Quiet');
  await poll({ suction: 'strong' });
  assert.equal(mode(), 'Strong');
  await poll({ suction: null });
  assert.equal(mode(), 'Strong');
  W.clearEvents();
  await dev.commandHandler.executeHandler('RvcCleanMode.changeToMode', { request: { newMode: 1 } });
  assert.deepEqual(W.events(), ['suction:STANDARD']);
  await dev.updateAttribute(RVC_CLEAN_MODE, 'currentMode', 1, log);
  W.set({ suction: 'strong' });   // Wyze lags
  await poll();
  assert.equal(mode(), 'Standard');
  p.suctionGraceUntil = 0;
  await poll({ suction: 'standard' });
  assert.equal(mode(), 'Standard');
});

test('offline: Home shows an error instead of the stale state, warned once, slow checks', async () => {
  p.commandGraceUntil = 0;
  await poll({ mode: 'IDLE', battery: 40, charging: true, online: true });
  assert.equal(op(), S.Charging);
  const before = lines.length;
  // What Wyze reported on the Pi: the last state before it went (paused, 12%), plus offline.
  await poll({ mode: 'PAUSE', battery: 12, charging: false, online: false, online_since: 1762149619 });
  await poll();
  assert.equal(op(), S.Error);
  assert.equal(dev.state.rvcOperationalState.operationalError.errorStateId, 1);   // UnableToStartOrResume
  assert.equal(dev.state.rvcOperationalState.operationalError.errorStateDetails, 'Vacuum is offline');
  assert.equal(dev.state.powerSource.batPercentRemaining, 80);   // stale 12% not shown
  assert.equal(p.statusRefreshInterval, 300);
  const warned = lines.slice(before).filter((l) => l.includes('Vacuum is offline since'));
  assert.equal(warned.length, 1);
});

test('offline: commands from Home are not sent, and the error comes back', async () => {
  W.clearEvents();
  await dev.commandHandler.executeHandler('RvcOperationalState.pause', { request: {} });
  await dev.commandHandler.executeHandler('RvcOperationalState.goHome', { request: {} });
  await dev.commandHandler.executeHandler('RvcCleanMode.changeToMode', { request: { newMode: 4 } });
  await p.doSweeping();   // what start/resume runs in the background
  assert.deepEqual(W.events(), []);
  assert.equal(p.pokeStatusLoop, true);
  await dev.setAttribute('RvcOperationalState', 'operationalState', S.Running, log);   // what Matterbridge does next
  await poll();
  assert.equal(op(), S.Error);
});

test('offline: back online shows the real state at once and resumes normal checks', async () => {
  const before = lines.length;
  await poll({ mode: 'IDLE', battery: 5, charging: true, online: true, online_since: 1762149900 });
  assert.equal(op(), S.Charging);
  assert.equal(dev.state.rvcOperationalState.operationalError.errorStateId, 0);
  assert.equal(dev.state.powerSource.batPercentRemaining, 10);
  assert.equal(p.statusRefreshInterval, 60);
  assert.ok(lines.slice(before).some((l) => l.includes('Vacuum is back online')));
  // A command that finds it offline checks again first: back online, so it is sent.
  p.offline = true;
  W.clearEvents();
  await dev.commandHandler.executeHandler('RvcCleanMode.changeToMode', { request: { newMode: 3 } });
  assert.deepEqual(W.events().map((e) => e.split(':')[0]), ['suction']);
  assert.equal(p.offline, false);
});

test('room list refresh keeps IDs, adds new rooms, drops vanished ones from the selection', async () => {
  W.set({ maps: [{ name: 'Main Floor', rooms: ['Cook Room', 'Living Room', 'Pantry'] }, { name: 'Up: stairs', rooms: ['Bed'] }] });
  p.selectedAreas = [3, 4];
  await dev.updateAttribute(SERVICE_AREA, 'selectedAreas', [3, 4], log);
  await p.refreshRooms();
  assert.deepEqual(areas(), ['8:Cook Room@1', '3:Living Room@1', '9:Pantry@1', '6:Bed@2']);
  assert.deepEqual([...dev.state.serviceArea.selectedAreas], [3]);
  assert.ok(lines.some((l) => l.includes('reaches the run modes')), 'says Alexa\'s list updates at restart');
  const n = lines.length;
  await p.refreshRooms();
  assert.equal(lines.slice(n).some((l) => l.includes('room list changed')), false);
});

test('room names Matter would refuse: same name twice, very long names; Home gets a valid list', async () => {
  const longFloor = 'Floor ' + 'F'.repeat(70);   // Matter: map names at most 64 bytes
  const longRoom = 'Room ' + 'é'.repeat(70);     // Matter: area names at most 128 bytes
  W.set({ maps: [{ name: 'Main Floor', rooms: ['Bath', 'Bath', longRoom] }, { name: longFloor, rooms: ['Den'] }] });
  const n = lines.length;
  await p.refreshRooms();
  assert.deepEqual(lines.slice(n).filter((l) => l.startsWith('error:')), [], 'Matter accepted the list');
  const names = dev.state.serviceArea.supportedAreas.map((a) => a.areaInfo.locationInfo.locationName);
  assert.equal(names.filter((x) => x === 'Bath').length, 1, 'one Bath');
  assert.ok(names.every((x) => Buffer.byteLength(x) <= 128));
  assert.ok(dev.state.serviceArea.supportedMaps.every((m) => Buffer.byteLength(m.name) <= 64));
  assert.ok(lines.slice(n).some((l) => l.includes('listed once and cleaned together')));
  // Picking "Bath" cleans both Wyze rooms of that name; the long floor is switched to by its full name.
  await docked();
  const bath = dev.state.serviceArea.supportedAreas.find((a) => a.areaInfo.locationInfo.locationName === 'Bath').areaId;
  await dev.commandHandler.executeHandler('selectAreas', { request: { newAreas: [bath] } });
  await p.doSweeping();
  assert.deepEqual(W.events().slice(-1), ['sweep:[11, 12]']);
  await docked();
  W.clearEvents();
  const den = dev.state.serviceArea.supportedAreas.find((a) => a.areaInfo.locationInfo.locationName === 'Den').areaId;
  await dev.commandHandler.executeHandler('selectAreas', { request: { newAreas: [den] } });
  await p.doSweeping();
  assert.deepEqual(W.events(), ['set_map:2', 'sweep:[]'], 'only room upstairs: whole floor');
  await docked();
});

test('maps without rooms or names, and no current map (as wyze-sdk can report): no crash, whole floor cleans', async () => {
  W.set({ maps: [{ name: null, rooms: null }, { name: 'Up', rooms: ['Bed', null] }] });
  const n = lines.length;
  await p.refreshRooms();
  assert.deepEqual(lines.slice(n).filter((l) => l.startsWith('error:') || l.includes('Could not read')), []);
  assert.deepEqual(dev.state.serviceArea.supportedAreas.map((a) => a.areaInfo.locationInfo.locationName), ['Bed']);
  await docked();
  W.set({ no_current_map: true });
  W.clearEvents();
  await dev.commandHandler.executeHandler('selectAreas', { request: { newAreas: [] } });
  await p.doSweeping();
  assert.deepEqual(W.events().slice(-1), ['sweep:[]'], 'whole floor even without a current map');
  W.set({ no_current_map: false });
  await docked();
});

test('Wyze not answering status checks: Home shows an error after 3 in a row, the real state once it answers', async () => {
  await docked();
  W.set({ info_error: true });
  await poll();
  await poll();
  assert.notEqual(op(), S.Error, 'not after one or two');
  await poll();
  assert.equal(op(), S.Error);
  assert.equal(dev.state.rvcOperationalState.operationalError.errorStateDetails, 'Wyze cloud not reachable');
  const page = await p.onFetch('GET', 'vacuum');   // the status page says so too, and when Wyze last answered
  assert.deepEqual([page.state, page.problem], ['unreachable', 'Wyze has not answered the last 3 status checks.']);
  assert.ok(Date.now() - page.checkedAt > 0);
  W.set({ info_error: false });
  await poll();
  assert.deepEqual([op(), runMode()], [S.Charging, RUN.dock]);
  assert.equal((await p.onFetch('GET', 'vacuum')).state, 'charging');
  assert.ok(lines.some((l) => l.includes('Wyze answers again')));
});

test('status loop: refreshes rooms only when docked and due, and stops on shutdown', async () => {
  let refreshes = 0;
  const orig = p.refreshRooms.bind(p);
  p.refreshRooms = async () => { refreshes++; };
  delete p.startStatusLoop;
  const run = async (mode, charging, hoursAgo) => {
    W.set({ mode, charging, fault: null });
    Object.assign(p, { lastRoomRefresh: Date.now() - hoursAgo * 3600e3, commandGraceUntil: 0, lastAppliedState: '', stopping: false });
    refreshes = 0;
    const loop = p.startStatusLoop();
    await sleep(1500);
    p.stopping = true;
    p.pokeStatusLoop = true;
    await Promise.race([loop, sleep(15_000).then(() => { throw new Error('loop did not stop'); })]);
    return refreshes;
  };
  assert.equal(await run('IDLE', true, 7), 1);
  assert.equal(await run('IDLE', true, 1), 0);
  assert.equal(await run('SWEEPING', false, 7), 0);
  p.refreshRooms = orig;
});

test('settings that aren\'t text (a hand-edited config) are no setting, not "[object Object]"', () => {
  const saved = { ...p.config };
  try {
    p.config.password = { secret: 'x' };
    p.config.key_id = 12345;
    p.config.api_key = ['a'];
    assert.equal(p.textSetting('password'), '');
    assert.equal(p.textSetting('key_id'), '12345', 'a number counts as its text');
    assert.equal(p.textSetting('api_key'), '');
    assert.equal(p.textSetting('username'), 'me');
    assert.equal(p.textSetting('notASetting'), '');
  } finally {
    Object.assign(p.config, saved);
  }
});

test('the vacuum saved for an offline start: read back, and a damaged file is ignored', () => {
  const file = p.vacuumFile();
  const before = fs.existsSync(file) ? fs.readFileSync(file) : null;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ nickname: 'Robo', mac: 'JA_RO2_ABC' }));
    assert.deepEqual(p.readLastVacuum(), { nickname: 'Robo', mac: 'JA_RO2_ABC' });
    for (const bad of ['{not json', 'null', '[]', JSON.stringify({ nickname: 'Robo' }), JSON.stringify({ nickname: 1, mac: 'x' }), JSON.stringify({ nickname: 'R', mac: '' })]) {
      fs.writeFileSync(file, bad);
      assert.equal(p.readLastVacuum(), undefined, bad);
    }
  } finally {
    if (before) fs.writeFileSync(file, before); else fs.rmSync(file, { force: true });
  }
});

test('the first log line names the version and how it was built', () => {
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const line = p.buildInfo();
  assert.ok(line.startsWith(`${version} (`), line);
  assert.match(line.slice(version.length), /^ \((local build|GitHub release v[^,]+, commit [0-9a-f]{7}, built \d{4}-\d{2}-\d{2})\)$/);
});

test('IDLE away from the dock (standby) shows as Stopped, not Docked (1.3.1)', async () => {
  p.commandGraceUntil = 0;
  const cases = [
    [{ mode: 'IDLE', battery: 60, charging: false, status: 'STANDBY' }, S.Stopped, 1],
    [{ mode: 'IDLE', battery: 100, charging: false, status: 'DOCKED' }, S.Docked, 1],
    [{ mode: 'IDLE', battery: 70, charging: true, status: 'STANDBY' }, S.Charging, 1],   // charging is always docked
    [{ mode: 'IDLE', battery: 100, charging: false, status: null }, S.Docked, 1],   // not reported: as before
  ];
  for (const [state, opState, mode] of cases) {
    await poll(state);
    assert.deepEqual([op(), runMode()], [opState, mode], JSON.stringify(state));
  }
  await poll({ status: null, charging: true });
});

test('Send to Dock works from standby, and is refused only when docked (1.3.1)', async () => {
  p.commandGraceUntil = 0;
  await poll({ mode: 'IDLE', battery: 60, charging: false, status: 'STANDBY' });
  W.clearEvents();
  await dev.commandHandler.executeHandler('RvcOperationalState.goHome', { request: {} });
  assert.ok(W.events().includes('dock'), 'the dock command went to Wyze');
  p.commandGraceUntil = 0;
  await poll({ mode: 'IDLE', battery: 100, charging: false, status: 'DOCKED' });
  W.clearEvents();
  const before = lines.length;
  await dev.commandHandler.executeHandler('RvcOperationalState.goHome', { request: {} });
  assert.ok(!W.events().includes('dock'), 'nothing sent to a docked vacuum');
  assert.ok(lines.slice(before).some((l) => /Return to dock not done: .*already docked/.test(l)));
  p.commandGraceUntil = 0;
  await poll({ status: null, charging: true });
});

test('every suction level has a tag Home shows: Standard = Auto, Quiet, Strong = Max (1.3.1)', () => {
  const T = { Auto: 0, Quiet: 2, Max: 7, Vacuum: 0x4001 };   // Matter RvcCleanMode mode tags
  const tags = Object.fromEntries(dev.state.rvcCleanMode.supportedModes.map((m) => [m.label, m.modeTags.map((t) => t.value)]));
  assert.deepEqual(tags, { Standard: [T.Vacuum, T.Auto], Quiet: [T.Vacuum, T.Quiet], Strong: [T.Vacuum, T.Max] });
});

test('skip room is refused (Wyze has no such command), not answered OK (1.3.1)', async () => {
  const before = lines.length;
  await assert.rejects(dev.commandHandler.executeHandler('ServiceArea.skipArea', { request: { skippedArea: 4 } }),
    /Wyze has no command to skip a room/);
  assert.ok(lines.slice(before).some((l) => /Skip '.+' refused: Wyze has no command to skip a room/.test(l)));
});

test('no errors logged', () => {
  assert.deepEqual(lines.filter((l) => l.startsWith('error:')), []);
});

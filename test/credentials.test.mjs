// Login settings read from files (passwordFile, apiKeyFile, totpKeyFile), the warnings
// about secrets other users can read, and startup on a saved login alone (token-only).
import './v4only.cjs';
import '@matter/nodejs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { AnsiLogger, LogLevel } from 'matterbridge/logger';
import initializePlugin from '../dist/index.js';
import { fakeWyze, PYTHON } from './setup.mjs';

const W = fakeWyze();
const plugins = [];
after(async () => {
  for (const p of plugins) {
    await p.onShutdown('test end').catch(() => {});
  }
  W.cleanup();
});
const home = path.join(W.dir, 'home');
const mbDir = path.join(home, '.matterbridge');
fs.mkdirSync(mbDir, { recursive: true });
const NAME = 'matterbridge-wyze-robovac-plus';
const configFile = path.join(mbDir, `${NAME}.config.json`);
const posix = process.platform !== 'win32';

const mb = {
  systemInformation: { interfaceName: 'eth0', macAddress: 'aa:bb:cc:dd:ee:ff', ipv4Address: '', ipv6Address: '', nodeVersion: '22', hostname: 'pi',
    user: 'mb', osType: 'Linux', osRelease: '6', osPlatform: 'linux', osArch: 'arm', totalMemory: '0', freeMemory: '0', constrainedMemory: '0',
    systemUptime: '0', processUptime: '0', cpuUsage: '0', processCpuUsage: '0', rss: '0', heapTotal: '0', heapUsed: '0' },
  uuid: '0', rootDirectory: home, homeDirectory: home, matterbridgeDirectory: mbDir,
  matterbridgePluginDirectory: path.join(home, 'Matterbridge'), matterbridgeCertDirectory: path.join(home, '.mattercert'),
  globalModulesDirectory: path.join(home, 'node_modules'), matterbridgeVersion: '3.11.1', matterbridgeLatestVersion: '3.11.1',
  matterbridgeDevVersion: '3.11.1', frontendVersion: '3.11.1', bridgeMode: 'bridge', restartMode: 'none', virtualMode: 'disabled',
  aggregatorVendorId: 0xfff1, aggregatorVendorName: 'Matterbridge', aggregatorProductId: 0x8000, aggregatorProductName: 'MB',
};

// A secret in a file of its own, with the given permissions.
function secretFile(name, content, mode = 0o600) {
  const f = path.join(W.dir, 'secrets', name);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, content);
  fs.chmodSync(f, mode);
  return f;
}

// Construct the plugin as Matterbridge does; returns it and what it logged.
function plugin(settings) {
  const lines = [];
  const log = new AnsiLogger({ logName: 'WyzeTest', logLevel: LogLevel.DEBUG });
  for (const lvl of ['info', 'debug', 'notice', 'warn', 'error']) {
    log[lvl] = (...a) => { lines.push(`${lvl}: ${a.map(String).join(' ')}`); };
  }
  const cfg = { name: NAME, type: 'DynamicPlatform', whiteList: [], blackList: [], enableServerRvc: true,
    username: 'me@example.com', password: 'pw', key_id: 'kid', api_key: 'inline-api-key', totpKey: '',
    pythonPath: PYTHON, tokenFile: W.tokenFile, ...settings };
  const p = initializePlugin(mb, log, cfg);
  plugins.push(p);
  return { p, lines, secrets: () => p.worker.opts.secrets() };
}
const of = (lines, lvl) => lines.filter((l) => l.startsWith(`${lvl}:`));

test('existing settings: no new messages, the inline values are used', () => {
  fs.rmSync(configFile, { force: true });
  const { lines, secrets } = plugin({});
  assert.deepEqual([of(lines, 'error'), of(lines, 'warn')], [[], []]);
  const s = secrets();
  assert.deepEqual([s.WYZE_EMAIL, s.WYZE_PASSWORD, s.WYZE_KEY_ID, s.WYZE_API_KEY, s.WYZE_TOTP_KEY],
    ['me@example.com', 'pw', 'kid', 'inline-api-key', '']);
});

test('secrets from files win over the settings; a final line ending and spaces are dropped', () => {
  const { lines, secrets } = plugin({
    passwordFile: secretFile('pw', 'file-pw\n'), apiKeyFile: secretFile('key', '  file-key \r\n'), totpKeyFile: secretFile('totp', 'JBSWY3DP'),
  });
  assert.deepEqual([of(lines, 'error'), of(lines, 'warn')], [[], []]);
  const s = secrets();
  assert.deepEqual([s.WYZE_PASSWORD, s.WYZE_API_KEY, s.WYZE_TOTP_KEY], ['file-pw', 'file-key', 'JBSWY3DP']);
});

test('a file that can\'t be used is an error and never falls back to the setting', () => {
  const missing = path.join(W.dir, 'secrets', 'nope');
  const { lines, secrets } = plugin({ passwordFile: missing, apiKeyFile: 'relative/key', totpKeyFile: secretFile('empty', '\n') });
  const errors = of(lines, 'error').join('\n');
  assert.match(errors, new RegExp(`passwordFile ${missing} can't be read \\(no such file\\)`));
  assert.match(errors, /apiKeyFile must be the full path of a file \(starting with \/ or ~\/\)/);
  assert.equal(lines.some((l) => l.includes('relative/key')), false, 'the value is not logged: it may be a pasted secret');
  assert.match(errors, /totpKeyFile .*empty is empty/);
  assert.match(errors, /Missing required setting\(s\): passwordFile, apiKeyFile\./, 'the file is what needs fixing');
  const s = secrets();
  assert.deepEqual([s.WYZE_PASSWORD, s.WYZE_API_KEY], ['', ''], 'no fallback to the inline password / api key');
});

test('"~/" in a file setting is the home folder of the user Matterbridge runs as', () => {
  const { p } = plugin({});
  assert.equal(p.expandPath('~/x/y'), path.join(os.homedir(), 'x', 'y'));
  assert.equal(p.expandPath('/abs/y'), '/abs/y');
});

test('a secret file every user can read: warning with the fix, still used; group-readable is fine', { skip: !posix }, () => {
  const f = secretFile('open', 'open-pw', 0o644);
  const { lines, secrets } = plugin({ passwordFile: f });
  assert.deepEqual(of(lines, 'error'), []);
  assert.deepEqual(of(lines, 'warn'), [`warn: passwordFile ${f} can be read by other users of this computer; make it private with: chmod 600 ${f}`]);
  assert.equal(secrets().WYZE_PASSWORD, 'open-pw');
  fs.chmodSync(f, 0o640);   // shared with the Matterbridge user's group on purpose
  assert.deepEqual(of(plugin({ passwordFile: f }).lines, 'warn'), []);
});

test('Matterbridge\'s config file: warned when others can read it and it holds a secret', { skip: !posix }, () => {
  fs.writeFileSync(configFile, '{}');
  fs.chmodSync(configFile, 0o644);
  let w = of(plugin({}).lines, 'warn');
  assert.equal(w.length, 1);
  assert.match(w[0], /holds your Wyze password, api_key and can be read by other users/);
  assert.ok(w[0].includes(`chmod 600 ${configFile}`));
  // No secret in the settings (files, or token-only): nothing to point out
  w = of(plugin({ password: '', api_key: '', passwordFile: secretFile('a', 'x'), apiKeyFile: secretFile('b', 'y') }).lines, 'warn');
  assert.deepEqual(w, []);
  // Private, or only for the group: nothing to point out
  for (const mode of [0o600, 0o640]) {
    fs.chmodSync(configFile, mode);
    assert.deepEqual(of(plugin({}).lines, 'warn'), [], mode.toString(8));
  }
  fs.rmSync(configFile);
  assert.deepEqual(of(plugin({}).lines, 'warn'), [], 'no file: nothing to point out');
});

test('token-only: no login settings, a saved login: info, not an error', () => {
  fs.mkdirSync(path.dirname(W.tokenFile), { recursive: true });
  fs.writeFileSync(W.tokenFile, JSON.stringify({ access_token: 'a', refresh_token: 'r', saved_at: 1 }));
  const { lines } = plugin({ username: '', password: '', key_id: '', api_key: '' });
  assert.deepEqual(of(lines, 'error'), []);
  assert.ok(of(lines, 'info').some((l) =>
    l.includes('Running on the saved Wyze login (username, password, key_id, api_key not set or not usable)')), lines.join('\n'));
});

test('the helper is told which settings\' files can\'t be used (names only), not the inline values', () => {
  const { secrets } = plugin({ passwordFile: path.join(W.dir, 'secrets', 'nope'), apiKeyFile: secretFile('k2', 'file-key') });
  const s = secrets();
  assert.deepEqual([s.WYZE_UNREADABLE, s.WYZE_PASSWORD, s.WYZE_API_KEY], ['password', '', 'file-key']);
  assert.equal(plugin({}).secrets().WYZE_UNREADABLE, '');
});

test('no login settings and no saved login (or a damaged one): error, as before', () => {
  for (const content of [null, '{"access_token": "a"}', 'not json']) {
    if (content === null) {
      fs.rmSync(W.tokenFile, { force: true });
    } else {
      fs.writeFileSync(W.tokenFile, content);
    }
    const { lines } = plugin({ password: '', api_key: '' });
    assert.match(of(lines, 'error').join('\n'), /Missing required setting\(s\): password, api_key\. They are needed for the first login to Wyze\./,
      String(content));
  }
});

test('settings that aren\'t text are no setting, also for the file settings', () => {
  const { lines, secrets } = plugin({ passwordFile: { x: 1 }, apiKeyFile: 42 });
  assert.match(of(lines, 'error').join('\n'), /apiKeyFile must be the full path of a file/);
  assert.equal(secrets().WYZE_PASSWORD, 'pw', 'an object is no file setting, so the password setting is used');
});

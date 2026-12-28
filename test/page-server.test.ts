// The status page on its own port: only from this computer, read-only, and nothing but the page.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer, request, type IncomingMessage } from 'node:http';
import { type AddressInfo, connect } from 'node:net';
import { networkInterfaces } from 'node:os';
import { after, before, test } from 'node:test';

import type { PlatformConfig } from 'matterbridge';
import type { AnsiLogger } from 'matterbridge/logger';

import initializePlugin from '../src/index.js';
import { pagePort, startPageServer, stopPageServer } from '../src/pageServer.js';
import { matterbridge } from './helpers.js';

async function freePort() {
  const probe = createServer();
  await new Promise<void>((resolve) => {
    probe.listen(0, '127.0.0.1', resolve);
  });
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => {
    probe.close(resolve);
  });
  return port;
}

const asked: [string, Record<string, string>][] = [];
const errors: unknown[] = [];
let port = 0;
let server: Awaited<ReturnType<typeof startPageServer>>;

before(async () => {
  port = await freePort();
  server = await startPageServer(port, async (path, query) => {
    asked.push([path, query]);
    if (path === 'broken') throw new Error('secret detail');
    if (path === 'slow') return new Promise(() => {});
    return path === 'vacuum' ? { name: 'Vacuüm' } : undefined;
  }, (e) => errors.push(e));
});
after(() => stopPageServer(server));

/** The path is sent as it is, without fetch's tidying of "..". */
function get(path: string, method = 'GET'): Promise<{ status: number; headers: IncomingMessage['headers']; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, agent: false }, (res) => {
      const parts: Buffer[] = [];
      res.on('data', (d: Buffer) => parts.push(d));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts).toString() }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('the page and its files, with headers that keep it to itself', async () => {
  const page = await get('/');
  assert.equal(page.status, 200);
  assert.equal(page.body, readFileSync('apps/frontend/build/index.html', 'utf8'));
  assert.equal((await get('/index.html?x=1')).body, page.body);
  assert.equal(page.headers['cache-control'], 'no-cache');
  assert.match(String(page.headers['content-security-policy']), /default-src 'none'; script-src 'self';.*frame-ancestors 'none'/);
  assert.equal(page.headers['x-content-type-options'], 'nosniff');
  assert.equal(page.headers['access-control-allow-origin'], undefined);
  const [script] = readdirSync('apps/frontend/build/assets').filter((f) => f.endsWith('.js'));
  const js = await get(`/assets/${script}`);
  assert.deepEqual([js.status, js.headers['content-type']], [200, 'text/javascript; charset=utf-8']);
  assert.match(String(js.headers['cache-control']), /immutable/);
  const head = await get('/', 'HEAD');
  assert.deepEqual([head.status, head.body], [200, '']);
});

test('no other file, whatever the address', async () => {
  for (const path of ['/package.json', '/../package.json', '/../../package.json', '/%2e%2e/package.json', '/assets/../../package.json', '/assets', '/assets/', '//etc/passwd',
    '/..%2f..%2fpackage.json', '/index.html/', '/%00', '/api', '/API/vacuum', 'http://x/api/vacuum']) {
    assert.equal((await get(path)).status, 404, path);
  }
});

test("the page's reads, and only reading", async () => {
  asked.length = 0;
  const r = await get('/api/vacuum?a=1&b=%20x');
  assert.deepEqual([r.status, JSON.parse(r.body)], [200, { name: 'Vacuüm' }]);
  assert.deepEqual([r.headers['cache-control'], r.headers['content-type']], ['no-store', 'application/json; charset=utf-8']);
  assert.deepEqual(asked, [['vacuum', { a: '1', b: ' x' }]]);
  assert.equal((await get('/api/settings')).status, 404);
  asked.length = 0;
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
    assert.equal((await get('/api/vacuum', method)).status, 405, method);
  }
  await get('/api/vacuum', 'HEAD');
  assert.deepEqual(asked, []);
  const broken = await get('/api/broken');
  assert.deepEqual([broken.status, broken.body], [500, 'The plugin could not answer\n']);
  assert.equal(errors.length, 1);
});

test('only from this computer', async () => {
  assert.equal((server.address() as AddressInfo).address, '127.0.0.1');
  const others = Object.values(networkInterfaces()).flat().filter((i) => i?.family === 'IPv4' && !i.internal);
  for (const other of others) {
    await assert.rejects(new Promise((resolve, reject) => {
      const socket = connect({ port, host: other?.address }, () => resolve(socket.destroy()));
      socket.on('error', reject);
    }), /ECONNREFUSED/, other?.address);
  }
});

test('the setting', () => {
  assert.deepEqual([undefined, null, '', 0, '0', 8590, '8590'].map(pagePort), [undefined, undefined, undefined, undefined, undefined, 8590, 8590]);
  for (const wrong of [80, 1023, 65536, -1, 8590.5, 'abc', {}, true]) {
    assert.match(String(pagePort(wrong)), /must be 0 \(off\) or 1024 to 65535/, JSON.stringify(wrong));
  }
});

test('in the plugin: off unless set, freed when it stops, and a port in use is only said', async () => {
  const said: string[] = [];
  const say = (level: string) => (text: string) => void said.push(`${level} ${text}`);
  const log = { fatal: say('fatal'), error: say('error'), warn: say('warn'), notice: say('notice'), info: say('info'), debug() {} } as unknown as AnsiLogger;
  const config = JSON.parse(readFileSync('matterbridge-wyze-robovac-plus.config.json', 'utf8')) as PlatformConfig;
  type Inside = { servePage(): Promise<void>; pageServer?: unknown };
  const run = async (statusPagePort: unknown, during: (p: Inside) => Promise<void>) => {
    said.length = 0;
    const platform = initializePlugin(matterbridge, log, { ...config, statusPagePort } as PlatformConfig);
    try {
      await (platform as unknown as Inside).servePage();
      await during(platform as unknown as Inside);
    } finally {
      await platform.onShutdown('test');
    }
  };
  await run(config.statusPagePort, async (p) => assert.equal(p.pageServer, undefined));
  await run(80, async (p) => {
    assert.equal(p.pageServer, undefined);
    assert.ok(said.some((s) => /^error .*not 80/.test(s)), said.join('\n'));
  });
  const own = await freePort();
  for (const _ of [1, 2]) {   // the second time shows that the first gave the port back
    await run(own, async () => {
      const r = await fetch(`http://127.0.0.1:${own}/api/vacuum`);
      assert.equal(((await r.json()) as { ready: boolean }).ready, false);
      assert.equal((await fetch(`http://127.0.0.1:${own}/api/live-map`)).status, 200);
      assert.ok(said.some((s) => s.startsWith('info Status page on http://127.0.0.1:')));
    });
    await assert.rejects(fetch(`http://127.0.0.1:${own}/`));
  }
  // Matterbridge restarted while the plugin was starting: the first instance is never shut down.
  const left = initializePlugin(matterbridge, log, { ...config, statusPagePort: own } as PlatformConfig);
  await (left as unknown as Inside).servePage();
  await run(own, async (p) => {
    assert.notEqual(p.pageServer, undefined, said.join('\n'));
    assert.equal((await fetch(`http://127.0.0.1:${own}/api/vacuum`)).status, 200);
  });
  await assert.rejects(fetch(`http://127.0.0.1:${own}/`));
  await left.onShutdown('test');
  await run(port, async (p) => {
    assert.equal(p.pageServer, undefined);
    assert.ok(said.some((s) => /^error Status page port \d+ can't be used: .*EADDRINUSE/.test(s)), said.join('\n'));
  });
});

test('stops at once, also with a request under way', { timeout: 5000 }, async () => {
  const other = await freePort();
  const second = await startPageServer(other, () => new Promise(() => {}), () => {});
  const waiting = assert.rejects(fetch(`http://127.0.0.1:${other}/api/slow`));
  await new Promise((resolve) => {
    setTimeout(resolve, 100);
  });
  await stopPageServer(second);
  await waiting;
});

test('the plugin serves it as it starts, before it has found a vacuum', async () => {
  const own = await freePort();
  const log = { fatal() {}, error() {}, warn() {}, notice() {}, info() {}, debug() {} } as unknown as AnsiLogger;
  const config = JSON.parse(readFileSync('matterbridge-wyze-robovac-plus.config.json', 'utf8')) as PlatformConfig;
  const platform = initializePlugin(matterbridge, log, { ...config, statusPagePort: own } as PlatformConfig);
  type Inside = { ready: Promise<void>; clearSelect(): Promise<void>; findDevices(): Promise<void>; stopping: boolean };
  const inside = platform as unknown as Inside;
  let answered: number | undefined;
  Object.defineProperty(inside, 'ready', { value: Promise.resolve() });
  inside.clearSelect = async () => {};
  inside.findDevices = async () => {
    answered = (await fetch(`http://127.0.0.1:${own}/api/vacuum`)).status;
    inside.stopping = true;
  };
  await platform.onStart('test');
  await platform.onShutdown('test');
  assert.equal(answered, 200);
});

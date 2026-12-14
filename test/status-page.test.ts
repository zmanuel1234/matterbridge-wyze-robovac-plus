// The status page's answer before the vacuum device exists (the plugin still starting): it says
// so instead of showing a state, and it is read-only like the rest of api/.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import type { PlatformConfig } from 'matterbridge';
import { RoboticVacuumCleaner } from 'matterbridge/devices';
import type { AnsiLogger } from 'matterbridge/logger';

import initializePlugin from '../src/index.js';
import type { VacuumStatus } from '../src/vacuumStatus.js';
import { matterbridge } from './helpers.js';

test('before the device exists: not ready, never checked, the version, and nothing else', async () => {
  const log = { fatal() {}, error() {}, warn() {}, notice() {}, info() {}, debug() {} } as unknown as AnsiLogger;
  const config = JSON.parse(readFileSync('matterbridge-wyze-robovac-plus.config.json', 'utf8')) as PlatformConfig;
  const platform = initializePlugin(matterbridge, log, config);
  try {
    const status = (await platform.onFetch('GET', 'vacuum')) as VacuumStatus;
    assert.deepEqual(Object.keys(status).sort(), ['checkedAt', 'ready', 'version']);
    assert.equal(status.ready, false);
    assert.equal(status.checkedAt, null);
    assert.match(status.version, /^\d+\.\d+\.\d+/);
    assert.equal(await platform.onFetch('POST', 'vacuum', {}, {}), undefined);
    assert.equal(platform.statusPageUrl(), './plugins/matterbridge-wyze-robovac-plus/?device=vacuum');
  } finally {
    await platform.onShutdown('test');
  }
});

test('a device Matterbridge has not made active yet: not ready, and no errors from reading it', async () => {
  const log = { fatal() {}, error() {}, warn() {}, notice() {}, info() {}, debug() {} } as unknown as AnsiLogger;
  const config = JSON.parse(readFileSync('matterbridge-wyze-robovac-plus.config.json', 'utf8')) as PlatformConfig;
  const platform = initializePlugin(matterbridge, log, config);
  const device = new RoboticVacuumCleaner('Robot Vacuum', 'SN-TEST');
  let deviceErrors = 0;
  device.log.error = () => {
    deviceErrors++;
  };
  (platform as unknown as { roboticVacuum: RoboticVacuumCleaner }).roboticVacuum = device;
  try {
    assert.equal(device.construction.status, 'inactive');
    const status = (await platform.onFetch('GET', 'vacuum')) as VacuumStatus;
    assert.equal(status.ready, false);
    assert.equal(deviceErrors, 0, 'Matterbridge logs an error for each attribute read from an inactive device');
  } finally {
    await platform.onShutdown('test');
  }
});

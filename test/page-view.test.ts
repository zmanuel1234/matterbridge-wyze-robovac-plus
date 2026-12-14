// What the status page (apps/frontend) shows for a state from the plugin: the badge for every
// state, the battery line, "last checked" and Wyze's fault names in words.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { agoText, BADGES, batteryText, faultText } from '../apps/frontend/src/view.js';
import type { VacuumState } from '../src/vacuumStatus.js';

test('every state has a badge; problems are red', () => {
  const states: VacuumState[] = ['cleaning', 'paused', 'returning', 'docked', 'charging', 'stopped', 'error', 'offline', 'unreachable', 'unknown'];
  assert.deepEqual(Object.keys(BADGES).sort(), [...states].sort());
  for (const s of ['error', 'offline', 'unreachable'] as const) assert.equal(BADGES[s].color, 'error', s);
  assert.equal(BADGES.unknown.label, 'Waiting for the first check');
});

test('battery: percentage, charging or full only when it is, and "last known" when it can be out of date', () => {
  assert.equal(batteryText({ battery: null, charging: null, state: 'unknown' }), '—');
  assert.equal(batteryText({ battery: 80, charging: 'not charging', state: 'cleaning' }), '80%');
  assert.equal(batteryText({ battery: 55, charging: 'charging', state: 'charging' }), '55%, charging');
  assert.equal(batteryText({ battery: 100, charging: 'full', state: 'docked' }), '100%, full');
  assert.equal(batteryText({ battery: 12, charging: 'not charging', state: 'offline' }), '12% (last known)');
  assert.equal(batteryText({ battery: 64, charging: 'charging', state: 'unreachable' }), '64% (last known)');
});

test('last update from Wyze: never, just now, seconds, minutes, hours, days', () => {
  const now = 1_800_000_000_000;
  assert.equal(agoText(null, now), 'never');
  assert.equal(agoText(now - 2000, now), 'just now');
  assert.equal(agoText(now + 3000, now), 'just now');   // a clock a little ahead is not "in the future"
  assert.equal(agoText(now - 40_000, now), '40 s ago');
  assert.equal(agoText(now - 5 * 60_000, now), '5 min ago');
  assert.equal(agoText(now - 2 * 3_600_000 - 1000, now), '2 h ago');
  assert.equal(agoText(now - 3 * 86_400_000, now), '3 d ago');
});

test("Wyze's fault names in words", () => {
  assert.equal(faultText('COLLISION_EXCEPTION'), 'Collision exception');
  assert.equal(faultText('VacuumFaultCode.DUST_BIN_NOT_INSTALLED'), 'Dust bin not installed');
});

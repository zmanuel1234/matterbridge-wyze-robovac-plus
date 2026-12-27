// What the status page (apps/frontend) shows for a state from the plugin: the badge for every
// state, the battery line, "last checked" and Wyze's fault names in words.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { agoText, areaText, faultText, cleansOnPage, kindText, mapNote, mapView, mergeCleans, minutesText, partText, placeIsOld, recordsShown, roomsNote, shortName, splitVersion, STATUS, statusNote, totalsText, usedPart, whenText } from '../apps/frontend/src/view.js';
import type { VacuumReady, VacuumState } from '../src/vacuumStatus.js';

const READY: VacuumReady = { ready: true, version: '1.7.0', checkedAt: 1, state: 'docked', problem: null, fault: null, battery: 100, charging: 'full',
  runMode: 'Dock', suction: 'Quiet', floors: [], clean: null, parts: [], records: [], totals: null };
const FLOOR = { name: 'Main', rooms: [{ name: 'Kitchen', selected: false, current: true }, { name: 'Den', selected: false, current: false }] };

test('every state has its words', () => {
  const states: VacuumState[] = ['cleaning', 'paused', 'returning', 'docked', 'charging', 'stopped', 'error', 'offline', 'unreachable', 'unknown'];
  assert.deepEqual(Object.keys(STATUS).sort(), [...states].sort());
});

test('the line under the status: room, run mode, ready, resuming, last known; nothing made up', () => {
  assert.equal(statusNote(READY), 'Fully charged and ready to clean');
  assert.equal(statusNote({ ...READY, battery: null }), null);
  assert.equal(statusNote({ ...READY, state: 'cleaning', runMode: 'Clean', floors: [FLOOR] }), 'Kitchen');
  assert.equal(statusNote({ ...READY, state: 'cleaning', runMode: 'Clean Den' }), 'Clean Den');
  assert.equal(statusNote({ ...READY, state: 'cleaning', runMode: 'Clean' }), null);
  assert.equal(statusNote({ ...READY, state: 'charging', runMode: 'Dock', battery: 40 }), null);
  assert.equal(statusNote({ ...READY, state: 'charging', runMode: 'Clean', battery: 40 }), 'Resumes cleaning when charged');
  assert.equal(statusNote({ ...READY, state: 'offline', battery: 12 }), 'Battery level is the last known');
  assert.equal(statusNote({ ...READY, state: 'error' }), null);
});

test('the line under Rooms', () => {
  assert.match(roomsNote({ ...READY, floors: [FLOOR] }) ?? '', /None chosen/);
  assert.equal(roomsNote({ ...READY, state: 'cleaning', floors: [FLOOR] }), null);
  assert.match(roomsNote({ ...READY, floors: [{ name: 'Main', rooms: [{ name: 'Den', selected: true, current: false }] }] }) ?? '', /Ticked/);
});

test('parts: hours left, due from 10 % down', () => {
  assert.deepEqual(partText({ name: 'Filter', hoursLeft: 138, lasts: 150 }), { text: '138 h left', due: false, percent: 92 });
  assert.deepEqual(partText({ name: 'Filter', hoursLeft: 12, lasts: 150 }), { text: '12 h left, replace soon', due: true, percent: 8 });
  assert.deepEqual(partText({ name: 'Filter', hoursLeft: 0, lasts: 150 }), { text: 'Replace now', due: true, percent: 0 });
});

test("a clean's time and area, the area in the units of the browser's language", () => {
  assert.equal(minutesText(24), '24 min');
  assert.equal(minutesText(65), '1 h 05 min');
  assert.equal(areaText(28.8, 'en-US'), '310 sq ft');
  assert.equal(areaText(28.8, 'en-GB'), '29 m²');
  assert.equal(areaText(1.45, 'ro'), '1.4 m²');
});

test('recent cleans: listed except while the vacuum is out', () => {
  const records = [{ startedAt: 1, minutes: 1, squareMetres: 1, map: false, kind: '', startedBy: '' }];
  const shown = (Object.keys(STATUS) as VacuumState[]).filter((state) => recordsShown({ state, records }).length > 0);
  assert.deepEqual(shown.sort(), ['charging', 'docked', 'offline', 'stopped', 'unknown', 'unreachable']);
});

test('when a clean started: by calendar day, not by hours', () => {
  const at = (...a: [number, number, number, number, number]) => new Date(...a).getTime();
  const now = at(2026, 11, 27, 0, 30);
  assert.equal(whenText(at(2026, 11, 27, 0, 5), now, 'en-GB'), 'Today, 00:05');
  assert.equal(whenText(at(2026, 11, 26, 23, 50), now, 'en-GB'), 'Yesterday, 23:50');
  assert.equal(whenText(at(2026, 11, 21, 10, 0), now, 'en-GB'), 'Monday, 10:00');
  assert.equal(whenText(at(2026, 11, 20, 10, 0), now, 'en-GB'), 'Dec 20, 10:00');
  assert.equal(whenText(at(2025, 11, 27, 10, 0), now, 'en-GB'), 'Dec 27, 2025, 10:00');
  assert.match(whenText(at(2026, 11, 5, 21, 1), now, 'en-US'), /^Dec 5, 9:01\u00a0PM$/);
  assert.equal(areaText(0, 'en-GB'), '0 m²');
});

test('lists of cleans as one: each once, newest first, the newer details kept', () => {
  const clean = (startedAt: number, minutes = 1) => ({ startedAt, minutes, squareMetres: 1, map: true, kind: '', startedBy: '' });
  assert.deepEqual(mergeCleans([clean(5), clean(3)], [clean(6), clean(5, 2)], [clean(1)]), [clean(6), clean(5, 2), clean(3), clean(1)]);
  assert.deepEqual(mergeCleans([], []), []);
});

test('the list of cleans on the page: goes on from the older ones, without gaps', () => {
  const list = (...starts: number[]) => starts.map((startedAt) => ({ startedAt, minutes: 1, squareMetres: 1, map: true, kind: '', startedBy: '' }));
  const totals = (cleans: number) => ({ cleans, minutes: 1, squareMetres: 1 });
  const at = (...args: Parameters<typeof cleansOnPage>) => {
    const { records, ...rest } = cleansOnPage(...args);
    return { starts: records.map((r) => r.startedAt), ...rest };
  };
  const first = { more: false, mayHaveMore: true, endNote: false };
  assert.deepEqual(at([], list(9, 8), false, totals(9)), { starts: [9, 8], ...first });
  assert.deepEqual(at([], list(9, 8), false, null), { starts: [9, 8], ...first });
  assert.deepEqual(at([], list(9, 8), false, totals(2)), { starts: [9, 8], ...first, mayHaveMore: false });
  assert.deepEqual(at([], [], false, null), { starts: [], ...first, mayHaveMore: false });
  assert.deepEqual(at(list(8, 7, 6), list(9, 8), false, totals(9)), { starts: [9, 8, 7, 6], ...first, more: true }, 'one new');
  assert.deepEqual(at(list(5, 4, 3), list(9, 8), true, totals(9)), { starts: [9, 8], ...first }, 'some may be missing in between');
  assert.deepEqual(at(list(9, 8, 7), list(9, 8), true, totals(9)), { starts: [9, 8, 7], more: true, mayHaveMore: false, endNote: true });
  assert.deepEqual(at(list(9, 8, 7), list(9, 8), true, null), { starts: [9, 8, 7], more: true, mayHaveMore: false, endNote: true });
  assert.deepEqual(at(list(9, 8, 7), list(9, 8), true, totals(3)), { starts: [9, 8, 7], more: true, mayHaveMore: false, endNote: false });
});

test('live map: fits the vacuum too, and says when its place is old', () => {
  const map: Parameters<typeof mapView>[0] = { picture: '', left: 0, top: -2, width: 10, height: 2, rooms: [], dock: [0, 0], path: [], vacuum: { at: [5, -1], age: 1 } };
  const box = (m: typeof map) => mapView(m).box.map((n) => Math.round(n * 100) / 100);
  assert.deepEqual(box(map), [-0.3, -2.3, 10.6, 2.6]);
  assert.deepEqual(box({ ...map, vacuum: { at: [20, -1], age: 1 } }), [-0.6, -2.6, 21.2, 3.2]);
  assert.deepEqual(box({ ...map, vacuum: { at: [500, -1], age: 1 } }), box(map), "can't be right");
  assert.deepEqual([0, 30_000, 30_001, null].map(placeIsOld), [false, false, true, true]);
  assert.equal(mapNote(map, 2000), 'Orange: the vacuum. Green: its dock. Its path is drawn while this page is open.');
  assert.match(mapNote({ ...map, path: [[[0, 0], [1, 1]]] }, 2000), / White: /);
  assert.equal(mapNote(map, 121_000), 'Grey: where the vacuum was last seen, 2 min ago. Green: its dock.');
  assert.equal(mapNote({ ...map, dock: null }, null), 'Grey: where the vacuum was last seen.');
  assert.match(mapNote({ ...map, vacuum: null }, null), /hasn't said/);
  assert.deepEqual(['Living Room', 'The really quite long name'].map(shortName), ['Living Room', 'The really quit…']);
});

test('what a past clean was; how it was started only when not by hand', () => {
  const text = (kind: string, startedBy: string) => kindText({ kind, startedBy });
  assert.deepEqual([text('Whole home', 'Manual'), text('Chosen rooms', 'Timer'), text('', 'Timer'), text('', ''), text('', 'manual')], ['Whole home', 'Chosen rooms, Timer', 'Timer', '', '']);
});

test('totals of all cleans', () => {
  assert.equal(totalsText({ cleans: 36, minutes: 683, squareMetres: 519.71 }, 'en-US'), '36 cleans in all: 11 h 23 min, 5,594 sq ft');
  assert.equal(totalsText({ cleans: 1, minutes: 5, squareMetres: 4 }, 'en-GB'), '1 clean in all: 5 min, 4.0 m²');
});

test('the used part of a map picture, whatever its background, shape and size', () => {
  const picture = (w: number, h: number, background: number[], [x0, y0, x1, y1]: number[]) =>
    Array.from({ length: w * h }, (_, i) => ((i % w) >= (x0 ?? 0) && (i % w) <= (x1 ?? 0) && Math.floor(i / w) >= (y0 ?? 0) && Math.floor(i / w) <= (y1 ?? 0) ? [0, 208, 185, 255] : background)).flat();
  // Margin: 2 of 100.
  assert.deepEqual(usedPart(picture(100, 50, [14, 24, 30, 255], [20, 10, 59, 29]), 100, 50), { x: 0.18, y: 0.16, w: 0.44, h: 0.48 });
  assert.deepEqual(usedPart(picture(100, 50, [0, 0, 0, 0], [20, 10, 59, 29]), 100, 50), { x: 0.18, y: 0.16, w: 0.44, h: 0.48 }, 'transparent');
  assert.deepEqual(usedPart(picture(40, 100, [255, 255, 255, 255], [1, 0, 39, 99]), 40, 100), { x: 0, y: 0, w: 1, h: 1 }, 'up to the edges');
  assert.deepEqual(usedPart(picture(10, 10, [9, 9, 9, 255], [-1, -1, -1, -1]), 10, 10), { x: 0, y: 0, w: 1, h: 1 }, 'empty');
});

test('the version, and its build details apart', () => {
  assert.deepEqual(splitVersion('1.7.0 (GitHub release v1.7.0, commit abc)'), { version: '1.7.0', build: 'GitHub release v1.7.0, commit abc' });
  assert.deepEqual(splitVersion('1.7.0'), { version: '1.7.0', build: null });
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

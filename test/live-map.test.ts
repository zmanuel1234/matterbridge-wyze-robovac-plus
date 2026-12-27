import assert from 'node:assert/strict';
import { test } from 'node:test';

import { JOIN_MS, LiveClean, type WyzeMap } from '../src/liveMap.js';

const map = (more: Partial<WyzeMap> = {}) => JSON.stringify({ picture: 'x', left: 0, top: -2, width: 4, height: 2, rooms: [['Den', 1, -1]], dock: [0, 0],
  clean: 0, path: [], pose: 0, place: null, uploaded: 5, ...more });

test('live map: the path from the positions, without the drives in between', () => {
  const live = new LiveClean();
  assert.equal(live.view(), null, 'no map yet');
  assert.equal(live.addPosition('none', 0), 'none');
  assert.equal(live.addPosition('nan:1:2:3:1', 0), 'none');
  live.setMap(map());
  assert.equal(live.view()?.vacuum, null);
  assert.equal(live.addPosition('1.0:-1.5:10:77:1', 1000), 'new');
  assert.equal(live.addPosition('2.0:-1.5:14:77:1', 5000), 'same');
  live.addPosition('2.0:-1.5:14:77:1', 9000);   // standing still
  live.addPosition('9.0:-9.0:12:77:1', 9500);   // late: not again
  live.addPosition('3.0:-1.5:20:77:1', 9000 + JOIN_MS);
  live.addPosition('3.0:-0.5:30:77:0', 28000);
  live.addPosition('1.0:-0.5:40:77:1', 32000);
  live.addPosition('1.5:-0.5:44:77:1', 36000);
  assert.deepEqual(live.view(), { picture: 'x', left: 0, top: -2, width: 4, height: 2, rooms: [{ name: 'Den', at: [1, -1] }], dock: [0, 0],
    path: [[[1, -1.5], [2, -1.5], [3, -1.5]], [[1, -0.5], [1.5, -0.5]]], vacuum: { at: [1.5, -0.5], seenAt: 36000 } });
  live.addPosition('3:-1:60:77:1', 36001 + JOIN_MS);
  live.addPosition('4:-1:64:77:1', 40000 + JOIN_MS);
  assert.deepEqual(live.view()?.path.at(-1), [[3, -1], [4, -1]], 'not joined over a gap in the looks');
  assert.equal(live.addPosition('0:0:1:88:1', 60000), 'new');
  assert.deepEqual(live.view()?.path, [], 'another clean');
});

test('live map: goes on from the path Wyze has, once there is one', () => {
  const live = new LiveClean();
  const path = [[0, 0, 0], [1, 0, 1], [1, -1, 1], [2, -1, 1]] as [number, number, 0 | 1][];
  live.setMap(map({ clean: 77, path, pose: 4, place: [2, -1] }));
  assert.deepEqual(live.view()?.path, [[[1, 0], [1, -1], [2, -1]]]);
  assert.deepEqual(live.view()?.vacuum, { at: [2, -1], seenAt: 5000 }, 'stuck: no position, but the last one in the map');
  live.addPosition('3:-1:9:77:1', 9000);
  assert.deepEqual(live.view()?.path, [[[1, 0], [1, -1], [2, -1]]], 'not joined: poses in between were not seen');
  assert.deepEqual(live.view()?.vacuum, { at: [3, -1], seenAt: 9000 });
  live.addPosition('3:-2:12:77:1', 13000);
  live.setMap(map({ clean: 77, path: [...path, [2.5, -1, 1], [3, -1, 1]], pose: 9, place: [3, -1], uploaded: 9 }));
  assert.deepEqual(live.view()?.path, [[[1, 0], [1, -1], [2, -1], [2.5, -1], [3, -1], [3, -2]]], 'the finer path, and on from its end');
  live.addPosition('1:-1:2:99:1', 17000);
  assert.deepEqual([live.view()?.path, live.view()?.vacuum?.at], [[], [1, -1]], "not the clean before's path or place");
});

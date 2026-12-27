// Builds a current map as Wyze sends it (base64 of zlib of protobuf), of an invented flat.
import { deflateSync } from 'node:zlib';

function varint(n) {
  const out = [];
  let left = BigInt(n);
  do {
    out.push(Number(left & 127n) | (left > 127n ? 128 : 0));
    left >>= 7n;
  } while (left > 0n);
  return Buffer.from(out);
}
const whole = (field, n) => Buffer.concat([varint(field << 3), varint(n)]);
const float = (field, x) => {
  const b = Buffer.alloc(4);
  b.writeFloatLE(x);
  return Buffer.concat([varint((field << 3) | 5), b]);
};
const bytes = (field, b) => Buffer.concat([varint((field << 3) | 2), varint(b.length), b]);
const message = (field, ...parts) => bytes(field, Buffer.concat(parts));

export const pack = (raw) => deflateSync(raw).toString('base64');

/** path: [[x, y, shown], ...], y growing upwards as Wyze has it. */
export function wyzeMap({ clean = 0, uploaded = 1000, path = [], rooms = [['Kitchen', 1, 1], ['Den', 3, 1]], dock = [0.5, 0.5], grid, across = 104, down = 90 } = {}) {
  // 5 cm cells from -1, -1, the margins not alike: walls around 0,0 to 4,2 (y upwards), two rooms, a corner not explored.
  const cells = Buffer.alloc(across * down);
  for (let r = 20; r <= 60; r++) {
    for (let c = 20; c <= 99; c++) {
      cells[r * across + c] = r === 20 || r === 60 || c === 20 || c === 99 ? 255 : r > 55 && c > 90 ? 1 : c < 60 ? 11 : 12;
    }
  }
  return pack(Buffer.concat([
    whole(1, 0),
    message(2, whole(1, clean), whole(2, uploaded)),
    message(3, whole(1, 7), whole(2, across), whole(3, down), float(4, -1), float(5, -1), float(6, 4), float(7, 3), float(8, 0.05)),
    message(4, bytes(1, grid ?? cells)),
    ...(path.length ? [message(6, whole(1, path.length), ...path.map(([x, y, shown]) => message(2, whole(1, shown), float(2, x), float(3, y))), whole(3, 2))] : []),
    message(7, float(1, dock[0]), float(2, dock[1]), float(3, 0)),
    ...(path.length ? [message(8, whole(1, path.length), whole(2, 1), float(3, path.at(-1)[0]), float(4, path.at(-1)[1]), float(5, 0))] : []),
    ...rooms.map(([name, x, y], i) => message(12, whole(1, 11 + i), bytes(2, Buffer.from(name)), message(8, float(1, x), float(2, y)))),
  ]));
}

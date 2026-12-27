# Prints the vacuum's current map as one line of JSON:
#   picture        the floor and walls as a PNG, base64
#   left, top, width, height   where the picture lies, in metres; y grows downwards, as on a screen
#   rooms          [[name, x, y], ...]: where each room's name goes
#   dock           [x, y] or null
#   clean          the clean the path is of (its start, as getVacuumPosition gives it), or 0
#   path           [[x, y, shown], ...] as far as Wyze has it; Wyze renews it rarely during a clean
#   pose           the number of the path's last point, as getVacuumPosition counts
#   place          [x, y] at the end of the path, or null
#   uploaded       when the vacuum sent this map (seconds since the epoch), or 0
#
# Wyze sends the map as base64 of zlib of a protobuf message. Only the fields needed are read here,
# rather than through wyze-sdk's parser, which keeps everything and leaves some fields unnamed.
import base64
import json
import math
import struct
import zlib

from getVacuumPosition import data_of, metres
from getVacuumRecords import TIME_LIMIT, time_limit
from wyze_auth import run, fail, cli, find_vacuum_mac

MAX_BYTES = 6_000_000   # unpacked; those seen are about 0.7 MB
MAX_SIDE = 4000         # cells; those seen are 800
WALL, UNKNOWN = 255, 1   # cells of the grid; 0 is outside, others are a room's number
# Colours of the picture: outside (see-through), floor, not explored, wall.
COLOURS = ((0, 0, 0, 0), (12, 62, 66, 255), (38, 50, 56, 255), (0, 208, 185, 255))


def fields(message):
    """The fields of a protobuf message, {number: [value, ...]}. ValueError if it isn't one."""
    found, i, end = {}, 0, len(message)

    def varint():
        nonlocal i
        value = shift = 0
        while True:
            if i >= end or shift > 63:
                raise ValueError("not a map")
            byte = message[i]
            i += 1
            value |= (byte & 127) << shift
            shift += 7
            if byte < 128:
                return value

    while i < end:
        tag = varint()
        kind = tag & 7
        if kind == 0:
            value = varint()
        else:
            size = {1: 8, 5: 4}.get(kind) or (varint() if kind == 2 else None)
            if size is None or i + size > end:
                raise ValueError("not a map")
            value = message[i:i + size]
            i += size
        found.setdefault(tag >> 3, []).append(value)
    return found


def number(message, field, default=None):
    """A field that is a float (4 bytes) or a whole number."""
    value = message.get(field, [default])[-1]
    if isinstance(value, bytes):
        value = struct.unpack("<f", value)[0] if len(value) == 4 else default
    return value


def inner(message, field):
    value = message.get(field, [b""])[-1]
    return fields(value) if isinstance(value, bytes) else {}


def point(message, x_field, y_field):
    x, y = metres(number(message, x_field, 0.0)), metres(number(message, y_field, 0.0))   # 0 may be left out
    return None if x is None or y is None else [x, -y + 0.0]


def png(rows, width):
    """A PNG with one byte for each point, an index into COLOURS."""
    def chunk(name, data):
        return struct.pack(">I", len(data)) + name + data + struct.pack(">I", zlib.crc32(name + data))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, len(rows), 8, 3, 0, 0, 0))
            + chunk(b"PLTE", bytes(c for colour in COLOURS for c in colour[:3])) + chunk(b"tRNS", bytes(c[3] for c in COLOURS))
            + chunk(b"IDAT", zlib.compress(b"".join(b"\0" + r for r in rows))) + chunk(b"IEND", b""))


def unpacked(blob):
    """The fields of Wyze's map. ValueError if it can't be read."""
    try:
        unpack = zlib.decompressobj()
        raw = unpack.decompress(base64.b64decode(blob), MAX_BYTES)
    except (TypeError, zlib.error) as e:
        raise ValueError("not a map") from e
    if unpack.unconsumed_tail:
        raise ValueError("too large")
    return fields(raw)


def grid_of(top):
    """(cells, across, down, left, low, size of a cell in metres); rows go upwards from "low"."""
    head = inner(top, 3)
    across, down, left, low, cell = (number(head, f, 0) for f in (2, 3, 4, 5, 8))
    grid = inner(top, 4).get(1, [b""])[-1]
    if not isinstance(grid, bytes) or not 0 < across <= MAX_SIDE or not 0 < down <= MAX_SIDE or across * down != len(grid):
        raise ValueError("no grid")
    if metres(left) is None or metres(low) is None or not 0.001 < cell < 1:
        raise ValueError("no scale")
    return grid, across, down, left, low, cell


def room_at(blob, x, y):
    """The name of the room at this place (metres, y upwards as Wyze gives it), or None. On a wall or
    in a corner not explored: the room most cells around it are of. ValueError if the map can't be read."""
    top = unpacked(blob)
    grid, across, down, left, low, cell = grid_of(top)
    column, row = math.floor((x - left) / cell), math.floor((y - low) / cell)
    names = {}
    for room in top.get(12, []):
        room = fields(room)
        name = room.get(2, [b""])[-1]
        if isinstance(name, bytes) and name.strip():
            names[number(room, 1, 0)] = name.decode("utf-8", "replace")
    for reach in (0, 3):   # 3 cells: 15 cm on the maps seen
        around = [grid[r * across + c] for r in range(max(0, row - reach), min(down, row + reach + 1))
                  for c in range(max(0, column - reach), min(across, column + reach + 1))]
        found = [names[v] for v in around if v in names]
        if found:
            return max(sorted(set(found)), key=found.count)
    return None


def read_map(blob):
    """What this script prints, from Wyze's map. ValueError if it can't be read."""
    top = unpacked(blob)
    grid, across, down, left, low, cell = grid_of(top)
    look = bytes(0 if v == 0 else 3 if v == WALL else 2 if v == UNKNOWN else 1 for v in range(256))
    grid = grid.translate(look)
    rows = [grid[r * across:(r + 1) * across] for r in range(down)]
    used = [r for r, row in enumerate(rows) if row.strip(b"\0")]
    if not used:
        raise ValueError("empty")
    first, last = used[0], used[-1]
    start = min(across - len(rows[r].lstrip(b"\0")) for r in used)
    stop = max(len(rows[r].rstrip(b"\0")) for r in used)

    names = []
    for room in top.get(12, []):
        room = fields(room)
        at = point(inner(room, 8), 1, 2) if 8 in room else None
        name = room.get(2, [b""])[-1]
        if at and isinstance(name, bytes) and name.strip():
            names.append([name.decode("utf-8", "replace").strip(), *at])

    path = []
    for history in top.get(6, []):
        for p in fields(history).get(2, []):
            p = fields(p)
            at = point(p, 2, 3)
            if at:
                path.append([*at, 1 if number(p, 1, 0) else 0])
    here = inner(top, 8)
    info = inner(top, 2)
    return {
        "picture": base64.b64encode(png([rows[r][start:stop] for r in range(last, first - 1, -1)], stop - start)).decode(),
        "left": round(left + start * cell, 2), "top": round(-(low + (last + 1) * cell), 2),
        "width": round((stop - start) * cell, 2), "height": round((last + 1 - first) * cell, 2),
        "rooms": names,
        "dock": point(inner(top, 7), 1, 2) if 7 in top else None,
        "clean": number(info, 1, 0),
        "path": path,
        "pose": number(here, 1, 0) or len(path),
        "place": point(here, 3, 4) if path and 8 in top else path[-1][:2] if path else None,
        "uploaded": number(info, 2, 0),
    }


def main(args):
    if len(args) != 1:
        fail("USAGE: getVacuumLiveMap.py robovac_nickname")

    def body(client):
        device_mac = find_vacuum_mac(client, args[0])
        with time_limit(TIME_LIMIT):
            found = data_of(client.vacuums._venus_client().get_current_map(did=device_mac))
        blob = found.get("map") if isinstance(found, dict) else None
        if not blob:
            fail("Wyze gave no current map")
        try:
            print(json.dumps(read_map(blob), allow_nan=False, separators=(",", ":")))
        except (ValueError, TypeError, struct.error, OverflowError):
            fail("Wyze's current map can't be read")

    run(body)


if __name__ == "__main__":
    cli(main)

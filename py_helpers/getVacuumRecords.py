# Prints the vacuum's latest cleans, newest first, one per line: "started:minutes:clean_size", e.g.
# "1767200400:24:2880" (seconds since the epoch, minutes, hundredths of a square metre; minutes and
# clean_size are empty when not reported). Prints nothing if there are none. One Wyze request.
import datetime

from getVacuumStatus import _whole
from wyze_auth import run, fail, cli, find_vacuum_mac


def records_of(response):
    """The list of records in Wyze's answer; empty for an answer without one."""
    data = getattr(response, "data", None)
    for _ in range(2):   # {"data": {"data": [...]}}
        data = data.get("data") if isinstance(data, dict) else None
    return [r for r in data if isinstance(r, dict)] if isinstance(data, list) else []


def fetch(vacuums, device_mac, limit):
    # wyze-sdk's own get_sweep_records() rounds areas down to whole square feet, so this reads
    # the answer it makes them from.
    return records_of(vacuums._venus_client().get_sweep_records(
        did=device_mac, keys=[], limit=limit, since=datetime.datetime.now()))


def main(args):
    if len(args) != 2 or not args[1].isdigit():
        fail("USAGE: getVacuumRecords.py robovac_nickname how_many")
    nickname, limit = args[0], int(args[1])

    def body(client):
        device_mac = find_vacuum_mac(client, nickname)
        lines = []
        for record in fetch(client.vacuums, device_mac, limit):
            started = _whole(record.get("timeBegin"))
            if started:
                figures = [_whole(record.get(k)) for k in ("cleanTime", "cleanSize")]
                lines.append((started, ":".join("" if f is None else str(f) for f in [started, *figures])))
        for _, line in sorted(lines, reverse=True)[:limit]:
            print(line)

    run(body)


if __name__ == "__main__":
    cli(main)

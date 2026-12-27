# Prints the vacuum's latest cleans (with "before": the latest of those started before that time, in
# seconds since the epoch), newest first, one per line:
# "started:minutes:clean_size:map:what:how", e.g. "1767200400:24:2880:1:Whole home:Manual" (seconds
# since the epoch, minutes, hundredths of a square metre, 1 if there is a map picture, what was
# cleaned, how it was started; all but the first are empty when not reported). Then the totals of all cleans
# ever, if reported: "total:cleans:minutes:clean_size". One Wyze request, given up after a few
# seconds: commands from Home wait for it, and wyze-sdk itself sets no time limit.
import contextlib
import datetime
import os
import signal

from getVacuumStatus import _whole
from wyze_auth import run, fail, cli, find_vacuum_mac


TIME_LIMIT = float(os.environ.get("WYZE_RECORDS_TIME_LIMIT", 10))   # seconds


class _TimeUp(BaseException):
    """Not an ordinary error: while connecting, urllib3 takes any OSError (TimeoutError is one) for a
    dead address and goes on to the server's next one, so the time limit wouldn't hold."""


@contextlib.contextmanager
def time_limit(seconds):
    def give_up(*_args):
        raise _TimeUp
    before = signal.signal(signal.SIGALRM, give_up)
    signal.setitimer(signal.ITIMER_REAL, seconds)
    try:
        yield
    except _TimeUp:
        raise TimeoutError(f"no answer within {seconds:g} s") from None
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
        signal.signal(signal.SIGALRM, before)


def records_of(response):
    """The list of records in Wyze's answer; None for an answer without a list (not the same as no records)."""
    data = getattr(response, "data", None)
    for _ in range(2):   # {"data": {"data": [...]}}
        data = data.get("data") if isinstance(data, dict) else None
    return [r for r in data if isinstance(r, dict)] if isinstance(data, list) else None


def totals_of(response):
    """[cleans, minutes, clean_size] over all cleans; empty if Wyze doesn't give all three."""
    data = getattr(response, "data", None)
    data = data.get("data") if isinstance(data, dict) else None
    totals = [_whole(data.get(k)) for k in ("total", "cleanTime", "cleanSize")] if isinstance(data, dict) else [None]
    return [] if None in totals else totals


ALL = 100   # asked for at once where Wyze doesn't go back in time as asked


def ask(vacuums, device_mac, limit, before=None):
    # wyze-sdk's own get_sweep_records() rounds areas down to whole square feet, so this reads
    # the answer it makes them from.
    return vacuums._venus_client().get_sweep_records(
        did=device_mac, keys=[], limit=limit,
        since=datetime.datetime.now() if before is None else datetime.datetime.fromtimestamp(before))


def _text(value):
    """One of Wyze's short texts, without what separates the fields here."""
    return " ".join(value.replace(":", " ").split())[:40] if isinstance(value, str) else ""


def kind_of(record):
    """What was cleaned, in the words of the Home app where the type is known, else Wyze's own."""
    return {2: "Whole home", 9: "Chosen rooms"}.get(_whole(record.get("cleanType"))) or _text(record.get("cleanTypeText"))


def started(record):
    return _whole(record.get("timeBegin")) or 0


def older(vacuums, device_mac, limit, before):
    """The latest "limit" records of cleans started before this time (more may come along), or None for no usable answer."""
    records = records_of(ask(vacuums, device_mac, limit + 1, before))   # 1 more: the one started just then may count
    if records and any(started(r) > before for r in records):
        try:   # the time was ignored
            answer = ask(vacuums, device_mac, ALL)
        except Exception:   # as many as Wyze is known to give
            answer = ask(vacuums, device_mac, 20)
        records = records_of(answer)
    return None if records is None else [r for r in records if started(r) < before]


def main(args):
    if len(args) not in (2, 3) or not all(a.isdigit() for a in args[1:]):
        fail("USAGE: getVacuumRecords.py robovac_nickname how_many [before]")
    nickname, limit = args[0], int(args[1])
    before = int(args[2]) if len(args) == 3 else None

    def body(client):
        device_mac = find_vacuum_mac(client, nickname)
        with time_limit(TIME_LIMIT):
            answer = ask(client.vacuums, device_mac, limit) if before is None else None
            records = records_of(answer) if before is None else older(client.vacuums, device_mac, limit, before)
        if records is None:
            fail("Wyze's answer has no cleaning history")
        lines = []
        for record in records:
            start = started(record)
            if start:
                figures = [_whole(record.get(k)) for k in ("cleanTime", "cleanSize")]
                picture = "1" if record.get("map_img_big_url") else None
                kind = [kind_of(record), _text(record.get("launchTypeText"))]
                lines.append((start, ":".join("" if f is None else str(f) for f in [start, *figures, picture, *kind])))
        for _, line in sorted(lines, reverse=True)[:limit]:
            print(line)
        totals = totals_of(answer)
        if totals:
            print(":".join(["total", *map(str, totals)]))

    run(body)


if __name__ == "__main__":
    cli(main)

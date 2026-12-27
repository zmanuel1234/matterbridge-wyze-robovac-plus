# Prints where the vacuum is on its current map, "x:y:pose:clean:shown", or "none" when Wyze
# doesn't say (while it is paused or docked). x and y are in metres on the map getVacuumLiveMap
# prints, y growing downwards as on a screen. pose counts up during a clean; clean is the start of
# the clean (seconds since the epoch) as Wyze numbers it; shown is 0 while the vacuum only drives
# somewhere, which Wyze marks as not part of the cleaned path.
import math

from getVacuumRecords import TIME_LIMIT, time_limit
from getVacuumStatus import _whole
from wyze_auth import run, fail, cli, find_vacuum_mac


def data_of(response):
    body = getattr(response, "data", None)
    return body.get("data") if isinstance(body, dict) else None


def metres(value):
    """A coordinate rounded to centimetres; None if it can't be one."""
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return round(number, 2) + 0.0 if math.isfinite(number) and abs(number) < 1000 else None


def position_line(found):
    last = found[-1] if isinstance(found, list) and found else found
    if not isinstance(last, dict):
        return "none"
    x, y = metres(last.get("x")), metres(last.get("y"))
    pose, clean = _whole(last.get("pose_id")), _whole(last.get("task_id"))
    if None in (x, y, pose, clean):
        return "none"
    return f"{x}:{-y + 0.0}:{pose}:{clean}:{0 if _whole(last.get('is_show')) == 0 else 1}"


def main(args):
    if len(args) != 1:
        fail("USAGE: getVacuumPosition.py robovac_nickname")

    def body(client):
        device_mac = find_vacuum_mac(client, args[0])
        with time_limit(TIME_LIMIT):
            answer = client.vacuums._venus_client().get_current_position(did=device_mac)
        print(position_line(data_of(answer)))

    run(body)


if __name__ == "__main__":
    cli(main)

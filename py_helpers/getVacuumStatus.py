# Prints "mode:battery_percent:is_charging:fault_name:suction:online:online_since:work_status:
# parts:clean_time:clean_size" for the vacuum, on one line, e.g.
# "VacuumMode.IDLE:87:True:None:quiet:True:1762149273:DOCKED:filter,12,150;main_brush,12,300:24:2880"
# (fault_name / suction / work_status are None when not reported; online is None and online_since
# empty when Wyze doesn't say). parts: name, hours used and hours it lasts, for each part reported.
# clean_time (minutes) and clean_size (hundredths of a square metre) are the running clean's, or the
# last one's while there is none; empty when not reported. While the vacuum is offline, Wyze still reports its last known mode and battery.
# work_status tells the two meanings of mode IDLE apart: DOCKED, or STANDBY somewhere in the house.
from wyze_auth import run, fail, cli, find_vacuum_mac


def _suction(vacuum):
    """'quiet', 'standard' or 'strong'; None if Wyze didn't report it (or reported a code wyze-sdk can't read)."""
    try:
        level = vacuum.clean_level
    except (AttributeError, ValueError):
        return None
    return level.name.lower() if level is not None else None


def _online(vacuum):
    """('True' | 'False' | 'None', seconds since epoch of the last change or '')."""
    prop = getattr(vacuum, "_is_online", None)   # wyze-sdk keeps Wyze's connection state here
    value = getattr(prop, "value", None)
    if value is None:
        return "None", ""
    ts = getattr(prop, "ts", None)
    try:
        since = str(int(ts.timestamp())) if ts is not None else ""
    except (AttributeError, OverflowError, OSError, ValueError):
        since = ""
    return str(bool(value)), since


def work_status(vacuum):
    """Wyze's work status name (DOCKED, STANDBY, CLEANING, ...); None if not reported."""
    return getattr(getattr(vacuum, "status", None), "name", None)


def _whole(value):
    """A whole number of 0 or more, also when Wyze sends it as text; None for anything else."""
    try:
        number = int(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return number if number >= 0 and not isinstance(value, bool) else None


def _parts(vacuum):
    """'filter,12,150;side_brush,12,200;...': hours used and hours each part lasts (as wyze-sdk has them)."""
    parts = []
    for name in ("filter", "side_brush", "main_brush"):
        level = getattr(getattr(vacuum, "supplies", None), name, None)
        used = _whole(getattr(level, "usage", None))
        lasts = _whole(getattr(getattr(level, "type", None), "max_hours", None))
        if used is not None and lasts:
            parts.append(f"{name},{used},{lasts}")
    return ";".join(parts)


def info_and_raw(vacuums, device_mac):
    """
    vacuums.info(), and Wyze's own fields it was made from. Those include the clean's time and
    area, which wyze-sdk asks Wyze for but leaves out of its Vacuum object. info() adds all it
    gets to the device's entry from _list_vacuums(), so that entry is kept here: no extra request.
    Empty if a wyze-sdk update changes this (test/sdk_contract.py then fails).
    """
    listed = []
    original = getattr(vacuums, "_list_vacuums", None)
    if callable(original):
        def keep(*args, **kwargs):
            found = original(*args, **kwargs)
            listed.extend(d for d in found if isinstance(d, dict) and d.get("mac") == device_mac)
            return found
        vacuums._list_vacuums = keep
    vacuum = vacuums.info(device_mac=device_mac)
    return vacuum, (listed[0] if listed else {})


def _clean_figure(raw, *names):
    """The first of these fields Wyze reported as a number, as text; '' if none."""
    for name in names:
        value = _whole(raw.get(name))
        if value is not None:
            return str(value)
    return ""


def main(args):
    if len(args) != 1:
        fail("USAGE: getVacuumStatus.py robovac_nickname")
    nickname = args[0]

    def body(client):
        device_mac = find_vacuum_mac(client, nickname)
        vacuum, raw = info_and_raw(client.vacuums, device_mac)
        # fault_code is a VacuumFaultCode (or None); print just its name, e.g. COLLISION_EXCEPTION
        fault = getattr(vacuum.fault_code, "name", None) or "None"
        online, since = _online(vacuum)
        print(f"{vacuum.mode}:{vacuum.voltage}:{vacuum.is_charging}:{fault}:{_suction(vacuum)}:{online}:{since}"
              f":{work_status(vacuum)}:{_parts(vacuum)}"
              f":{_clean_figure(raw, 'clean_time', 'cleanTime')}:{_clean_figure(raw, 'clean_size', 'cleanSize')}")

    run(body)


if __name__ == "__main__":
    cli(main)

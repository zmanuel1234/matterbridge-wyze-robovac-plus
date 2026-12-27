#!/usr/bin/env python3
"""
Looks at the maps Wyze has of past cleans (is the vacuum's path in them, as the app's Playback
needs?) and of the clean now running (position and path). Read-only: it only sends "get" requests,
never a command, and never logs in. It uses the plugin's saved login, which it doesn't show or
refresh. IDs, addresses and links are left out of what it prints.

Run it with sudo (sudo python3 -I wyze-map-check.py). It writes one file, wyze-map-check.json in
your own home folder: the maps it looked at, without IDs or links. It is a plan of your home.
"""
import base64
import datetime
import glob
import json
import logging
import os
import re
import subprocess
import sys
import time
import zlib

MODEL = "JA_RO2"
HIDE = ("mac", "ip", "did", "device_id", "deviceid", "sn", "ssid", "token", "uuid", "user", "url", "nickname", "key", "bssid")


def hidden(name):
    n = str(name).lower()
    return any(n == h or n.endswith("_" + h) or (len(h) > 3 and h in n) for h in HIDE)


PRIVATE = []   # the vacuum's ID, once known


def shown(text):
    for p in PRIVATE:
        text = text.replace(p, "(hidden)")
    text = re.sub(r"\b[A-Z]{2}_[A-Z0-9]+_[0-9A-Fa-f]{8,}\b|\b([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}\b", "(hidden)", text)
    return re.sub(r"\b\d{1,3}(\.\d{1,3}){3}\b", "(address)", text)


def shape(value, depth=0):
    """A value as one short line: numbers and short text as they are, the rest as its size."""
    if isinstance(value, dict):
        if depth > 1:
            return "{%d fields}" % len(value)
        return "{" + ", ".join(f"{k}: {'(hidden)' if hidden(k) else shape(v, depth + 1)}" for k, v in value.items()) + "}"
    if isinstance(value, list):
        return f"[{len(value)} items" + (f", first: {shape(value[0], depth + 1)}" if value else "") + "]"
    if isinstance(value, str):
        return repr(shown(value)) if len(value) <= 40 and "://" not in value else f"(text, {len(value)} characters)"
    return repr(value)


def token_files():
    home = os.path.expanduser("~")
    names = [os.environ.get("WYZE_TOKEN_FILE", "")]
    for base in (home, "/opt/matterbridge", "/root", "/home/pi"):
        for pattern in (".matterbridge/wyze-robovac/tokens.json", "Matterbridge/wyze-robovac/tokens.json", "*/wyze-robovac/tokens.json",
                        ".*/wyze-robovac/tokens.json"):
            names += sorted(glob.glob(os.path.join(base, pattern)))
        # a "tokenFile" setting in the plugin's own config
        for cfg in glob.glob(os.path.join(base, ".matterbridge/*wyze-robovac*.config.json")):
            try:
                with open(cfg, encoding="utf-8") as f:
                    names.append(os.path.expanduser(json.load(f).get("tokenFile") or ""))
            except (OSError, ValueError, AttributeError):
                pass
    return [n for n in dict.fromkeys(names) if n and os.path.isfile(n)]


def helper_process():
    """The plugin's running helper: (its Python, the plugin's process owner), or (None, None)."""
    for path in glob.glob("/proc/[0-9]*/cmdline"):
        try:
            with open(path, "rb") as f:
                args = f.read().decode(errors="replace").split("\0")
            if any(a.endswith("wyze_worker.py") for a in args):
                return args[0], os.stat(os.path.dirname(path)).st_uid
        except OSError:
            pass
    return None, None


def pythons():
    """Pythons that may have wyze-sdk, the likeliest first."""
    names = [helper_process()[0]]
    for cfg in glob.glob("/opt/matterbridge/.matterbridge/*wyze-robovac*.config.json") + glob.glob("/home/*/.matterbridge/*wyze-robovac*.config.json") + glob.glob("/root/.matterbridge/*wyze-robovac*.config.json"):
        try:
            with open(cfg, encoding="utf-8") as f:
                names.append(json.load(f).get("pythonPath"))
        except (OSError, ValueError, AttributeError):
            pass
    names += sorted(glob.glob("/opt/*/bin/python") + glob.glob("/opt/matterbridge/*/bin/python") + glob.glob("/home/*/*/bin/python"))
    return [n for n in dict.fromkeys(names + ["python3"]) if n]


def as_owner():
    """Started as root: run this same script as the owner of the saved login, with the right Python."""
    import pwd
    files = token_files()
    if not files:
        print("No saved Wyze login found in the usual places. Is the plugin installed and running?")
        return 1
    with open(__file__, encoding="utf-8") as f:
        source = f.read()
    user = pwd.getpwuid(os.stat(files[0]).st_uid)
    how = {"user": user.pw_uid, "group": user.pw_gid, "extra_groups": [], "cwd": "/",
           "env": {"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": user.pw_dir, "WYZE_TOKEN_FILE": files[0], "WYZE_FIELDS_CHILD": "1",
                   "PYTHONDONTWRITEBYTECODE": "1", "LANG": "C.UTF-8", **{k: v for k, v in os.environ.items() if k == "WYZE_FIELDS_TEST"}}}
    owner = pwd.getpwuid(int(os.environ.get("SUDO_UID") or 0))
    saved_to = os.path.join(owner.pw_dir, "wyze-map-check.json")
    try:   # a new file of the caller's own: never through a link somebody left there
        if os.path.lexists(saved_to):
            os.unlink(saved_to)
        out = os.open(saved_to, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        os.fchown(out, owner.pw_uid, owner.pw_gid)
        how["pass_fds"] = (out,)
        how["env"].update(WYZE_MAPS_FD=str(out), WYZE_MAPS_NAME=saved_to)
    except OSError as e:
        print(f"Can't write {saved_to} ({e.strerror}); going on without it")
    tried = pythons()
    for name in tried:
        try:
            if subprocess.run([name, "-c", "import wyze_sdk"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **how).returncode == 0:
                print(f"Running as {user.pw_name} with {name}", flush=True)
                return subprocess.run([name, "-c", source], **how).returncode
        except OSError:
            pass
    print("No Python with wyze-sdk found. Tried: " + ", ".join(tried))
    return 1


def section(title, get):
    """Print one part; a part that fails says so and the rest goes on."""
    print(f"\n== {title}")
    try:
        get()
    except Exception as e:  # one line, no traceback: it could hold a request's address or token
        code = getattr(getattr(e, "response", None), "status_code", None)
        print(f"  not available: {type(e).__name__}" + (f" (HTTP {code})" if code else ""))


def data_of(response):
    body = getattr(response, "data", response)
    return body.get("data") if isinstance(body, dict) else None


WATCH = 900   # seconds


def main():
    if os.geteuid() == 0 and not os.environ.get("WYZE_FIELDS_CHILD"):
        return as_owner()
    logging.disable(logging.CRITICAL)
    import requests
    import wyze_sdk
    from wyze_sdk import Client
    from wyze_sdk.models.devices.vacuums import VacuumMap

    print(f"Python {sys.version.split()[0]}, wyze-sdk {getattr(wyze_sdk, '__version__', '?')}")
    files = token_files()
    print(f"Saved logins found: {len(files)}")
    client = vacuums = None
    for name in files:
        try:
            with open(name, encoding="utf-8") as f:
                saved = json.load(f)
            candidate = Client(token=saved["access_token"], refresh_token=saved["refresh_token"])
            vacuums = [d for d in candidate._api_client().get_object_list()["data"]["device_list"] if d.get("product_model") == MODEL]
            client = candidate
            print(f"Using the login saved in {name}")
            break
        except Exception as e:
            print(f"  {name}: can't be used ({type(e).__name__})")
    if client is None:
        print("No usable saved login. Run it with sudo; if it was, wait 5 minutes (the plugin renews its login) and try again.")
        return 1
    print(f"Vacuums on the account: {len(vacuums)}")
    if not vacuums:
        return 1
    did = vacuums[0]["mac"]
    PRIVATE.append(did)
    venus = client.vacuums._venus_client()

    kept = {}

    def describe(raw):
        """What a downloaded map is: a picture, or map data (and then what is in it)."""
        for magic, kind in ((b"\x89PNG", "PNG picture"), (b"\xff\xd8\xff", "JPEG picture"), (b"GIF8", "GIF picture"), (b"<", "XML or HTML text"), (b"{", "JSON text")):
            if raw.startswith(magic):
                size = f", {int.from_bytes(raw[16:20], 'big')} x {int.from_bytes(raw[20:24], 'big')} pixels" if magic == b"\x89PNG" else ""
                return f"{kind}{size}", None
        for name, unpack in (("zlib", lambda b: b), ("base64 + zlib", base64.b64decode), ("gzip", lambda b: zlib.decompress(b, 47))):
            try:
                data = unpack(raw)
                if name == "gzip":
                    data = zlib.compress(data)
                zlib.decompress(data)
                blob = base64.b64encode(data).decode()
                return f"map data ({name})", VacuumMap(map=blob).parse_blob(blob)
            except Exception:
                continue
        try:
            blob = base64.b64encode(zlib.compress(raw)).decode()
            return "map data (not packed)", VacuumMap(map=blob).parse_blob(blob)
        except Exception:
            return f"unknown, starts with {raw[:8].hex()}", None

    def contents(parsed):
        for key, value in parsed.items():
            print(f"    {key}: {shape(value)}")
        def parts(name, number):   # the decoder may label a field "6-1", or give several of it
            for key, value in parsed.items():
                if key == name or key.split("-")[0] == number:
                    yield from (value if isinstance(value, list) else [value])
        points = [p for pose in parts("historyPose_", "6") if isinstance(pose, dict)
                  for v in pose.values() if isinstance(v, (list, dict)) for p in (v if isinstance(v, list) else [v])]
        print(f"    PATH: {len(points)} points" + (f", first {shape(points[0])}, last {shape(points[-1])}" if points else ""))
        print(f"    POSITION: {shape(next(parts('currentPose_', '8'), None))}")
        return len(points)

    def past():
        found = data_of(venus.get_sweep_records(did=did, keys=[], limit=20, since=datetime.datetime.now()))
        if isinstance(found, dict):   # besides the list: maybe the app's totals
            print("  beside the list: " + shape({k: v for k, v in found.items() if k != "data"}))
            found = found.get("data")
        found = found or []
        print(f"  runs listed: {len(found)}; minutes: {', '.join(str(r.get('cleanTime')) for r in found)}")
        longest = sorted(found, key=lambda r: r.get("cleanTime") or 0, reverse=True)[:2]
        for run in longest:
            print(f"  run of {time.strftime('%Y-%m-%d %H:%M', time.localtime(run.get('timeBegin') or 0))}, {run.get('cleanTime')} min:")
            links = {k: v for k, v in run.items() if isinstance(v, str) and v.startswith("https://")}
            print(f"    links: {', '.join(links) or 'none'}")
            for name, link in links.items():
                try:
                    with requests.get(link, timeout=20, stream=True) as answer:   # no login is sent along
                        raw = answer.raw.read(20_000_000, decode_content=True)
                        status = answer.status_code
                except Exception as e:
                    print(f"    {name}: could not be read ({type(e).__name__})")
                    continue
                kind, parsed = describe(raw) if status == 200 else ("refused", None)
                print(f"    {name}: HTTP {status}, {len(raw)} bytes, {kind}")
                if parsed:
                    contents(parsed)
                if status == 200:
                    kept[f"run {run.get('timeBegin')} {name}"] = base64.b64encode(raw).decode()

    def live():
        """Follow the running clean until its map has changed 15 times, at most 15 minutes."""
        began, uploads, places, waits, last, looks = time.time(), [], [], [], None, 0
        parsed = None
        while True:
            looks += 1
            asked = time.time()
            try:
                beat = (data_of(venus.get_status(did=did)) or {}).get("heartBeat") or {}
                place = data_of(venus.get_current_position(did=did))
                map_asked = time.time()
                found = data_of(venus.get_current_map(did=did)) or {}
                waits.append(time.time() - map_asked)
            except Exception as e:   # one bad answer doesn't end the watch
                print(f"  {asked - began:4.0f} s: no answer ({type(e).__name__})", flush=True)
                beat, place, found = {}, None, {}
            blob = found.get("map")
            if shape(place) not in places[-1:]:
                places.append(shape(place))
            if blob and blob != last:
                last = blob
                parsed = VacuumMap(**found).parse_blob(blob)
                stamp = (parsed.get("mapExtInfo_") or {}).get("mapUploadDate_")
                age = f"{time.time() - int(stamp):.0f} s old" if str(stamp).isdigit() else "age unknown"
                uploads.append(asked - began)
                print(f"\n  {asked - began:4.0f} s: NEW MAP, {age}; mode {beat.get('mode')}, clean_time {beat.get('clean_time')}, clean_size {beat.get('clean_size')}, "
                      f"position {shape(place)}", flush=True)
                contents(parsed)
                kept[f"live {asked - began:.0f} s"] = blob
            elif beat:
                print(f"  {asked - began:4.0f} s: same map; mode {beat.get('mode')}, clean_time {beat.get('clean_time')}, clean_size {beat.get('clean_size')}, "
                      f"position {shape(place)}", flush=True)
            if beat.get("mode") in (0, 14, 29, 35, 40) and looks >= 3:   # idle or docked, by wyze-sdk's list
                print("  The vacuum isn't cleaning: nothing more to follow.")
                break
            if len(uploads) >= 16 or time.time() - began > WATCH:
                break
            time.sleep(max(0, 5 - (time.time() - asked)))
        gaps = [round(b - a) for a, b in zip(uploads, uploads[1:])]
        print(f"\n  SUMMARY: {looks} looks in {time.time() - began:.0f} s, {len(uploads)} different maps, seconds between them: {gaps or 'none'}; "
              f"{len(places)} different positions; the map took {max(waits, default=0):.1f} s at most to arrive")

    section("Past cleans", past)
    section("Now: following the clean for up to 15 minutes (Ctrl+C stops it; what it printed so far still helps)", live)
    if os.environ.get("WYZE_MAPS_FD"):
        with os.fdopen(int(os.environ["WYZE_MAPS_FD"]), "w", encoding="utf-8") as f:
            json.dump(kept, f)
        print(f"\nThe maps are in {os.environ.get('WYZE_MAPS_NAME')} (a plan of your home; delete it when done).")
    print("Done. Nothing was changed in Wyze.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

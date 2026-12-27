#!/usr/bin/env python3
"""
Shows which vacuum figures Wyze reports (parts, time and area, cleaning records, map), to plan
the status page. Read-only: it only sends Wyze "get" requests, never a command, never logs in and
never writes a file. It uses the plugin's saved login, which it doesn't show or refresh. IDs,
addresses and links are left out of what it prints.

Run it with sudo (sudo python3 -I wyze-fields.py): it finds the saved login and the Python with
wyze-sdk, then goes on as the login file's owner, not as root. WYZE_TOKEN_FILE names another login.
"""
import base64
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


def main():
    if os.geteuid() == 0 and not os.environ.get("WYZE_FIELDS_CHILD"):
        return as_owner()
    logging.disable(logging.CRITICAL)
    import wyze_sdk
    from wyze_sdk import Client
    from wyze_sdk.models.devices.vacuums import Vacuum, VacuumMap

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

    def props():
        keys = [p.pid for p in Vacuum.props().values()]
        found = (data_of(venus.get_iot_prop(did=did, keys=keys)) or {}).get("props") or {}
        for key in keys:
            if not hidden(key):
                print(f"  {key}: {shape(found[key]) if key in found else '-'}")

    def status():
        for part, fields in (data_of(venus.get_status(did=did)) or {}).items():
            print(f"  {part}: {shape(fields)}")

    def records():
        since = __import__("datetime").datetime.now()
        found = data_of(venus.get_sweep_records(did=did, keys=[], limit=5, since=since))
        found = found.get("data") if isinstance(found, dict) else found
        print(f"  records: {len(found or [])}")
        for r in (found or [])[:5]:
            print(f"  {shape(r)}")

    def position():
        print(f"  {shape(data_of(venus.get_current_position(did=did)))}")

    def floor_map():
        found = data_of(venus.get_current_map(did=did)) or {}
        print(f"  fields: {shape(found)}")
        blob = found.get("map")
        if not blob:
            print("  no map data")
            return
        raw = zlib.decompress(base64.b64decode(blob))
        print(f"  map data: {len(blob)} characters, {len(raw)} bytes unpacked")
        started = time.time()
        parsed = VacuumMap(**found).parse_blob(blob)
        print(f"  decoded in {time.time() - started:.1f} s")
        for key, value in parsed.items():
            print(f"  {key}: {shape(value)}")

    section("Properties (parts are filter, side_brush and main_brush; time and area are cleanTime and cleanSize)", props)
    section("Status", status)
    section("Last cleaning records", records)
    section("Position", position)
    section("Map", floor_map)
    print("\nDone. Nothing was changed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

"""
Checks that the real wyze-sdk still has everything the helpers and the plugin use:
the client methods and arguments, the error classes, the vacuum modes and fault
names that src/platform.ts maps to Home states, and the suction levels.

Run with the real wyze-sdk installed (not test/mock):  python test/sdk_contract.py
Fails loudly if a wyze-sdk update renamed or removed something.
"""
import inspect
import os
import re
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "py_helpers"))

import wyze_sdk  # noqa: E402
from wyze_sdk import Client  # noqa: E402
from wyze_sdk.api.devices.vacuums import VacuumsClient  # noqa: E402
from wyze_sdk.errors import WyzeApiError, WyzeClientConfigurationError  # noqa: E402,F401
from wyze_sdk.models.devices import VacuumMode  # noqa: E402
from wyze_sdk.models.devices.vacuums import Vacuum, VacuumFaultCode, VacuumStatus, VacuumSuctionLevel  # noqa: E402

assert "mock" not in (wyze_sdk.__file__ or ""), "the fake wyze_sdk from test/mock is on the path"
problems = []


def need(cond, what):
    if not cond:
        problems.append(what)


params = inspect.signature(Client.__init__).parameters
for p in ("token", "refresh_token", "email", "password", "key_id", "api_key", "totp_key"):
    need(p in params, f"Client() has no '{p}' argument")
for m in ("devices_list", "refresh_token", "vacuums"):
    need(hasattr(Client, m), f"Client has no '{m}'")
for m in ("info", "get_maps", "set_current_map", "sweep_rooms", "pause", "clean", "dock", "set_suction_level"):
    need(hasattr(VacuumsClient, m), f"client.vacuums has no '{m}'")
need({"QUIET", "STANDARD", "STRONG"} <= {s.name for s in VacuumSuctionLevel}, "VacuumSuctionLevel lacks QUIET/STANDARD/STRONG")
need({"DOCKED", "STANDBY"} <= {s.name for s in VacuumStatus}, "VacuumStatus lacks DOCKED/STANDBY (docked vs standby)")
need(getattr(Vacuum(mac="m", product_model="JA_RO2", vacuum_work_status=1), "status", None) == VacuumStatus.STANDBY,
     "Vacuum.status no longer reads vacuum_work_status")
for m in ("IDLE", "SWEEPING"):
    need(m in VacuumMode.__members__, f"VacuumMode has no {m} (used by the helper scripts)")

src = open(os.path.join(ROOT, "src", "platform.ts"), encoding="utf-8").read()
state_fn = src[src.index("matterStateFor(status"):src.index("matterErrorFor(fault")]
modes = set(re.findall(r"case '([A-Z_]+)':", state_fn))
need(modes, "could not find the mode list in src/platform.ts")
# Status lines print a mode's main name; aliases (e.g. ON_WAY_CHARGE = RETURNING_TO_CHARGE) never appear.
main_modes = {m.name for m in VacuumMode}
for m in sorted(modes - set(VacuumMode.__members__)):
    problems.append(f"platform.ts maps VacuumMode.{m}, which wyze-sdk doesn't have")
for m in sorted(main_modes - modes):
    problems.append(f"wyze-sdk has VacuumMode.{m}, which platform.ts doesn't map (Home state would not update)")
fault_table = src[src.index("const table : Record<string"):src.index("const hit = table[name]")]
faults = set(re.findall(r"^\s+([A-Z_]+): \[", fault_table, re.M))
for f in sorted(faults - set(VacuumFaultCode.__members__)):
    problems.append(f"platform.ts maps VacuumFaultCode.{f}, which wyze-sdk doesn't have")

import getVacuumStatus  # noqa: E402
for raw, expected in (({"cleanlevel": "1"}, "quiet"), ({"cleanlevel": "2"}, "standard"), ({"cleanlevel": "3"}, "strong"), ({}, None)):
    got = getVacuumStatus._suction(Vacuum(mac="m", product_model="JA_RO2", **raw))
    need(got == expected, f"suction level {raw} read as {got!r}, expected {expected!r}")

# The figures wyze-sdk asks Wyze for but leaves out of its Vacuum object: run the real info()
# against a made-up answer and read them the way the helper does.
import base64  # noqa: E402
import struct  # noqa: E402
import zlib  # noqa: E402
from types import SimpleNamespace  # noqa: E402


def block(field, data):   # a field of a protobuf message, short enough for one byte of length
    return bytes([field << 3 | 2, len(data)]) + data


# A map of one room, 10 x 10 cells of 10 cm from 0, 0.
ROOM_MAP = base64.b64encode(zlib.compress(
    block(3, bytes([2 << 3, 10, 3 << 3, 10]) + b"".join(bytes([f << 3 | 5]) + struct.pack("<f", v) for f, v in ((4, 0), (5, 0), (8, 0.1))))
    + block(4, block(1, bytes([11]) * 100)) + block(12, bytes([1 << 3, 11]) + block(2, b"Den")))).decode()


class FakeVenus:
    def get_current_position(self, did):
        return SimpleNamespace(data={"data": [{"x": 0.5, "y": 0.5, "is_show": 1, "pose_id": 1, "task_id": 1}]})

    def get_current_map(self, did):
        return SimpleNamespace(data={"data": {"map": ROOM_MAP, "mapId": 1, "mapName": "Map1", "user_map_name": "Main", "createTime": 1, "updateTime": 1}})

    def get_iot_prop(self, did, keys):
        for key in ("filter", "side_brush", "main_brush", "cleanTime", "cleanSize"):
            need(key in keys, f"client.vacuums.info() no longer asks Wyze for {key}")
        return SimpleNamespace(data={"data": {"props": {"mode": 0, "filter": 12, "side_brush": "20", "main_brush": 30, "cleanTime": 7, "cleanSize": 145}}})

    def get_status(self, did):
        return SimpleNamespace(data={"data": {"eventFlag": {}, "heartBeat": {"clean_time": 8, "clean_size": 960}}})

    def __getattr__(self, name):
        return lambda **_kwargs: SimpleNamespace(data={})


class FakeVacuums(VacuumsClient):
    def __init__(self):
        self._token, self._base_url = "t", None


BASE = VacuumsClient.__mro__[1]   # wyze-sdk calls these two through super()
BASE._list_devices = lambda self, **_kwargs: [{"mac": m, "product_model": "JA_RO2", "product_type": "Common"} for m in ("other", "m")]
BASE._venus_client = lambda self: FakeVenus()
vacuum, raw = getVacuumStatus.info_and_raw(FakeVacuums(), "m")
got = (getVacuumStatus._parts(vacuum), getVacuumStatus._clean_figure(raw, "clean_time", "cleanTime"),
       getVacuumStatus._clean_figure(raw, "clean_size", "cleanSize"))
need(got == ("filter,12,150;side_brush,20,200;main_brush,30,300", "8", "960"), f"parts, clean time and clean size read as {got!r}")
need(getVacuumStatus._room(raw) == "Den\tMain", f"the room read as {getVacuumStatus._room(raw)!r}")

# The cleaning history: the request the helper makes, through wyze-sdk's real client.
from wyze_sdk.service.venus_service import VenusServiceClient  # noqa: E402

import getVacuumRecords  # noqa: E402

asked = {}


class RecordsVenus(VenusServiceClient):
    def api_call(self, api_method, **kwargs):
        asked.update(kwargs["params"], path=api_method)
        return SimpleNamespace(data={"data": {"data": [{"timeBegin": 1767200400, "cleanTime": 24, "cleanSize": 2880}]}})


BASE._venus_client = lambda self: RecordsVenus(token="t")
got = getVacuumRecords.records_of(getVacuumRecords.ask(FakeVacuums(), "m", 5))
need([r["cleanSize"] for r in got] == [2880], f"cleaning records read as {got!r}")
need((asked.get("did"), asked.get("count")) == ("m", 5) and abs(asked.get("last_time", 0) / 1000 - time.time()) < 60, f"cleaning records asked with {asked!r}")
getVacuumRecords.older(FakeVacuums(), "m", 5, 1767200401)
need((asked.get("count"), asked.get("last_time")) == (6, 1767200401000), f"older cleaning records asked with {asked!r}")


# The live map's requests, as they go out through wyze-sdk's real client.
live = RecordsVenus(token="t")
for method, path in (("get_current_position", "current_position"), ("get_current_map", "current_map")):
    asked.clear()
    getattr(live, method)(did="m")
    need((asked.get("did"), asked.get("path")) == ("m", f"/plugin/venus/memory_map/{path}"), f"{method} asked with {asked!r}")


# requests' errors hold the whole address; the vacuum's ID in it must not reach the log.
import wyze_auth  # noqa: E402

for text in ("500 Server Error: Internal Server Error for url: https://wyze.example/plugin/venus/memory_map/current_position?did=JA_RO2_SECRET&nonce=1",
             "HTTPSConnectionPool(host='wyze.example', port=443): Max retries exceeded with url: /plugin/venus/get_iot_prop?did=JA_RO2_SECRET (Caused by X('y'))",
             "404 Client Error: Not Found for url: https://wyze.example/plugin/venus/JA_RO2_SECRET/status?nonce=1"):
    line = wyze_auth._first_line(Exception(text + "\nmore"))
    need("SECRET" not in line and "more" not in line and "wyze.example" in line and line.endswith(("position", "status", "('y'))")), f"an error is worded {line!r}")


# Wyze ignores the time and refuses more than 20 at once: what 20 give.
def picky(vacuums, mac, limit, before=None):
    if limit > 20:
        raise RuntimeError("too many")
    return SimpleNamespace(data={"data": {"data": [{"timeBegin": 100 - i} for i in range(limit)]}})


real_ask, getVacuumRecords.ask = getVacuumRecords.ask, picky
got = getVacuumRecords.older(None, "m", 15, 96)
getVacuumRecords.ask = real_ask
need([r["timeBegin"] for r in got] == list(range(95, 80, -1)), f"older records without paging read as {got!r}")

version = getattr(getattr(wyze_sdk, "version", None), "__version__", "?")
if problems:
    print(f"wyze-sdk {version} on Python {sys.version.split()[0]}: {len(problems)} problem(s)")
    for p in problems:
        print("  -", p)
    sys.exit(1)
print(f"wyze-sdk {version} on Python {sys.version.split()[0]}: everything the plugin uses is there "
      f"({len(modes)} modes, {len(faults)} faults)")

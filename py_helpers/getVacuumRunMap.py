# Prints Wyze's map picture of one past clean (with the vacuum's path in it) as base64.
# "started" is the clean's start as getVacuumRecords gives it, in seconds since the epoch. The
# cleaning history is read again for the picture's link rather than keeping the link, which may
# expire; the link itself is never printed: it opens a plan of the home without a login.
import base64

import requests

from getVacuumRecords import TIME_LIMIT, fetch, time_limit
from getVacuumStatus import _whole
from wyze_auth import run, fail, cli, find_vacuum_mac

MAX_BYTES = 4_000_000   # those seen are about 45 kB
PICTURES = (b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff")   # PNG (all those seen) and JPEG


def download(link):
    """The picture behind this link, or None. No login is sent along; errors don't show the link."""
    if not (isinstance(link, str) and link.startswith("https://")):
        return None
    try:
        with requests.get(link, timeout=TIME_LIMIT, stream=True) as answer:
            if answer.status_code != 200:
                return None
            picture = b""
            for chunk in answer.iter_content(65536):
                picture += chunk
                if len(picture) > MAX_BYTES:
                    return None
    except requests.RequestException:
        return None
    return picture if picture.startswith(PICTURES) else None


def main(args):
    if len(args) != 3 or not (args[1].isdigit() and args[2].isdigit()):
        fail("USAGE: getVacuumRunMap.py robovac_nickname started how_many")
    nickname, started, limit = args[0], int(args[1]), int(args[2])

    def body(client):
        device_mac = find_vacuum_mac(client, nickname)
        with time_limit(TIME_LIMIT):
            records = fetch(client.vacuums, device_mac, limit) or []
            record = next((r for r in records if _whole(r.get("timeBegin")) == started), None)
            picture = download(record.get("map_img_big_url")) if record else None
        if picture is None:
            fail("Wyze gave no map picture of this clean")
        print(base64.b64encode(picture).decode())

    run(body)


if __name__ == "__main__":
    cli(main)

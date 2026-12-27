"""
Test stand-in for requests: "files" in the mock Wyze state maps a link to what is there: its bytes
(as text), a status code, or {"to": link} for a redirect. "files_hold": seconds each answer takes.
"""
import json
import logging
import os
import time


class RequestException(OSError):
    pass


class _Answer:
    def __init__(self, status_code, content=b"", headers=None):
        self.status_code, self._content, self.headers = status_code, content, headers or {}

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def iter_content(self, size):
        for i in range(0, len(self._content), size):
            yield self._content[i:i + size]


def get(url, timeout=None, stream=False, allow_redirects=True, **others):
    assert timeout and timeout < 60 and stream and not allow_redirects and not others, "with a time limit, and without a login"
    with open(os.environ["MOCK_STATE"], encoding="utf-8") as f:
        state = json.load(f)
    # As the real one: a warning with the link, and any OSError taken for a dead address.
    logging.getLogger("urllib3.connectionpool").warning("Failed to parse headers (url=%s)", url)
    for _address in range(2):
        try:
            time.sleep(state.get("files_hold") or 0)
            break
        except OSError:
            pass
    file = (state.get("files") or {}).get(url)
    if file is None:
        raise RequestException(f"no route to {url}")
    if isinstance(file, int):
        return _Answer(file, b"\x89PNG\r\n\x1a\nnot for you")
    if isinstance(file, dict):
        return _Answer(302, headers={"Location": file["to"]})
    return _Answer(200, file.encode("latin-1"))

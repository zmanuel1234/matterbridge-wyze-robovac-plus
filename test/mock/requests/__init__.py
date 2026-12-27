"""Test stand-in for requests: "files" in the mock Wyze state maps a link to its bytes (as text), or to a status code."""
import json
import os


class RequestException(OSError):
    pass


class _Answer:
    def __init__(self, status_code, content):
        self.status_code, self._content = status_code, content

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def iter_content(self, size):
        for i in range(0, len(self._content), size):
            yield self._content[i:i + size]


def get(url, timeout=None, stream=False, **others):
    assert timeout and stream and not others, "with a time limit, and without a login"
    with open(os.environ["MOCK_STATE"], encoding="utf-8") as f:
        file = (json.load(f).get("files") or {}).get(url)
    if file is None:
        raise RequestException(f"no route to {url}")
    if isinstance(file, int):
        return _Answer(file, b"\x89PNG\r\n\x1a\nnot for you")
    return _Answer(200, file.encode("latin-1"))

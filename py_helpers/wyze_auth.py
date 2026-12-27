"""
Shared Wyze login for the matterbridge-wyze-robovac-plus helper scripts.

Used two ways: by wyze_worker.py, the long-running helper the plugin talks to,
and by the individual helper scripts when they are run by hand for testing.

Credentials arrive in environment variables (never on the command line, so they
are not visible in `ps`). The worker sets them from the plugin's first message,
so they never appear in any process environment:

  WYZE_EMAIL, WYZE_PASSWORD, WYZE_KEY_ID, WYZE_API_KEY   required for a full login
  WYZE_TOTP_KEY                                           optional authenticator-app seed (2FA)
  WYZE_TOKEN_FILE                                         where access/refresh tokens are cached

A full email/password login only happens when there is no usable cached token.
Otherwise the cached access token is used, and refreshed when Wyze reports it
expired. The token file is created with mode 0600 inside a 0700 directory, and a
lock file stops concurrent helpers from logging in or refreshing at the same time.
"""

import builtins
import datetime
import email.utils
import fcntl
import hashlib
import json
import logging
import math
import os
import re
import sys
import time

from wyze_sdk import Client
from wyze_sdk.errors import WyzeApiError, WyzeClientConfigurationError

VACUUM_MODEL = "JA_RO2"

_ENV_KEYS = ("WYZE_EMAIL", "WYZE_PASSWORD", "WYZE_KEY_ID", "WYZE_API_KEY", "WYZE_TOTP_KEY")


class AuthError(Exception):
    """Login failed in a way the user has to fix (bad credentials, SMS 2FA, ...)."""


class HelperError(Exception):
    """A command failed; raised instead of exiting when running inside wyze_worker.py."""


_in_worker = False


def worker_mode():
    """Report failures as HelperError instead of exiting (see fail)."""
    global _in_worker
    _in_worker = True


def _no_prompt(*_args, **_kwargs):
    # wyze-sdk falls back to input() for SMS 2FA, or for authenticator 2FA without
    # a seed. A background plugin can never answer, so fail fast with a clear message.
    raise AuthError(
        "Wyze asked for a 2FA code. Set 'totpKey' (the authenticator-app setup seed) in the "
        "plugin settings; SMS 2FA cannot be used unattended."
    )


builtins.input = _no_prompt

# Read the secrets once, then drop them from the environment so nothing this
# process might start later inherits them.
_creds = {k: (os.environ.pop(k, "") or "").strip() for k in _ENV_KEYS}
# Settings whose file (passwordFile, ...) is set but can't be used; names only, no secrets.
_unreadable = {n for n in (os.environ.pop("WYZE_UNREADABLE", "") or "").split(",") if n}
_token_file = os.path.expanduser(
    os.environ.get("WYZE_TOKEN_FILE", "~/.matterbridge/wyze-robovac/tokens.json")
)
_fail_file = _token_file + ".loginfail"
_devices_file = _token_file + ".devices.json"   # nickname -> MAC, saves a device-list request per call
_used_cached_mac = False


def fail(message, code=1):
    """Report a failure: inside the worker raise HelperError, otherwise print to stderr and exit."""
    if _in_worker:
        raise HelperError(message)
    print(message, file=sys.stderr)
    sys.exit(code)


def cli(main):
    """Entry point for running a helper script by hand: main(command-line arguments)."""
    main(sys.argv[1:])


# ----------------------------------------------------------------- token file

def _ensure_dir():
    # Owner-only, but only for a folder the plugin owns: one it creates here, or its own
    # "wyze-robovac" folder. A tokenFile set to "~/tokens.json" must not lock down ~.
    d = os.path.dirname(_token_file)
    created = not os.path.isdir(d)
    os.makedirs(d, mode=0o700, exist_ok=True)
    if created or os.path.basename(os.path.normpath(d)) == "wyze-robovac":
        try:
            os.chmod(d, 0o700)
        except OSError:
            pass


# The newest tokens this process has, also when they could not be written to the file
# (disk full, read-only): the long-lived worker keeps using them instead of logging in
# with the password on every request.
_mem_tokens = None
_save_warned = False


def _load_tokens():
    data = None
    try:
        with open(_token_file, "r", encoding="utf-8") as f:
            data = json.load(f)
        if not (data.get("access_token") and data.get("refresh_token")):
            data = None
    except (OSError, ValueError, AttributeError):
        data = None
    if _mem_tokens and (data is None or int(data.get("saved_at", 0)) < _mem_tokens["saved_at"]):
        return _mem_tokens
    return data


def _write_private_json(path, data):
    _ensure_dir()
    tmp = path + ".tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(data, f)
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)


def _save_tokens(client):
    global _mem_tokens, _save_warned
    _mem_tokens = {"access_token": client._token, "refresh_token": client._refresh_token, "saved_at": int(time.time())}
    try:
        _write_private_json(_token_file, _mem_tokens)
        _save_warned = False
    except OSError as e:
        if not _save_warned:   # once, not at every refresh
            _save_warned = True
            # A warning in the log, not an error: the request itself went through.
            logging.getLogger("wyze-robovac").warning(
                "Could not save the Wyze login to %s (%s); it is kept in memory, so a restart of the plugin "
                "will need a new login", _token_file, e.strerror or e)


class _Lock:
    # Serialises token refreshes between helpers. Without a usable lock file (disk full,
    # read-only), go on unlocked: only this worker refreshes in normal use.
    def __enter__(self):
        self._fd = None
        try:
            _ensure_dir()
            self._fd = os.open(_token_file + ".lock", os.O_RDWR | os.O_CREAT, 0o600)
            fcntl.flock(self._fd, fcntl.LOCK_EX)
        except OSError:
            if self._fd is not None:
                os.close(self._fd)
            self._fd = None
        return self

    def __exit__(self, *exc):
        if self._fd is not None:
            fcntl.flock(self._fd, fcntl.LOCK_UN)
            os.close(self._fd)


# ---------------------------------------------------------------------- login

LOGIN_RETRY_SECONDS = 15 * 60
# Wyze limiting logins (HTTP 429) without saying for how long: try again after this.
RATE_LIMIT_SECONDS = 60


def _creds_fingerprint():
    h = hashlib.sha256()
    for k in _ENV_KEYS:
        h.update(_creds[k].encode() + b"\0")
    return h.hexdigest()


def _login_blocked():
    """
    After a failed full login, don't hammer Wyze on every status poll (repeated
    bad logins can lock the account). Retry only after the wait recorded with the
    failure (LOGIN_RETRY_SECONDS for a refused login, less when Wyze only asked to
    slow down), or straight away if the settings have changed since the failure.
    """
    data = _read_failure()
    if not isinstance(data, dict):
        return None
    rate_limited = bool(data.get("rate_limited"))
    # A 429 is about how often logins come, not about the settings: changed settings
    # still wait. After a refused login, changed settings are tried at once.
    if not rate_limited and data.get("creds") != _creds_fingerprint():
        return None
    left = _pause_left(data)
    if left <= 0:
        return None
    return (data.get("reason", "Wyze login failed") + f" (not retrying for {_duration(left)}"
            + (")" if rate_limited else ", or until the plugin settings change)"))


def _pause_left(data):
    """Seconds left of a recorded pause (a float; 0 or less when it is over)."""
    try:
        pause = float(data.get("wait", LOGIN_RETRY_SECONDS))
        at = float(data.get("at", 0))
    except (TypeError, ValueError):
        pause, at = LOGIN_RETRY_SECONDS, 0.0
    return at + pause - time.time()


def _duration(seconds):
    seconds = math.ceil(seconds)
    return f"{seconds} s" if seconds < 120 else f"{math.ceil(seconds / 60)} min"


def _read_failure():
    try:
        with open(_fail_file, "r", encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def _record_login_failure(reason, wait=LOGIN_RETRY_SECONDS, rate_limited=False):
    try:
        _write_private_json(_fail_file, {"at": time.time(), "wait": wait, "rate_limited": rate_limited,
                                         "creds": _creds_fingerprint(), "reason": reason})
    except OSError:
        pass   # the login error itself is what gets reported


def _http_status(err):
    """The HTTP status of an error Wyze answered with (requests' HTTPError), else None."""
    if type(err).__name__ != "HTTPError":
        return None
    return getattr(getattr(err, "response", None), "status_code", None)


def _retry_after(err):
    """Seconds from Wyze's Retry-After header (a number of seconds or an HTTP date),
    when it sent a usable one: 1 s to 1 h."""
    try:
        raw = str(err.response.headers.get("Retry-After", "") or "").strip()
    except (AttributeError, TypeError):
        return None
    if not raw:
        return None
    try:
        value = float(raw)
    except ValueError:
        try:
            when = email.utils.parsedate_to_datetime(raw)
            if when.tzinfo is None:
                when = when.replace(tzinfo=datetime.timezone.utc)
            value = when.timestamp() - time.time()
        except (TypeError, ValueError, IndexError, OverflowError):
            return None
    return value if 1 <= value <= 3600 else None


def _rate_limit_wait(err):
    """How long to pause after a 429: what Wyze asks, else a minute, doubled for each
    429 in a row without a Retry-After (up to 15 min), so logins don't keep it going."""
    asked = _retry_after(err)
    if asked:
        return asked
    last = _read_failure()
    if isinstance(last, dict) and last.get("rate_limited") and _pause_left(last) > -RATE_LIMIT_SECONDS:
        try:
            return min(float(last.get("wait", RATE_LIMIT_SECONDS)) * 2, LOGIN_RETRY_SECONDS)
        except (TypeError, ValueError):
            pass
    return RATE_LIMIT_SECONDS


_SETTING_NAMES = {"WYZE_EMAIL": "username", "WYZE_PASSWORD": "password", "WYZE_KEY_ID": "key_id", "WYZE_API_KEY": "api_key"}
_FILE_SETTINGS = {"password": "passwordFile", "api_key": "apiKeyFile"}


def _missing_settings():
    """The login settings without a value, a setting whose file can't be used named by that file."""
    names = [_SETTING_NAMES[k] for k in _SETTING_NAMES if not _creds[k]]
    return [f"{_FILE_SETTINGS[n]} (can't be read, see the plugin's startup log)" if n in _unreadable else n
            for n in names]


def _full_login(session_ended=False):
    blocked = _login_blocked()
    if blocked:
        raise AuthError(blocked)
    missing = _missing_settings()
    if missing:
        if session_ended:
            # Running on a saved login with the login settings left empty, and Wyze has
            # now refused to extend that login: only the user can supply a new one.
            files_help = (" (password and api_key may also be given as files)"
                          if any(n in ("password", "api_key") for n in missing) else "")
            raise AuthError("Wyze ended the saved login and a new login is needed. Fix or enter "
                            + ", ".join(missing) + " in the plugin settings" + files_help
                            + " and restart the plugin.")
        raise AuthError("Missing Wyze settings: " + ", ".join(missing))
    totp = _creds["WYZE_TOTP_KEY"].replace(" ", "").upper() or None
    try:
        client = Client(
            email=_creds["WYZE_EMAIL"],
            password=_creds["WYZE_PASSWORD"],
            key_id=_creds["WYZE_KEY_ID"],
            api_key=_creds["WYZE_API_KEY"],
            totp_key=totp,
        )
    except (WyzeApiError, WyzeClientConfigurationError) as e:
        # Only the SDK's own one-line message, not the raw server response.
        reason = "Wyze login failed: " + str(e).split("\n")[0]
        _record_login_failure(reason)
        raise AuthError(reason) from None
    except AuthError as e:
        _record_login_failure(str(e))
        raise
    except Exception as e:
        # Wyze can answer a login with a bare HTTP error instead of an error message:
        # 400 for a wrong password, 429 when it is limiting logins. Both are failed logins,
        # so they pause further logins like a refused one; without this every status
        # check tried again, which can get the account locked. Network trouble and
        # server errors (5xx) are not the login's fault: retried at the next request.
        status = _http_status(e)
        if status == 429:
            wait = _rate_limit_wait(e)
            reason = "Wyze is limiting logins after too many recent attempts (HTTP 429)"
            _record_login_failure(reason, wait, rate_limited=True)
            raise AuthError(f"{reason}; trying again in {_duration(wait)}") from None
        if status in (400, 401, 403):
            reason = (f"Wyze login failed: Wyze refused the login (HTTP {status}). Check the username, password, "
                      "Key Id, Api Key and 2FA seed (or their files)")
            _record_login_failure(reason)
            raise AuthError(reason) from None
        raise
    try:
        os.remove(_fail_file)
    except OSError:
        pass
    _save_tokens(client)
    return client


def _is_token_error(err):
    resp = getattr(err, "response", None)
    code = None
    msg = ""
    try:
        code = resp.get("code")
        msg = str(resp.get("msg", ""))
    except Exception:
        pass
    return str(code) == "2001" or msg == "AccessTokenError" or "access token has expired" in str(err)


def _refresh_refused(err):
    """True when Wyze answered and refused the refresh token, so only a full login helps.
    wyze-sdk raises WyzeApiError for an error code in a normal answer, requests' HTTPError
    for an HTTP error status (it checks the status first), and KeyError for an answer
    without the new tokens. Connection errors, timeouts and 5xx answers are not a refusal."""
    if isinstance(err, (WyzeApiError, KeyError)):
        return True
    status = getattr(getattr(err, "response", None), "status_code", None)
    return type(err).__name__ == "HTTPError" and status in (400, 401, 403)


def _reauth(stale_token):
    """Refresh (or, failing that, fully log in) under the lock. Returns a new Client."""
    with _Lock():
        cached = _load_tokens()
        # Another helper already refreshed while we waited for the lock.
        if cached and cached["access_token"] != stale_token:
            return Client(token=cached["access_token"], refresh_token=cached["refresh_token"])
        if cached:
            client = Client(token=cached["access_token"], refresh_token=cached["refresh_token"])
            try:
                client.refresh_token()
            except Exception as e:
                if not _refresh_refused(e):
                    raise   # network down, timeout, server error: retried at the next request
                # Wyze refused the refresh token (expired or revoked): full login below
            else:
                _save_tokens(client)
                return client
        return _full_login(session_ended=cached is not None)


def get_client():
    cached = _load_tokens()
    if cached:
        return Client(token=cached["access_token"], refresh_token=cached["refresh_token"])
    return _reauth(stale_token=None)


def _first_line(error):
    """The first line of an error, without the vacuum's ID: requests puts the whole address in its messages."""
    line = str(error).split("\n")[0]
    line = re.sub(r"\?[^\s)'\"]*", "", line)
    return re.sub(r"(/plugin/venus/)[^/\s]+(/(?:status|control)\b)", r"\1...\2", line)


def run(body):
    """
    Call body(client). If Wyze rejects the access token, re-authenticate once
    and call body again. Expiry surfaces on the first API call, before any
    command has been sent, so re-running the body is safe.
    """
    global _used_cached_mac
    _used_cached_mac = False
    try:
        client = get_client()
        try:
            return body(client)
        except WyzeApiError as e:
            if _is_token_error(e):
                client = _reauth(stale_token=client._token)
                return body(client)
            if _used_cached_mac and _cached_mac_is_stale(client):
                # The remembered vacuum ID was out of date (vacuum replaced or re-added):
                # it is forgotten now, so the second run looks the vacuum up again.
                # Only retried when the ID was wrong, so a command that reached the
                # vacuum is never sent twice.
                _used_cached_mac = False
                return body(client)
            raise
    except HelperError:
        raise  # the command's own failure message, already worded for the log
    except AuthError as e:
        fail(str(e))
    except WyzeApiError as e:
        fail("Got an error: " + _first_line(e))
    except Exception as e:  # network trouble etc.: one line instead of a traceback
        fail(f"Wyze request failed: {type(e).__name__}: " + (_first_line(e) or "no details"))


def _forget_macs():
    try:
        os.remove(_devices_file)
    except OSError:
        pass


def _cached_mac_is_stale(client):
    """True (and the cache dropped) if the remembered vacuum ID is no longer on the account."""
    try:
        with open(_devices_file, "r", encoding="utf-8") as f:
            cached = set(json.load(f).values())
        current = {d.mac for d in client.devices_list() if d.product.model == VACUUM_MODEL}
    except (OSError, ValueError, WyzeApiError):
        return False
    if cached & current:
        return False
    _forget_macs()
    return True


def clean_name(name):
    """A floor or room name as the plugin compares it: trimmed, never None (wyze-sdk gives
    None for unnamed rooms and maps), and without tabs or line breaks, which separate the
    fields and lines of a helper's output."""
    return " ".join(str(name or "").replace("\t", " ").split())


def rooms_of(map_or_summary):
    """A map's rooms; wyze-sdk gives None for a map without room segmentation."""
    return list(getattr(map_or_summary, "rooms", None) or [])


def find_vacuum_mac(client, nickname):
    """
    The vacuum's ID (MAC) for its nickname. Remembered after the first lookup, so
    regular status checks don't fetch the whole Wyze device list every time.
    """
    global _used_cached_mac
    try:
        with open(_devices_file, "r", encoding="utf-8") as f:
            mac = json.load(f).get(nickname)
        if mac:
            _used_cached_mac = True
            return mac
    except (OSError, ValueError):
        pass
    for device in client.devices_list():
        if device.product.model == VACUUM_MODEL and device.nickname == nickname:
            try:
                try:
                    _write_private_json(_devices_file, {nickname: device.mac})
                except OSError:
                    pass   # only a saved lookup; the vacuum is looked up again next time
            except OSError:
                pass
            return device.mac
    fail("Vacuum not found in list of Wyze devices...")

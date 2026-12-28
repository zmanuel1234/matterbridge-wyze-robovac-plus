<p align="center">
  <img alt="Wyze RoboVac Plus" src="https://raw.githubusercontent.com/zmanuel1234/matterbridge-wyze-robovac-plus/main/branding/matterbridge-wyze-robovac-plus.svg" width="150">
</p>

# matterbridge-wyze-robovac-plus

[![npm](https://img.shields.io/npm/v/matterbridge-wyze-robovac-plus)](https://www.npmjs.com/package/matterbridge-wyze-robovac-plus)
[![npm downloads](https://img.shields.io/npm/dt/matterbridge-wyze-robovac-plus)](https://www.npmjs.com/package/matterbridge-wyze-robovac-plus)
[![CI](https://github.com/zmanuel1234/matterbridge-wyze-robovac-plus/actions/workflows/ci.yml/badge.svg)](https://github.com/zmanuel1234/matterbridge-wyze-robovac-plus/actions/workflows/ci.yml)
[![license](https://img.shields.io/github/license/zmanuel1234/matterbridge-wyze-robovac-plus)](LICENSE)
[![Sponsor](https://img.shields.io/badge/Sponsor-zmanuel1234-EA4AAA?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/zmanuel1234)
[![Buy me a coffee](https://img.shields.io/badge/Buy%20me%20a%20coffee-zmanuel-FFDD00?logo=buymeacoffee&logoColor=black)](https://www.buymeacoffee.com/zmanuel)

---

Matterbridge plugin to control and report status of the Wyze S200 Robot Vacuum

> An enhanced fork of [matterbridge-wyze-robovac](https://github.com/RMCob/matterbridge-wyze-robovac) by Rob Coben (last released as 1.0.0): secure credential handling, token caching, authenticator-app 2FA, Matterbridge 3.11 support, full vacuum state and fault reporting, suction modes, room refresh and low-battery warnings. See `CHANGELOG.md`. It is published under its own name so the Matterbridge UI installs and updates it normally.

A Robot Vacuum Cleaner device (supported by SmartThings, Alexa, Home Assistant and partially by Apple Home). Read also https://github.com/Luligu/matterbridge/discussions/264. 

Based on the original plugin by Rob Coben: https://github.com/RMCob/matterbridge-wyze-robovac (Apache-2.0; see `NOTICE`).

## Installation

In the Matterbridge UI, install **`matterbridge-wyze-robovac-plus`** (Plugins → Install), or on the command line:

```bash
npm install -g matterbridge-wyze-robovac-plus
matterbridge -add matterbridge-wyze-robovac-plus
```

Then install the Python part (see Requirements) and fill in the settings.

**Coming from `matterbridge-wyze-robovac`?** Remove the old plugin in the Matterbridge UI and install this one. Your settings are under the old plugin's name, so enter them again (or copy `~/.matterbridge/matterbridge-wyze-robovac.config.json` to `matterbridge-wyze-robovac-plus.config.json` and change its `"name"`). Cached Wyze tokens are kept. In server mode (`enableServerRvc`) the vacuum keeps its Matter identity, so Apple Home does not need to pair it again.

## Requirements

- Python 3.9 or newer, with wyze-sdk ≥ 2.2.0 installed, ideally in its own virtual environment ([wyze-sdk](https://github.com/shauntarves/wyze-sdk)). Tested (in CI) with wyze-sdk 2.2.0 on Python 3.9, as on Raspberry Pi OS 11, and with the newest wyze-sdk on Python 3.12, which has the same login and vacuum code.
- Node.js 22 (22.19 or later), 24 or 26.
- Matterbridge ≥ 3.11 ([installation](https://github.com/Luligu/matterbridge/blob/main/README.md)). Earlier releases of this plugin do not start on Matterbridge 3.11.
- A Wyze API key ID and API key from the [Wyze developer console](https://developer-api-console.wyze.com/#/apikey/view). Any characters are fine; they are never passed through a shell.
- If your Wyze account uses two-factor authentication, it must use an authenticator app (not SMS), and you need its setup key (see `totpKey` below).
- For Apple Home: iOS 18.4 or later and a home hub (Apple TV or HomePod).

## What it does

- Exposes the S200 as a Matter robot vacuum with the rooms and floors from the Wyze app, so Home can clean selected rooms, pause, resume and send it to the dock. Skipping a room is refused (Wyze has no command for it).
- Shows the vacuum's real state, including runs started from the Wyze app, a schedule or the button: cleaning, paused, returning to the dock, charging (also "charging, will resume"), docked, and stopped away from the dock (on standby, for example after a long pause; Home then still offers Send to Dock).
- Shows Wyze faults as Matter errors while the vacuum is away from the dock: stuck, wheels jammed, lidar blocked, dust bin / water tank / mop missing, failed to find the dock, and so on.
- Notices when the vacuum is offline (battery empty, switched off, out of Wi-Fi): Home shows an error instead of the last state Wyze knew, commands aren't sent until it is back, and the log says when it went offline and came back. When Wyze itself doesn't answer three status checks in a row, Home shows a "Wyze cloud not reachable" error until it does.
- Starts even when Wyze can't be reached while the Pi boots, using the vacuum found last time; the room list is read as soon as Wyze answers.
- Offers three cleaning modes mapped to the suction levels: Standard, Quiet and Strong. Home lists them by their Matter tags, as **Auto**, **Quiet** and **Max**; Alexa and the log use the names. A level changed in the Wyze app shows up in Home at the next status check.
- Offers the rooms and floors from the Wyze app as areas to clean. Changes made in the Wyze app (renamed or new rooms) show up within about 6 hours, checked while the vacuum is docked. Rooms on one floor are cleaned per run; if rooms on several floors are selected, the first room's floor is cleaned and the log says which rooms were skipped. Selecting every room on a floor, or none, cleans the whole floor.
- Offers the same rooms as run modes, for controllers that have no room list (Alexa shows them as options in a routine): **Dock**, **Clean** (the rooms selected in Home, or the whole floor), **Clean All** (the whole floor) and **Clean _room_** for each room, for example "Clean Kitchen". With more than one floor, "Clean All" and room names used on several floors get the floor in brackets. Each floor and room keeps its mode number (saved in `run-modes.json` next to the token cache), so routines keep working when rooms are added in the Wyze app. If the room list can't be read when the plugin starts, the saved room modes are still listed but only log a warning until the next restart. While a run lasts, the run mode that started it is shown as the vacuum's current mode. A different cleaning mode chosen while the vacuum is busy is not started; send it to the dock first. Choosing the mode already shown while paused resumes.
- Tells Home which room is being cleaned, also for a clean of several rooms or the whole floor and for one started in the Wyze app. The plugin works it out from the vacuum's position on its map at each status check during a clean (every 45 seconds unless set otherwise), without asking Wyze for more. For a clean of one room started from Home it is that room.
- Reports the battery level and whether it is charging, and tells Home the battery is low at 20 % or less (critically low at 10 %) while the vacuum is away from its dock.
- Has a read-only status page in the Matterbridge UI (see below).

## Status page

Matterbridge shows a globe icon for the plugin on its Home page, in the plugin's row and in the vacuum's row of the device list. It opens the plugin's page in a dialog (double-click: in a new tab). The page shows what Home sees, from the plugin's memory: opening it makes no Wyze calls (the recent cleans are read once when the plugin starts and after each clean, up to three times until Wyze lists it), except when you open the map of a past clean, ask for older ones, or have the page open during a clean (for the live map):

- the state (Cleaning, Paused, Returning to dock, Charging, Docked, Stopped, Problem, Offline or Wyze not answering) with the battery level as a ring, the room it is cleaning, the suction level, and when Wyze last answered a status check;
- what is wrong, if anything, in words (and Wyze's own fault name);
- during a clean, its time and area so far, as Wyze reports them (square feet when the browser's language is set to the US, square metres elsewhere). Wyze keeps the last clean's figures until the new ones arrive, so they appear a little after the start (also after the plugin restarts during a clean);
- during a clean, a map with the vacuum, its dock and its path. While the page is open and visible, the plugin asks Wyze for the vacuum's position about every 3 seconds; with the page closed it doesn't ask at all. Wyze sends the full path only now and then, so the path starts when you open the page (plus what Wyze already had), is a little rougher than in the Wyze app, and has a gap where the page was closed. While the vacuum is paused or stuck Wyze gives no position, and the map shows its last known place and how old it is;
- except while the vacuum is out on a clean, the last five cleans from Wyze's cleaning history: when each started, whether it was the whole home or chosen rooms, how it was started if not by hand, its time and its area, and the totals of all cleans. **Show more** gets older ones, 15 at a time. Tap one to see Wyze's map of it, with the vacuum's path;
- the parts that wear out: the hours left on the HEPA filter, edge brush and main brush, as in the Wyze app (Settings, Accessories), marked when 10 % or less is left. Wyze counts the hours; how long each part lasts (150, 200 and 300 hours) comes from wyze-sdk. Reset a part in the Wyze app after replacing it;
- the rooms by floor, with a tick on the ones chosen in Home and the one being cleaned marked.

Inside Matterbridge's dialog it follows Matterbridge's theme (dark unless changed there); in a tab of its own, the OS or browser setting. The button at the top right switches it to light, dark or back to automatic.

It is read-only: the vacuum is controlled from Home, Alexa or the Wyze app. The page refreshes every 5 seconds while it is open and stops when it is closed or hidden. It only reads from the plugin (the state, the recent cleans and the maps), and never gets a setting, login detail or token. From Matterbridge 3.11.2 on, Matterbridge only answers it for someone signed in to its UI (on 3.11.0 and 3.11.1 anyone who can reach Matterbridge's port can read it). This doesn't cover the page's own port, described below. The globe icon on the vacuum's row and double-click for a new tab need Matterbridge 3.11.1 or later; on 3.11.0 the page opens from the plugin's row.

### On a port of its own, behind a reverse proxy

Matterbridge gives the page its data only while its main page is open and signed in. To open the status page on its own, for example from a phone's home screen, set **`statusPagePort`** (say 8590) and restart the plugin. The plugin then also serves the page at `http://127.0.0.1:8590/`.

That port has no login, so it can only be reached from the computer Matterbridge runs on (in Docker: from inside the container), including by other programs and users there. Put a reverse proxy in front of it that uses HTTPS and lets only you in: the page can't control anything, but it shows your floor plan, where the vacuum is and when it cleans. A minimal nginx site:

```
server {
  listen 8443 ssl;
  server_name home.example.com;
  ssl_certificate     /etc/letsencrypt/live/home.example.com/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/home.example.com/privkey.pem;
  # The login; replace it with your own if you have one. Never leave it out.
  auth_basic           "Vacuum";
  auth_basic_user_file /etc/nginx/vacuum.htpasswd;
  location / {
    proxy_pass http://127.0.0.1:8590;
  }
}
```

When the proxy's login has run out (it answers 401 or sends the page's requests elsewhere), the page says that you are signed out.

## Caveats

- Tested on a Raspberry Pi 4 (Raspberry Pi OS 11, 32-bit) with Matterbridge 3.11.1 running as a service under its own user, in bridge mode with the vacuum in server mode, and with Apple Home. Other setups (Docker, Home Assistant, other controllers) are untested.

- One vacuum per Matterbridge instance. With several vacuums, run one instance per vacuum and whitelist one in each (untested).

- The room list is read when the plugin starts and again every 6 hours while the vacuum is docked (every 5 minutes while it couldn't be read yet), so Home picks up rooms renamed or added in the Wyze app on its own; restart Matterbridge to see them at once. Matter fixes a device's list of run modes when it starts, so rooms added or renamed in the Wyze app reach the run modes (Alexa's "Clean _room_") only after a restart, even though Home's room list picks them up on its own.

- All selected rooms should be on the same floor; the plugin switches the Wyze map to the floor of the first selected room.

- The status is polled: every 45 s while cleaning, paused or returning, every 60 s while charging and every 5 min when fully charged (all configurable). Wyze may ignore requests if they come too often.

- Apple Home may keep showing an old battery percentage even though it receives updates; the Wyze app and the Matterbridge UI show the current value.

- After a command it takes 10–15 seconds for the vacuum to react.

## Configuration

Use the plugin's settings in the Matterbridge browser interface to enter your Wyze account information. Matterbridge keeps them in the plugin's own config file, `~/.matterbridge/matterbridge-wyze-robovac-plus.config.json` in the home folder of the user Matterbridge runs as, which you can also edit by hand while Matterbridge is stopped. See the **`Requirements`** section above for how to get your API_KEY and KEY_ID:

```
{
  "name": "matterbridge-wyze-robovac-plus",
  "type": "DynamicPlatform",
  "whiteList": [],
  "blackList": [],
  "enableServerRvc": true,
  "username": "YOUR_EMAIL",
  "password": "YOUR_PASSWORD",
  "key_id": "YOUR WYZE ACCOUNT KEY_ID",
  "api_key": "YOUR WYZE ACCOUNT API_KEY",
  "totpKey": "AUTHENTICATOR SETUP SEED (only if 2FA uses an authenticator app)",
  "busyStatusCheckRefreshInterval": 45,
  "idleStatusCheck1RefreshInterval": 300,
  "idleStatusCheck2RefreshInterval": 60,
  "pythonPath": "/opt/wyze-venv/bin/python",
  "tokenFile": ""
}
```

### Optional fields

- **`totpKey`** – Only if your Wyze account uses an authenticator app for two-factor authentication. This is the secret key shown when you set up the app (the text behind the QR code), not a 6-digit code. It is used only when the plugin has to log in from scratch. SMS two-factor authentication cannot be used unattended.
- **`passwordFile`**, **`apiKeyFile`**, **`totpKeyFile`** – Instead of `password`, `api_key` or `totpKey`: the full path of a file holding only that secret (see **Keeping your Wyze login private** below). A file set here is always used instead of the setting it replaces; one that can't be read is an error, never a quiet fallback to the setting.
- **`pythonPath`** – The Python interpreter that has `wyze-sdk` installed, e.g. the `python` inside a virtual environment. Defaults to `python3`.
- **`tokenFile`** – Where Wyze access/refresh tokens are cached (owner-only file). Defaults to `~/.matterbridge/wyze-robovac/tokens.json`. The plugin keeps a few small files next to it: the vacuum found last time (`vacuum.json`, used when Wyze can't be reached at startup) and the run-mode numbers (`run-modes.json`). A folder the plugin creates, or its own `wyze-robovac` folder, is made owner-only; an existing folder you name is left as it is.
- **`statusPagePort`** – Also serves the status page on this port, for a reverse proxy on the same computer (see **On a port of its own** above). 1024 to 65535. Defaults to 0 (off).
- **`busyStatusCheckRefreshInterval`** – Seconds between status checks while the vacuum is cleaning, paused or returning to the dock. Defaults to 45 (minimum 25, maximum 3600).
- **`idleStatusCheck1RefreshInterval`** – Seconds between status checks when docked with a full battery, and while the vacuum is offline. Defaults to 300 (5 min, the minimum). This is also how quickly a run started outside Home shows up.
- **`idleStatusCheck2RefreshInterval`** – Seconds between status checks when docked and charging. Defaults to 60 (1 min, the minimum; maximum 3600).

For troubleshooting detail, set Matterbridge's own log level to Debug. (The old `debugLevel` and `path2py_stubs` settings are gone and are ignored if still present.)

### Keeping your Wyze login private

Matterbridge saves the plugin's settings, password included, in its config file, by default `~/.matterbridge/matterbridge-wyze-robovac-plus.config.json`, which every user of the computer can usually read. The plugin warns at startup, with the file's real path, when that file holds a Wyze secret and every user can read it. Any of these helps; they can be combined:

- **Make the file private:** `chmod 600 ~/.matterbridge/matterbridge-wyze-robovac-plus.config.json`, as the user Matterbridge runs as. Matterbridge keeps the file's permissions when it saves settings.
- **Keep the secrets in files of their own** with `passwordFile`, `apiKeyFile` and `totpKeyFile`, and leave `password`, `api_key` and `totpKey` empty. Each file holds only the secret (a final line ending is ignored), must be readable by the user Matterbridge runs as, and should be private: the plugin warns when every user can read it (a file shared only with Matterbridge's group, mode 640, is fine). For example, as that user:

  ```bash
  mkdir -p ~/.secrets && chmod 700 ~/.secrets
  (umask 077; read -rs -p 'Wyze password: ' p; echo; printf '%s' "$p" > ~/.secrets/wyze-password; unset p)
  ```

  then set `passwordFile` to the file's full path, for example `/home/matterbridge/.secrets/wyze-password` (`~/` also works). In Docker, the file must be inside the container; Docker secrets under `/run/secrets` work, though their usual mode 444 gets the warning, which can be ignored when only Matterbridge runs in that container.
- **Run on the saved login alone.** The settings are needed only for the first login: from then on the plugin uses the access and refresh tokens it saved (`tokenFile`) and renews them itself. Once it has logged in, you can empty `username`, `password`, `key_id`, `api_key` and `totpKey` (or the files); the log then says the plugin is running on its saved login. If Wyze ever ends that login (a password change, a revoked session, or Wyze deciding it is too old), the plugin can't log in again by itself: the vacuum shows an error in Home and the log says which settings to enter, after which you restart the plugin. How long Wyze keeps a login going is not documented, so this trades convenience for keeping no password on the computer at all.

### How credentials are handled

The plugin talks to Wyze through one Python helper process that it starts once and keeps running, so Python and wyze-sdk are loaded only once instead of for every command. Credentials are sent to that helper over its input pipe: they never appear on a command line, in a process environment or in the logs. The helper logs in at most once and then reuses a cached access token, refreshing it when it expires. If it stops answering for 90 seconds or exits, the plugin starts a new one. If a login fails, it waits 15 minutes (or until the settings change) before trying again; when Wyze only asks it to slow down (HTTP 429), it waits as long as Wyze says, or one minute. See `CHANGELOG.md` for details.

## To Do

- Set the manufacturer name, model and firmware version shown on the device's **Info** page.

## Other Info

Special thanks to the following projects for reference and inspiration:

- [wyze-sdk](https://github.com/shauntarves/wyze-sdk), a Python library for controlling the Wyze Robot Vacuum and other Wyze products.
- [matterbridge-dynamic-plugin-example](https://github.com/Luligu/matterbridge-example-dynamic-platform).

Thanks again to [Shaun Tarves](https://github.com/shauntarves/wyze-sdk) for the Python libraries that this plugin utilizes, [Luligu](https://github.com/Luligu/matterbridge) for Matterbridge, and thanks to others for volunteering their time to help fix bugs and add support for other features.

## Releases

Updates are offered in the Matterbridge UI like for any plugin. Releases are published to npm by GitHub Actions (`.github/workflows/publish.yml`, the same in the author's other plugins) when a GitHub release is published. The tag must be `v` followed by the version in `package.json`, the release needs notes (the CHANGELOG section for the version), and **Set as a pre-release** must be ticked exactly for a version with a `-`. The workflow runs `npm run release:check`, adds the package and its `SHA256SUMS` to the release, and publishes that package with npm's trusted publishing: a `-dev-` version to npm's `dev` tag, any other pre-release to `beta`, a stable version to `latest`. **Run workflow** with a release's tag publishes a release that already exists. CI (`.github/workflows/ci.yml`, also shared) runs `npm run verify` on Node 24 and `npm run test:matrix` on Node 22, 24 and 26. Here, `release:check` also writes `build-info.json` (the release and commit), which the plugin's first log line shows. `tools/pi-update.sh` (installed as `wyze-plugin-update`) can still install a GitHub release's package directly, for example to test one before publishing it. Releases are automatic: a pull request that changes the package must bump the version and add its CHANGELOG section (the `version` job in CI, `.github/scripts/check-version-bump.sh`; changes only to tests, docs, markdown or `.github` need no bump); when it is merged to `main`, `.github/workflows/auto-release.yml` creates the GitHub release for a new stable or `-beta.N` version and starts `publish.yml`; and after publishing, `publish.yml` checks that npm, the git tag and the release agree (`verify-published.sh`). Any other version name (`-rc`, `-dev-`) is still released by hand.

Each version has a section in `CHANGELOG.md`: `## 1.2.3 - date`, an optional one-line summary, then bullets (no Added/Changed/Fixed headings). A release published without notes takes that section as its notes.

The `SHA256SUMS` file comes from the same release, so it shows the download arrived intact, not who built it; the release and the npm package (with provenance) are built by GitHub Actions from the tagged commit.

Test versions are numbered like `1.2.0-dev-1` and published to npm under the `dev` tag (and as a GitHub pre-release), which is where the Matterbridge UI looks for a plugin's development version: install it there, or enter `matterbridge-wyze-robovac-plus@dev` as the plugin to install. Once on a dev version, Matterbridge also offers the next one. A normal version (no `-`) goes to `latest` as before; other pre-release numbers (e.g. `1.2.0-rc.1`) go to `beta`. `wyze-plugin-update` does not treat an older release as an update of a newer test version: to go back, send the vacuum to its dock first, then name the release, e.g. `sudo wyze-plugin-update v1.1.3`.

## Development

The status page is a small React app in `apps/frontend` (an npm workspace: `npm install` at the root installs it too), built to `apps/frontend/build` by `npm run build`; `npm run dev --workspace apps/frontend` serves it on its own, with `api/` sent to a Matterbridge running on this computer. The repository is built on [zmanuel1234/matterbridge-plugin-template](https://github.com/zmanuel1234/matterbridge-plugin-template) (itself on Luligu's matterbridge-plugin-template) and shares its git history, so the template's changes can be merged in.

```bash
npm install
npm run dev:matterbridge   # Matterbridge for type checking and tests; not saved in package.json, because Matterbridge refuses plugins that list it
npm run check              # type checking
npm run build              # builds dist/ (the tests load the build)
npm test                   # runs the tests against a fake Wyze account (Python 3 needed, no Wyze login)
npm run verify             # everything CI checks, including .github/scripts/check-matterbridge.mjs (what Matterbridge requires of a plugin)
```

The tests in `test/` run a real Matter server with the vacuum device, drive it through the plugin's command handlers against a fake wyze-sdk (`test/mock`), exercise the long-running Python helper (timeouts, crashes, token refresh, failed logins, running on a saved login alone, credentials kept out of the process environment), check the credential file settings and the warnings about secrets other users can read, and have Matterbridge's own plugin manager add the packed plugin; `test/package.test.ts`, from the template, loads the build the way the plugin manager does. `npm run test:sdk`, run with the real wyze-sdk installed, checks that every wyze-sdk name the plugin relies on still exists. GitHub runs all of this on every push and once a week (`.github/workflows/ci.yml`, and `.github/workflows/python.yml` for the Python helpers and the wyze-sdk check), the weekly runs with the newest Matterbridge 3.x and wyze-sdk.

## License

Apache-2.0 (see [LICENSE](LICENSE)); based on Rob Coben's matterbridge-wyze-robovac (see [NOTICE](NOTICE)).

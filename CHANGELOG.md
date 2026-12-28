# Changelog

## 1.13.0 - 2026-12-28

The status page on a port of its own, for use behind a reverse proxy.

- New optional setting "Status page port", off by default. With it, the plugin also serves the read-only page itself, so it works without Matterbridge's main page being open. The port has no login and can only be reached from the same computer: a proxy such as nginx decides who may see the page. See the README.

## 1.12.0 - 2026-12-27

The room being cleaned, in Home and on the status page.

- The plugin now works out which room the vacuum is in, also when it cleans several rooms or the whole floor, or was started in the Wyze app. It is renewed at each status check and needs no extra requests to Wyze.
- Recent cleans say whether it was the whole home or chosen rooms, and how the clean was started if not by hand.

## 1.11.0 - 2026-12-27

Live map on the status page during a clean.

- A map of the floor with the vacuum moving on it, its dock, the room names and its path. Wyze is asked for the position about every 3 seconds, only while the page is open during a clean.
- While the vacuum is stuck or paused, the map shows where it was last seen and how long ago.
- Errors in the log no longer hold the vacuum's ID, which some network errors included.

## 1.10.0 - 2026-12-27

- Older cleans on the status page: "Show more" under the recent cleans gets 15 more at a time, with their maps, as far back as Wyze gives them. Wyze is asked only when you tap it.

## 1.9.0 - 2026-12-27

Maps of past cleans on the status page.

- Tap one of the recent cleans to see Wyze's map of it, with the vacuum's path. The plugin gets the picture from Wyze when you open it and passes it on; the page never gets Wyze's link to it.
- The totals of all cleans (number, time and area) under the list.
- Reading the recent cleans is now given up after 10 seconds also when Wyze's servers can't be reached at all, so commands from Home don't wait for it.

## 1.8.0 - 2026-12-27

Recent cleans on the status page.

- Except while the vacuum is out on a clean, the page lists the last five cleans from Wyze's cleaning history: when each started, its time and its area.
- The list is read once when the plugin starts and after each clean (up to three requests, until Wyze lists it), never because the page is open.

## 1.7.0 - 2026-12-27

A new layout for the status page, with the parts to replace and the current clean.

- The page leads with the state in large text and the battery as a ring, with the room when a clean started from Home has just one. On the dock the parts come next; during a clean, the rooms. On a wide window it uses two columns.
- New: hours left on the HEPA filter, edge brush and main brush, marked when they are due soon.
- New: the time and area of the clean so far. Wyze keeps reporting the last clean's figures until a new clean has its own, so those are left out.
- The build details are behind the version at the bottom. The run mode is shown only when it adds something ("Clean Kitchen").
- No extra Wyze requests: the new figures were already part of each status check. The page is still read-only.

## 1.6.0 - 2026-12-14

A read-only status page in the Matterbridge UI.

- Matterbridge now shows a globe icon for the plugin (in its row and in the vacuum's row on the Home page) that opens the plugin's page: the vacuum's state as Home sees it, what is wrong if anything (in words, with Wyze's fault name), battery, run mode, suction, when Wyze last answered, and the rooms by floor with the ones picked in Home. It refreshes every 5 seconds while open.
- Read-only: the page gets the state from the plugin (`GET api/vacuum`, from memory: no extra Wyze calls) and nothing else is answered; no setting, login detail or token is ever part of it. Matterbridge answers it only for someone signed in to its UI from 3.11.2 on; the globe icon on the vacuum's row needs 3.11.1 or later.
- The plugin's behaviour is otherwise unchanged. The package now also holds the page (`apps/frontend/build`, about 400 kB).

## 1.5.0 - 2026-12-14

Moved onto the Matterbridge plugin template. The plugin works as before: the built code is the same as 1.4.1's (apart from dropping source-map comments that pointed at files never shipped).

- The repository now shares its history with zmanuel1234/matterbridge-plugin-template (and through it Luligu's template), so template changes can be merged in, and uses its setup: the TypeScript and build configuration, the shared check of what Matterbridge requires of a plugin, and its package tests (102 tests in all).
- The settings form gives every setting a title: "Server mode", "White List" and "Black List" are now labelled (the hidden name and type too). No setting changed.

## 1.4.1 - 2026-12-05

Wyze answering a login with a bare HTTP error now counts as a failed login.

- Wyze sometimes answers a login with an HTTP status instead of an error message: 400 for a wrong password or 2FA seed, 429 when it is limiting logins after too many attempts. The plugin logged these as an unclear "Wyze request failed: HTTPError" and, unlike a refused login, tried again at every status check, which can get an account locked.
- A 400, 401 or 403 now gives "Wyze login failed: Wyze refused the login (HTTP 400). Check the username, password, Key Id, Api Key and 2FA seed (or their files)" and pauses logins for 15 minutes, or until the settings change, like a refused login always did.
- A 429 gives "Wyze is limiting logins after too many recent attempts (HTTP 429)" and pauses logins for as long as Wyze's Retry-After asks (seconds or a date, 1 s to 1 h). Without one the pause is a minute, doubled for each 429 in a row up to 15 minutes, so the plugin's own logins don't keep the limit going. Changed settings don't skip this pause: it is about how often logins come, not about what they send.
- Server errors (5xx) and network trouble are unchanged: tried again at the next request.

## 1.4.0 - 2026-12-05

New ways to keep the Wyze login off the computer or out of reach of other users. Existing settings work as before; the only visible change is a new startup warning when the Wyze password sits in a config file every user can read.

- **`passwordFile`, `apiKeyFile`, `totpKeyFile`:** the password, API key and 2FA seed can be read from files of their own (full path, `~/` allowed) instead of the settings, so they are no longer in Matterbridge's config file or shown on the settings page. A file that is set always wins; one that is missing, empty, unreadable or given as a relative path is reported as an error and never falls back to the setting. A file every user of the computer can read gives a warning with the `chmod` to fix it (shared only with a group is fine). The error for a value that isn't a full path doesn't repeat the value, in case a secret was pasted there.
- **Running on the saved login alone:** username, password, Key Id and Api Key are no longer required settings. They are needed for the first login only; with them empty and a saved login, the plugin starts with an info line instead of an error and keeps renewing that login. If Wyze refuses to renew it, the log says which settings to enter (naming the file when a credential file can't be read), instead of "Missing Wyze settings", and the saved tokens are kept in case a later renewal works. Without a saved login, a missing setting is still an error.
- A warning at startup when Matterbridge's config file for this plugin holds a Wyze secret and every user of the computer can read it (Matterbridge creates it that way), with the `chmod` to fix it. The plugin never changes that file itself.
- The "missing settings" message names the settings as they are called on the settings page (`username` rather than `email`).

## 1.3.11 - 2026-11-29

No change to how the plugin works.

- The plugin's description is "Wyze RoboVac Plus" again: Matterbridge shows it as the plugin's name in its log lines and plugin list, where 1.3.10's longer sentence made every line long.
- `tools/pi-update.sh` (`wyze-plugin-update`) no longer needs a GitHub token, now that the repository is public; neither does `tools/migrate-to-plus.sh`. A token left in `/etc/wyze-plugin-update/token` is still used and can be deleted.

## 1.3.10 - 2026-11-29

No change to how the plugin works.

- npm's description of the plugin is worded like the author's other plugins.
- Development only: the same checks, lint setup and issue forms as the author's other plugins; CI retries only npm's broken signature answers, and they no longer fail the build for development-only packages; the CHANGELOG's title is "# Changelog" like the others.

## 1.3.9 - 2026-11-27

No change to how the plugin works.

### Changed

- The GitHub repository is renamed to **matterbridge-wyze-robovac-plus**, the same name as the npm package. The links in package.json, the README, SECURITY.md, NOTICE, the issue templates and the Pi scripts (`tools/pi-update.sh`, `tools/migrate-to-plus.sh`) use the new name; the old address still redirects there.
- Development only: after a stable release, the release workflow removes npm's `beta` tag when it points at an older version (shared with the other plugins).

## 1.3.8 - 2026-11-27

No change to how the plugin works.

### Changed

- npm: keywords for the controllers the vacuum works with (Apple Home, Alexa, SmartThings, Home Assistant) and for the S200. The README has CI and license badges.
- Development only: CI and releases use the same shared workflows as the other plugins (cached packages, release notes from this changelog); oxlint 1.94.0 → 1.95.0; the changelog lists the newest release first.

## 1.3.7 - 2026-11-26

No change to how the plugin works.

### Changed

- Development only: oxlint-tsgolint 7.0.2007 → 7.0.2008, the same version as the author's other plugins.

## 1.3.6 - 2026-11-26

No change to how the plugin works.

### Changed

- Development only: the linter runs the same rules as the author's other plugins, including ESLint's no-dupe-args and no-octal (through a small local oxlint plugin), so it checks everything the old ESLint setup did.

## 1.3.5 - 2026-11-26

No change to how the plugin works.

### Changed

- Development only: oxlint pinned to 1.94.0 (and oxlint-tsgolint to 7.0.2007), the versions matterbridge-plugin-template uses: npm's registry kept sending CI an invalid signature answer for oxlint 1.95.0's Linux binary. CI also retries that signature check up to 3 times.

## 1.3.4 - 2026-11-26

No change to how the plugin works.

### Changed

- Development only: built with TypeScript 7 (the native compiler) and linted with oxlint instead of TypeScript 6 and ESLint, following the matterbridge-plugin-template toolchain.

## 1.3.3 - 2026-11-26

No change to how the plugin works.

### Changed

- Development only: CI runs the tests on Node 22, 24 and 26 in a single check.

## 1.3.2 - 2026-11-25

## 1.3.1 - 2026-11-23

No new settings; nothing to change in your config.

### Fixed

- A vacuum on standby away from its dock (for example left paused for a while) showed as **Docked** in Home, so Home offered no **Send to Dock**, and the dock command from Home, Siri or Alexa was refused with "RoboVac is already docked". Wyze reports both as mode IDLE; the plugin now also reads Wyze's work status (docked or standby). Away from the dock the vacuum shows as **Stopped**, and Send to Dock works. Only a vacuum that is really on its dock (or charging) refuses it. Without the work status, as before.
- Home showed only two suction levels, **Quiet** and **Max** (Strong): Home lists a cleaning mode by its intensity tag, and Standard had none, so once Quiet or Max was chosen there was no way back to Standard from Home. Standard now has the Auto tag and shows in Home as **Auto**. Alexa and the logs still say Standard, Quiet and Strong.

### Changed

- **Skip room** from Home is refused, with a line in the log, instead of being answered OK while the vacuum carried on cleaning that room: Wyze has no command to skip a room.

## 1.3.0 - 2026-11-22

No new settings; with your current config, 1.3.0 behaves like 1.2.0. Check the Node.js version Matterbridge runs on before updating (below).

### Changed

- **Supported Node.js: 22 (22.19 or later), 24 and 26**, as for the author's Homebridge plugins (was any 22 and 24). Node 26 is newly listed (Matterbridge supports it); CI tests the plugin on 22, 24 and 26.
- Development only, nothing changes for users: TypeScript 6.0, and the same ESLint setup as the author's Homebridge plugins, which checks for likely bugs (unhandled promises and similar) instead of formatting, and now also covers the tests. Lint also refuses `any` in the plugin's code: settings, the saved vacuum and run modes, and the build information are read as `unknown` and checked.
- Development only: the same release and CI workflows as the author's other plugins. Publishing a GitHub release publishes it to npm (with trusted publishing; the package and its checksum are added to the release); each repository's checks are its `verify`, `test:matrix` and `release:check` scripts. Releases now start from a GitHub release (Actions → Release → Run workflow is gone), test versions other than `-dev-` go to npm's `beta` tag (was `next`), and the release no longer carries `tools/pi-update.sh` and `tools/migrate-to-plus.sh` (they're in the repository).

### Fixed

- A setting that isn't text in a hand-edited config (an object or a list where the password, API key or Python path goes) is treated as not set, so the missing-setting error names it, instead of being sent to Wyze as the text "[object Object]". A number still counts as its text.

## 1.2.0 - 2026-11-11

Tested as 1.2.0-dev-1 (same code) with Apple Home and Alexa on a Raspberry Pi. To go back to 1.1.3 later, send the vacuum to its dock first.

After updating, Alexa still shows the old run modes: remove the vacuum in the Alexa app and add it again with a new pairing code from the Matterbridge UI (vacuum's QR icon, "Turn on pairing"). Apple Home needs nothing.

### Added

- Run modes for controllers without a room list, such as Alexa, which offers them in routines: **Dock**, **Clean**, **Clean All** per floor and **Clean _room_** per room from the Wyze app ("Clean Kitchen"). A room name used on more than one floor, and "Clean All" with several floors, get the floor in brackets. Each floor and room keeps its number and name across restarts (`run-modes.json` next to the token cache), so a routine keeps pointing at the same room when rooms are added or reordered; modes of rooms deleted in the Wyze app are dropped at the next restart.
- Choosing the run mode that is already shown while the vacuum is paused resumes the run, as "Clean" does.
- While a run lasts, the vacuum shows the run mode that started it ("Clean Kitchen"); runs started in the Wyze app show as "Clean".

### Changed

- The run modes formerly named "Idle" and "Cleaning" are named "Dock" and "Clean" (same numbers and meaning).
- The Wyze app's whole-floor entry no longer appears as a room named "\*Entire Floor\*" in Home. Selecting no rooms, or every room on a floor, cleans the whole floor. The rooms keep the area IDs they had before, so Home scenes that clean particular rooms are not affected.
- At startup the room list is read up to three times, 15 s apart, as for the vacuum itself.
- A different cleaning run mode chosen while the vacuum is busy is logged and not started (Matterbridge refuses that change too); previously only "Cleaning" existed.
- The run-mode handler is registered for run-mode changes only, so a suction change can never be taken for a run-mode change.

### Fixed (found in a review of the whole plugin; most were already in 1.1.3)

- Two rooms with the same name on one floor, or a floor name over 64 bytes, stopped the plugin from starting (Matter refused the list). Rooms sharing a name are now listed once and cleaned together; names are shortened to Matter's limits for Home and Alexa, while the full Wyze names are used for the vacuum. A room list Matter refuses is logged and no longer stops the plugin.
- A Wyze map without rooms, an unnamed room, or no current map (all reported as None by wyze-sdk) failed the room list and every start. They are handled, and a floor without rooms can still be cleaned whole.
- The 90 s helper timeout counted time a request spent waiting behind others, so a slow Wyze could fail, and restart the helper under, a command that had gone through. Requests now queue in the plugin and the timeout covers only the time the helper works on one; a timeout no longer fails the requests behind it.
- When the token cache couldn't be written (disk full, read-only), every status check logged in with the password, which risks a Wyze lockout. The login is now kept in memory (with one warning in the log), and a full login happens only when Wyze refuses the refresh token (an error answer, or HTTP 400/401/403), not on a network error, timeout or server error during a refresh.
- If Wyze couldn't be reached while Matterbridge started, the vacuum stayed missing from Home until a manual restart. It now starts with the vacuum found last time, and reads the room list once Wyze answers (instead of after 6 hours).
- When Wyze doesn't answer three status checks in a row, Home shows a "Wyze cloud not reachable" error instead of the last state it was told.
- A custom `tokenFile` made the plugin restrict that file's folder to its owner (with `~/tokens.json`, the home folder). Only a folder the plugin creates, or its own `wyze-robovac` folder, is changed now.
- `migrate-to-plus.sh` created its backup (which holds the Wyze password and tokens) readable by other users; it is owner-only now. Backups made before can be fixed with `sudo chmod 600 /opt/matterbridge/plugin-backup/pre-plus-*.tgz`.
- `wyze-plugin-update` no longer "updates" a newer test version to an older release; going back needs the release named, with a reminder to dock the vacuum first. The plugin also stores "Clean" instead of a room run mode when it shuts down, so an older version (which knows only Dock and Clean) can always start the device.
- Pause and resume follow Matterbridge's rules: nothing is sent to the vacuum when Home is told the command is refused (for example "resume" while docked, which started a new run). Two starts in quick succession send one run; a resume is no longer turned into a new run by rooms just picked in Home; the current room is cleared once the vacuum docks.

### Security

- Release workflow: the job that runs npm has a read-only token that is not stored in the checkout, installs run without package install scripts, only a separate job (running no repository or npm code) can create the release, actions are pinned to commits, npm is pinned, and releases come only from `main` or a `v*` tag. Pre-release numbers other than `-dev-` go to npm's `next` tag.

### Fixed (found in review before release)

- Matter keeps the current run mode across restarts but not the list of modes, and does not start the device if the saved mode is missing from the list. A restart during a room run with the room list unreadable, or with that room deleted in the Wyze app, would have left the vacuum missing from Home and Alexa. The mode that may be shown is now saved and always kept in the list, and when the room list can't be read the saved modes are listed as before; such modes only log a warning when chosen.
- A run mode whose room is gone no longer leaves Home and Alexa showing the vacuum as running.
- A `run-modes.json` that can't be read is logged as a warning instead of being renumbered silently.
- Mode names are cut to Matter's 64-byte limit at a character boundary (names with accents or emoji).

## 1.1.3 - 2026-11-03

### Fixed

- A warning logged by wyze-sdk during a command (for example when Wyze sends a value it can't convert, which a firmware update can cause) made the command count as failed even though it had worked: a status check was skipped, or Home was told a start, pause or dock had been refused. Such warnings now go to the Matterbridge log as "Wyze helper: ..." lines and no longer affect the result.

## 1.1.2 - 2026-11-03

### Fixed

- A vacuum that went offline (battery empty, switched off, out of Wi-Fi) kept showing in Home as whatever it was last doing, for example "paused, 12%" while the battery was long dead, because Wyze keeps reporting the last known state. The plugin now reads Wyze's online flag: while the vacuum is offline, Home shows an error ("Vacuum is offline") and the stale battery level isn't applied, the log says once that it went offline and since when, and status checks slow to the full-battery interval (5 min by default). The first check that finds it online again shows the real state and says so in the log.
- Commands from Home while the vacuum is offline (start, pause, dock, suction) are not sent to Wyze. The plugin checks once more first, in case it has just come back; if it is still offline the command is logged as not sent and Home shows the offline error again.

## 1.1.1 - 2026-11-03

### Fixed

- Cleaning rooms on another floor: Wyze can keep reporting the previous floor for a few seconds after the plugin switches floors, so the requested rooms weren't found and the whole previous floor could be cleaned instead. The start command now waits up to 15 s for the new floor, and if the rooms still aren't there it starts nothing and Home shows the real state.
- Room and floor names with spaces at the start or end: they are now trimmed everywhere, so they match between the room list, the floor switch and the start command.
- An error while updating Home (for example a value Matterbridge refuses) ended the status checks for good; it is now logged and the next check runs as usual.
- Status-check intervals edited by hand in the config file below the documented minimums (25 s busy, 300 s full, 60 s charging) are raised to them, so Wyze isn't asked too often.

### Changed

- Shorter package description, "Wyze RoboVac Plus", which Matterbridge also uses as the plugin's name in the log.
- Releases can publish to npm by themselves (npm trusted publishing), once enabled.

## 1.1.0 - 2026-11-03

First release on npm, under its own name.

### Changed

- Renamed to `matterbridge-wyze-robovac-plus` and published on npm, so the Matterbridge UI installs and updates it like any plugin. The original `matterbridge-wyze-robovac` is unchanged on npm (1.0.0).
- No longer marked private. Settings files renamed to `matterbridge-wyze-robovac-plus.schema.json` / `.config.json`.
- Added `NOTICE` crediting the original plugin (Apache-2.0).
- README: installation and switching from the original plugin.
- `tools/migrate-to-plus.sh` moves an existing installation (settings, Matterbridge registration) to the new name, with a backup and `--rollback`.

No change to how the vacuum works.

## 1.0.14 - 2026-11-01

### Changed

- Marked the package `"private": true`. Matterbridge then no longer checks npm for updates to this plugin, so its page stops offering "Update the plugin to the latest version v.1.0.0", which would have replaced this version with the original 1.0.0 from npm (which does not start on Matterbridge 3.11). It also prevents publishing this package to npm by accident. Updates come from this repository's GitHub releases (`sudo wyze-plugin-update`).

## 1.0.13 - 2026-11-01

### Changed

- The plugin's author, shown in the Matterbridge plugin list, reads "RMCob, patched by zmanuel1234". The original author's copyright and licence notices are unchanged.
- The plugin's description in that list reads "Wyze S200 Robot Vacuum (patched)". The package name stays matterbridge-wyze-robovac, which Matterbridge uses for the settings and the Home pairing.

## 1.0.12 - 2026-11-01

### Added

- Releases are built and tested by GitHub: running the Release workflow on GitHub (or pushing a tag like `v1.0.12`) runs the tests, builds the package with a `build-info.json` recording the tag and commit, and publishes it with its SHA-256 checksum as a GitHub release.
- The plugin logs its version and, for GitHub-built packages, the release, commit and build date at startup, e.g. `Initializing platform: matterbridge-wyze-robovac 1.0.12 (GitHub release v1.0.12, commit 2f61f6e, built 2026-11-02)`.
- `tools/pi-update.sh` (installed on the Pi as `wyze-plugin-update`): shows what is installed against the newest release, installs a release after checking its checksum, backs up the previous version, restarts Matterbridge and confirms the plugin came up; `restore` puts a backed-up version back.

### Changed

- The package's homepage, repository and issue links point to this repository.

## 1.0.11 - 2026-11-01

### Added

- The room list is read again from Wyze every 6 hours while the vacuum is docked and idle, so rooms renamed or added in the Wyze app show up in Home without restarting the plugin. Rooms keep their IDs, so selections in Home stay valid; rooms that disappeared are dropped from the selection.
- Selecting rooms on more than one floor logs a clear warning naming the rooms that were skipped (the vacuum cleans one floor per run). Previously they were left out silently.

### Changed

- Removed the settings `path2py_stubs` (the bundled helpers are always used) and `debugLevel` (troubleshooting detail now follows Matterbridge's own log level). Both are ignored if still in a saved configuration.
- Clearer descriptions for the white list and black list settings.
- With no rooms selected, the first floor's "*Entire Floor*" area is looked up by name rather than assumed to be area 1.

## 1.0.10 - 2026-11-01

### Added

- Low-battery warnings in the Home app: the battery is reported as low at 20 % or less and critically low at 10 % or less, while the vacuum is off its dock. Charging on the dock always counts as OK.
- The suction level shown in Home (Standard, Quiet, Strong) now follows the vacuum, so a change made in the Wyze app shows up at the next status check. A level just chosen in Home is kept for 40 seconds while Wyze catches up; if Wyze refuses it, Home goes back to the real level straight away.
- getVacuumStatus.py prints the suction level as a fifth field (quiet, standard, strong or None).

## 1.0.9 - 2026-11-01

### Changed

- Faster: the plugin now starts one Python helper (`py_helpers/wyze_worker.py`) and keeps it running, instead of starting Python and loading wyze-sdk again for every status check and command. On a Raspberry Pi that start-up took seconds per command; starting from Home used three in a row.
- Credentials go to the helper over its input pipe, so they are no longer in any process's environment while it runs.
- The helper answers one request at a time. If it doesn't answer within 90 seconds it is restarted; if it exits, the next request starts a new one. It exits when Matterbridge stops the plugin.
- The individual helper scripts still work on their own, for testing by hand (same arguments and output as before).

## 1.0.8 - 2026-11-01

### Changed

- Removed the donation link from package.json (the heart icon in the Matterbridge plugin list and npm's "looking for funding" message) and the donation badge from the README. The README credits the original plugin instead.

## 1.0.7 - 2026-11-01

### Fixed

- Matterbridge refused to load 1.0.5 and 1.0.6 ("Found matterbridge package in the plugin devDependencies ... The plugin is disabled"): `matterbridge` was listed as a development dependency, which Matterbridge does not allow in any dependency list. It is now installed for development with `npm run dev:matterbridge` (not saved in package.json), and packing checks that no Matterbridge package is listed.

## 1.0.6 - 2026-11-01

Bug fixes and cleanup (unofficial patched version).

### Fixed

- A command Wyze refuses or fails (for example "pause" while docked) no longer leaves the Home app showing Paused, Cleaning or Returning: the real state is shown at the next check, a second or so later. Previously it was corrected inside the command, and Matterbridge then overwrote the correction.
- A failed start or resume no longer marks the vacuum as cleaning.
- Switching the run mode to Idle in the Home app now sends the vacuum to the dock. Before, Home showed "returning to dock" while it kept cleaning.
- Rooms and floors whose names contain ':' are read correctly (the helper now separates them with a tab).
- Starting works when the room list couldn't be read at startup (the whole current floor is cleaned).
- If Wyze is unreachable at startup, the vacuum lookup is retried twice, 30 s apart, with a clear error if it still fails.
- A missing battery reading no longer shows 0 %. "Fully charged" is only shown on the dock.
- Overlapping status checks (status loop, startup, commands) share one Wyze request instead of running side by side.
- The status loop stops when Matterbridge shuts the plugin down.
- A remembered vacuum ID is only discarded, and a command only retried, when the ID really is out of date, so a command that reached the vacuum is never sent twice.
- Network errors are logged as one line instead of a Python traceback; an unknown floor name gives a clear error.

### Changed

- Requires Matterbridge 3.11.0 or later (the version tested); the old check said 3.3.3.
- The placeholder area shown before the Wyze room list loads is named "Entire floor".
- Removed unused code and stale comments; token and status files share one private-file writer.

## 1.0.5 - 2026-11-01

From here on this patched line uses plain version numbers (1.0.5, 1.0.6, ...). The earlier builds were named 1.0.1-secure.1 to 1.0.1-secure.4; 1.0.5 is the same code as the build first named 1.0.1-secure.5.

### Added

- Wyze faults are shown in the Home app as Matter errors while the vacuum is away from the dock: stuck, not on the ground, wheels jammed, lidar blocked, dust bin / water tank / mop missing, failed to find the dock, mapping or relocation failed, stuck in a no-go zone. Unknown faults show as a generic error with the Wyze fault name. A fault left over once the vacuum is back on the dock is ignored.

### Changed

- Each Wyze call is now awaited directly instead of setting a "finished" flag and polling it once per second for up to 10 seconds (about 290 fewer lines). Commands reach the vacuum up to a second sooner.
- Resume decides between resuming the current run and starting a new one from a fresh status check, not from the last poll (which could predate a pause).
- When a command is refused because the vacuum is in another state (e.g. pause while docked), the Home app is refreshed with the real state straight away. Previously this check could never run: the helper's error exit was handled first.
- README: requirements, features and caveats describe this version; resolved To Do items removed.

### Fixed

- No more "setAttribute vendorName error" at every start in server mode.
- Log typo "statusRefreshIinterval".
- Vacuum nicknames containing ':' are parsed correctly.

## 1.0.1-secure.4 - 2026-11-01

Housekeeping only; the plugin behaves exactly as 1.0.1-secure.3.

### Changed

- Build tooling trimmed from 23 to 6 dev packages: removed jest and its lint plugin (no tests), the prettier/import/jsdoc/n/promise lint plugins, js-yaml, node-ansi-logger, node-persist-manager, npm-check-updates, shx, globals, @eslint/json, the FlatCompat helpers and rimraf.
- Moved to ESLint 10 with a native flat config (`eslint.config.mjs`); fixed three leftover no-op assignments it flagged.
- `matterbridge` (^3.11.1) is now a dev dependency, so builds are checked against a real Matterbridge version instead of a hand-made link.
- The package ships only what the plugin needs (`files` in package.json): compiled code, Python helpers, settings schema, sample config, README, CHANGELOG, LICENSE. No source maps, type declarations or author tooling.
- Removed the original author's publish script, CODEOWNERS, devcontainer, legacy .eslintrc, unused tsconfig.production.json and donation image.

## 1.0.1-secure.3 - 2026-11-01

### Fixed

- Every Wyze vacuum mode is now shown in the Home app: runs started outside Home (Wyze app, button, schedule) show as cleaning; all pause, return-to-dock, mapping and "resume after charging" variants are mapped; docked is shown as Charging until the battery is full.
- "Return to dock" from the Home app no longer holds the command until the vacuum has docked; the Home app shows it returning straight away.
- Pause and dock from the Home app are no longer rejected when the run was started outside Home (the plugin now knows the vacuum is cleaning).
- A poll made just after a Home command can no longer flip the tile back before the vacuum has reacted (40-second grace period).
- Removed a wait loop that could spin without pausing and freeze the plugin when an early status check was requested during a run.
- Startup waits up to 45 s (was 10 s) for the vacuum and room lookups, so a slow first login no longer leaves the vacuum missing.

### Changed

- Default check intervals while docked: 60 s while charging (was 120 s) and 300 s when full (was 1800 s). Existing installs keep their saved values; change them in the plugin settings.
- The vacuum's ID is remembered between checks, saving one Wyze request per check; it is looked up again automatically if it stops working.

## 1.0.1-secure.2 - 2026-11-01

### Fixed

- The vacuum was rejected on Matterbridge 3.11 ("Behaviors have errors", rvcCleanMode.supportedModes "2 to 255"), so it never appeared under Devices and could not be paired. Matter requires at least two clean modes; the plugin declared one.

### Added

- Moved `jest`, `rimraf` and the other build/test-only packages from runtime `dependencies` to `devDependencies`; the plugin has no runtime npm dependencies, so installs are much smaller.
- Three clean modes mapped to the S200's suction levels: Standard, Quiet and Strong. Choosing one in the Home app while the vacuum is idle sets the suction level through the new `py_helpers/vacuumSetSuction.py`. Mode number 2 is deliberately unused so older Matterbridge versions, which route clean-mode changes to the run-mode handler, can't mistake it for "start cleaning".

## 1.0.1-secure.1 - 2026-11-01

Unofficial security and reliability patch on top of 1.0.1.

### Security

- Python helpers are started with `execFile` and an argument list instead of a shell command. Vacuum, floor and room names (including ones with spaces or quotes) are passed as-is and can no longer be interpreted as shell syntax.
- Wyze credentials are passed to the helpers in environment variables, not on the command line, so they no longer show up in `ps`. The helpers remove them from their own environment as soon as they are read.
- Passwords and API keys are no longer written to the log at any debug level.
- Password and API key fields are masked in the settings UI.

### Changed

- Login is shared by all helpers (`py_helpers/wyze_auth.py`): access and refresh tokens are cached in a file with owner-only permissions (default `~/.matterbridge/wyze-robovac/tokens.json`), refreshed when Wyze reports them expired, and a full email/password login only happens when no usable token exists. A lock prevents concurrent logins or refreshes.
- After a failed login the helpers wait 15 minutes (or until the settings change) before trying Wyze again, to avoid locking the account.
- Replaced the unused `mfaCode` setting with `totpKey`, the authenticator-app setup seed, so accounts with authenticator 2FA can log in unattended. SMS 2FA now fails with a clear message instead of hanging.
- New settings: `pythonPath` (e.g. a virtual environment's python) and `tokenFile`. `path2py_stubs` now defaults to the helpers bundled with the plugin.
- Helper scripts time out after 90 seconds instead of hanging indefinitely.

### Fixed

- Startup crash on Matterbridge 3.11: the plugin imported `AreaNamespaceTag`, which current Matterbridge no longer exports.
- "Docked" messages from the helpers were never recognized (case mismatch), so the Home app state was not corrected after pause/resume/dock on a docked vacuum.
- Pause, resume and dock helpers crashed instead of reporting "Vacuum not found" when the nickname did not match.

## 1.0.1 - 2025-11-28

### Changed

- Updated Matterbridge dependency requirement in README.

## 1.0.0 - 2025-11-22

- First full release. 

### Changed

- Updated README to imphasize that this was not developed in a Docker environment.
- Updated dependancies and shortened Description string in package.json
- Reformatted platform.ts with **prettier**.

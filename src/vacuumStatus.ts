/**
 * What the plugin's status page gets from GET api/vacuum (see RoboVacMatterbridgeDynamicPlatform.statusForPage).
 * Shared by the plugin and the page (apps/frontend), so both agree on it. Read-only state: no setting,
 * login detail or token is ever part of it.
 *
 * @file vacuumStatus.ts
 * @license Apache-2.0
 */

/** The state shown as the status badge. "unknown" until the first status check has answered. */
export type VacuumState = 'cleaning' | 'paused' | 'returning' | 'docked' | 'charging' | 'stopped' | 'error'
  | 'offline' | 'unreachable' | 'unknown';

export interface VacuumRoom {
  name: string;
  /** Picked in Home for the next (or current) run. */
  selected: boolean;
  /** The room being cleaned: the only one of a run started from Home, else the one the vacuum was in at the last status check. */
  current: boolean;
}

export interface VacuumFloor {
  name: string;
  rooms: VacuumRoom[];
}

/** A part that wears out, as Wyze counts its hours. */
export interface VacuumPart {
  name: string;
  /** Hours of cleaning left, 0 when it is due. */
  hoursLeft: number;
  /** Hours a new one lasts. */
  lasts: number;
}

/** The running clean so far; a figure Wyze hasn't given yet is null. */
export interface VacuumClean {
  minutes: number | null;
  squareMetres: number | null;
}

/** A past clean from Wyze's cleaning history; a figure Wyze doesn't give is null. */
export interface VacuumRecord extends VacuumClean {
  /** When it started (ms since 1970). */
  startedAt: number;
  /** Whether Wyze has a map picture of it (see RunMap). */
  map: boolean;
  /** What was cleaned ("Whole home", "Chosen rooms" or Wyze's own words) and how it was started ("Manual"); empty if Wyze doesn't say. */
  kind: string;
  startedBy: string;
}

/** All cleans ever, as Wyze counts them. */
export interface VacuumTotals {
  cleans: number;
  minutes: number;
  squareMetres: number;
}

/** GET api/cleans?before=<startedAt of the oldest one shown>: the cleans before it, newest first; none if there are no more, null if Wyze didn't say. */
export interface OlderCleans {
  records: VacuumRecord[] | null;
}

/** GET api/run-map?started=<startedAt of a record>: the picture (PNG or JPEG) as base64, or null if Wyze gives none. */
export interface RunMap {
  picture: string | null;
}

/** x and y in metres on the vacuum's map, y growing downwards. */
export type MapPoint = [number, number];

/** GET api/live-map: the map of the running clean, or null while there is no clean or no map of it. */
export interface LiveMapAnswer {
  map: LiveMap | null;
}

export interface LiveMap {
  /** The floor and walls: a PNG as base64, and where it lies in metres. */
  picture: string;
  left: number;
  top: number;
  width: number;
  height: number;
  rooms: { name: string; at: MapPoint }[];
  dock: MapPoint | null;
  /** The cleaned path as far as the plugin knows it, in one or more lines. */
  path: MapPoint[][];
  /** Where the vacuum is, and how long ago Wyze said so (ms), if known. An age, as the browser's clock may differ from the plugin's. */
  vacuum: { at: MapPoint; age: number | null } | null;
}

interface Common {
  /** The plugin's version and release, as in its first log line. */
  version: string;
  /** When Wyze last answered a status check (ms since 1970), or null before the first one. */
  checkedAt: number | null;
}

/** Before the vacuum device is active in Matterbridge (the plugin is still starting), or while it shuts down. */
export interface VacuumNotReady extends Common {
  ready: false;
}

export interface VacuumReady extends Common {
  ready: true;
  state: VacuumState;
  /** What is wrong, in words, when state is error, offline or unreachable; otherwise null. */
  problem: string | null;
  /** Wyze's own fault name (e.g. COLLISION_EXCEPTION) while state is error, otherwise null. */
  fault: string | null;
  /** Battery percentage from the last status check that had one (the last known level while offline or unreachable), or null if none has yet. */
  battery: number | null;
  charging: 'charging' | 'full' | 'not charging' | null;
  /** The run mode Home shows (Dock, Clean, or a room mode), or null if unknown. */
  runMode: string | null;
  /** Suction level: Standard, Quiet or Strong, or null if unknown. */
  suction: string | null;
  floors: VacuumFloor[];
  /** The running clean, also while paused or returning; null when there is none or its figures aren't in yet. */
  clean: VacuumClean | null;
  /** Empty if Wyze reports none. */
  parts: VacuumPart[];
  /** The latest cleans, newest first; empty while not read yet or if there are none. */
  records: VacuumRecord[];
  /** Null while not read yet, or if Wyze doesn't give them. */
  totals: VacuumTotals | null;
}

export type VacuumStatus = VacuumNotReady | VacuumReady;

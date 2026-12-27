// What the page shows for a status from the plugin (GET api/vacuum): plain functions, no React,
// so they are tested with the plugin's tests (test/page-view.test.ts).
import type { LiveMap, VacuumPart, VacuumReady, VacuumRecord, VacuumState, VacuumTotals } from '../../../src/vacuumStatus.js';

/** The status in words, the largest text on the page. */
export const STATUS: Record<VacuumState, string> = {
  cleaning: 'Cleaning',
  paused: 'Paused',
  returning: 'Returning to dock',
  charging: 'Charging',
  docked: 'Docked',
  stopped: 'Stopped',
  error: 'Problem',
  offline: 'Offline',
  unreachable: 'Wyze not answering',
  unknown: 'Waiting for the first check',
};

/** Offline or Wyze not answering: the battery and suction shown are the last known ones. */
export function lastKnown(state: VacuumState): boolean {
  return state === 'offline' || state === 'unreachable';
}

/** Out on a clean, or stuck on one: the rooms come first and the recent cleans make way. */
export function isOut(state: VacuumState): boolean {
  return state === 'cleaning' || state === 'paused' || state === 'returning' || state === 'error';
}

/** What the live map shows, with room for its marks: "left top width height" in metres, and the size of a mark. */
export function mapView(map: LiveMap): { box: [number, number, number, number]; unit: number } {
  const points = [...map.path.flat(), ...(map.vacuum ? [map.vacuum.at] : []), ...(map.dock ? [map.dock] : [])];
  let [left, top, right, bottom] = [map.left, map.top, map.left + map.width, map.top + map.height];
  const far = Math.max(map.width, map.height);
  for (const [x, y] of points) {   // the vacuum may be where the map isn't drawn yet
    if (x < map.left - far || x > map.left + map.width + far || y < map.top - far || y > map.top + map.height + far) continue;   // can't be right
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  const unit = Math.max(right - left, bottom - top) / 100;
  return { box: [left - 3 * unit, top - 3 * unit, right - left + 6 * unit, bottom - top + 6 * unit], unit };
}

/** Whether a place on the live map is too old to be where the vacuum is now. "age": ms since Wyze gave it, if known. */
export function placeIsOld(age: number | null): boolean {
  return age === null || age > 30_000;
}

/** The lines under the live map. "age" as in placeIsOld; ignored while Wyze gives no place. */
export function mapNote(map: LiveMap, age: number | null): string {
  const dock = map.dock ? ' Green: its dock.' : '';
  if (map.vacuum === null) return `Wyze hasn't said yet where the vacuum is.${dock}`;
  if (placeIsOld(age)) return `Grey: where the vacuum was last seen${age === null ? '' : `, ${agoText(0, age)}`}.${dock}`;
  return `Orange: the vacuum.${dock} ${map.path.length > 0 ? 'White: its path while this page is open, plus what Wyze already had.' : 'Its path is drawn while this page is open.'}`;
}

/** A room's name short enough for the map. */
export function shortName(name: string): string {
  return name.length > 16 ? `${name.slice(0, 15).trimEnd()}…` : name;
}

/** The recent cleans the page lists: none while the vacuum is out. */
export function recordsShown(status: Pick<VacuumReady, 'state' | 'records'>): VacuumReady['records'] {
  return isOut(status.state) ? [] : status.records;
}

/** The line under the status: the room or run mode while cleaning, else what the vacuum is doing on or off its dock. Null when there is nothing to add. */
export function statusNote(status: VacuumReady): string | null {
  switch (status.state) {
    case 'cleaning':
    case 'paused': {
      const room = status.floors.flatMap((f) => f.rooms).find((r) => r.current)?.name;
      // "Clean Kitchen" says more than the badge does; plain "Clean" doesn't.
      return room ?? (status.runMode !== null && !['Clean', 'Dock'].includes(status.runMode) ? status.runMode : null);
    }
    case 'charging':
      return status.runMode !== null && status.runMode !== 'Dock' ? 'Resumes cleaning when charged' : null;
    case 'docked':
      return status.battery === 100 ? 'Fully charged and ready to clean' : null;
    case 'stopped':
      return 'Away from its dock';
    case 'offline':
    case 'unreachable':
      return status.battery === null ? null : 'Battery level is the last known';
    default:
      return null;
  }
}

/** The line under "Rooms". */
export function roomsNote(status: VacuumReady): string | null {
  const chosen = status.floors.flatMap((f) => f.rooms.filter((r) => r.selected));
  if (chosen.length > 0) return 'Ticked rooms are chosen in the Home app.';
  return ['docked', 'charging', 'stopped'].includes(status.state) ? 'None chosen in the Home app: "Clean" does the whole floor.' : null;
}

/** Hours left on a part: when 10 % or less is left it is due soon. */
export function partText(part: VacuumPart): { text: string; due: boolean; percent: number } {
  const percent = Math.min(100, Math.max(0, Math.round((part.hoursLeft / part.lasts) * 100)));
  if (part.hoursLeft <= 0) return { text: 'Replace now', due: true, percent: 0 };
  return percent <= 10 ? { text: `${part.hoursLeft} h left, replace soon`, due: true, percent } : { text: `${part.hoursLeft} h left`, due: false, percent };
}

/** "24 min", "1 h 05 min". */
export function minutesText(minutes: number): string {
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')} min`;
}

/** An area in square feet where those are used (browser language of the US, Liberia or Myanmar), else in square metres. */
export function areaText(squareMetres: number, language: string): string {
  return /-(US|LR|MM)\b/i.test(language) ? `${Math.round(squareMetres * 10.7639).toLocaleString(language)} sq ft` : `${squareMetres > 0 && squareMetres < 10 ? squareMetres.toFixed(1) : Math.round(squareMetres).toLocaleString(language)} m²`;
}

/** When a clean started: "Today, 21:01", "Yesterday, …", a weekday within the last week, else the date; the time as the browser's language writes it. */
export function whenText(startedAt: number, now: number, language: string): string {
  const start = new Date(startedAt);
  const today = new Date(now);
  const midnight = (d: Date) => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());   // whole days, also when the clocks change
  const days = Math.round((midnight(today) - midnight(start)) / 86_400_000);
  const day =
    days === 0 ? 'Today'
    : days === 1 ? 'Yesterday'
    : days > 1 && days < 7 ? start.toLocaleDateString('en', { weekday: 'long' })
    : start.toLocaleDateString('en', { day: 'numeric', month: 'short', ...(start.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) });
  return `${day}, ${start.toLocaleTimeString(language, { timeStyle: 'short' }).replace(/\s/g, '\u00a0')}`;   // "6:23 AM" stays on one line
}

/** These lists of cleans as one, each clean once, newest first. */
export function mergeCleans(...lists: VacuumRecord[][]): VacuumRecord[] {
  return [...new Map(lists.flat().map((r) => [r.startedAt, r])).values()].sort((a, b) => b.startedAt - a.startedAt);
}

/**
 * The list of cleans on the page. "kept" are those shown when older ones were last asked for, "end"
 * whether that gave none. If no clean is in both lists, others may have come in between (the page
 * was in the background), so the list starts again from the latest.
 */
export function cleansOnPage(kept: VacuumRecord[], latest: VacuumRecord[], end: boolean, totals: VacuumTotals | null) {
  const joined = latest.some((r) => kept.some((k) => k.startedAt === r.startedAt));
  const records = joined ? mergeCleans(kept, latest) : latest;
  const all = totals !== null && totals.cleans <= records.length;
  const atEnd = joined && end;
  // Without totals only asking tells whether there are more.
  return { records, more: joined, mayHaveMore: records.length > 0 && !all && !atEnd, endNote: atEnd && !all };
}

/** What a past clean was: "Whole home". How it was started only when not by hand, as most are. */
export function kindText({ kind, startedBy }: Pick<VacuumRecord, 'kind' | 'startedBy'>): string {
  return [kind, startedBy.toLowerCase() === 'manual' ? '' : startedBy].filter((t) => t !== '').join(', ');
}

/** "36 cleans in all: 11 h 23 min, 5,594 sq ft". */
export function totalsText(totals: VacuumTotals, language: string): string {
  return `${totals.cleans.toLocaleString(language)} clean${totals.cleans === 1 ? '' : 's'} in all: ${minutesText(totals.minutes)}, ${areaText(totals.squareMetres, language)}`;
}

/**
 * The part of a map picture with something on it, as fractions of its size, with a small margin:
 * Wyze's have wide empty edges. "data" is RGBA, row by row; the top left pixel is the background.
 * The whole picture if it is all the same.
 */
export function usedPart(data: ArrayLike<number>, width: number, height: number): { x: number; y: number; w: number; h: number } {
  const at = (i: number) => data[i] ?? 0;
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (Math.abs(at(i) - at(0)) + Math.abs(at(i + 1) - at(1)) + Math.abs(at(i + 2) - at(2)) + Math.abs(at(i + 3) - at(3)) > 24) {
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        bottom = y;
      }
    }
  }
  if (right < 0) return { x: 0, y: 0, w: 1, h: 1 };
  const margin = Math.ceil(width * 0.02);
  const [x0, y0] = [Math.max(0, left - margin), Math.max(0, top - margin)];
  return { x: x0 / width, y: y0 / height, w: (Math.min(width, right + 1 + margin) - x0) / width, h: (Math.min(height, bottom + 1 + margin) - y0) / height };
}

/** "1.7.0 (GitHub release v1.7.0, commit …)" as the version and the rest, without its brackets. */
export function splitVersion(version: string): { version: string; build: string | null } {
  const match = /^(\S+) \((.*)\)$/s.exec(version);
  return match ? { version: match[1] ?? version, build: match[2] ?? null } : { version, build: null };
}

/**
 * How long ago Wyze last answered: "just now", "40 s ago", "3 min ago", "2 h ago", "3 d ago", or "never".
 *
 * @param {number | null} checkedAt - When (ms since 1970), or null if never.
 * @param {number} now - The current time (ms since 1970).
 * @returns {string} The text.
 */
export function agoText(checkedAt: number | null, now: number): string {
  if (checkedAt === null) return 'never';
  const s = Math.max(0, Math.round((now - checkedAt) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

/**
 * Wyze's fault name in words: COLLISION_EXCEPTION becomes "Collision exception".
 *
 * @param {string} fault - Wyze's fault name.
 * @returns {string} The text.
 */
export function faultText(fault: string): string {
  const words = fault.replace(/^[A-Za-z]+\./, '').replace(/_/g, ' ').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

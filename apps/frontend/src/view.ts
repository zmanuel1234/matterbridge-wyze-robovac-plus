// What the page shows for a status from the plugin (GET api/vacuum): plain functions, no React,
// so they are tested with the plugin's tests (test/page-view.test.ts).
import type { VacuumPart, VacuumReady, VacuumState } from '../../../src/vacuumStatus.js';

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
  return /-(US|LR|MM)\b/i.test(language) ? `${Math.round(squareMetres * 10.7639)} sq ft` : `${squareMetres > 0 && squareMetres < 10 ? squareMetres.toFixed(1) : Math.round(squareMetres)} m²`;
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
  return `${day}, ${start.toLocaleTimeString(language, { timeStyle: 'short' })}`;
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

// What the page shows for a status from the plugin (GET api/vacuum): plain functions, no React,
// so they are tested with the plugin's tests (test/page-view.test.ts).
import type { VacuumReady, VacuumState } from '../../../src/vacuumStatus.js';

export type BadgeColor = 'default' | 'primary' | 'success' | 'warning' | 'error' | 'info';

/** The status badge: its text and colour. */
export const BADGES: Record<VacuumState, { label: string; color: BadgeColor }> = {
  cleaning: { label: 'Cleaning', color: 'primary' },
  paused: { label: 'Paused', color: 'warning' },
  returning: { label: 'Returning to dock', color: 'info' },
  charging: { label: 'Charging', color: 'success' },
  docked: { label: 'Docked', color: 'success' },
  stopped: { label: 'Stopped', color: 'default' },
  error: { label: 'Problem', color: 'error' },
  offline: { label: 'Offline', color: 'error' },
  unreachable: { label: 'Wyze not answering', color: 'error' },
  unknown: { label: 'Waiting for the first check', color: 'default' },
};

/** "87%, charging"; "12% (last known)" while the vacuum is offline or Wyze isn't answering; a dash when unknown. */
export function batteryText(status: Pick<VacuumReady, 'battery' | 'charging' | 'state'>): string {
  if (status.battery === null) return '—';
  if (status.state === 'offline' || status.state === 'unreachable') return `${status.battery}% (last known)`;
  return status.charging === 'charging' || status.charging === 'full' ? `${status.battery}%, ${status.charging}` : `${status.battery}%`;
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

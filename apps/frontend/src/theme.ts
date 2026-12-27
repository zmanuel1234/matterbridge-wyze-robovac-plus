import { createTheme, type Theme } from '@mui/material/styles';

export type ThemeMode = 'light' | 'dark';

/** The saved preference: 'auto' follows the OS or browser color scheme. */
export type ThemePreference = 'auto' | ThemeMode;

/** The media query matching a dark OS or browser color scheme. */
export const DARK_QUERY = '(prefers-color-scheme: dark)';

/**
 * Creates the MUI theme for the status page.
 *
 * @param {ThemeMode} mode - The palette mode (`light` or `dark`).
 * @param {boolean} seeThrough - No background of its own (see dialogShowsThrough).
 * @returns {Theme} The MUI theme for the given mode.
 */
export function createAppTheme(mode: ThemeMode, seeThrough = false): Theme {
  return createTheme({
    palette: {
      mode,
      // Text on coloured chips meets WCAG AA (4.5:1): MUI picks dark text where white would be too faint.
      contrastThreshold: 4.5,
      // The teal of the plugin's icon.
      primary: { main: mode === 'dark' ? '#4fb8b5' : '#1f7472' },
      success: { main: mode === 'dark' ? '#5ccf9a' : '#1c7f50' },
      warning: { main: mode === 'dark' ? '#f2b84b' : '#8f5600' },
      error: { main: mode === 'dark' ? '#ff8a80' : '#c62828' },
      background: { default: seeThrough ? 'transparent' : mode === 'dark' ? '#16191c' : '#f7f9f9' },
    },
  });
}

/** Shown inside Matterbridge's dialog (an iframe), rather than in a tab of its own. */
export const embedded = window.self !== window.top;

/**
 * Matterbridge's own UI theme (the page has the same origin, so it can read it): 'dark' (Matterbridge's
 * default) and 'light' or 'classic' give dark or light; 'auto', or no access to storage, gives undefined
 * (follow the OS or browser).
 *
 * @returns {ThemeMode | undefined} The mode Matterbridge shows, if it has a fixed one.
 */
export function matterbridgeMode(): ThemeMode | undefined {
  try {
    const t = localStorage.getItem('mbf-frontend-theme') ?? 'dark';
    return t === 'auto' ? undefined : t === 'dark' ? 'dark' : 'light';
  } catch {
    return undefined;
  }
}

/**
 * Whether the dialog's own colour can show through, so the page doesn't look like a box in a box:
 * only while the page follows a Matterbridge theme whose dialog suits its text. Not with a theme
 * chosen on the page, nor with Matterbridge's grey "classic" one.
 *
 * @param {ThemePreference} preference - The theme chosen on the page.
 * @returns {boolean} True for a page without a background of its own.
 */
export function dialogShowsThrough(preference: ThemePreference): boolean {
  if (!embedded || preference !== 'auto') return false;
  try {
    return ['dark', 'light'].includes(localStorage.getItem('mbf-frontend-theme') ?? 'dark');
  } catch {
    return false;
  }
}

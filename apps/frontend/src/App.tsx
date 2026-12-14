// The plugin's status page in Matterbridge: one read-only card with the vacuum's state, from
// GET api/vacuum every few seconds while the page is visible. Based on Luligu's
// matterbridge-plugin-template frontend (header, theme button, theme handling).
import Brightness4Icon from '@mui/icons-material/Brightness4';
import Brightness7Icon from '@mui/icons-material/Brightness7';
import BrightnessAutoIcon from '@mui/icons-material/BrightnessAuto';
import CheckIcon from '@mui/icons-material/Check';
import CleaningServicesIcon from '@mui/icons-material/CleaningServices';
import { Alert, Box, Card, CardContent, Chip, Container, CssBaseline, IconButton, Tooltip, Typography } from '@mui/material';
import { ThemeProvider } from '@mui/material/styles';
import { useCallback, useEffect, useMemo, useState } from 'react';

import type { VacuumReady, VacuumStatus } from '../../../src/vacuumStatus.js';
import icon from './assets/icon.svg';
import { createAppTheme, DARK_QUERY, embedded, matterbridgeMode, type ThemeMode, type ThemePreference } from './theme.ts';
import { agoText, BADGES, batteryText, faultText } from './view.ts';

// The page shares its origin (and so its storage) with Matterbridge and other plugins' pages: a key of its own.
const THEME_MODE_KEY = 'matterbridge-wyze-robovac-plus:themeMode';
/** Text only screen readers read (MUI's visuallyHidden). */
const SR_ONLY = {
  border: 0, clip: 'rect(0 0 0 0)', height: '1px', margin: '-1px', overflow: 'hidden', padding: 0, position: 'absolute', whiteSpace: 'nowrap', width: '1px',
} as const;
/** How often the page asks the plugin for the state while it is visible. The plugin answers from memory: no Wyze call. */
const REFRESH_MS = 5000;

// The browser may refuse storage (private mode, blocked cookies): the theme then just isn't remembered.
function getStoredPreference(): ThemePreference {
  try {
    const stored = localStorage.getItem(THEME_MODE_KEY);
    return stored === 'auto' || stored === 'light' || stored === 'dark' ? stored : 'auto';
  } catch {
    return 'auto';
  }
}
function storePreference(preference: ThemePreference) {
  try {
    localStorage.setItem(THEME_MODE_KEY, preference);
  } catch {
    // not remembered
  }
}

// Each click on the theme button: auto, then light, then dark, then auto again
const NEXT_PREFERENCE: Record<ThemePreference, ThemePreference> = { auto: 'light', light: 'dark', dark: 'auto' };

function Header({ preference, onToggleTheme }: { preference: ThemePreference; onToggleTheme: () => void }) {
  const themeIcon = preference === 'auto' ? <BrightnessAutoIcon /> : preference === 'light' ? <Brightness7Icon /> : <Brightness4Icon />;
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2, py: 3 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, minWidth: 0 }}>
        <img src={icon} alt="" width={48} height={48} />
        <Typography variant="h5" component="h1" sx={{ fontSize: { xs: '1.25rem', sm: '1.5rem' } }}>
          Wyze RoboVac Plus
        </Typography>
      </Box>
      <Tooltip title={`Theme: ${preference}. Switch to ${NEXT_PREFERENCE[preference]}`}>
        <IconButton onClick={onToggleTheme} color="inherit" aria-label={`Theme: ${preference}. Switch to ${NEXT_PREFERENCE[preference]}`}>
          {themeIcon}
        </IconButton>
      </Tooltip>
    </Box>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <>
      <Typography variant="body2" color="text.secondary" component="dt">
        {label}
      </Typography>
      <Typography variant="body2" component="dd" sx={{ m: 0 }}>
        {children}
      </Typography>
    </>
  );
}

function VacuumCard({ status, now }: { status: VacuumReady; now: number }) {
  const badge = BADGES[status.state];
  const multiFloor = status.floors.length > 1;
  const anySelected = status.floors.some((f) => f.rooms.some((r) => r.selected));
  return (
    <Card variant={embedded ? 'outlined' : 'elevation'} sx={{ maxWidth: 640 }}>
      <CardContent>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap', mb: 2 }}>
          <CleaningServicesIcon color="action" />
          <Typography variant="h6" component="h2" sx={{ flexGrow: 1 }}>
            Robot Vacuum
          </Typography>
          <Box role="status">
            <Box component="span" sx={SR_ONLY}>
              Status:{' '}
            </Box>
            <Chip label={badge.label} color={badge.color} />
          </Box>
        </Box>

        {(status.problem !== null || status.fault !== null) && (
          <Alert severity={status.problem !== null ? 'error' : 'warning'} sx={{ mb: 2 }}>
            {status.problem}
            {status.fault !== null && (
              <Typography variant="body2" component="span" sx={{ display: 'block' }}>
                Wyze fault: {faultText(status.fault)}
              </Typography>
            )}
          </Alert>
        )}

        <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', columnGap: 3, rowGap: 0.75, mt: 0, mb: 2 }}>
          <Row label="Battery">{batteryText(status)}</Row>
          <Row label="Run mode">{status.runMode ?? '—'}</Row>
          <Row label="Suction">{status.suction ?? '—'}</Row>
          <Row label="Last update from Wyze">{agoText(status.checkedAt, now)}</Row>
        </Box>

        <Typography variant="subtitle2" component="h3" gutterBottom>
          Rooms
        </Typography>
        {status.floors.every((f) => f.rooms.length === 0) && (
          <Typography variant="body2" color="text.secondary">
            No rooms from Wyze yet.
          </Typography>
        )}
        {status.floors
          .filter((f) => f.rooms.length > 0)
          .map((floor) => (
            <Box key={floor.name} sx={{ mb: 1 }}>
              {multiFloor && (
                <Typography variant="caption" color="text.secondary" component="h4" sx={{ mb: 0.5, mt: 0 }}>
                  {floor.name}
                </Typography>
              )}
              <Box component="ul" sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, listStyle: 'none', p: 0, m: 0 }}>
                {floor.rooms.map((room) => {
                  // "cleaning now" only while it is (not frozen in while offline or stuck)
                  const cleaningNow = room.current && status.state === 'cleaning';
                  return (
                    <li key={room.name}>
                      <Chip
                        size="small"
                        icon={room.selected ? <CheckIcon aria-hidden /> : undefined}
                        label={
                          <>
                            {room.name}
                            {cleaningNow && ' · cleaning now'}
                            {room.selected && (
                              <Box component="span" sx={SR_ONLY}>
                                , chosen for the next clean
                              </Box>
                            )}
                          </>
                        }
                        color={cleaningNow || room.selected ? 'primary' : 'default'}
                        variant={room.selected ? 'filled' : 'outlined'}
                        // Long room names wrap instead of being cut off.
                        sx={{ height: 'auto', minHeight: 24, maxWidth: '100%', '& .MuiChip-label': { whiteSpace: 'normal', py: 0.25 } }}
                      />
                    </li>
                  );
                })}
              </Box>
            </Box>
          ))}
        {anySelected && (
          <Typography variant="caption" color="text.secondary">
            ✓ Chosen in the Home app for the next clean.
          </Typography>
        )}
      </CardContent>
    </Card>
  );
}

export default function App() {
  const [preference, setPreference] = useState<ThemePreference>(getStoredPreference);
  const [systemDark, setSystemDark] = useState<boolean>(() => window.matchMedia(DARK_QUERY).matches);
  // 'auto': inside Matterbridge's dialog, Matterbridge's own theme (dark unless changed there), else the OS or browser.
  const mode: ThemeMode = preference === 'auto' ? ((embedded ? matterbridgeMode() : undefined) ?? (systemDark ? 'dark' : 'light')) : preference;
  const theme = useMemo(() => createAppTheme(mode), [mode]);
  const [status, setStatus] = useState<VacuumStatus | null>(null);
  const [unreachable, setUnreachable] = useState(false);
  // Matterbridge (3.11.2 and later) answers 401 to a page opened in a tab of its own while nobody is signed in to its UI.
  const [signedOut, setSignedOut] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  // Ask the plugin now and every REFRESH_MS while the page is visible; stop when it is hidden or closed.
  useEffect(() => {
    let controller: AbortController | undefined;
    let timer: number | undefined;
    const load = async () => {
      controller?.abort();
      controller = new AbortController();
      try {
        const response = await fetch(`${import.meta.env.BASE_URL}api/vacuum`, { signal: controller.signal, headers: { Accept: 'application/json' } });
        if (response.status === 401) {
          // Asking again won't help (and Matterbridge logs every refused request): stop until reloaded.
          setSignedOut(true);
          stopped = true;
          stop();
          return;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        setStatus((await response.json()) as VacuumStatus);
        setUnreachable(false);
      } catch (err: unknown) {
        if (!(err instanceof DOMException && err.name === 'AbortError')) setUnreachable(true);
      }
    };
    let tick: number | undefined;
    let stopped = false;   // after a 401: not started again by the page becoming visible
    function start() {
      if (stopped) return;
      void load();
      timer ??= window.setInterval(() => void load(), REFRESH_MS);
      // "Last update from Wyze … ago" moves on between refreshes (only while the page is visible).
      setNow(Date.now());
      tick ??= window.setInterval(() => setNow(Date.now()), 1000);
    }
    function stop() {
      window.clearInterval(timer);
      window.clearInterval(tick);
      timer = undefined;
      tick = undefined;
      controller?.abort();
    }
    const onVisibility = () => (document.hidden ? stop() : start());
    if (!document.hidden) start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      stop();
    };
  }, []);

  // Follow the OS or browser colour scheme (used only when the preference is 'auto').
  useEffect(() => {
    const query = window.matchMedia(DARK_QUERY);
    const handleChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    query.addEventListener('change', handleChange);
    return () => query.removeEventListener('change', handleChange);
  }, []);

  const toggleTheme = useCallback(() => {
    setPreference((prev) => {
      const next = NEXT_PREFERENCE[prev];
      storePreference(next);
      return next;
    });
  }, []);

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <Container maxWidth="md" sx={{ pb: 4 }}>
        <Header preference={preference} onToggleTheme={toggleTheme} />
        {signedOut && (
          <Alert severity="info" sx={{ mb: 2, maxWidth: 640 }}>
            Sign in to Matterbridge first (open its main page), then reload this page.
          </Alert>
        )}
        {unreachable && !signedOut && (
          <Alert severity="warning" sx={{ mb: 2, maxWidth: 640 }}>
            Can't reach the plugin right now (Matterbridge may be restarting). This page keeps trying.{status !== null ? ' Showing the last state received.' : ''}
          </Alert>
        )}
        {status === null && !unreachable && !signedOut && <Typography color="text.secondary">Loading…</Typography>}
        {status !== null && !status.ready && <Typography color="text.secondary">The plugin is starting; the vacuum appears here once it is set up. If this doesn't change within a minute, check the Matterbridge log.</Typography>}
        {status !== null && status.ready && <VacuumCard status={status} now={now} />}
        {status !== null && (
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 3 }}>
            matterbridge-wyze-robovac-plus {status.version}. Read-only: control the vacuum from Home, Alexa or the Wyze app.
          </Typography>
        )}
      </Container>
    </ThemeProvider>
  );
}

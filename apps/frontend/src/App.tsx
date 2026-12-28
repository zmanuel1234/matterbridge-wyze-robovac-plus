// The plugin's status page in Matterbridge: read-only, the vacuum's state, from
// GET api/vacuum every few seconds while the page is visible, and GET api/run-map for the map of
// a past clean when it is opened, and GET api/cleans for older ones when asked;
// during a clean, GET api/live-map every few seconds. Based on Luligu's
// matterbridge-plugin-template frontend (header, theme button, theme handling).
import Brightness4Icon from '@mui/icons-material/Brightness4';
import Brightness7Icon from '@mui/icons-material/Brightness7';
import BrightnessAutoIcon from '@mui/icons-material/BrightnessAuto';
import CheckIcon from '@mui/icons-material/Check';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { Alert, Box, Button, Container, CssBaseline, IconButton, Tooltip, Typography } from '@mui/material';
import { ThemeProvider } from '@mui/material/styles';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { LiveMap, LiveMapAnswer, OlderCleans, RunMap, VacuumClean, VacuumPart, VacuumReady, VacuumRecord, VacuumStatus, VacuumTotals } from '../../../src/vacuumStatus.js';
import { createAppTheme, DARK_QUERY, dialogShowsThrough, embedded, matterbridgeMode, type ThemeMode, type ThemePreference } from './theme.ts';
import { agoText, areaText, faultText, cleansOnPage, isOut, kindText, lastKnown, mapNote, mapView, mergeCleans, minutesText, partText, placeIsOld, recordsShown, roomsNote, shortName, splitVersion, STATUS, statusNote, totalsText, usedPart, whenText } from './view.ts';

// The page shares its origin (and so its storage) with Matterbridge and other plugins' pages: a key of its own.
const THEME_MODE_KEY = 'matterbridge-wyze-robovac-plus:themeMode';
/** Text only screen readers read (MUI's visuallyHidden). */
const SR_ONLY = {
  border: 0, clip: 'rect(0 0 0 0)', height: '1px', margin: '-1px', overflow: 'hidden', padding: 0, position: 'absolute', whiteSpace: 'nowrap', width: '1px',
} as const;
/** Behind white text: the room being cleaned, in both themes. */
const ROOM_NOW = '#237674';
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
  const label = `Theme: ${preference}. Switch to ${NEXT_PREFERENCE[preference]}`;
  return (
    <Box component="header" sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2, py: 2 }}>
      <Typography component="h1" sx={{ fontSize: '1.0625rem', fontWeight: 600 }}>
        Robot Vacuum
      </Typography>
      <Tooltip title={label}>
        <IconButton onClick={onToggleTheme} aria-label={label} sx={{ width: 44, height: 44, mr: -1.25, color: 'text.secondary' }}>
          {themeIcon}
        </IconButton>
      </Tooltip>
    </Box>
  );
}

const RING = 2 * Math.PI * 60;

/** The vacuum from above, with the battery level as a ring around it. */
function BatteryRing({ status }: { status: VacuumReady }) {
  const { battery, charging, state } = status;
  const old = lastKnown(state);
  const low = battery !== null && battery <= 20 && charging === 'not charging';
  const colour = old ? 'text.disabled' : low ? 'warning.main' : charging === 'charging' || charging === 'full' ? 'success.main' : 'primary.main';
  const label = battery === null ? 'Battery level not known yet' : `Battery ${battery}%${old ? ', last known' : charging === 'charging' ? ', charging' : charging === 'full' ? ', full' : ''}`;
  return (
    <Box component="svg" role="img" aria-label={label} viewBox="0 0 132 132" sx={{ width: { xs: 116, sm: 132 }, flex: 'none', color: colour }}>
      <Box component="circle" cx="66" cy="66" r="60" sx={{ color: 'divider', fill: 'none', stroke: 'currentColor', strokeWidth: 8 }} />
      {battery !== null && battery > 0 && (
        <circle cx="66" cy="66" r="60" fill="none" stroke="currentColor" strokeWidth="8" strokeLinecap="round"
          strokeDasharray={`${(RING * battery) / 100} ${RING}`} transform="rotate(-90 66 66)" />
      )}
      <Box component="circle" cx="66" cy="66" r="48" sx={{ color: 'action.hover', fill: 'currentColor' }} />
      <Box component="path" d="M34 47a37 37 0 0 1 64 0" sx={{ color: 'text.disabled', fill: 'none', stroke: 'currentColor', strokeWidth: 4, strokeLinecap: 'round' }} />
      <Box component="text" x="66" y="76" textAnchor="middle" sx={{ color: 'text.primary', fill: 'currentColor', fontSize: 27, fontWeight: 600 }}>
        {battery === null ? '–' : `${battery}%`}
      </Box>
    </Box>
  );
}

function Hero({ status, now }: { status: VacuumReady; now: number }) {
  const note = statusNote(status);
  const inRun = status.state === 'cleaning' || status.state === 'paused';
  return (
    <Box component="section" aria-label="Status" sx={{ display: 'flex', alignItems: 'center', gap: { xs: 2.25, sm: 3 } }}>
      <BatteryRing status={status} />
      <Box sx={{ minWidth: 0 }}>
        <Box role="status">
          <Typography component="p" sx={{ fontSize: STATUS[status.state].length > 10 ? '1.5rem' : '2rem', fontWeight: 700, lineHeight: 1.12, letterSpacing: '-0.01em' }}>
            {STATUS[status.state]}
          </Typography>
          {note !== null && (
            <Typography component="p" sx={{ mt: 0.75, lineHeight: 1.35, overflowWrap: 'anywhere', ...(inRun ? { fontSize: '1.1875rem', fontWeight: 600, color: 'primary.main' } : { fontSize: '1rem' }) }}>
              {note}
            </Typography>
          )}
        </Box>
        <Typography component="p" sx={{ mt: 0.75, fontSize: '0.875rem', lineHeight: 1.4, color: 'text.secondary' }}>
          {status.suction !== null && (
            <>
              {status.suction} suction
              <br />
            </>
          )}
          {status.checkedAt === null ? 'No answer from Wyze yet' : `Updated ${agoText(status.checkedAt, now)}`}
        </Typography>
      </Box>
    </Box>
  );
}

function Section({ title, note, children }: { title: string; note?: string | null; children: React.ReactNode }) {
  return (
    <Box component="section" aria-label={title}>
      <Typography component="h2" sx={{ fontSize: '1.25rem', fontWeight: 600, lineHeight: 1.3 }}>
        {title}
      </Typography>
      {note != null && (
        <Typography component="p" sx={{ mt: 0.25, fontSize: '0.875rem', lineHeight: 1.4, color: 'text.secondary' }}>
          {note}
        </Typography>
      )}
      <Box sx={{ mt: 1.5 }}>{children}</Box>
    </Box>
  );
}

function CleanFigures({ clean }: { clean: VacuumClean }) {
  const figures = [
    clean.minutes === null ? null : { value: minutesText(clean.minutes), label: 'cleaning time' },
    clean.squareMetres === null ? null : { value: areaText(clean.squareMetres, navigator.language), label: 'covered' },
  ].filter((f) => f !== null);
  return (
    <Box component="section" aria-label="This clean" sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 5, rowGap: 1.5 }}>
      {figures.map((f) => (
        <Box key={f.label}>
          <Typography component="p" sx={{ fontSize: '1.875rem', fontWeight: 600, lineHeight: 1.15 }}>
            {f.value}
          </Typography>
          <Typography component="p" sx={{ fontSize: '0.875rem', color: 'text.secondary' }}>
            {f.label}
          </Typography>
        </Box>
      ))}
    </Box>
  );
}

/** Behind Wyze's map pictures in both themes: their own background, which their light lines need. */
const MAP_BACKGROUND = '#0e181e';

/** Draws the picture's used part on the canvas, as sharp as a phone screen can show it. */
function drawMap(canvas: HTMLCanvasElement, picture: HTMLImageElement) {
  const { naturalWidth: w, naturalHeight: h } = picture;
  const small = document.createElement('canvas');
  small.width = Math.min(w, 800);
  small.height = Math.max(1, Math.round((h * small.width) / w));
  const look = small.getContext('2d', { willReadFrequently: true });
  look?.drawImage(picture, 0, 0, small.width, small.height);
  const used = look ? usedPart(look.getImageData(0, 0, small.width, small.height).data, small.width, small.height) : { x: 0, y: 0, w: 1, h: 1 };
  canvas.width = Math.min(1600, Math.round(used.w * w));
  canvas.height = Math.max(1, Math.round((canvas.width * used.h * h) / (used.w * w)));
  const context = canvas.getContext('2d');
  if (!context) return;
  context.fillStyle = MAP_BACKGROUND;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(picture, used.x * w, used.y * h, used.w * w, used.h * h, 0, 0, canvas.width, canvas.height);
}

function CleanMap({ startedAt, when }: { startedAt: number; when: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<'loading' | 'shown' | 'none'>('loading');
  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      const response = await fetch(`${import.meta.env.BASE_URL}api/run-map?started=${startedAt}`, { signal: controller.signal, headers: { Accept: 'application/json' } });
      const { picture: data } = response.ok ? ((await response.json()) as RunMap) : { picture: null };
      if (data === null) throw new Error('no map');
      const picture = new Image();
      picture.src = `data:${data.startsWith('/9j/') ? 'image/jpeg' : 'image/png'};base64,${data}`;
      await picture.decode();
      if (controller.signal.aborted || !canvas.current) return;
      drawMap(canvas.current, picture);
      setState('shown');
    };
    load().catch(() => {
      if (!controller.signal.aborted) setState('none');
    });
    return () => controller.abort();
  }, [startedAt]);
  return (
    <Box sx={{ mb: 1.5, borderRadius: 2.5, overflow: 'hidden', bgcolor: MAP_BACKGROUND, color: '#d5dde0' }}>
      <Box component="canvas" ref={canvas} role="img" aria-label={`Map of the clean started ${when}, with the vacuum's path`} sx={{ display: state === 'shown' ? 'block' : 'none', mx: 'auto', maxWidth: '100%', maxHeight: '70vh' }} />
      <Typography component="p" role="status" sx={{ px: 1.75, py: state === 'shown' ? 1 : 3, fontSize: '0.875rem', textAlign: state === 'shown' ? 'left' : 'center' }}>
        {state === 'loading' ? 'Getting the map from Wyze…' : state === 'none' ? "Couldn't get the map. Close it and open it again to retry." : "The white line is the vacuum's path."}
      </Typography>
    </Box>
  );
}

function RecentCleans({ records: latest, totals, now }: { records: VacuumRecord[]; totals: VacuumTotals | null; now: number }) {
  const [open, setOpen] = useState<number | null>(null);
  const [kept, setKept] = useState<VacuumRecord[]>([]);   // see cleansOnPage
  const [more, setMore] = useState<'ask' | 'loading' | 'failed' | 'end'>('ask');
  const { records, more: moreShown, mayHaveMore, endNote } = cleansOnPage(kept, latest, more === 'end', totals);
  const status = useRef<HTMLParagraphElement>(null);
  const buttonHadFocus = useRef(false);
  useEffect(() => {
    // The button goes away with the last ones: the keyboard goes on from here, not from the top of the page.
    if (!mayHaveMore && buttonHadFocus.current) status.current?.focus({ preventScroll: true });
    buttonHadFocus.current = false;
  }, [mayHaveMore]);
  const showMore = async () => {
    if (more === 'loading') return;
    setMore('loading');
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}api/cleans?before=${records.at(-1)?.startedAt}`, { headers: { Accept: 'application/json' } });
      // The plugin was restarted and doesn't know this clean: the next try goes on from the latest ones.
      if (response.status === 404) setKept([]);
      const { records: older } = response.ok ? ((await response.json()) as OlderCleans) : { records: null };
      if (older === null) throw new Error('no answer');
      buttonHadFocus.current = document.activeElement?.id === 'show-more';
      setKept(mergeCleans(records, older));
      setMore(older.length > 0 ? 'ask' : 'end');
    } catch {
      setMore('failed');
    }
  };
  const cell = { p: 0, py: 1.25, borderTop: 1, borderColor: 'divider', fontWeight: 400 } as const;
  const number = { ...cell, pl: 1.5, textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' } as const;
  const head = { p: 0, pb: 0.75, fontSize: '0.8125rem', fontWeight: 400, color: 'text.secondary', textAlign: 'left' } as const;
  const anyMap = records.some((r) => r.map);
  return (
    <Section title="Recent cleans" note={anyMap ? 'Open one to see its map.' : null}>
      <Box component="table" sx={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr>
            <Box component="th" scope="col" sx={head}>Started</Box>
            <Box component="th" scope="col" sx={{ ...head, textAlign: 'right' }}>Time</Box>
            <Box component="th" scope="col" sx={{ ...head, textAlign: 'right' }}>Area</Box>
          </tr>
        </thead>
        <tbody>
          {records.map((r) => {
            const when = whenText(r.startedAt, now, navigator.language);
            const shown = r.map && open === r.startedAt;
            const about = kindText(r);
            const kind = about !== '' && (
              <Box component="span" sx={{ display: 'block', fontSize: '0.8125rem', color: 'text.secondary' }}>
                {about}
              </Box>
            );
            const toggle = () => setOpen(shown ? null : r.startedAt);
            return (
              <Fragment key={r.startedAt}>
                {/* The whole row can be tapped; the button in it is what the keyboard and screen readers use. */}
                <Box component="tr" onClick={r.map ? toggle : undefined} sx={r.map ? { cursor: 'pointer' } : {}}>
                  <Box component="th" scope="row" sx={{ ...cell, textAlign: 'left' }}>
                    {r.map ? (
                      <Box component="button" type="button" aria-expanded={shown} onClick={(e: React.MouseEvent) => { e.stopPropagation(); toggle(); }}
                        sx={{ all: 'unset', boxSizing: 'border-box', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 0.5, minHeight: 24, borderRadius: 1, '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 } }}>
                        <ChevronRightIcon aria-hidden fontSize="small" color="primary" sx={{ ml: -0.5, flex: 'none', transform: shown ? 'rotate(90deg)' : 'none' }} />
                        <span>
                          {when}
                          <Box component="span" sx={SR_ONLY}>, map</Box>
                          {kind}
                        </span>
                      </Box>
                    ) : <>{when}{kind}</>}
                  </Box>
                  <Box component="td" sx={number}>{r.minutes === null ? '–' : minutesText(r.minutes)}</Box>
                  <Box component="td" sx={number}>{r.squareMetres === null ? '–' : areaText(r.squareMetres, navigator.language)}</Box>
                </Box>
                {shown && (
                  <tr>
                    <Box component="td" colSpan={3} sx={{ p: 0 }}>
                      <CleanMap startedAt={r.startedAt} when={when} />
                    </Box>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </Box>
      {mayHaveMore && (
        <Box sx={{ borderTop: 1, borderColor: 'divider', py: 0.5 }}>
          {/* Stays focusable while loading, so the keyboard doesn't lose its place. */}
          <Button id="show-more" onClick={() => void showMore()} aria-disabled={more === 'loading'} sx={{ minHeight: 44, ml: -1, textTransform: 'none', fontSize: '1rem' }}>
            {more === 'loading' ? 'Getting more from Wyze…' : 'Show more'}
          </Button>
        </Box>
      )}
      <Typography component="p" role="status" ref={status} tabIndex={-1} sx={more === 'failed' || endNote ? { pb: 1.25, fontSize: '0.875rem', outline: 'none' } : SR_ONLY}>
        {more === 'failed' ? "Couldn't get more. Try again."
          : endNote ? 'Wyze gives no older ones.'
          : moreShown ? `${records.length} cleans shown` : ''}
      </Typography>
      {totals !== null && (
        <Typography component="p" sx={{ pt: 1.25, borderTop: 1, borderColor: 'divider', fontSize: '0.875rem', color: 'text.secondary' }}>
          {totalsText(totals, navigator.language)}
        </Typography>
      )}
    </Section>
  );
}

function Parts({ parts }: { parts: VacuumPart[] }) {
  return (
    <Section title="Parts">
      <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, display: 'grid', gap: 1.75 }}>
        {parts.map((part) => {
          const { text, due, percent } = partText(part);
          return (
            <li key={part.name}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1.5, mb: 0.75 }}>
                <span>{part.name}</span>
                <Box component="span" sx={{ textAlign: 'right', color: due ? 'warning.main' : 'text.secondary' }}>
                  {text}
                </Box>
              </Box>
              <Box aria-hidden sx={{ height: 6, borderRadius: 3, bgcolor: 'divider', overflow: 'hidden' }}>
                <Box sx={{ height: '100%', borderRadius: 3, width: `${percent}%`, bgcolor: due ? 'warning.main' : 'primary.main' }} />
              </Box>
            </li>
          );
        })}
      </Box>
    </Section>
  );
}

function Rooms({ status }: { status: VacuumReady }) {
  const floors = status.floors.filter((f) => f.rooms.length > 0);
  if (floors.length === 0) {
    return (
      <Section title="Rooms" note="No rooms from Wyze yet.">
        {null}
      </Section>
    );
  }
  const inRun = status.state === 'cleaning' || status.state === 'paused';
  return (
    <Section title="Rooms" note={roomsNote(status)}>
      {floors.map((floor) => (
        <Box key={floor.name} sx={{ '& + &': { mt: 2 } }}>
          {floors.length > 1 && (
            <Typography component="h3" sx={{ mb: 0.75, fontSize: '0.875rem', color: 'text.secondary' }}>
              {floor.name}
            </Typography>
          )}
          <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 1 }}>
            {floor.rooms.map((room) => {
              // Marked as being cleaned only while it is (not frozen in while offline or stuck).
              const now = room.current && inRun;
              return (
                <Box component="li" key={room.name} sx={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, minHeight: 44, px: 1.75, py: 1, borderRadius: 2.5, overflowWrap: 'anywhere',
                  ...(now ? { gridColumn: '1 / -1', order: -1, bgcolor: ROOM_NOW, color: '#fff', fontWeight: 600 } : { bgcolor: 'action.hover' }),
                  ...(room.selected && !now ? { boxShadow: (t) => `inset 0 0 0 1.5px ${t.palette.primary.main}` } : {}),
                }}>
                  <span>
                    {room.name}
                    {room.selected && (
                      <Box component="span" sx={SR_ONLY}>
                        , chosen in the Home app
                      </Box>
                    )}
                  </span>
                  {now ? (
                    <Box component="span" sx={{ flex: 'none', fontSize: '0.875rem', fontWeight: 400 }}>
                      {status.state === 'paused' ? 'Paused here' : 'Cleaning now'}
                    </Box>
                  ) : (
                    room.selected && <CheckIcon aria-hidden fontSize="small" color="primary" />
                  )}
                </Box>
              );
            })}
          </Box>
        </Box>
      ))}
    </Section>
  );
}

const LIVE_MS = 3000;   // as often as the plugin reads the position

/** Where the vacuum is and has been in this clean. Nothing at all if Wyze gives no map. */
function LiveCleanMap({ now }: { now: number }) {
  const [{ map, at }, setAnswer] = useState<{ map: LiveMap | null; at: number }>({ map: null, at: 0 });
  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    let controller: AbortController | undefined;
    // The next look only LIVE_MS after the last has been answered, and none while the page is hidden.
    const look = async () => {
      window.clearTimeout(timer);
      timer = undefined;
      controller?.abort();
      if (document.hidden) return;
      const mine = new AbortController();
      controller = mine;
      const tooLong = window.setTimeout(() => mine.abort(), 30_000);
      try {
        const response = await fetch(`${import.meta.env.BASE_URL}api/live-map`, { signal: mine.signal, headers: { Accept: 'application/json' } });
        if (response.status === 401) return;
        const answer = response.ok ? ((await response.json()) as LiveMapAnswer) : null;
        if (stopped) return;
        if (answer !== null) setAnswer({ map: answer.map, at: Date.now() });
      } catch {
        // The page says so itself when the plugin can't be reached; the vacuum's place turns old.
      } finally {
        window.clearTimeout(tooLong);
      }
      if (stopped || controller !== mine) return;   // a later look has taken over
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void look(), LIVE_MS);
    };
    void look();
    const onVisibility = () => void look();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stopped = true;
      controller?.abort();
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);
  if (map === null) return null;
  const { box, unit } = mapView(map);
  const age = map.vacuum?.age == null ? null : map.vacuum.age + Math.max(0, now - at);
  const old = placeIsOld(age);
  return (
    <Section title="Map">
      <Box sx={{ borderRadius: 2.5, overflow: 'hidden', bgcolor: MAP_BACKGROUND, color: '#d5dde0' }}>
        <Box component="svg" viewBox={box.join(' ')} role="img" aria-label="Live map of this clean, with the vacuum's place and path"
          sx={{ display: 'block', width: '100%', maxHeight: '70vh', letterSpacing: 0 }}>
          <image href={`data:image/png;base64,${map.picture}`} x={map.left} y={map.top} width={map.width} height={map.height} preserveAspectRatio="none" />
          {map.path.map((line, i) => (
            <polyline key={i} points={line.map((p) => p.join(',')).join(' ')} fill="none" stroke="#f0f0f0" strokeWidth={0.45 * unit} strokeLinejoin="round" strokeLinecap="round" />
          ))}
          {map.dock !== null && <rect x={map.dock[0] - 1.1 * unit} y={map.dock[1] - 1.1 * unit} width={2.2 * unit} height={2.2 * unit} rx={0.5 * unit} fill="#5dd39e" stroke={MAP_BACKGROUND} strokeWidth={0.4 * unit} />}
          {map.rooms.map((room) => (
            <text key={`${room.name} ${room.at.join()}`} x={room.at[0]} y={room.at[1]} textAnchor="middle" dominantBaseline="middle" fontSize={3.4 * unit} fontWeight={600}
              fill="#fff" stroke={MAP_BACKGROUND} strokeWidth={0.9 * unit} strokeLinejoin="round" paintOrder="stroke">{shortName(room.name)}</text>
          ))}
          {map.vacuum !== null && (
            <Box component="g" sx={{ transition: `transform ${LIVE_MS}ms linear`, '@media (prefers-reduced-motion: reduce)': { transition: 'none' } }}
              style={{ transform: `translate(${map.vacuum.at[0]}px, ${map.vacuum.at[1]}px)` }}>
              <circle r={1.7 * unit} fill={old ? '#9aa5aa' : '#ffb74d'} stroke={MAP_BACKGROUND} strokeWidth={0.5 * unit} />
            </Box>
          )}
        </Box>
        <Typography component="p" sx={{ px: 1.75, py: 1, fontSize: '0.875rem' }}>
          {mapNote(map, age)}
        </Typography>
      </Box>
    </Section>
  );
}

function Vacuum({ status, now }: { status: VacuumReady; now: number }) {
  // While it is on a run the rooms matter most; on its dock, the recent cleans and the
  // parts.
  const out = isOut(status.state);
  const records = recordsShown(status);
  const parts = status.parts.length > 0 && <Parts parts={status.parts} />;
  const rooms = <Rooms status={status} />;
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))' }, alignItems: 'start', columnGap: 8, rowGap: 3.5 }}>
      <Box sx={{ display: 'grid', gap: 3.5 }}>
        <Hero status={status} now={now} />
        {(status.problem !== null || status.fault !== null) && (
          <Alert severity={status.problem !== null ? 'error' : 'warning'}>
            {status.problem}
            {status.fault !== null && (
              <Typography variant="body2" component="span" sx={{ display: 'block' }}>
                Wyze fault: {faultText(status.fault)}
              </Typography>
            )}
          </Alert>
        )}
        {status.clean !== null && <CleanFigures clean={status.clean} />}
        {out && <LiveCleanMap now={now} />}
        {records.length > 0 && <RecentCleans records={records} totals={status.totals} now={now} />}
      </Box>
      <Box sx={{ display: 'grid', gap: 3.5 }}>
        {out ? rooms : parts}
        {out ? parts : rooms}
      </Box>
    </Box>
  );
}

function Footer({ version }: { version: string }) {
  const v = splitVersion(version);
  return (
    <Box component="footer" sx={{ mt: 5, fontSize: '0.8125rem', lineHeight: 1.5, color: 'text.secondary' }}>
      Control it from Home, Alexa or the Wyze app.
      {v.build === null ? (
        <div>Version {v.version}</div>
      ) : (
        <details>
          <Box component="summary" sx={{ cursor: 'pointer', width: 'fit-content', py: 0.75 }}>
            Version {v.version}
          </Box>
          matterbridge-wyze-robovac-plus, {v.build}
        </details>
      )}
    </Box>
  );
}

export default function App() {
  const [preference, setPreference] = useState<ThemePreference>(getStoredPreference);
  const [systemDark, setSystemDark] = useState<boolean>(() => window.matchMedia(DARK_QUERY).matches);
  // 'auto': inside Matterbridge's dialog, Matterbridge's own theme (dark unless changed there), else the OS or browser.
  const mode: ThemeMode = preference === 'auto' ? ((embedded ? matterbridgeMode() : undefined) ?? (systemDark ? 'dark' : 'light')) : preference;
  const theme = useMemo(() => createAppTheme(mode, dialogShowsThrough(preference)), [mode, preference]);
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
        const response = await fetch(`${import.meta.env.BASE_URL}api/vacuum`, { redirect: 'manual', signal: controller.signal, headers: { Accept: 'application/json' } });
        if (response.status === 401 || response.type === 'opaqueredirect') {   // or sent to a proxy's login page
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
      <Container maxWidth="md" sx={{ px: 2.5, pb: 3 }}>
        <Header preference={preference} onToggleTheme={toggleTheme} />
        {signedOut && (
          // The button: opened from a phone's home screen, the page may have no other way to reload.
          <Alert severity="info" sx={{ mb: 2 }} action={<Button color="inherit" onClick={() => window.location.reload()} sx={{ minHeight: 44, textTransform: 'none' }}>Reload</Button>}>
            {window.location.pathname.includes('/plugins/') ? 'Sign in to Matterbridge first (open its main page), then reload this page.'
              : 'You are signed out. Reload to sign in again.' /* on the plugin's own port, where a proxy does the login */}
          </Alert>
        )}
        {unreachable && !signedOut && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            Can't reach the plugin right now (Matterbridge may be restarting). This page keeps trying.{status !== null ? ' Showing the last state received.' : ''}
          </Alert>
        )}
        {status === null && !unreachable && !signedOut && <Typography color="text.secondary">Loading…</Typography>}
        {status !== null && !status.ready && <Typography color="text.secondary">The plugin is starting; the vacuum appears here once it is set up. If this doesn't change within a minute, check the Matterbridge log.</Typography>}
        {status !== null && status.ready && <Vacuum status={status} now={now} />}
        {status !== null && <Footer version={status.version} />}
      </Container>
    </ThemeProvider>
  );
}

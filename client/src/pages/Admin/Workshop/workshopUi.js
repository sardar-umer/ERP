import React, { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Box, Chip, Paper, Stack, Tab, TablePagination, Tabs, Typography, alpha, lighten } from '@mui/material';
import workshopApi from './workshopApi';
import { inSquadScope } from './workshopLocks';
import { WorkshopThemeButton } from './workshopThemes';

export const CATEGORIES = [
  { key: 'lite', label: 'Lite vehicles', one: 'Lite vehicle', prefix: 'L' },
  { key: 'bike', label: 'Motorbikes / loaders', one: 'Motorbike / loader', prefix: 'B' },
  { key: 'heavy', label: 'Heavy machinery', one: 'Heavy machine', prefix: 'H' },
  { key: 'squad', label: 'Personal Squad', one: 'Personal Squad vehicle', prefix: 'Q' }
];
export const CAT_LABEL = Object.fromEntries(CATEGORIES.map((c) => [c.key, c.one]));
/** The fleet's categories: Personal Squad is kept apart, in its own section */
export const FLEET_CATEGORIES = CATEGORIES.filter((c) => c.key !== 'squad');
export const STATUSES = ['Working', 'In Workshop', 'Out of Order', 'Not recorded', 'Condemned'];
export const FUELS = ['Petrol', 'Diesel', 'Electric', 'Hybrid', 'Not recorded'];
export const DEPARTMENTS = ['Admin Taj Residencia', 'Security Department', 'Vigilance Taj', 'Taj Villas Project', 'Infra Structure', 'Electric', 'Survey', 'Laboratory', 'M&P', 'Building Control', 'Complaint Cell (TCM)', 'Horticulture (TCM)', 'Procurement', 'Taj Store', 'Taj Marketing Office', 'Head Office (SGC)', 'Taj Machinery Workshop'];
export const DOC_NAMES = ['Token Tax', 'Insurance', 'Registration / Smart Card', 'Route Permit', 'Fitness Certificate'];

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 'YYYY-MM-DD' or a Date → '7 Dec 2026' (Pakistan calendar day). */
export const fd = (v) => {
  if (!v) return '—';
  const key = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : new Date(new Date(v).getTime() + 5 * 3600000).toISOString().slice(0, 10);
  const [y, m, d] = key.split('-');
  return `${+d} ${MON[+m - 1]} ${y}`;
};
/** Date → 'YYYY-MM-DD' for <input type="date"> */
export const inputDate = (v) => (v ? new Date(new Date(v).getTime() + 5 * 3600000).toISOString().slice(0, 10) : '');
export const todayInput = () => inputDate(new Date());
export const nf = (n) => (Number(n) || 0).toLocaleString('en-PK');
export const pkr = (n) => `PKR ${nf(Math.round(Number(n) || 0))}`;

const PILL = {
  ok: { bg: '#dcfce7', fg: '#166534' },
  due: { bg: '#fef3c7', fg: '#92400e' },
  over: { bg: '#fee2e2', fg: '#991b1b' },
  none: { bg: '#f1f5f9', fg: '#475569' },
  info: { bg: '#e0f2fe', fg: '#075985' }
};
/** Inside the Workshop theme: the design's colour for a state (ok green, due amber, over red, info cyan, none grey) */
const WS_STATE = { ok: 'ok', due: 'warn', over: 'bad', info: 'cyan' };
const wsColour = (t, state) => (t.palette.ws ? (WS_STATE[state] ? t.palette.ws[WS_STATE[state]] : t.palette.ws.muted) : null);
/** Dark mode: lighter text on a soft tint of the same colour instead of a pale block. */
const pillFg = (t, c, state) => wsColour(t, state) || (t.palette.mode === 'dark' ? lighten(c.fg, 0.55) : c.fg);
const pillBg = (t, c, state) => {
  const ws = wsColour(t, state);
  if (ws) return state === 'none' ? t.palette.ws.surface2 : alpha(ws, 0.13);
  return t.palette.mode === 'dark' ? alpha(lighten(c.fg, 0.3), 0.2) : c.bg;
};
export function Pill({ state = 'none', children, sx }) {
  const c = PILL[state] || PILL.none;
  return (
    <Chip size="small" label={children} sx={{
      bgcolor: (t) => pillBg(t, c, state), color: (t) => pillFg(t, c, state), fontWeight: state === 'over' ? 700 : 600, height: 22, fontSize: 11.5,
      border: (t) => (t.palette.ws ? `1px solid ${state === 'none' ? t.palette.ws.line : alpha(wsColour(t, state), 0.55)}` : 'none'),
      ...sx
    }}
    />
  );
}
export const stateColour = (t, state) => pillFg(t, PILL[state] || PILL.none, state);
const STATUS_STATE = { Working: 'ok', 'In Workshop': 'due', 'Out of Order': 'over', 'Not recorded': 'none', Condemned: 'over' };
export const StatusPill = ({ status }) => <Pill state={STATUS_STATE[status] || 'none'}>{status || '—'}</Pill>;
export const SEV_STATE = { bad: 'over', warn: 'due', info: 'info' };

export function conditionPill(c) {
  const s = String(c || '').toLowerCase();
  if (!s) return <Typography variant="body2" color="text.secondary">—</Typography>;
  return <Pill state={s.startsWith('good') ? 'ok' : s.startsWith('below') ? 'over' : 'due'}>{c}</Pill>;
}

export function Plate({ children }) {
  return (
    <Box component="span" sx={(t) => {
      const p = t.palette.ws?.plate;
      return p
        ? { fontFamily: t.palette.ws.mono, fontSize: 12.5, px: 0.75, whiteSpace: 'nowrap', color: p.color, bgcolor: p.bg, border: `1px solid ${p.border}`, borderRadius: t.palette.ws.radius ? 0.75 : 0 }
        : { fontFamily: 'monospace', fontWeight: 800, px: 0.75, py: 0.1, border: `1px solid ${t.palette.divider}`, borderRadius: 0.75, bgcolor: 'action.hover', whiteSpace: 'nowrap', fontSize: 13 };
    }}
    >
      {children}
    </Box>
  );
}

/** Row of stat tiles: [[label, value, sub, state], …] */
export function Tiles({ items }) {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, 1fr)', md: `repeat(${Math.min(items.length, 6)}, 1fr)` }, gap: 1.5, mb: 2 }}>
      {items.map(([label, value, sub, state, onClick], i) => {
        const c = PILL[state];
        return (
          <Paper key={i} variant="outlined" onClick={onClick} sx={(t) => {
            const ws = t.palette.ws;
            const tone = c ? pillFg(t, c, state) : null;
            if (!ws) return { p: 1.5, borderLeft: `4px solid ${tone || '#94a3b8'}`, cursor: onClick ? 'pointer' : 'default', '&:hover': onClick ? { bgcolor: 'action.hover' } : {} };
            // The design's tile: mono label, big display figure in the state colour, corner brackets in that colour
            return {
              p: '12px 14px', cursor: onClick ? 'pointer' : 'default', transition: 'border-color .15s', '&:hover': { borderColor: ws.line2 },
              ...(ws.brackets && tone && state !== 'none' ? { '&::before, &::after': { borderColor: tone } } : {})
            };
          }}
          >
            <Typography variant="caption" color="text.secondary" fontWeight={700} sx={{ textTransform: 'uppercase', letterSpacing: '0.06em', fontFamily: (t) => t.palette.ws?.mono, fontSize: (t) => (t.palette.ws ? 10.5 : undefined), fontWeight: (t) => (t.palette.ws ? 400 : 700) }}>{label}</Typography>
            <Typography variant="h5" fontWeight={800} sx={{ color: c ? (t) => pillFg(t, c, state) : 'text.primary', lineHeight: 1.2, fontSize: (t) => (t.palette.ws ? 30 : undefined), mt: (t) => (t.palette.ws ? 0.5 : 0), backgroundImage: c ? 'none' : undefined, WebkitTextFillColor: c ? 'currentColor' : undefined }}>{value}</Typography>
            {sub && <Typography variant="caption" sx={{ color: (t) => (t.palette.ws ? t.palette.ws.text : t.palette.text.secondary), fontFamily: (t) => t.palette.ws?.mono, fontSize: (t) => (t.palette.ws ? 11.5 : undefined), display: 'block', mt: 0.25 }}>{sub}</Typography>}
          </Paper>
        );
      })}
    </Box>
  );
}

/** Sidebar shows one entry per group; the other pages of a group open as tabs at the top of the page. */
export const WORKSHOP_GROUPS = [
  [['Vehicles', '/admin/workshop/vehicles'], ['Service Due', '/admin/workshop/service-due'], ['Mileage Log', '/admin/workshop/mileage']],
  [['Work Orders', '/admin/workshop/work-orders'], ['Daily Report', '/admin/workshop/daily-report']],
  [['Workshop Store', '/admin/workshop/store'], ['Scrap Dump', '/admin/workshop/scrap']],
  [['Fuel', '/admin/workshop/fuel'], ['Generators', '/admin/workshop/generators']],
  [['Staff', '/admin/workshop/staff'], ['Drivers', '/admin/workshop/drivers']],
  [['Tracking', '/admin/workshop/tracking'], ['Live Location', '/admin/workshop/live-location']]
];
let metaPromise = null;
const loadMeta = () => {
  if (!metaPromise) metaPromise = workshopApi.meta().then((r) => r.data).catch(() => { metaPromise = null; return null; });
  return metaPromise;
};

export function WorkshopTabs() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [canSquad, setCanSquad] = useState(false);
  const group = WORKSHOP_GROUPS.find((g) => g.some(([, p]) => p === pathname));
  const needsMeta = Boolean(group?.some(([, , f]) => f === 'squad'));
  useEffect(() => { if (needsMeta) loadMeta().then((m) => setCanSquad(Boolean(m?.canSeeSquad))); }, [needsMeta]);
  if (!group || inSquadScope()) return null; // inside Personal Squad its own bar is the menu
  const tabs = group.filter(([, p, f]) => f !== 'squad' || canSquad || p === pathname);
  return (
    <Tabs value={pathname} onChange={(e, v) => navigate(v)} variant="scrollable" scrollButtons="auto" sx={{ mb: 2, minHeight: 40, borderBottom: 1, borderColor: 'divider', '& .MuiTab-root': { minHeight: 40, textTransform: 'none', fontWeight: 700, fontSize: 14 } }}>
      {tabs.map(([label, p]) => <Tab key={p} value={p} label={label} />)}
    </Tabs>
  );
}

/** Client-side paging for a table: const [pageRows, pager, offset] = usePaged(rows); default 50 rows per page. */
export function usePaged(rows, perPage = 50) {
  const list = rows || [];
  const n = list.length;
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(perPage);
  useEffect(() => { if (page > 0 && page * size >= n) setPage(Math.max(0, Math.ceil(n / size) - 1)); }, [n, page, size]);
  const pageRows = useMemo(() => list.slice(page * size, page * size + size), [list, page, size]);
  const pager = n > 0 ? (
    <TablePagination
      component="div"
      count={n}
      page={Math.min(page, Math.max(0, Math.ceil(n / size) - 1))}
      onPageChange={(e, p) => setPage(p)}
      rowsPerPage={size}
      onRowsPerPageChange={(e) => { setSize(Number(e.target.value)); setPage(0); }}
      rowsPerPageOptions={[25, 50, 100, 250]}
      sx={{ borderTop: '1px solid', borderColor: 'divider', '@media print': { display: 'none' } }}
    />
  ) : null;
  return [pageRows, pager, page * size];
}

export function PageHead({ title, sub, actions }) {
  return (
    <>
    <WorkshopTabs />
    <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} gap={1.5} sx={{ mb: 2 }}>
      <Box>
        <Box component="span" sx={(t) => (t.palette.ws
          ? { display: 'inline-block', fontFamily: t.palette.ws.mono, fontSize: 10, px: 1, py: '1px', bgcolor: alpha(t.palette.ws.accent, 0.12), color: t.palette.ws.accent, border: `1px solid ${t.palette.ws.accent}`, textTransform: 'uppercase', borderRadius: t.palette.ws.radius ? 0.75 : 0 }
          : { fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.08em', color: 'text.secondary' })}
        >
          Transport Department // Workshop
        </Box>
        <Typography variant="h4" sx={{ fontSize: 26, mt: 0.5, lineHeight: 1.15 }}>{title}</Typography>
        {sub && <Typography variant="body2" sx={(t) => (t.palette.ws?.upper ? { color: t.palette.ws.muted, fontFamily: t.palette.ws.mono, fontSize: 12, textTransform: 'uppercase', mt: 0.25 } : { color: 'text.secondary' })}>{sub}</Typography>}
      </Box>
      <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center">{actions}<WorkshopThemeButton /></Stack>
    </Stack>
    </>
  );
}

export function Section({ title, sub, actions, children, sx }) {
  return (
    <Paper variant="outlined" sx={{ mb: 2, ...sx }}>
      {(title || actions) && (
        <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1} flexWrap="wrap" sx={{ px: 2, py: 1.25, borderBottom: '1px solid', borderColor: 'divider' }}>
          <Box>
            <Typography variant="h6" sx={{ fontSize: 17, lineHeight: 1.2 }}>{title}</Typography>
            {sub && <Typography variant="caption" sx={(t) => (t.palette.ws?.upper ? { color: t.palette.ws.muted, fontFamily: t.palette.ws.mono, fontSize: 11, textTransform: 'uppercase' } : { color: 'text.secondary' })}>{sub}</Typography>}
          </Box>
          {actions && <Stack direction="row" gap={1} flexWrap="wrap">{actions}</Stack>}
        </Stack>
      )}
      <Box>{children}</Box>
    </Paper>
  );
}

export const vLabel = (v) => (v ? `${v.plate} — ${v.name}` : '—');

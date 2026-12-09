import React, { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Box, Chip, Paper, Stack, Tab, TablePagination, Tabs, Typography, alpha, lighten } from '@mui/material';
import workshopApi from './workshopApi';

export const CATEGORIES = [
  { key: 'lite', label: 'Lite vehicles', one: 'Lite vehicle', prefix: 'L' },
  { key: 'bike', label: 'Motorbikes / loaders', one: 'Motorbike / loader', prefix: 'B' },
  { key: 'heavy', label: 'Heavy machinery', one: 'Heavy machine', prefix: 'H' },
  { key: 'squad', label: 'Personal Squad', one: 'Personal Squad vehicle', prefix: 'Q' }
];
export const CAT_LABEL = Object.fromEntries(CATEGORIES.map((c) => [c.key, c.one]));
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
/** Dark mode: lighter text on a soft tint of the same colour instead of a pale block. */
const pillFg = (t, c) => (t.palette.mode === 'dark' ? lighten(c.fg, 0.55) : c.fg);
const pillBg = (t, c) => (t.palette.mode === 'dark' ? alpha(lighten(c.fg, 0.3), 0.2) : c.bg);
export function Pill({ state = 'none', children, sx }) {
  const c = PILL[state] || PILL.none;
  return <Chip size="small" label={children} sx={{ bgcolor: (t) => pillBg(t, c), color: (t) => pillFg(t, c), fontWeight: 700, height: 22, ...sx }} />;
}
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
    <Box component="span" sx={{ fontFamily: 'monospace', fontWeight: 800, px: 0.75, py: 0.1, border: (t) => `1px solid ${t.palette.divider}`, borderRadius: 0.75, bgcolor: 'action.hover', whiteSpace: 'nowrap', fontSize: 13 }}>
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
          <Paper key={i} variant="outlined" onClick={onClick} sx={{ p: 1.5, borderLeft: (t) => `4px solid ${c ? pillFg(t, c) : '#94a3b8'}`, cursor: onClick ? 'pointer' : 'default', '&:hover': onClick ? { bgcolor: 'action.hover' } : {} }}>
            <Typography variant="caption" color="text.secondary" fontWeight={700} sx={{ textTransform: 'uppercase', letterSpacing: 0.4 }}>{label}</Typography>
            <Typography variant="h5" fontWeight={800} sx={{ color: c ? (t) => pillFg(t, c) : 'text.primary', lineHeight: 1.3 }}>{value}</Typography>
            {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
          </Paper>
        );
      })}
    </Box>
  );
}

/** Sidebar shows one entry per group; the other pages of a group open as tabs at the top of the page. */
export const WORKSHOP_GROUPS = [
  [['Vehicles', '/admin/workshop/vehicles'], ['Personal Squad', '/admin/workshop/personal-squad', 'squad'], ['Service Due', '/admin/workshop/service-due'], ['Mileage Log', '/admin/workshop/mileage']],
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
  if (!group) return null;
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
        <Typography variant="overline" color="text.secondary" sx={{ lineHeight: 1 }}>Workshop</Typography>
        <Typography variant="h5" fontWeight={800}>{title}</Typography>
        {sub && <Typography variant="body2" color="text.secondary">{sub}</Typography>}
      </Box>
      {actions && <Stack direction="row" gap={1} flexWrap="wrap">{actions}</Stack>}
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
            <Typography fontWeight={800}>{title}</Typography>
            {sub && <Typography variant="caption" color="text.secondary">{sub}</Typography>}
          </Box>
          {actions && <Stack direction="row" gap={1} flexWrap="wrap">{actions}</Stack>}
        </Stack>
      )}
      <Box>{children}</Box>
    </Paper>
  );
}

export const vLabel = (v) => (v ? `${v.plate} — ${v.name}` : '—');

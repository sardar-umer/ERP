import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { inSquadScope, scopedPath } from './workshopLocks';
import {
  Alert, Badge, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, List, ListItemButton, ListItemText, MenuItem, Paper, Stack, Tab, Table,
  TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Tooltip as MuiTooltip, Typography, useTheme
} from '@mui/material';
import {
  Add as AddIcon, Build as BuildIcon, DirectionsCar as CarIcon, ErrorOutline as ErrorIcon, Inventory2 as StoreIcon, LocalGasStation as FuelIcon,
  Groups as PeopleIcon, GpsFixed as GpsIcon, Power as PowerIcon, Recycling as ScrapIcon, Refresh as RefreshIcon, Schedule as ScheduleIcon, WarningAmber as WarnIcon
} from '@mui/icons-material';
import { readableAccent } from '../../../theme/readable';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import workshopApi, { errMsg } from './workshopApi';
import { brackets } from './workshopThemes';
import { CATEGORIES, PageHead, Pill, Plate, SEV_STATE, Section, Tiles, fd, nf, usePaged } from './workshopUi';
import { NewWorkOrderDialog, STAGES, STAGE_LABEL, StagePill, WoStepper } from './workOrderUi';

const STATUS_COLS = ['Working', 'In Workshop', 'Out of Order', 'Not recorded'];
/** Colours come from the Workshop theme (theme.palette.ws: accent, ok, warn, bad, cyan, muted), with plain fallbacks */
const FALLBACK = { accent: '#2563eb', cyan: '#0ea5e9', ok: '#16a34a', warn: '#d97706', bad: '#dc2626', muted: '#94a3b8', violet: '#7c3aed' };
const wsc = (theme, k) => theme.palette.ws?.[k === 'violet' ? 'cyan' : k] || FALLBACK[k];
const STATUS_KEY = { Working: 'ok', 'In Workshop': 'warn', 'Out of Order': 'bad', 'Not recorded': 'muted' };
const statusColour = (theme, s) => wsc(theme, STATUS_KEY[s]);

export default function WorkshopDashboard() {
  const theme = useTheme();
  const navigateTo = useNavigate();
  const navigate = (to, o) => navigateTo(scopedPath(to), o); // links stay inside Personal Squad when opened from there
  const [params] = useSearchParams();
  const squadView = inSquadScope();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState(['overview', 'warnings', 'ops'].includes(params.get('tab')) ? params.get('tab') : 'overview');
  const [group, setGroup] = useState('all');
  const [range, setRange] = useState('60');
  const [newWo, setNewWo] = useState(false);
  const [job, setJob] = useState(null); // work order whose process is open

  const load = useCallback(() => {
    setError('');
    workshopApi.dashboard().then((r) => setData(r.data)).catch((e) => setError(errMsg(e, 'Could not load the dashboard')));
  }, []);
  useEffect(() => { load(); }, [load]);

  const alerts = useMemo(() => data?.alerts || [], [data]);
  const groups = useMemo(() => [...new Set(alerts.map((a) => a.group))], [alerts]);
  const shown = alerts.filter((a) => group === 'all' || a.group === group);
  const expiries = (data?.expiries || []).filter((x) => range === 'all' || x.left <= Number(range));
  const [pageShown, shownPager] = usePaged(shown);
  const [pageExpiries, expiriesPager] = usePaged(expiries);
  const [pageOps, opsPager] = usePaged(data?.operations);
  const cats = CATEGORIES.filter((c) => data?.totals?.[c.key] !== undefined && (squadView ? c.key === 'squad' : c.key !== 'squad'));

  if (error) return <Box sx={{ p: 3 }}><Alert severity="error">{error}</Alert></Box>;
  if (!data) return <Box sx={{ p: 3 }}><LinearProgress /></Box>;

  const t = data.totals;
  const st = data.status;
  const crit = alerts.filter((a) => a.sev === 'bad').length;
  const dueSoon = alerts.filter((a) => a.sev === 'warn').length;
  const chart = data.distance.map((d) => ({ day: fd(d.date).replace(/ \d{4}$/, ''), KM: d.km, HRS: d.hrs }));
  const stageCount = (k) => (data.operations || []).filter((o) => o.stage === k).length;
  const kinds = (kind) => alerts.filter((x) => x.kind === kind);
  const fuelW = kinds('fuel'); const genW = kinds('generator'); const trkW = kinds('tracker');
  const areas = [
    { label: 'Workshop Store', icon: <StoreIcon />, value: data.store?.low ?? 0, sub: `to reorder · ${data.store?.items ?? 0} items`, warn: data.store?.low > 0, to: '/admin/workshop/store' },
    { label: 'Fuel', icon: <FuelIcon />, value: fuelW.length, sub: `warning(s) · ${data.fuel?.tanks ?? 0} tank(s)`, warn: fuelW.length > 0, to: '/admin/workshop/fuel' },
    { label: 'Generators', icon: <PowerIcon />, value: data.fuel?.generators ?? 0, sub: genW.length ? `${genW.length} warning(s)` : 'service up to date', warn: genW.length > 0, to: '/admin/workshop/generators' },
    { label: 'Scrap yard', icon: <ScrapIcon />, value: data.scrap?.lots ?? 0, sub: `lots · est. PKR ${nf(data.scrap?.value || 0)}`, to: '/admin/workshop/scrap' },
    { label: 'Tracking', icon: <GpsIcon />, value: trkW.length, sub: 'tracker warning(s)', warn: trkW.length > 0, bad: trkW.some((x) => x.sev === 'bad'), to: '/admin/workshop/tracking?tab=events' },
    { label: 'Staff & drivers', icon: <PeopleIcon />, value: (t.staff || 0) + (t.drivers || 0), sub: `${t.staff} staff · ${t.drivers} drivers`, to: '/admin/workshop/staff' }
  ];

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <PageHead
        title="Workshop Dashboard"
        sub="Transport Department · fleet, service due dates, documents and licences"
        actions={<>
          <Button startIcon={<RefreshIcon />} onClick={load}>Refresh</Button>
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setNewWo(true)}>New work order</Button>
        </>}
      />

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1fr) 250px' }, gap: 2.25, alignItems: 'start' }}>
      <Box sx={{ minWidth: 0 }}>
      <Tabs value={tab} onChange={(e, v) => setTab(v)} sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
        <Tab value="overview" label="Overview" />
        <Tab value="warnings" sx={alerts.length ? BLINK : undefined} label={<Badge color="error" badgeContent={alerts.length} max={999} sx={{ pr: 1.5 }}><Stack direction="row" alignItems="center" gap={0.5}><WarnIcon fontSize="small" /> Warnings</Stack></Badge>} />
        <Tab value="ops" label={<Badge color="primary" badgeContent={data.operations?.length || 0} max={999} sx={{ pr: 1.5 }}><Stack direction="row" alignItems="center" gap={0.5}><BuildIcon fontSize="small" /> Current Operations</Stack></Badge>} />
      </Tabs>

      {tab === 'overview' && (
        <>
          {/* Headline figures */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))', lg: '1.5fr 1fr 1fr 1fr' }, gap: 2, mb: 2 }}>
            <Card onClick={() => navigate('/admin/workshop/vehicles')} icon={<CarIcon />} tone="accent" label="Total fleet" value={t.vehicles}
              sub={`${t.lite} lite · ${t.bike} bikes · ${t.heavy} heavy${t.squad ? ` · ${t.squad} squad` : ''}`}>
              <StatusBar status={st} />
            </Card>
            <Card onClick={() => setTab('ops')} icon={<BuildIcon />} tone="cyan" label="Open work orders" value={data.workOrders?.open ?? 0}
              sub={`${stageCount('approval')} at cash approval · ${stageCount('repair')} under repair`} />
            <Card onClick={() => setTab('warnings')} icon={<ErrorIcon />} tone={crit ? 'bad' : 'ok'} label="Overdue / expired" value={crit}
              sub="service, documents, licences" />
            <Card onClick={() => setTab('warnings')} icon={<ScheduleIcon />} tone={dueSoon ? 'warn' : 'ok'} label="Due soon" value={dueSoon}
              sub="needs action this month" />
          </Box>

          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1.5fr) minmax(0, 1fr)' }, gap: 2, mb: 2 }}>
            <Section title="Fleet condition" sub="click a row to open that list" sx={{ mb: 0 }}>
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>Category</TableCell>{STATUS_COLS.map((s) => <TableCell key={s} align="right">{s}</TableCell>)}<TableCell align="right">Total</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {cats.map((c) => {
                      const row = data.statusByCategory[c.key] || {};
                      return (
                        <TableRow key={c.key} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(c.key === 'squad' ? '/admin/workshop/personal-squad' : `/admin/workshop/vehicles?category=${c.key}`)}>
                          <TableCell sx={{ color: 'text.primary' }}>{c.label}</TableCell>
                          {STATUS_COLS.map((s) => (
                            <TableCell key={s} align="right">
                              {row[s] ? <Box component="span" sx={{ color: statusColour(theme, s), fontWeight: 700 }}>{row[s]}</Box> : <Box component="span" sx={{ color: 'text.secondary', opacity: 0.6 }}>0</Box>}
                            </TableCell>
                          ))}
                          <TableCell align="right" sx={{ color: 'text.primary', fontWeight: 700 }}>{t[c.key]}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </Box>
            </Section>

            <Section title="Work order pipeline" sub="open jobs by stage" sx={{ mb: 0 }} actions={<Button size="small" onClick={() => navigate('/admin/workshop/work-orders')}>All work orders</Button>}>
              <Box sx={{ px: 2, py: 1.5 }}>
                {[...STAGES.slice(0, 5), ['rejected', 'Rejected']].map(([k, l]) => {
                  const n = k === 'rejected' ? (data.workOrders?.rejected ?? 0) : stageCount(k);
                  const max = Math.max(1, ...STAGES.slice(0, 5).map(([x]) => stageCount(x)), data.workOrders?.rejected ?? 0);
                  return (
                    <Box key={k} onClick={() => navigate(`/admin/workshop/work-orders?stage=${k}`)} sx={{ display: 'grid', gridTemplateColumns: '130px minmax(0, 1fr) 32px', alignItems: 'center', gap: 1.5, py: 0.6, cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }}>
                      <Typography variant="body2" color="text.secondary" noWrap sx={{ fontFamily: (x) => x.palette.ws?.mono, textTransform: (x) => (x.palette.ws?.upper ? 'uppercase' : 'none'), fontSize: 12 }}>{l}</Typography>
                      <Box sx={{ height: 8, bgcolor: (x) => x.palette.ws?.bg || 'grey.100', border: 1, borderColor: 'divider', borderRadius: (x) => (x.palette.ws?.radius ? 1 : 0), overflow: 'hidden' }}>
                        <Box sx={{ height: '100%', width: `${(n / max) * 100}%`, bgcolor: wsc(theme, k === 'rejected' ? 'bad' : 'accent'), boxShadow: theme.palette.ws?.glow ? `0 0 8px ${wsc(theme, k === 'rejected' ? 'bad' : 'accent')}88` : 'none', transition: 'width .4s' }} />
                      </Box>
                      <Typography variant="body2" fontWeight={800} textAlign="right" sx={{ fontFamily: (x) => x.palette.ws?.mono, color: 'text.primary' }}>{n}</Typography>
                    </Box>
                  );
                })}
              </Box>
            </Section>
          </Box>

          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1.5fr) minmax(0, 1fr)' }, gap: 2, mb: 2 }}>
            <Section title="Needs attention" sub={`${alerts.length} warning(s) · most urgent first`} sx={{ mb: 0 }} actions={<Button size="small" onClick={() => setTab('warnings')}>See all</Button>}>
              <AlertList items={alerts.slice(0, 6)} onOpen={(a) => navigate(a.link)} />
            </Section>
            <Section title="Daily distance — last 7 days" sub="from the mileage log" sx={{ mb: 0 }}>
              <Box sx={{ height: 250, p: 1.5 }}>
                <ResponsiveContainer>
                  <BarChart data={chart} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={theme.palette.divider} />
                    <XAxis dataKey="day" fontSize={12} tickLine={false} axisLine={false} tick={{ fill: theme.palette.text.secondary, fontFamily: theme.palette.ws?.mono }} />
                    <YAxis fontSize={12} tickLine={false} axisLine={false} tick={{ fill: theme.palette.text.secondary, fontFamily: theme.palette.ws?.mono }} />
                    <Tooltip cursor={{ fill: theme.palette.action.hover }} contentStyle={{ background: theme.palette.background.paper, borderColor: theme.palette.divider, color: theme.palette.text.primary }} />
                    <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="KM" name="Kilometres" fill={wsc(theme, 'accent')} radius={theme.palette.ws?.radius ? [4, 4, 0, 0] : 0} maxBarSize={28} />
                    <Bar dataKey="HRS" name="Engine hours" fill={wsc(theme, 'warn')} radius={theme.palette.ws?.radius ? [4, 4, 0, 0] : 0} maxBarSize={28} />
                  </BarChart>
                </ResponsiveContainer>
              </Box>
            </Section>
          </Box>

        </>
      )}

      {tab === 'ops' && (
        <>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(3, 1fr)', md: 'repeat(5, 1fr)' }, gap: 1, mb: 2 }}>
            {STAGES.slice(0, 5).map(([k, l]) => (
              <Box key={k} onClick={() => navigate(`/admin/workshop/work-orders?stage=${k}`)} sx={(x) => ({
                p: '10px 12px', border: '1px solid', borderColor: 'divider', borderRadius: x.palette.ws?.radius ? 1 : 0, cursor: 'pointer', bgcolor: 'grey.50', transition: 'border-color .15s',
                '&:hover': { borderColor: x.palette.ws?.line2 || 'text.secondary' },
                ...(x.palette.ws?.brackets ? brackets(x.palette.ws.line2, 7) : {}),
                ...(x.palette.ws?.brackets ? { '&:hover::before, &:hover::after': { borderColor: x.palette.ws.accent } } : {})
              })}
              >
                <Typography variant="caption" color="text.secondary" sx={{ fontFamily: (x) => x.palette.ws?.mono, fontSize: 10.5, textTransform: 'uppercase' }}>{l}</Typography>
                <Typography variant="h6" sx={{ fontSize: 26, lineHeight: 1.15 }}>{(data.operations || []).filter((o) => o.stage === k).length}</Typography>
              </Box>
            ))}
          </Box>
          <Section title="Current operations" sub="one box per open work order, oldest first · click a box to see the job's progress" actions={<Button size="small" onClick={() => navigate('/admin/workshop/work-orders')}>All work orders</Button>}>
            {(data.operations || []).length ? (
              <>
                <Box sx={{ p: 2, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: 1.75 }}>
                  {pageOps.map((o) => <OpCard key={o._id} o={o} onClick={() => setJob(o)} />)}
                </Box>
                {opsPager}
              </>
            ) : <Typography color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>No open work orders. Raise one with “New work order”.</Typography>}
          </Section>
        </>
      )}

      {job && <JobProcessDialog op={job} onClose={() => setJob(null)} onOpen={() => navigate(`/admin/workshop/work-orders/${job._id}`)} />}
      <NewWorkOrderDialog open={newWo} onClose={() => setNewWo(false)} onSaved={(r) => { setNewWo(false); navigate(`/admin/workshop/work-orders/${r.data._id}`); }} />

      {tab === 'warnings' && (
        <>
          <Tiles items={[
            ['All warnings', alerts.length, 'alerts and expiries'],
            ['Critical', crit, 'overdue / expired', crit ? 'over' : 'ok'],
            ['Due soon', dueSoon, 'action needed', dueSoon ? 'due' : 'ok'],
            ['For information', alerts.filter((a) => a.sev === 'info').length, 'no movement etc.', 'info'],
            ['Expired documents', (data.expiries || []).filter((x) => x.left < 0).length, 'documents, licences, CNIC', (data.expiries || []).some((x) => x.left < 0) ? 'over' : 'ok']
          ]} />
          <Stack direction="row" gap={1} flexWrap="wrap" sx={{ mb: 1.5 }}>
            {[['all', `All (${alerts.length})`], ...groups.map((g) => [g, `${g} (${alerts.filter((a) => a.group === g).length})`])].map(([k, l]) => (
              <Chip key={k} label={l} color={group === k ? 'primary' : 'default'} variant={group === k ? 'filled' : 'outlined'} onClick={() => setGroup(k)} />
            ))}
          </Stack>
          <Section title="Alerts & notifications" sub={`${shown.length} item(s) · click a line to open it`}>
            <AlertList items={pageShown} onOpen={(a) => navigate(a.link)} />
            {shownPager}
          </Section>
          <Section
            title="All expiry dates"
            sub="vehicle documents · licences · CNIC · time-based service"
            actions={(
              <TextField select size="small" value={range} onChange={(e) => setRange(e.target.value)} sx={{ minWidth: 170 }}>
                {[['30', 'Next 30 days'], ['60', 'Next 60 days'], ['90', 'Next 90 days'], ['all', 'All dates']].map(([v, l]) => <MenuItem key={v} value={v}>{l}</MenuItem>)}
              </TextField>
            )}
          >
            <Table size="small">
              <TableHead><TableRow><TableCell>Expiry date</TableCell><TableCell>Status</TableCell><TableCell>Type</TableCell><TableCell>Item</TableCell><TableCell>Belongs to</TableCell></TableRow></TableHead>
              <TableBody>
                {pageExpiries.map((x, i) => (
                  <TableRow key={i} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(x.link)}>
                    <TableCell>{fd(x.date)}</TableCell>
                    <TableCell><Pill state={x.left < 0 ? 'over' : x.left <= 30 ? 'due' : 'ok'}>{x.left < 0 ? `Expired ${-x.left} days ago` : `${nf(x.left)} days left`}</Pill></TableCell>
                    <TableCell>{x.kind}</TableCell><TableCell>{x.what}</TableCell><TableCell>{x.who}</TableCell>
                  </TableRow>
                ))}
                {!expiries.length && <TableRow><TableCell colSpan={5}><Typography color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>No expiry dates in this range. Enter document and licence expiry dates on each vehicle, driver and staff member.</Typography></TableCell></TableRow>}
              </TableBody>
            </Table>
            {expiriesPager}
          </Section>
        </>
      )}
      </Box>
      <QuickPanel
        squad={squadView}
        items={[
          { label: 'Warnings', n: alerts.length, hot: alerts.length > 0, blink: alerts.length > 0, onClick: () => setTab('warnings') },
          { label: 'Current operations', n: data.operations?.length || 0, onClick: () => setTab('ops') },
          { label: 'Vehicles', n: t.vehicles, to: squadView ? '/admin/workshop/personal-squad' : '/admin/workshop/vehicles' },
          { label: 'Work orders', n: data.workOrders?.open ?? 0, to: '/admin/workshop/work-orders' },
          ...areas.map((x) => ({ label: x.label, n: x.value, hot: x.warn || x.bad, to: x.to, title: x.sub }))
        ]}
        onGo={(to) => navigate(to)}
      />
      </Box>
    </Box>
  );
}

function AlertList({ items, onOpen }) {
  if (!items.length) return <Typography color="text.secondary" sx={{ p: 2, textAlign: 'center' }}>Nothing needs attention.</Typography>;
  return (
    <List dense disablePadding>
      {items.map((a, i) => (
        <ListItemButton key={i} divider onClick={() => onOpen(a)}>
          <Box sx={(x) => ({ width: 3, height: 30, mr: 1.5, flexShrink: 0, borderRadius: x.palette.ws?.radius ? 1 : 0, bgcolor: wsc(x, a.sev === 'bad' ? 'bad' : a.sev === 'warn' ? 'warn' : 'cyan') })} />
          <ListItemText
            primary={<Typography fontWeight={500} variant="body2" sx={{ color: 'text.primary', fontSize: 13 }}>{a.title}</Typography>}
            secondary={a.detail}
            secondaryTypographyProps={{ sx: { fontFamily: (x) => x.palette.ws?.mono, fontSize: 11.5 } }}
          />
          <Pill state={SEV_STATE[a.sev]}>{a.group}</Pill>
        </ListItemButton>
      ))}
    </List>
  );
}

/** The design's tile: mono label, large display figure in the tile's colour, HUD brackets in that colour */
function Card({ icon, tone: key, label, value, sub, onClick, children }) {
  const theme = useTheme();
  const ws = theme.palette.ws;
  const tone = ws ? wsc(theme, key) : readableAccent(theme, FALLBACK[key] || key, 0.35);
  const ink = ws && key === 'accent' ? ws.ink : tone; // the fleet total reads in plain ink, as in the design
  return (
    <Paper variant="outlined" onClick={onClick} sx={{
      p: '12px 14px', cursor: onClick ? 'pointer' : 'default', transition: 'border-color .15s', '&:hover': onClick ? { borderColor: ws?.line2 || tone } : {},
      ...(ws?.brackets && key !== 'accent' ? { '&::before, &::after': { borderColor: tone } } : {})
    }}
    >
      <Stack direction="row" alignItems="flex-start" justifyContent="space-between" gap={1}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: '0.06em', fontFamily: ws?.mono, fontSize: 10.5 }}>{label}</Typography>
          <Typography sx={{ fontFamily: ws?.display, fontSize: 30, fontWeight: 700, lineHeight: 1.1, mt: 0.5, letterSpacing: '0.03em', color: ink }}>{value}</Typography>
        </Box>
        <Box sx={{ width: 38, height: 38, borderRadius: ws?.radius ? '50%' : 0, border: ws?.radius ? 0 : `1px solid ${tone}55`, display: 'grid', placeItems: 'center', bgcolor: `${tone}14`, color: tone, flexShrink: 0 }}>{icon}</Box>
      </Stack>
      {sub && <Typography variant="body2" sx={{ mt: 0.25, color: ws?.text || 'text.secondary', fontFamily: ws?.mono, fontSize: 11.5 }}>{sub}</Typography>}
      {children}
    </Paper>
  );
}

function StatusBar({ status }) {
  const total = STATUS_COLS.reduce((n, k) => n + (status[k] || 0), 0) || 1;
  return (
    <Box sx={{ mt: 1.5 }}>
      <Box sx={{ display: 'flex', height: 8, borderRadius: (x) => (x.palette.ws?.radius ? 1 : 0), overflow: 'hidden', bgcolor: (x) => x.palette.ws?.bg || 'grey.100', border: 1, borderColor: 'divider' }}>
        {STATUS_COLS.map((k) => (status[k] ? (
          <MuiTooltip key={k} title={`${k}: ${status[k]}`}><Box sx={{ width: `${(status[k] / total) * 100}%`, bgcolor: (x) => statusColour(x, k) }} /></MuiTooltip>
        ) : null))}
      </Box>
      <Stack direction="row" gap={1.5} flexWrap="wrap" sx={{ mt: 1 }}>
        {STATUS_COLS.map((k) => (
          <Stack key={k} direction="row" alignItems="center" gap={0.5}>
            <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: (x) => statusColour(x, k) }} />
            <Typography variant="caption" color="text.secondary" sx={{ fontFamily: (x) => x.palette.ws?.mono, textTransform: (x) => (x.palette.ws?.upper ? 'uppercase' : 'none') }}>{k} <Box component="b" sx={{ color: 'text.primary' }}>{status[k] || 0}</Box></Typography>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}

/** Direct access panel on the right of the dashboard, as in the design: numbered links with counts; Warnings blinks */
function QuickPanel({ items, onGo, squad }) {
  const theme = useTheme();
  const ws = theme.palette.ws;
  const q = ws?.q || { bg: '#18263a', ink: '#c9d3df', head: '#ffffff' };
  const upper = ws?.upper;
  return (
    <Box component="aside" sx={{ bgcolor: q.bg, color: q.ink, border: 1, borderColor: 'divider', borderRadius: ws?.radius ? '6px' : 0, p: '16px 12px', display: 'flex', flexDirection: 'column', gap: 1.5, position: { lg: 'sticky' }, top: { lg: 16 } }}>
      <Box sx={{ px: 1, pt: 0.5, pb: 1.5, borderBottom: '1px solid rgba(255,255,255,.08)' }}>
        <Typography sx={{ fontFamily: ws?.display, fontWeight: 700, fontSize: 20, color: q.head, letterSpacing: '.05em', textTransform: 'uppercase', lineHeight: 1.1 }}>{squad ? 'Personal Squad' : 'Taj Residencia'}</Typography>
        <Typography sx={{ fontSize: 12, opacity: 0.75 }}>Direct access</Typography>
      </Box>
      <Box component="nav" sx={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
        {items.map((it, i) => (
          <Box
            key={it.label}
            component="button"
            type="button"
            title={it.title}
            onClick={() => (it.onClick ? it.onClick() : onGo(it.to))}
            sx={{
              display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, p: '9px 10px', border: '1px solid transparent', background: 'transparent', color: q.ink,
              fontFamily: ws?.display, fontWeight: 700, fontSize: 14.5, textAlign: 'left', cursor: 'pointer', textTransform: upper ? 'uppercase' : 'none', letterSpacing: upper ? '.05em' : 0,
              borderRadius: ws?.radius ? '4px' : 0,
              '&:hover': { background: 'rgba(255,255,255,.06)', color: '#fff' },
              ...(it.blink ? BLINK_ITEM : {})
            }}
          >
            <span>
              <Box component="span" sx={{ fontFamily: ws?.mono, fontSize: 11, fontWeight: 400, opacity: 0.55, mr: 1.1 }}>{String(i + 1).padStart(2, '0')}</Box>
              {it.label}
            </span>
            <Box component="span" sx={{ fontFamily: ws?.body, fontSize: 11, fontWeight: 600, px: '7px', py: '1px', borderRadius: '10px', bgcolor: it.hot ? '#c0392b' : 'rgba(255,255,255,.1)', color: it.hot ? '#fff' : 'inherit' }}>{nf(it.n || 0)}</Box>
          </Box>
        ))}
      </Box>
    </Box>
  );
}

/** The design's warning pulse: dark red to bright red and back, slowly (2.8 s) */
const WARN_BLINK_FRAMES = {
  '@keyframes wsWarnBlink': {
    '0%, 100%': { color: '#8b0d0d', backgroundColor: 'rgba(122,13,13,.10)', borderColor: '#5a0a0a' },
    '50%': { color: '#ff3b3b', backgroundColor: 'rgba(170,16,16,.30)', borderColor: '#b31414' }
  }
};
const BLINK_ITEM = { ...WARN_BLINK_FRAMES, animation: 'wsWarnBlink 2.8s ease-in-out infinite' };

/** Warnings tab while there are warnings: the design's slow dark-red pulse, with a red underline */
const BLINK = {
  ...WARN_BLINK_FRAMES,
  fontWeight: 800,
  border: '1px solid',
  animation: 'wsWarnBlink 2.8s ease-in-out infinite',
  '&.Mui-selected': { boxShadow: 'inset 0 -2px 0 #b31414' }
};

const STAGE_KEY = { requested: 'cyan', inspection: 'warn', approval: 'warn', approved: 'cyan', repair: 'accent', completed: 'ok', rejected: 'bad' };
const stageStep = (stage) => Math.max(0, STAGES.findIndex(([k]) => k === stage));

/** One open work order as a box: vehicle, job, mechanic and a progress bar over the six stages */
function OpCard({ o, onClick }) {
  const theme = useTheme();
  const ws = theme.palette.ws;
  const step = stageStep(o.stage);
  const tone = wsc(theme, STAGE_KEY[o.stage] || 'muted');
  const late = o.ageDays > 7;
  const high = o.priority === 'High';
  return (
    <Paper variant="outlined" onClick={onClick} sx={{
      p: 1.75, cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 1, transition: 'border-color .15s',
      borderLeft: high ? `3px solid ${wsc(theme, 'bad')}` : undefined,
      '&:hover': { borderColor: wsc(theme, 'accent') }
    }}
    >
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1}>
        <Box sx={{ minWidth: 0 }}>
          <Typography sx={{ fontFamily: ws?.display, fontWeight: 700, fontSize: 18, color: 'text.primary', letterSpacing: '.05em', lineHeight: 1.2 }}>{o.woNumber}</Typography>
          <Stack direction="row" alignItems="center" gap={0.75} sx={{ mt: 0.5 }} flexWrap="wrap">
            <Plate>{o.vehicle?.plate}</Plate>
            <Typography variant="body2" fontWeight={600} noWrap sx={{ color: 'text.primary' }}>{o.vehicle?.name}</Typography>
          </Stack>
        </Box>
        <Stack alignItems="flex-end" gap={0.5}>
          {high && <Pill state="over">High</Pill>}
          <Typography variant="caption" fontWeight={700} sx={{ fontFamily: ws?.mono, color: late ? wsc(theme, 'bad') : 'text.secondary' }}>{o.ageDays} day{o.ageDays === 1 ? '' : 's'}</Typography>
        </Stack>
      </Stack>
      <Typography variant="body2" sx={{ fontSize: 12.5, color: ws?.text, minHeight: 38, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{o.complaint || '—'}</Typography>
      {/* six stages as segments: done green, current cyan */}
      <Box sx={{ display: 'grid', gridTemplateColumns: `repeat(${STAGES.length}, 1fr)`, gap: '3px' }}>
        {STAGES.map(([k], i) => (
          <MuiTooltip key={k} title={STAGE_LABEL[k] || k}>
            <Box component="i" sx={{ height: 6, borderRadius: ws?.radius ? '2px' : 0, bgcolor: i < step ? wsc(theme, 'ok') : i === step ? wsc(theme, o.stage === 'completed' ? 'ok' : 'cyan') : (ws?.line2 || 'divider') }} />
          </MuiTooltip>
        ))}
      </Box>
      <Stack direction="row" justifyContent="space-between" gap={1} sx={{ fontFamily: ws?.mono, fontSize: 11.5, color: 'text.secondary' }}>
        <Box component="span" sx={{ color: tone, fontWeight: 700, textTransform: ws?.upper ? 'uppercase' : 'none' }}>{STAGE_LABEL[o.stage] || o.stage} · {step + 1}/{STAGES.length}</Box>
        <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.mechanic?.name || o.department || '—'}</Box>
      </Stack>
      {o.caNumber && o.stage === 'approval' && <Typography variant="caption" color="text.secondary" display="block" noWrap sx={{ fontFamily: ws?.mono }}>{o.caNumber} · {o.caStage}</Typography>}
    </Paper>
  );
}

/** The job's process, as the requester follows it: the six steps and every step taken so far */
function JobProcessDialog({ op, onClose, onOpen }) {
  const [w, setW] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    workshopApi.workOrder(op._id).then((r) => setW(r.data)).catch((e) => setError(errMsg(e, 'Could not load the job')));
  }, [op._id]);
  const history = [...(w?.history || [])].reverse();
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ pb: 0.5 }}>
        <Stack direction="row" alignItems="center" gap={1} flexWrap="wrap">
          <span>{op.woNumber}</span><Plate>{op.vehicle?.plate}</Plate>
          <Typography component="span" fontWeight={700}>{op.vehicle?.name}</Typography>
          <StagePill stage={w?.stage || op.stage} />
        </Stack>
        <Typography variant="body2" color="text.secondary">{op.department}{w?.requestedBy ? ` · requested by ${w.requestedBy}` : ''} · open {op.ageDays} day(s)</Typography>
      </DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error">{error}</Alert>}
        {!w && !error && <LinearProgress />}
        {w && (
          <>
            <WoStepper stage={w.stage} />
            <Paper variant="outlined" sx={{ p: 1.5, mb: 2 }}>
              <Typography variant="caption" color="text.secondary" fontWeight={700}>COMPLAINT</Typography>
              <Typography variant="body2">{w.complaint || '—'}</Typography>
              {w.mechanic?.name && <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>Mechanic: {w.mechanic.name}</Typography>}
              {w.cashApproval?.caNumber && <Typography variant="caption" color="text.secondary" display="block">Cash approval {w.cashApproval.caNumber}{op.caStage ? ` · ${op.caStage}` : ''}</Typography>}
            </Paper>
            <Typography fontWeight={800} sx={{ mb: 1 }}>Progress so far</Typography>
            <Box sx={{ position: 'relative', pl: 3 }}>
              <Box sx={{ position: 'absolute', left: 9, top: 6, bottom: 6, width: 2, bgcolor: 'divider' }} />
              {history.map((h, i) => (
                <Box key={i} sx={{ position: 'relative', mb: 1.5 }}>
                  <Box sx={{ position: 'absolute', left: -21, top: 4, width: 12, height: 12, borderRadius: '50%', bgcolor: i === 0 ? 'primary.main' : 'background.paper', border: 2, borderColor: i === 0 ? 'primary.main' : 'divider' }} />
                  <Typography variant="body2" fontWeight={i === 0 ? 800 : 600}>{STAGE_LABEL[h.stage] || h.stage || 'Update'}{h.note ? ` — ${h.note}` : ''}</Typography>
                  <Typography variant="caption" color="text.secondary">{fd(h.date)}{h.by ? ` · ${h.by}` : ''}</Typography>
                </Box>
              ))}
              {!history.length && <Typography variant="body2" color="text.secondary">No steps recorded yet.</Typography>}
            </Box>
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" onClick={onOpen}>Open work order</Button>
      </DialogActions>
    </Dialog>
  );
}

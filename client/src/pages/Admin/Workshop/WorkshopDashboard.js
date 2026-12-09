import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Badge, Box, Button, Chip, LinearProgress, List, ListItemButton, ListItemText, MenuItem, Paper, Stack, Tab, Table,
  TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Tooltip as MuiTooltip, Typography, useTheme
} from '@mui/material';
import {
  Add as AddIcon, Build as BuildIcon, DirectionsCar as CarIcon, ErrorOutline as ErrorIcon, Inventory2 as StoreIcon, LocalGasStation as FuelIcon,
  Groups as PeopleIcon, GpsFixed as GpsIcon, Power as PowerIcon, Recycling as ScrapIcon, Refresh as RefreshIcon, Schedule as ScheduleIcon, WarningAmber as WarnIcon
} from '@mui/icons-material';
import { readableAccent } from '../../../theme/readable';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import workshopApi, { errMsg } from './workshopApi';
import { CATEGORIES, PageHead, Pill, Plate, SEV_STATE, Section, Tiles, fd, nf, usePaged } from './workshopUi';
import { NewWorkOrderDialog, STAGES, StagePill } from './workOrderUi';

const STATUS_COLS = ['Working', 'In Workshop', 'Out of Order', 'Not recorded'];
const STATUS_COLOUR = { Working: '#16a34a', 'In Workshop': '#d97706', 'Out of Order': '#dc2626', 'Not recorded': '#94a3b8' };

export default function WorkshopDashboard() {
  const theme = useTheme();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('overview');
  const [group, setGroup] = useState('all');
  const [range, setRange] = useState('60');
  const [newWo, setNewWo] = useState(false);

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
  const cats = CATEGORIES.filter((c) => data?.totals?.[c.key] !== undefined && (c.key !== 'squad' || data?.totals?.squad > 0));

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

      <Tabs value={tab} onChange={(e, v) => setTab(v)} sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
        <Tab value="overview" label="Overview" />
        <Tab value="warnings" label={<Badge color="error" badgeContent={alerts.length} max={999} sx={{ pr: 1.5 }}><Stack direction="row" alignItems="center" gap={0.5}><WarnIcon fontSize="small" /> Warnings</Stack></Badge>} />
        <Tab value="ops" label={<Badge color="primary" badgeContent={data.operations?.length || 0} max={999} sx={{ pr: 1.5 }}><Stack direction="row" alignItems="center" gap={0.5}><BuildIcon fontSize="small" /> Current Operations</Stack></Badge>} />
      </Tabs>

      {tab === 'overview' && (
        <>
          {/* Headline figures */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))', lg: '1.5fr 1fr 1fr 1fr' }, gap: 2, mb: 2 }}>
            <Card onClick={() => navigate('/admin/workshop/vehicles')} icon={<CarIcon />} tone="#2563eb" label="Total fleet" value={t.vehicles}
              sub={`${t.lite} lite · ${t.bike} bikes · ${t.heavy} heavy${t.squad ? ` · ${t.squad} squad` : ''}`}>
              <StatusBar status={st} />
            </Card>
            <Card onClick={() => setTab('ops')} icon={<BuildIcon />} tone="#7c3aed" label="Open work orders" value={data.workOrders?.open ?? 0}
              sub={`${stageCount('approval')} at cash approval · ${stageCount('repair')} under repair`} />
            <Card onClick={() => setTab('warnings')} icon={<ErrorIcon />} tone={crit ? '#dc2626' : '#16a34a'} label="Overdue / expired" value={crit}
              sub="service, documents, licences" />
            <Card onClick={() => setTab('warnings')} icon={<ScheduleIcon />} tone={dueSoon ? '#d97706' : '#16a34a'} label="Due soon" value={dueSoon}
              sub="needs action this month" />
          </Box>

          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1.5fr) minmax(0, 1fr)' }, gap: 2, mb: 2 }}>
            <Section title="Fleet condition" sub="click a row to open that list" sx={{ mb: 0 }}>
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small" sx={{ '& td, & th': { py: 1.1 } }}>
                  <TableHead>
                    <TableRow sx={{ '& th': { color: 'text.secondary', fontWeight: 700, fontSize: 12, textTransform: 'uppercase', bgcolor: 'grey.100', whiteSpace: 'nowrap' } }}>
                      <TableCell>Category</TableCell>{STATUS_COLS.map((s) => <TableCell key={s} align="right">{s}</TableCell>)}<TableCell align="right">Total</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {cats.map((c) => {
                      const row = data.statusByCategory[c.key] || {};
                      return (
                        <TableRow key={c.key} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(c.key === 'squad' ? '/admin/workshop/personal-squad' : `/admin/workshop/vehicles?category=${c.key}`)}>
                          <TableCell><Typography variant="body2" fontWeight={700}>{c.label}</Typography></TableCell>
                          {STATUS_COLS.map((s) => (
                            <TableCell key={s} align="right">
                              {row[s] ? <Typography variant="body2" fontWeight={700} sx={{ color: STATUS_COLOUR[s] }}>{row[s]}</Typography> : <Typography variant="body2" color="text.disabled">0</Typography>}
                            </TableCell>
                          ))}
                          <TableCell align="right"><Typography variant="body2" fontWeight={800}>{t[c.key]}</Typography></TableCell>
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
                    <Box key={k} onClick={() => navigate(`/admin/workshop/work-orders?stage=${k}`)} sx={{ display: 'grid', gridTemplateColumns: '130px minmax(0, 1fr) 32px', alignItems: 'center', gap: 1.5, py: 0.6, cursor: 'pointer', borderRadius: 1, '&:hover': { bgcolor: 'grey.100' } }}>
                      <Typography variant="body2" color="text.secondary" noWrap>{l}</Typography>
                      <Box sx={{ height: 10, borderRadius: 5, bgcolor: 'grey.100', overflow: 'hidden' }}>
                        <Box sx={{ height: '100%', width: `${(n / max) * 100}%`, bgcolor: k === 'rejected' ? '#dc2626' : '#7c3aed', borderRadius: 5, transition: 'width .4s' }} />
                      </Box>
                      <Typography variant="body2" fontWeight={800} textAlign="right">{n}</Typography>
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
                    <XAxis dataKey="day" fontSize={12} tickLine={false} axisLine={false} />
                    <YAxis fontSize={12} tickLine={false} axisLine={false} />
                    <Tooltip cursor={{ fill: theme.palette.action.hover }} contentStyle={{ background: theme.palette.background.paper, borderColor: theme.palette.divider, color: theme.palette.text.primary }} />
                    <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="KM" name="Kilometres" fill="#2563eb" radius={[4, 4, 0, 0]} maxBarSize={28} />
                    <Bar dataKey="HRS" name="Engine hours" fill="#f59e0b" radius={[4, 4, 0, 0]} maxBarSize={28} />
                  </BarChart>
                </ResponsiveContainer>
              </Box>
            </Section>
          </Box>

          {/* Other areas of the workshop */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', md: 'repeat(3, minmax(0, 1fr))', lg: 'repeat(6, minmax(0, 1fr))' }, gap: 2 }}>
            {areas.map((x) => <MiniCard key={x.label} {...x} />)}
          </Box>
        </>
      )}

      {tab === 'ops' && (
        <>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(3, 1fr)', md: 'repeat(5, 1fr)' }, gap: 1, mb: 2 }}>
            {STAGES.slice(0, 5).map(([k, l]) => (
              <Box key={k} onClick={() => navigate(`/admin/workshop/work-orders?stage=${k}`)} sx={{ p: 1.25, border: '1px solid', borderColor: 'divider', borderRadius: 1, cursor: 'pointer', bgcolor: 'background.paper', '&:hover': { bgcolor: 'grey.100' } }}>
                <Typography variant="caption" color="text.secondary" fontWeight={700}>{l}</Typography>
                <Typography variant="h6" fontWeight={800}>{(data.operations || []).filter((o) => o.stage === k).length}</Typography>
              </Box>
            ))}
          </Box>
          <Section title="Current operations" sub="every open work order, oldest first" actions={<Button size="small" onClick={() => navigate('/admin/workshop/work-orders')}>All work orders</Button>}>
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead><TableRow><TableCell>WO no.</TableCell><TableCell>Vehicle</TableCell><TableCell>Department</TableCell><TableCell>Complaint</TableCell><TableCell>Mechanic</TableCell><TableCell>Stage</TableCell><TableCell align="right">Days open</TableCell></TableRow></TableHead>
                <TableBody>
                  {pageOps.map((o) => (
                    <TableRow key={o._id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/admin/workshop/work-orders/${o._id}`)}>
                      <TableCell><b>{o.woNumber}</b>{o.priority === 'High' && <Pill state="over" sx={{ ml: 1 }}>High</Pill>}</TableCell>
                      <TableCell><Plate>{o.vehicle?.plate}</Plate> {o.vehicle?.name}</TableCell>
                      <TableCell>{o.department}</TableCell>
                      <TableCell sx={{ maxWidth: 280 }}>{o.complaint}</TableCell>
                      <TableCell>{o.mechanic?.name || '—'}</TableCell>
                      <TableCell><StagePill stage={o.stage} />{o.caNumber && o.stage === 'approval' && <Typography variant="caption" color="text.secondary" display="block">{o.caNumber} · {o.caStage}</Typography>}</TableCell>
                      <TableCell align="right"><Typography fontWeight={700} color={o.ageDays > 7 ? 'error.main' : 'inherit'}>{o.ageDays}</Typography></TableCell>
                    </TableRow>
                  ))}
                  {!(data.operations || []).length && <TableRow><TableCell colSpan={7}><Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>No open work orders. Raise one with “New work order”.</Typography></TableCell></TableRow>}
                </TableBody>
              </Table>
              {opsPager}
            </Box>
          </Section>
        </>
      )}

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
  );
}

function AlertList({ items, onOpen }) {
  if (!items.length) return <Typography color="text.secondary" sx={{ p: 2, textAlign: 'center' }}>Nothing needs attention.</Typography>;
  return (
    <List dense disablePadding>
      {items.map((a, i) => (
        <ListItemButton key={i} divider onClick={() => onOpen(a)}>
          <Box sx={{ width: 8, alignSelf: 'stretch', mr: 1.5, borderRadius: 1, bgcolor: a.sev === 'bad' ? '#dc2626' : a.sev === 'warn' ? '#f59e0b' : '#0ea5e9' }} />
          <ListItemText primary={<Typography fontWeight={700} variant="body2">{a.title}</Typography>} secondary={a.detail} />
          <Pill state={SEV_STATE[a.sev]}>{a.group}</Pill>
        </ListItemButton>
      ))}
    </List>
  );
}

function Card({ icon, tone: baseTone, label, value, sub, onClick, children }) {
  const theme = useTheme();
  const tone = readableAccent(theme, baseTone, 0.35);
  return (
    <Paper variant="outlined" onClick={onClick} sx={{ p: 2, borderRadius: 2, cursor: onClick ? 'pointer' : 'default', transition: 'box-shadow .15s, border-color .15s', '&:hover': onClick ? { boxShadow: '0 4px 14px rgba(15,23,42,.08)', borderColor: tone } : {} }}>
      <Stack direction="row" alignItems="flex-start" justifyContent="space-between" gap={1}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="caption" color="text.secondary" fontWeight={700} sx={{ textTransform: 'uppercase', letterSpacing: 0.5 }}>{label}</Typography>
          <Typography sx={{ fontSize: 34, fontWeight: 800, lineHeight: 1.15, color: tone }}>{value}</Typography>
        </Box>
        <Box sx={{ width: 42, height: 42, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: `${tone}14`, color: tone, flexShrink: 0 }}>{icon}</Box>
      </Stack>
      {sub && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.25 }}>{sub}</Typography>}
      {children}
    </Paper>
  );
}

function StatusBar({ status }) {
  const total = STATUS_COLS.reduce((n, k) => n + (status[k] || 0), 0) || 1;
  return (
    <Box sx={{ mt: 1.5 }}>
      <Box sx={{ display: 'flex', height: 8, borderRadius: 4, overflow: 'hidden', bgcolor: 'grey.100' }}>
        {STATUS_COLS.map((k) => (status[k] ? (
          <MuiTooltip key={k} title={`${k}: ${status[k]}`}><Box sx={{ width: `${(status[k] / total) * 100}%`, bgcolor: STATUS_COLOUR[k] }} /></MuiTooltip>
        ) : null))}
      </Box>
      <Stack direction="row" gap={1.5} flexWrap="wrap" sx={{ mt: 1 }}>
        {STATUS_COLS.map((k) => (
          <Stack key={k} direction="row" alignItems="center" gap={0.5}>
            <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: STATUS_COLOUR[k] }} />
            <Typography variant="caption" color="text.secondary">{k} <Box component="b" sx={{ color: 'text.primary' }}>{status[k] || 0}</Box></Typography>
          </Stack>
        ))}
      </Stack>
    </Box>
  );
}

function MiniCard({ label, icon, value, sub, warn, bad, to }) {
  const navigate = useNavigate();
  const theme = useTheme();
  const dark = theme.palette.mode === 'dark';
  const tone = bad ? (dark ? '#f87171' : '#dc2626') : warn ? (dark ? '#fbbf24' : '#d97706') : (dark ? '#94a3b8' : '#475569');
  return (
    <Paper variant="outlined" onClick={() => navigate(to)} sx={{ p: 1.75, borderRadius: 2, cursor: 'pointer', '&:hover': { borderColor: tone, bgcolor: 'action.hover' } }}>
      <Stack direction="row" alignItems="center" gap={1} sx={{ color: tone, mb: 0.5 }}>
        {React.cloneElement(icon, { fontSize: 'small' })}
        <Typography variant="body2" fontWeight={700} color="text.primary" noWrap>{label}</Typography>
      </Stack>
      <Typography sx={{ fontSize: 24, fontWeight: 800, color: warn || bad ? tone : 'text.primary', lineHeight: 1.2 }}>{value}</Typography>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }} noWrap title={sub}>{sub}</Typography>
    </Paper>
  );
}

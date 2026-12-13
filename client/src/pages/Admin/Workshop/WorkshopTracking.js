import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Autocomplete, Box, Button, Checkbox, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, LinearProgress, MenuItem,
  IconButton, Paper, Stack, Switch, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Typography
} from '@mui/material';
import { Add as AddIcon, Delete as DeleteIcon, Download as DownloadIcon, MyLocation as LocationIcon, Print as PrintIcon, UploadFile as UploadIcon } from '@mui/icons-material';
import * as XLSX from 'xlsx';
import workshopApi, { errMsg } from './workshopApi';
import { CAT_LABEL, PageHead, Pill, Plate, Section, Tiles, fd, inputDate, nf, todayInput, usePaged } from './workshopUi';
import { brandPrintHtml } from '../../../utils/tovusPrintBrand';

const TYPE_LABEL = { trip: 'Trips', ignition: 'Ignition on/off', position: 'Positions', idle: 'Idle time', overspeed: 'Overspeed', harsh: 'Harsh driving', geofence: 'Geofence', fuel: 'Fuel sensor', tamper: 'Tamper / power cut' };
const TYPES = Object.keys(TYPE_LABEL);
const HARSH = ['Harsh braking', 'Harsh acceleration', 'Harsh cornering'];
const TAMPER = ['Power / battery cut', 'Device tampered', 'GPS antenna cut', 'Device offline'];
const TAMPER_STATUS = ['Open', 'Checked — OK', 'Action taken'];
const KINDS = ['Standard GPS tracker', 'Heavy machine tracker (engine hours)', 'Bike mini tracker'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const REQ_STATE = { 'Not asked yet': 'none', 'Asked — waiting for reply': 'info', 'Yes — confirmed in writing': 'ok', 'Partly / extra cost': 'due', 'Not available': 'over' };

/** Fields of each kind of tracker record: [key, label, kind, import header names] */
const F = {
  time: (l = 'Time') => ['time', l, 'time', ['starttime', 'time', 'start', 'from time', 'ontime', 'ignitionon']],
  end: (l = 'End') => ['end', l, 'time', ['endtime', 'end', 'stop', 'offtime', 'ignitionoff']],
  from: ['from', 'From', 'text', ['startlocation', 'startaddress', 'from']],
  to: ['to', 'To', 'text', ['endlocation', 'endaddress', 'to']],
  place: (l = 'Location') => ['place', l, 'text', ['location', 'address', 'place', 'area', 'geofence', 'zone']],
  km: ['km', 'KM', 'number', ['distancekm', 'distance', 'km', 'mileage']],
  minutes: ['minutes', 'Minutes', 'number', ['idleminutes', 'minutes', 'duration', 'idletime', 'idle']],
  speed: ['speed', 'Speed km/h', 'number', ['maxspeed', 'speed']],
  lat: ['lat', 'Latitude', 'number', ['latitude', 'lat']],
  lng: ['lng', 'Longitude', 'number', ['longitude', 'lng', 'lon']],
  litres: ['litres', 'Litres in tank', 'number', ['fuellevel', 'litres', 'liters', 'fuel', 'level']],
  driver: ['driver', 'Driver', 'text', ['drivername', 'driver']],
  note: ['note', 'Note', 'text', ['remarks', 'note', 'comment', 'description']],
  event: (opts, l = 'Event') => ['event', l, opts ? 'select' : 'text', ['alarmtype', 'eventtype', 'event', 'alarm', 'type', 'action'], opts],
  status: ['status', 'Status', 'select', ['status'], TAMPER_STATUS]
};
const FIELDS = {
  trip: [F.time('Start'), F.end('End'), F.from, F.to, F.km, F.driver],
  ignition: [F.time('Ignition on'), F.end('Ignition off'), F.place()],
  position: [F.time(), F.lat, F.lng, F.speed, F.place()],
  idle: [F.time('Idle from'), F.minutes, F.place()],
  overspeed: [F.time(), F.speed, F.place(), F.driver],
  harsh: [F.time(), F.event(HARSH), F.driver, F.place()],
  geofence: [F.time(), F.place('Area'), F.event(['Exit', 'Enter'])],
  fuel: [F.time(), F.litres, F.note],
  tamper: [F.time(), F.event(TAMPER), F.status, F.note]
};
const VEH_HEADERS = ['vehicleno', 'vehiclenumber', 'regno', 'registration', 'plate', 'vehicle', 'unitname', 'devicename', 'imei', 'deviceid', 'device', 'unit', 'name', 'asset'];
const DATE_HEADERS = ['date', 'day', 'datetime', 'starttime', 'time'];

const normH = (s) => String(s).toLowerCase().replace(/[^a-z]/g, '');
function pickHeader(headers, names, used) {
  for (const n of names) { const h = headers.find((x) => !used.has(x) && normH(x) === normH(n)); if (h) return h; }
  for (const n of names.filter((x) => normH(x).length >= 4)) { const h = headers.find((x) => !used.has(x) && normH(x).includes(normH(n))); if (h) return h; } // short names (to, km, lon) only match exactly
  return null;
}
const isoDate = (v) => {
  if (v instanceof Date) return new Date(v.getTime() - v.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  if (typeof v === 'number') { const p = XLSX.SSF.parse_date_code(v); return p ? `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}` : ''; }
  const s = String(v || '').trim();
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const d = new Date(s); return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
};
const hhmm = (v) => {
  if (v instanceof Date) return `${String(v.getHours()).padStart(2, '0')}:${String(v.getMinutes()).padStart(2, '0')}`;
  if (typeof v === 'number' && v < 1) { const m = Math.round(v * 1440); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; }
  if (typeof v === 'number') { const m = Math.round((v % 1) * 1440); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; }
  const x = String(v || '').match(/(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?/i);
  if (!x) return '';
  let h = Number(x[1]); if (x[3]) { const pm = /pm/i.test(x[3]); if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; }
  return `${String(h).padStart(2, '0')}:${x[2]}`;
};
const toMinutes = (v) => {
  if (typeof v === 'number') return v < 1 ? Math.round(v * 1440) : v;
  const s = String(v || '');
  const x = s.match(/^(\d+):(\d{2})(?::(\d{2}))?$/); if (x) return Number(x[1]) * 60 + Number(x[2]) + (x[3] ? Math.round(Number(x[3]) / 60) : 0);
  const n = Number(s.replace(/[^0-9.]/g, '')); return Number.isFinite(n) ? n : null;
};
const num = (v) => { if (v === '' || v === null || v === undefined) return null; const n = Number(String(v).replace(/,/g, '').replace(/[^0-9.-]/g, '')); return Number.isFinite(n) ? n : null; };

const detail = (e) => {
  switch (e.type) {
    case 'trip': return `${e.time || ''}${e.end ? `–${e.end}` : ''} · ${[e.from, e.to].filter(Boolean).join(' → ') || '—'}${e.km !== null && e.km !== undefined ? ` · ${e.km} km` : ''}${e.driver ? ` · ${e.driver}` : ''}`;
    case 'ignition': return `On ${e.time || '—'} · off ${e.end || '—'}${e.place ? ` · ${e.place}` : ''}`;
    case 'position': return `${e.time || ''} · ${e.lat ?? '—'}, ${e.lng ?? '—'}${e.speed !== null && e.speed !== undefined ? ` · ${e.speed} km/h` : ''}${e.place ? ` · ${e.place}` : ''}`;
    case 'idle': return `${e.time || ''} · ${e.minutes ?? '—'} min${e.place ? ` · ${e.place}` : ''}`;
    case 'overspeed': return `${e.time || ''} · ${e.speed ?? '—'} km/h${e.place ? ` · ${e.place}` : ''}${e.driver ? ` · ${e.driver}` : ''}`;
    case 'harsh': return `${e.time || ''} · ${e.event || '—'}${e.driver ? ` · ${e.driver}` : ''}${e.place ? ` · ${e.place}` : ''}`;
    case 'geofence': return `${e.time || ''} · ${e.event || '—'} ${e.place || ''}`;
    case 'fuel': return `${e.time || ''} · ${e.litres ?? '—'} L${e.note ? ` · ${e.note}` : ''}`;
    case 'tamper': return `${e.time || ''} · ${e.event || '—'} · ${e.status || 'Open'}${e.note ? ` · ${e.note}` : ''}`;
    default: return '';
  }
};
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Workshop → Tracking: trackers linked to vehicles, tracker data and warnings, and the capabilities report. */
export default function WorkshopTracking() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'register';
  const [meta, setMeta] = useState(null);
  const [cfg, setCfg] = useState(null);
  const [msg, setMsg] = useState(null);
  const loadCfg = useCallback(() => workshopApi.trackingSettings().then((r) => setCfg(r.data)).catch((e) => setMsg({ type: 'error', text: errMsg(e) })), []);
  useEffect(() => { loadCfg(); workshopApi.meta().then((r) => setMeta(r.data)).catch(() => {}); }, [loadCfg]);
  const setTab = (v) => setParams({ tab: v });

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <PageHead
        title="Tracking"
        sub="Link each tracker to its vehicle, bring in the tracker company's daily reports (Excel today, the API later), and see driving and fuel warnings."
        actions={<Button startIcon={<LocationIcon />} onClick={() => navigate('/admin/workshop/live-location')}>Live location</Button>}
      />
      {msg && <Alert severity={msg.type} sx={{ mb: 2 }} onClose={() => setMsg(null)}>{msg.text}</Alert>}
      <Tabs value={tab} onChange={(e, v) => setTab(v)} sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }} variant="scrollable">
        <Tab value="register" label="Trackers & data" />
        <Tab value="events" label="Tracker records" />
        <Tab value="report" label="Capabilities report" />
        <Tab value="settings" label="Limits & settings" />
      </Tabs>
      {tab === 'register' && <Register meta={meta} setMsg={setMsg} />}
      {tab === 'events' && <Events meta={meta} cfg={cfg} setMsg={setMsg} params={params} setParams={setParams} />}
      {tab === 'report' && cfg && <CapabilityReport cfg={cfg} meta={meta} onSaved={(m) => { setMsg({ type: 'success', text: m }); loadCfg(); }} setMsg={setMsg} />}
      {tab === 'settings' && cfg && <Settings cfg={cfg} meta={meta} onSaved={(m) => { setMsg({ type: 'success', text: m }); loadCfg(); }} setMsg={setMsg} />}
      {(tab === 'report' || tab === 'settings') && !cfg && <LinearProgress />}
    </Box>
  );
}

// ------------------------------------------------------------------ register
function Register({ meta, setMsg }) {
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [dlg, setDlg] = useState(null);
  const load = useCallback(() => workshopApi.trackingOverview().then((r) => setData(r.data)).catch((e) => setMsg({ type: 'error', text: errMsg(e) })), [setMsg]);
  useEffect(() => { load(); }, [load]);
  const vs = data?.vehicles || [];
  const linked = vs.filter((v) => v.linked);
  const stale = linked.filter((v) => v.age === null || v.age >= data.noDataDays);
  const q = search.toLowerCase();
  const list = vs.filter((v) => (filter === 'all' || (filter === 'linked' && v.linked) || (filter === 'unlinked' && !v.linked) || (filter === 'stale' && v.linked && (v.age === null || v.age >= data.noDataDays)))
    && (!q || `${v.plate} ${v.name} ${v.tracker?.alias || ''} ${v.trakkerDeviceId || ''} ${v.department || ''}`.toLowerCase().includes(q)));
  const [pageList, pageListPager] = usePaged(list);
  if (!data) return <LinearProgress />;
  const exportXlsx = () => {
    const ws = XLSX.utils.json_to_sheet(vs.map((v) => ({
      'Vehicle no.': v.plate, Vehicle: v.name, Category: CAT_LABEL[v.category], Department: v.department, 'Name in tracker portal': v.tracker?.alias || '', 'IMEI / device ID': v.trakkerDeviceId || '',
      SIM: v.tracker?.sim || '', 'Trakker account phone': v.trakkerPhone || '', Tracker: v.tracker?.kind || '', 'Records engine hours': v.tracker?.recordsHours ? 'Yes' : 'No', 'Fuel sensor': v.tracker?.fuelSensor ? 'Yes' : 'No',
      Installed: v.tracker?.installDate ? fd(v.tracker.installDate) : '', 'Last tracker data': v.lastData ? fd(v.lastData) : '', Reading: v.reading ?? '', Unit: v.unit
    })));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Tracker register');
    XLSX.writeFile(wb, `workshop-trackers-${todayInput()}.xlsx`);
  };
  return (
    <>
      <Tiles items={[
        ['Fleet', vs.length, 'vehicles and machines'],
        ['Tracker linked', linked.length, 'matched to the portal', 'ok', () => setFilter('linked')],
        ['Not linked', vs.length - linked.length, 'no tracker name / IMEI', vs.length - linked.length ? 'due' : 'ok', () => setFilter('unlinked')],
        ['No recent data', stale.length, `linked, nothing for ${data.noDataDays}+ days`, stale.length ? 'over' : 'ok', () => setFilter('stale')],
        ['Unmatched names', data.unmatched.length, 'from imports', data.unmatched.length ? 'due' : 'ok']
      ]} />
      {data.unmatched.length > 0 && (
        <Alert severity="warning" sx={{ mb: 2 }} action={meta?.canUpdate && <Button color="inherit" size="small" onClick={() => workshopApi.clearUnmatched().then((r) => { setMsg({ type: 'success', text: r.message }); load(); })}>Clear list</Button>}>
          These names in the tracker reports did not match any vehicle. Open the vehicle below, choose Link tracker and enter the name exactly as the portal shows it:{' '}
          {data.unmatched.map((u) => <Chip key={u.name} size="small" label={`${u.name} (${u.kind}, ${u.count}×)`} sx={{ m: 0.25 }} onDelete={meta?.canUpdate ? () => workshopApi.clearUnmatched(u.name).then(load) : undefined} />)}
        </Alert>
      )}
      <Section title="Tracker ↔ vehicle register" sub="imports match a row by the vehicle number, the name in the tracker portal or the IMEI — so CAV2254, cav-2254 and the device ID all land on the same vehicle"
        actions={<>
          <TextField select size="small" value={filter} onChange={(e) => setFilter(e.target.value)} sx={{ minWidth: 170 }}>
            <MenuItem value="all">All vehicles</MenuItem><MenuItem value="linked">Tracker linked</MenuItem><MenuItem value="unlinked">Not linked</MenuItem><MenuItem value="stale">No recent data</MenuItem>
          </TextField>
          <TextField size="small" placeholder="Search number, name, IMEI" value={search} onChange={(e) => setSearch(e.target.value)} />
          <Button size="small" startIcon={<DownloadIcon />} onClick={exportXlsx}>Excel</Button>
        </>}>
        <Box sx={{ overflowX: 'auto' }}>
          <Table size="small">
            <TableHead><TableRow><TableCell>Vehicle</TableCell><TableCell>Name in portal</TableCell><TableCell>IMEI / device</TableCell><TableCell>Tracker</TableCell><TableCell>Last tracker reading</TableCell><TableCell>Last data</TableCell><TableCell>Last 7 days</TableCell><TableCell /></TableRow></TableHead>
            <TableBody>
              {pageList.map((v) => (
                <TableRow key={v._id} hover>
                  <TableCell sx={{ cursor: 'pointer' }} onClick={() => navigate(`/admin/workshop/vehicles/${v._id}?tab=mileage`)}><Plate>{v.plate}</Plate> {v.name}<Typography variant="caption" color="text.secondary" display="block">{CAT_LABEL[v.category]}{v.department ? ` · ${v.department}` : ''}</Typography></TableCell>
                  <TableCell>{v.tracker?.alias || '—'}</TableCell>
                  <TableCell sx={{ fontFamily: 'monospace', fontSize: 12 }}>{v.trakkerDeviceId || '—'}</TableCell>
                  <TableCell>{v.linked ? <>{v.tracker?.kind || 'Linked'}<Typography variant="caption" color="text.secondary" display="block">{[v.tracker?.recordsHours && 'engine hours', v.tracker?.fuelSensor && 'fuel sensor', v.tracker?.sim && `SIM ${v.tracker.sim}`].filter(Boolean).join(' · ')}</Typography></> : <Pill>Not linked</Pill>}</TableCell>
                  <TableCell>{v.lastTrackerReading ? <>{nf(v.lastTrackerReading.reading)} {v.unit}<Typography variant="caption" color="text.secondary" display="block">{fd(v.lastTrackerReading.date)}</Typography></> : '—'}</TableCell>
                  <TableCell>{v.lastData ? <Pill state={v.age >= data.noDataDays ? 'over' : v.age >= 1 ? 'due' : 'ok'}>{v.age === 0 ? 'Today' : v.age === 1 ? 'Yesterday' : `${v.age} days ago`}</Pill> : v.linked ? <Pill state="due">No data yet</Pill> : '—'}</TableCell>
                  <TableCell><Typography variant="caption">{Object.entries(v.week || {}).filter(([k]) => k !== 'km').map(([k, n]) => `${TYPE_LABEL[k] || k} ${n}`).join(' · ') || '—'}{v.week?.km ? ` · ${nf(v.week.km)} km` : ''}</Typography></TableCell>
                  <TableCell align="right">{meta?.canUpdate && <Button size="small" onClick={() => setDlg(v)}>{v.linked ? 'Update' : 'Link tracker'}</Button>}</TableCell>
                </TableRow>
              ))}
              {!list.length && <TableRow><TableCell colSpan={8}><Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>No vehicle matches.</Typography></TableCell></TableRow>}
            </TableBody>
          </Table>
          {pageListPager}
        </Box>
      </Section>
      {dlg && <TrackerDialog v={dlg} unmatched={data.unmatched} onClose={() => setDlg(null)} onSaved={(r) => { setDlg(null); setMsg({ type: 'success', text: r.message }); load(); }} />}
    </>
  );
}

function TrackerDialog({ v, unmatched, onClose, onSaved }) {
  const t = v.tracker || {};
  const [f, setF] = useState({ alias: t.alias || '', trakkerDeviceId: v.trakkerDeviceId || '', sim: t.sim || '', trakkerPhone: v.trakkerPhone || '', kind: t.kind || (v.category === 'heavy' ? KINDS[1] : v.category === 'bike' ? KINDS[2] : KINDS[0]), recordsHours: t.recordsHours ?? v.unit === 'HRS', fuelSensor: !!t.fuelSensor, installDate: inputDate(t.installDate), notes: t.notes || '' });
  const [error, setError] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>Tracker — {v.plate} {v.name}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack gap={2} sx={{ mt: 1 }}>
          <Autocomplete freeSolo options={unmatched.map((u) => u.name)} value={f.alias} onInputChange={(e, val) => setF((x) => ({ ...x, alias: val }))}
            renderInput={(p) => <TextField {...p} label="Name of this vehicle in the tracker portal" helperText="Exactly as it appears in the tracker company's reports; unmatched names are listed" />} />
          <Stack direction="row" gap={2}>
            <TextField label="IMEI / device ID" value={f.trakkerDeviceId} onChange={set('trakkerDeviceId')} sx={{ flex: 1 }} />
            <TextField label="Tracker SIM no." value={f.sim} onChange={set('sim')} sx={{ flex: 1 }} />
          </Stack>
          <Stack direction="row" gap={2}>
            <TextField select label="Tracker type" value={f.kind} onChange={set('kind')} sx={{ flex: 1 }}>{KINDS.map((k) => <MenuItem key={k} value={k}>{k}</MenuItem>)}</TextField>
            <TextField type="date" label="Installed on" InputLabelProps={{ shrink: true }} value={f.installDate} onChange={set('installDate')} />
          </Stack>
          <Stack direction="row" gap={2}>
            <FormControlLabel control={<Switch checked={f.recordsHours} onChange={(e) => setF({ ...f, recordsHours: e.target.checked })} />} label="Records engine hours" />
            <FormControlLabel control={<Switch checked={f.fuelSensor} onChange={(e) => setF({ ...f, fuelSensor: e.target.checked })} />} label="Fuel level sensor" />
          </Stack>
          <TextField label="Trakker account phone (for Live location)" value={f.trakkerPhone} onChange={set('trakkerPhone')} />
          <TextField label="Notes" value={f.notes} onChange={set('notes')} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={() => workshopApi.saveVehicleTracker(v._id, f).then(onSaved).catch((e) => setError(errMsg(e)))}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

// ------------------------------------------------------------------ events
function Events({ meta, cfg, setMsg, params, setParams }) {
  const navigate = useNavigate();
  const type = params.get('type') || '';
  const vehicleId = params.get('vehicle') || '';
  const T = todayInput();
  const [from, setFrom] = useState(() => inputDate(new Date(Date.now() - 6 * 86400000)));
  const [to, setTo] = useState(T);
  const [flagged, setFlagged] = useState(false);
  const [rows, setRows] = useState(null);
  const [vehicles, setVehicles] = useState([]);
  const [dlg, setDlg] = useState(null);
  const [imp, setImp] = useState(null);
  const load = useCallback(() => {
    setRows(null);
    workshopApi.trackerEvents({ type: type || undefined, vehicle: vehicleId || undefined, from, to, flagged: flagged ? 1 : undefined }).then((r) => setRows(r.data)).catch((e) => setMsg({ type: 'error', text: errMsg(e) }));
  }, [type, vehicleId, from, to, flagged, setMsg]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { workshopApi.vehicles({}).then((r) => setVehicles(r.data)).catch(() => {}); }, []);
  const setP = (k, v) => { const p = Object.fromEntries(params.entries()); if (v) p[k] = v; else delete p[k]; setParams(p); };
  const veh = vehicles.find((v) => v._id === vehicleId) || null;
  const counts = useMemo(() => (rows || []).reduce((o, e) => ({ ...o, [e.type]: (o[e.type] || 0) + 1 }), {}), [rows]);
  const flags = (rows || []).filter((e) => e.flags?.length).length;
  const [pageEvents, pageEventsPager] = usePaged(rows);
  const cols = type ? FIELDS[type] : null;
  const done = (r) => { setMsg({ type: r.data?.unmatched?.length ? 'warning' : 'success', text: `${r.message}${r.data?.unmatched?.length ? `: ${r.data.unmatched.slice(0, 10).join(', ')}` : ''}` }); setDlg(null); setImp(null); load(); };

  const exportXlsx = () => {
    const ws = XLSX.utils.json_to_sheet((rows || []).map((e) => {
      const o = { Date: fd(e.date), Record: TYPE_LABEL[e.type], 'Vehicle no.': e.vehicle?.plate, Vehicle: e.vehicle?.name };
      (FIELDS[e.type] || []).forEach(([k, l]) => { o[l] = e[k] ?? ''; });
      o.Warning = (e.flags || []).map((f) => f.text).join('; '); o.Source = e.source;
      return o;
    }));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Tracker records');
    XLSX.writeFile(wb, `workshop-tracker-${type || 'all'}-${from}-${to}.xlsx`);
  };

  return (
    <>
      <Stack direction="row" gap={0.75} flexWrap="wrap" sx={{ mb: 1.5 }}>
        <Chip label={`All${rows && !type ? ` (${rows.length})` : ''}`} color={!type ? 'primary' : 'default'} onClick={() => setP('type', '')} />
        {TYPES.map((k) => <Chip key={k} label={`${TYPE_LABEL[k]}${!type && counts[k] ? ` (${counts[k]})` : ''}`} color={type === k ? 'primary' : 'default'} onClick={() => setP('type', k)} />)}
      </Stack>
      <Section title={type ? TYPE_LABEL[type] : 'All tracker records'} sub={`${flags} with a warning · speed limits, working hours, area and fuel-drop rule are set under Limits & settings`}
        actions={<>
          <Autocomplete size="small" options={vehicles} value={veh} onChange={(e, v) => setP('vehicle', v?._id || '')} sx={{ width: 230 }}
            getOptionLabel={(v) => `${v.plate} — ${v.name}`} isOptionEqualToValue={(a, b) => a._id === b._id} renderInput={(p) => <TextField {...p} placeholder="All vehicles" />} />
          <TextField type="date" size="small" label="From" InputLabelProps={{ shrink: true }} value={from} onChange={(e) => setFrom(e.target.value)} />
          <TextField type="date" size="small" label="To" InputLabelProps={{ shrink: true }} value={to} onChange={(e) => setTo(e.target.value)} />
          <FormControlLabel control={<Checkbox size="small" checked={flagged} onChange={(e) => setFlagged(e.target.checked)} />} label="Warnings only" />
          <Button size="small" startIcon={<DownloadIcon />} onClick={exportXlsx} disabled={!rows?.length}>Excel</Button>
          {meta?.canUpdate && <>
            <Button size="small" variant="outlined" startIcon={<UploadIcon />} onClick={() => setImp({ type: type || 'trip' })}>Import tracker Excel</Button>
            <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => setDlg({ type: type || 'trip', vehicle: vehicleId })}>Add record</Button>
          </>}
        </>}>
        {!rows ? <LinearProgress /> : (
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead><TableRow>
                <TableCell>Date</TableCell>{!type && <TableCell>Record</TableCell>}<TableCell>Vehicle</TableCell>
                {cols ? cols.map(([k, l]) => <TableCell key={k}>{l}</TableCell>) : <TableCell>Details</TableCell>}
                <TableCell>Warning</TableCell><TableCell />
              </TableRow></TableHead>
              <TableBody>
                {pageEvents.map((e) => (
                  <TableRow key={e._id} hover sx={{ bgcolor: e.flags?.some((f) => f.sev === 'bad') ? 'tint.red' : undefined }}>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{fd(e.date)}</TableCell>
                    {!type && <TableCell>{TYPE_LABEL[e.type]}</TableCell>}
                    <TableCell sx={{ cursor: 'pointer', whiteSpace: 'nowrap' }} onClick={() => navigate(`/admin/workshop/vehicles/${e.vehicle?._id}`)}><Plate>{e.vehicle?.plate}</Plate> {e.vehicle?.name}</TableCell>
                    {cols ? cols.map(([k]) => <TableCell key={k}>{e[k] ?? '—'}</TableCell>) : <TableCell>{detail(e)}</TableCell>}
                    <TableCell>{(e.flags || []).map((f, i) => <Pill key={i} state={f.sev === 'bad' ? 'over' : 'due'} sx={{ mr: 0.5, mb: 0.25 }}>{f.text}</Pill>)}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{meta?.canUpdate && <>
                      {e.type === 'tamper' && !/checked|action/i.test(e.status || '') && <Button size="small" onClick={() => setDlg({ ...e, vehicle: e.vehicle?._id, status: 'Checked — OK' })}>Mark checked</Button>}
                      <Button size="small" onClick={() => setDlg({ ...e, vehicle: e.vehicle?._id })}>Update</Button>
                      {meta?.canDelete && <Button size="small" color="error" onClick={() => window.confirm('Delete this record?') && workshopApi.removeTrackerEvent(e._id).then(done).catch((x) => setMsg({ type: 'error', text: errMsg(x) }))}>Delete</Button>}
                    </>}</TableCell>
                  </TableRow>
                ))}
                {!rows.length && <TableRow><TableCell colSpan={12}><Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>No records in this period. Import the tracker company's report, or add a record by hand.</Typography></TableCell></TableRow>}
              </TableBody>
            </Table>
            {pageEventsPager}
          </Box>
        )}
      </Section>
      {dlg && <EventDialog ev={dlg} vehicles={vehicles} onClose={() => setDlg(null)} onSaved={done} />}
      {imp && <ImportDialog initialType={imp.type} onClose={() => setImp(null)} onDone={done} />}
      {cfg && <Typography variant="caption" color="text.secondary">Speed limits: lite {cfg.settings.limits.speedLite}, bikes {cfg.settings.limits.speedBike}, heavy {cfg.settings.limits.speedHeavy} km/h · working hours {cfg.settings.limits.workStart}–{cfg.settings.limits.workEnd}, {(cfg.settings.limits.workDays || []).map((d) => DAYS[d]).join(' ')}{(cfg.settings.limits.holidays || []).length ? ` · ${(cfg.settings.limits.holidays || []).length} holiday(s)` : ''}</Typography>}
    </>
  );
}

function EventDialog({ ev, vehicles, onClose, onSaved }) {
  const [f, setF] = useState({ ...ev, date: inputDate(ev.date) || todayInput() });
  const [error, setError] = useState('');
  const veh = vehicles.find((v) => v._id === f.vehicle) || null;
  const fields = FIELDS[f.type];
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{ev._id ? `Update — ${TYPE_LABEL[ev.type]}` : 'Add tracker record'}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack gap={2} sx={{ mt: 1 }}>
          <Stack direction="row" gap={2}>
            <TextField select label="Record" value={f.type} disabled={!!ev._id} onChange={(e) => setF({ ...f, type: e.target.value })} sx={{ flex: 1 }}>
              {TYPES.map((k) => <MenuItem key={k} value={k}>{TYPE_LABEL[k]}</MenuItem>)}
            </TextField>
            <TextField type="date" label="Date" InputLabelProps={{ shrink: true }} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
          </Stack>
          <Autocomplete options={vehicles} value={veh} onChange={(e, v) => setF({ ...f, vehicle: v?._id || '' })}
            getOptionLabel={(v) => `${v.plate} — ${v.name}`} isOptionEqualToValue={(a, b) => a._id === b._id} renderInput={(p) => <TextField {...p} label="Vehicle" required />} />
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2 }}>
            {fields.map(([k, l, kind, , opts]) => (kind === 'select'
              ? <TextField key={k} select label={l} value={f[k] || ''} onChange={(e) => setF({ ...f, [k]: e.target.value })}>{opts.map((o) => <MenuItem key={o} value={o}>{o}</MenuItem>)}</TextField>
              : <TextField key={k} label={l} type={kind === 'time' ? 'time' : kind === 'number' ? 'number' : 'text'} InputLabelProps={kind === 'time' ? { shrink: true } : undefined} value={f[k] ?? ''} onChange={(e) => setF({ ...f, [k]: e.target.value })} />))}
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!f.vehicle || !f.date} onClick={() => {
          const body = { _id: ev._id, type: f.type, vehicle: f.vehicle, date: f.date };
          fields.forEach(([k]) => { body[k] = f[k] ?? ''; });
          workshopApi.saveTrackerEvent(body).then(onSaved).catch((e) => setError(errMsg(e)));
        }}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Read a tracker portal report: pick what it contains, columns are matched by their headings. */
function ImportDialog({ initialType, onClose, onDone }) {
  const [type, setType] = useState(initialType);
  const [sheet, setSheet] = useState(null); // { name, headers, raw }
  const [map, setMap] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fields = FIELDS[type];
  const autoMap = useCallback((headers, t) => {
    const used = new Set(); const m = {};
    const take = (k, names) => { const h = pickHeader(headers, names, used); if (h) { used.add(h); m[k] = h; } };
    take('vehicle', VEH_HEADERS);
    take('date', DATE_HEADERS);
    FIELDS[t].forEach(([k, , , names]) => take(k, names));
    if (!m.time && m.date && /time/i.test(m.date)) m.time = m.date; // "Date time" in one column
    return m;
  }, []);
  useEffect(() => { if (sheet) setMap(autoMap(sheet.headers, type)); }, [type, sheet, autoMap]);
  const readFile = async (file) => {
    if (!file) return;
    setError('');
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
      const raw = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
      if (!raw.length) return setError('The sheet is empty.');
      setSheet({ name: file.name, headers: Object.keys(raw[0]), raw });
    } catch (e) { setError(`Could not read the file: ${e.message}`); }
  };
  const rows = useMemo(() => {
    if (!sheet) return [];
    return sheet.raw.map((r) => {
      const o = { vehicle: String(r[map.vehicle] ?? '').trim(), date: isoDate(r[map.date]) };
      fields.forEach(([k, , kind]) => {
        if (!map[k]) return;
        const v = r[map[k]];
        o[k] = kind === 'time' ? hhmm(v) : k === 'minutes' ? toMinutes(v) : kind === 'number' ? num(v) : String(v ?? '').trim();
      });
      return o;
    }).filter((r) => r.vehicle || r.date);
  }, [sheet, map, fields]);
  const ready = rows.filter((r) => r.vehicle && r.date);
  const save = async () => {
    setBusy(true); setError('');
    try { onDone(await workshopApi.importTrackerEvents(type, ready)); } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle>Import tracker report</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Alert severity="info" sx={{ mb: 2 }}>Download the report from the tracker portal as Excel or CSV. Each row needs the vehicle (number, portal name or IMEI) and the date. Columns are matched by their headings; change any that are wrong. Rows already imported are skipped. Daily odometer / engine-hour reports go in <b>Mileage Log → Import</b>.</Alert>
        <Stack direction="row" gap={2} alignItems="center" sx={{ mb: 2 }}>
          <TextField select size="small" label="The file contains" value={type} onChange={(e) => setType(e.target.value)} sx={{ width: 220 }}>
            {TYPES.map((k) => <MenuItem key={k} value={k}>{TYPE_LABEL[k]}</MenuItem>)}
          </TextField>
          <Button variant="outlined" component="label" startIcon={<UploadIcon />}>Choose file<input hidden type="file" accept=".xlsx,.xls,.csv" onChange={(e) => readFile(e.target.files[0])} /></Button>
          {sheet && <Typography variant="body2">{sheet.name} · {sheet.raw.length} rows · <b>{ready.length}</b> ready</Typography>}
        </Stack>
        {sheet && <>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 1.5, mb: 2 }}>
            {[['vehicle', 'Vehicle'], ['date', 'Date'], ...fields.map(([k, l]) => [k, l])].map(([k, l]) => (
              <TextField key={k} select size="small" label={l} value={map[k] || ''} onChange={(e) => setMap({ ...map, [k]: e.target.value })}>
                <MenuItem value="">— not in file —</MenuItem>
                {sheet.headers.map((h) => <MenuItem key={h} value={h}>{h}</MenuItem>)}
              </TextField>
            ))}
          </Box>
          <Typography variant="caption" color="text.secondary">First rows as they will be saved:</Typography>
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead><TableRow><TableCell>Vehicle</TableCell><TableCell>Date</TableCell>{fields.map(([k, l]) => <TableCell key={k}>{l}</TableCell>)}</TableRow></TableHead>
              <TableBody>
                {rows.slice(0, 8).map((r, i) => (
                  <TableRow key={i} sx={{ opacity: r.vehicle && r.date ? 1 : 0.4 }}><TableCell>{r.vehicle || '—'}</TableCell><TableCell>{r.date || '—'}</TableCell>{fields.map(([k]) => <TableCell key={k}>{r[k] ?? '—'}</TableCell>)}</TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        </>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={busy || !ready.length} onClick={save}>Import {ready.length || ''} rows</Button>
      </DialogActions>
    </Dialog>
  );
}

// ------------------------------------------------------------------ capabilities report
function CapabilityReport({ cfg, meta, onSaved, setMsg }) {
  const { settings, requirements, statuses } = cfg;
  const ans = settings.requirements || {};
  const [edit, setEdit] = useState(null);
  const [vendorDlg, setVendorDlg] = useState(false);
  const cnt = (s) => requirements.filter((r) => (ans[r.k]?.status || statuses[0]) === s).length;
  const groups = [...new Set(requirements.map((r) => r.g))];
  const print = () => {
    const win = window.open('', '_blank'); if (!win) return;
    const v = settings.vendor; const a = settings.api;
    const body = groups.map((g) => `<tr class="g"><td colspan="4">${esc(g)}</td></tr>${requirements.filter((r) => r.g === g).map((r) => { const x = ans[r.k] || {}; return `<tr><td>${esc(r.n)}</td><td><b>${esc(r.t)}</b><br><small>${esc(r.req)}</small></td><td>${esc(x.status || statuses[0])}</td><td>${esc(x.answer || '')}${x.notes ? `<br><small>${esc(x.notes)}</small>` : ''}</td></tr>`; }).join('')}`).join('');
    win.document.write(brandPrintHtml(`<!DOCTYPE html><html><head><title>Tracker capabilities report</title><style>
      body{font:11px Arial,sans-serif;color:#111} table{width:100%;border-collapse:collapse;margin-top:8px} th,td{border:1px solid #999;padding:4px 6px;text-align:left;vertical-align:top}
      th{background:#eee} tr.g td{background:#f3f4f6;font-weight:bold} small{color:#444} .kv{display:grid;grid-template-columns:repeat(3,1fr);gap:4px 12px;margin:6px 0} .kv b{display:block;font-size:9px;color:#555;text-transform:uppercase}
      .sig{display:grid;grid-template-columns:repeat(3,1fr);gap:30px;margin-top:36px}.sig div{border-top:1px solid #333;padding-top:4px;text-align:center}
    </style></head><body>
      <p>Requirements of the Transport Department, Taj Residencia, for the vehicle tracking system. The tracker company is asked to confirm each point in writing.</p>
      <div class="kv"><div><b>Tracker company</b>${esc(v.company || '—')}</div><div><b>Contact</b>${esc([v.contact, v.phone, v.email].filter(Boolean).join(' · ') || '—')}</div><div><b>Quotation ref.</b>${esc(v.quoteRef || '—')}</div>
        <div><b>API</b>${esc(a.baseUrl || '—')}</div><div><b>Authentication / format</b>${esc([a.auth, a.format].filter(Boolean).join(' · ') || '—')}</div><div><b>Update frequency</b>${esc(a.frequency || '—')}</div></div>
      <table><thead><tr><th style="width:34px">#</th><th>Requirement</th><th style="width:130px">Status</th><th style="width:34%">Answer from the tracker company</th></tr></thead><tbody>${body}</tbody></table>
      <p><b>Summary:</b> ${cnt(statuses[2])} confirmed · ${cnt(statuses[3])} partly / extra cost · ${cnt(statuses[4])} not available · ${cnt(statuses[0]) + cnt(statuses[1])} not answered yet</p>
      <div class="sig"><div>Transport Manager</div><div>Tracker company</div><div>Admin</div></div>
    </body></html>`, { title: 'Tracker Capabilities Report', docRef: `TRK-CAP-${todayInput()}` }));
    win.document.close();
    setTimeout(() => { win.focus(); win.print(); }, 600);
  };
  return (
    <>
      <Tiles items={[
        ['Requirements', requirements.length, 'API + 18 points'],
        ['Confirmed in writing', cnt(statuses[2]), 'by the tracker company', 'ok'],
        ['Partly / extra cost', cnt(statuses[3]), '', cnt(statuses[3]) ? 'due' : null],
        ['Not available', cnt(statuses[4]), '', cnt(statuses[4]) ? 'over' : null],
        ['Not answered', cnt(statuses[0]) + cnt(statuses[1]), 'still to ask / waiting', cnt(statuses[0]) + cnt(statuses[1]) ? 'due' : 'ok']
      ]} />
      <Section title="Tracker company & API" actions={<>
        <Button size="small" startIcon={<PrintIcon />} onClick={print}>Print report</Button>
        {meta?.canUpdate && <Button size="small" onClick={() => setVendorDlg(true)}>Update</Button>}
      </>}>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(3, 1fr)' }, gap: 1.5, p: 2 }}>
          {[['Company', settings.vendor.company], ['Contact', [settings.vendor.contact, settings.vendor.phone, settings.vendor.email].filter(Boolean).join(' · ')], ['Quotation ref.', settings.vendor.quoteRef],
            ['API address', settings.api.baseUrl], ['Documentation', settings.api.docsUrl], ['Authentication', settings.api.auth], ['Format', settings.api.format], ['Update frequency', settings.api.frequency], ['Technical contact', settings.api.techContact]]
            .map(([l, v]) => <Box key={l}><Typography variant="caption" color="text.secondary" fontWeight={700}>{l.toUpperCase()}</Typography><Typography variant="body2">{v || '—'}</Typography></Box>)}
        </Box>
        <Alert severity="info" sx={{ m: 2, mt: 0 }}>Until the API is connected, download the reports from the tracker portal every day and import them here (Tracker records → Import, and Mileage Log → Import for odometer / engine hours). The API key will be kept on the ERP server, never in the browser.</Alert>
      </Section>
      {groups.map((g) => (
        <Section key={g} title={g}>
          <Table size="small">
            <TableHead><TableRow><TableCell sx={{ width: 50 }}>#</TableCell><TableCell>Requirement</TableCell><TableCell sx={{ width: 210 }}>Status</TableCell><TableCell>Answer in writing</TableCell><TableCell /></TableRow></TableHead>
            <TableBody>
              {requirements.filter((r) => r.g === g).map((r) => {
                const x = ans[r.k] || {};
                return (
                  <TableRow key={r.k} hover>
                    <TableCell><b>{r.n}</b></TableCell>
                    <TableCell><b>{r.t}</b><Typography variant="caption" color="text.secondary" display="block">{r.req}</Typography></TableCell>
                    <TableCell><Pill state={REQ_STATE[x.status || statuses[0]]}>{x.status || statuses[0]}</Pill></TableCell>
                    <TableCell>{x.answer || '—'}{x.notes && <Typography variant="caption" color="text.secondary" display="block">{x.notes}</Typography>}{x.date && <Typography variant="caption" color="text.secondary" display="block">updated {fd(x.date)}</Typography>}</TableCell>
                    <TableCell align="right">{meta?.canUpdate && <Button size="small" onClick={() => setEdit(r)}>Answer</Button>}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Section>
      ))}
      {edit && <ReqDialog r={edit} x={ans[edit.k] || {}} statuses={statuses} onClose={() => setEdit(null)} onSaved={(m) => { setEdit(null); onSaved(m); }} setMsg={setMsg} />}
      {vendorDlg && <VendorDialog settings={settings} onClose={() => setVendorDlg(false)} onSaved={(m) => { setVendorDlg(false); onSaved(m); }} />}
    </>
  );
}

function ReqDialog({ r, x, statuses, onClose, onSaved }) {
  const [f, setF] = useState({ status: x.status || statuses[0], answer: x.answer || '', notes: x.notes || '' });
  const [error, setError] = useState('');
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{r.n}. {r.t}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{r.req}</Typography>
        <Stack gap={2}>
          <TextField select label="Status" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>{statuses.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}</TextField>
          <TextField label="Answer from the tracker company" multiline minRows={2} value={f.answer} onChange={(e) => setF({ ...f, answer: e.target.value })} />
          <TextField label="Our notes (cost, letter ref., follow-up)" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={() => workshopApi.saveRequirement(r.k, f).then((res) => onSaved(res.message)).catch((e) => setError(errMsg(e)))}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

function VendorDialog({ settings, onClose, onSaved }) {
  const [v, setV] = useState({ ...settings.vendor });
  const [a, setA] = useState({ ...settings.api });
  const [error, setError] = useState('');
  const tf = (o, set, k, l, props = {}) => <TextField label={l} value={o[k] || ''} onChange={(e) => set({ ...o, [k]: e.target.value })} {...props} />;
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Tracker company & API</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 2, mt: 1 }}>
          {tf(v, setV, 'company', 'Company')}{tf(v, setV, 'contact', 'Contact person')}{tf(v, setV, 'phone', 'Phone')}
          {tf(v, setV, 'email', 'Email')}{tf(v, setV, 'quoteRef', 'Quotation ref.')}{tf(v, setV, 'notes', 'Notes')}
          {tf(a, setA, 'baseUrl', 'API address')}{tf(a, setA, 'docsUrl', 'Documentation link')}{tf(a, setA, 'auth', 'Authentication (key / token / user)')}
          {tf(a, setA, 'format', 'Format (REST / JSON…)')}{tf(a, setA, 'frequency', 'Update frequency')}{tf(a, setA, 'techContact', 'Technical contact')}
        </Box>
        <Alert severity="warning" sx={{ mt: 2 }}>Do not type the API password or key here. It will be set on the server when the connection is built.</Alert>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={() => workshopApi.saveTrackingSettings({ vendor: v, api: a }).then((r) => onSaved(r.message)).catch((e) => setError(errMsg(e)))}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

// ------------------------------------------------------------------ settings
function Settings({ cfg, meta, onSaved, setMsg }) {
  const [l, setL] = useState({ ...cfg.settings.limits, fenceLat: cfg.settings.limits.fenceLat ?? '', fenceLng: cfg.settings.limits.fenceLng ?? '' });
  const set = (k) => (e) => setL({ ...l, [k]: e.target.value });
  const ro = !meta?.canUpdate;
  const days = (l.workDays || []).map(Number);
  const holidays = l.holidays || [];
  const [hol, setHol] = useState({ date: '', name: '' });
  const addHoliday = () => {
    if (!hol.date) return;
    const rest = holidays.filter((h) => h.date !== hol.date);
    setL({ ...l, holidays: [...rest, { date: hol.date, name: hol.name.trim() }].sort((a, b) => a.date.localeCompare(b.date)) });
    setHol({ date: '', name: '' });
  };
  const today = todayInput();
  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Typography fontWeight={800} sx={{ mb: 1 }}>Speed limits (km/h)</Typography>
      <Stack direction="row" gap={2} sx={{ mb: 3 }} flexWrap="wrap">
        <TextField type="number" label="Lite vehicles & squad" value={l.speedLite} onChange={set('speedLite')} disabled={ro} />
        <TextField type="number" label="Motorbikes" value={l.speedBike} onChange={set('speedBike')} disabled={ro} />
        <TextField type="number" label="Heavy machinery" value={l.speedHeavy} onChange={set('speedHeavy')} disabled={ro} />
      </Stack>
      <Typography fontWeight={800} sx={{ mb: 1 }}>Working hours (movement outside them is "after hours")</Typography>
      <Stack direction="row" gap={2} sx={{ mb: 1 }} flexWrap="wrap" alignItems="center">
        <TextField type="time" label="From" InputLabelProps={{ shrink: true }} value={l.workStart} onChange={set('workStart')} disabled={ro} />
        <TextField type="time" label="To" InputLabelProps={{ shrink: true }} value={l.workEnd} onChange={set('workEnd')} disabled={ro} />
        <Stack direction="row" gap={0.5}>{DAYS.map((d, i) => <Chip key={d} label={d} color={days.includes(i) ? 'primary' : 'default'} onClick={ro ? undefined : () => setL({ ...l, workDays: days.includes(i) ? days.filter((x) => x !== i) : [...days, i].sort() })} />)}</Stack>
      </Stack>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 3 }}>Working days are highlighted. Trips and ignition records on other days count as after hours.</Typography>
      <Typography fontWeight={800} sx={{ mb: 1 }}>Holidays (any movement on these days is flagged)</Typography>
      {!ro && (
        <Stack direction="row" gap={1.5} sx={{ mb: 1.5 }} flexWrap="wrap" alignItems="center">
          <TextField type="date" size="small" label="Date" InputLabelProps={{ shrink: true }} value={hol.date} onChange={(e) => setHol({ ...hol, date: e.target.value })} />
          <TextField size="small" label="Holiday name" placeholder="e.g. Eid ul Fitr" value={hol.name} onChange={(e) => setHol({ ...hol, name: e.target.value })}
            onKeyDown={(e) => { if (e.key === 'Enter') addHoliday(); }} sx={{ minWidth: 240 }} />
          <Button startIcon={<AddIcon />} onClick={addHoliday} disabled={!hol.date}>Add holiday</Button>
        </Stack>
      )}
      {holidays.length ? (
        <Table size="small" sx={{ mb: 1, maxWidth: 560 }}>
          <TableHead><TableRow><TableCell>Date</TableCell><TableCell>Day</TableCell><TableCell>Holiday</TableCell>{!ro && <TableCell />}</TableRow></TableHead>
          <TableBody>
            {holidays.map((h) => (
              <TableRow key={h.date} sx={{ opacity: h.date < today ? 0.55 : 1 }}>
                <TableCell>{fd(h.date)}</TableCell>
                <TableCell>{DAYS[new Date(`${h.date}T00:00:00`).getDay()]}</TableCell>
                <TableCell>{h.name || 'Holiday'}</TableCell>
                {!ro && <TableCell align="right" sx={{ width: 48 }}><IconButton size="small" onClick={() => setL({ ...l, holidays: holidays.filter((x) => x.date !== h.date) })}><DeleteIcon fontSize="small" /></IconButton></TableCell>}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>No holidays added yet.</Typography>}
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 3 }}>Trips and ignition records on a holiday are flagged "Holiday" at any time of day. Press Save settings after adding or removing holidays.</Typography>
      <Typography fontWeight={800} sx={{ mb: 1 }}>Area (geofence)</Typography>
      <Stack direction="row" gap={2} sx={{ mb: 1 }} flexWrap="wrap">
        <TextField label="Area name" value={l.fenceName} onChange={set('fenceName')} disabled={ro} />
        <TextField type="number" label="Centre latitude" value={l.fenceLat} onChange={set('fenceLat')} disabled={ro} />
        <TextField type="number" label="Centre longitude" value={l.fenceLng} onChange={set('fenceLng')} disabled={ro} />
        <TextField type="number" label="Radius (metres)" value={l.fenceRadius} onChange={set('fenceRadius')} disabled={ro} />
      </Stack>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 3 }}>A position record further than the radius from the centre is flagged "outside". Leave the centre empty to use only the tracker's own geofence records.</Typography>
      <Typography fontWeight={800} sx={{ mb: 1 }}>Fuel sensor and missing data</Typography>
      <Stack direction="row" gap={2} sx={{ mb: 3 }} flexWrap="wrap">
        <TextField type="number" label="Fuel drop (L)" value={l.fuelDrop} onChange={set('fuelDrop')} disabled={ro} helperText="a fall of this much…" />
        <TextField type="number" label="Within (minutes)" value={l.fuelWindow} onChange={set('fuelWindow')} disabled={ro} helperText="…is possible fuel theft" />
        <TextField type="number" label="No data warning after (days)" value={l.noDataDays} onChange={set('noDataDays')} disabled={ro} />
      </Stack>
      {!ro && <Button variant="contained" onClick={() => workshopApi.saveTrackingSettings({ limits: l }).then((r) => onSaved(r.message)).catch((e) => setMsg({ type: 'error', text: errMsg(e) }))}>Save settings</Button>}
    </Paper>
  );
}

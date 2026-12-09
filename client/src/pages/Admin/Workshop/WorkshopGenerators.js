import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, MenuItem, Paper, Stack, Tab, Table,
  TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Typography
} from '@mui/material';
import { Add as AddIcon, Download as DownloadIcon } from '@mui/icons-material';
import * as XLSX from 'xlsx';
import workshopApi, { errMsg } from './workshopApi';
import { RowsEditor } from './workOrderUi';
import { PageHead, Pill, Plate, Section, Tiles, fd, inputDate, nf, pkr, todayInput, usePaged } from './workshopUi';

const GEN_STATUS = ['Standby', 'Running', 'Out of Order', 'Condemned'];
const GEN_STATE = { Standby: 'ok', Running: 'info', 'Out of Order': 'over', Condemned: 'none' };
const ATT = { over: ['over', 'Service overdue'], due: ['due', 'Service due'], ok: ['ok', 'Up to date'] };
const thisMonth = () => todayInput().slice(0, 7);
const monthLabel = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

/** Workshop → Generators: register, run hours, diesel use and service schedule. */
export default function WorkshopGenerators() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'list';
  const openId = params.get('open');
  const [gens, setGens] = useState(null);
  const [logs, setLogs] = useState(null);
  const [tanks, setTanks] = useState([]);
  const [month, setMonth] = useState(thisMonth());
  const [meta, setMeta] = useState(null);
  const [msg, setMsg] = useState(null);
  const [genDlg, setGenDlg] = useState(null);
  const [logDlg, setLogDlg] = useState(null);
  const [svcDlg, setSvcDlg] = useState(null);

  const load = useCallback(() => {
    workshopApi.generators().then((r) => setGens(r.data)).catch((e) => setMsg({ type: 'error', text: errMsg(e) }));
    workshopApi.generatorLogs({ month }).then((r) => setLogs(r.data)).catch(() => {});
    workshopApi.fuelSummary().then((r) => setTanks(r.data.tanks)).catch(() => {});
  }, [month]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { workshopApi.meta().then((r) => setMeta(r.data)).catch(() => {}); }, []);
  useEffect(() => {
    if (openId && gens) setTimeout(() => document.getElementById(`gen-${openId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 100);
  }, [openId, gens]);

  const done = (r) => { setMsg({ type: 'success', text: r.message }); setGenDlg(null); setLogDlg(null); setSvcDlg(null); load(); };
  const fail = (e) => setMsg({ type: 'error', text: errMsg(e) });
  const list = gens || [];
  const logList = (logs || []).filter((l) => !params.get('gen') || l.generator?._id === params.get('gen'));
  const [pageLogs, pageLogsPager] = usePaged(logList);
  const attention = list.filter((g) => g.attention !== 'ok' && g.status !== 'Condemned').length;
  const hrsMonth = (logs || []).reduce((t, l) => t + l.hours, 0);
  const dieselMonth = (logs || []).reduce((t, l) => t + (l.diesel || 0), 0);

  const exportXlsx = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(list.map((g) => ({
      Code: g.code, Name: g.name, kVA: g.kva ?? '', Make: g.make, Model: g.model, 'Serial no.': g.serialNo, Location: g.location, Status: g.status,
      'Run hours': g.hours, 'Diesel logged (L)': g.dieselLogged, 'L/hr': g.lph ?? '', 'Expected L/hr': g.expectedLph ?? '',
      Service: ATT[g.attention][1], 'Next due': g.serviceItems.filter((s) => s.status.state !== 'ok').map((s) => `${s.name}: ${s.status.text}`).join('; ')
    }))), 'Generators');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet((logs || []).map((l) => ({
      Date: fd(l.date), Generator: `${l.generator?.code} — ${l.generator?.name}`, Hours: l.hours, 'Hour meter': l.meter ?? '', 'Diesel (L)': l.diesel,
      Tank: l.tank?.name || '', 'Slip #': l.fuelIssue?.slipNo || '', Reason: l.reason, Operator: l.operator, Notes: l.notes
    }))), 'Run log');
    XLSX.writeFile(wb, `workshop-generators-${month}.xlsx`);
  };

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <PageHead
        title="Generators"
        sub="Run hours, diesel used and the service schedule of each generator. Diesel taken from a workshop tank writes a fuel slip."
        actions={<>
          <Button startIcon={<DownloadIcon />} onClick={exportXlsx} disabled={!gens}>Excel</Button>
          {meta?.canUpdate && <Button variant="outlined" disabled={!list.length} onClick={() => setLogDlg({})}>Log a run</Button>}
          {meta?.canCreate && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setGenDlg({})}>New generator</Button>}
        </>}
      />
      {msg && <Alert severity={msg.type} sx={{ mb: 2 }} onClose={() => setMsg(null)}>{msg.text}</Alert>}
      <Tiles items={[
        ['Generators', list.length, `${list.filter((g) => g.status === 'Running').length} running · ${list.filter((g) => g.status === 'Out of Order').length} out of order`],
        ['Service due', attention, 'due or overdue', attention ? 'due' : 'ok'],
        ['Hours run', nf(hrsMonth), monthLabel(month), null, () => setParams({ tab: 'log' })],
        ['Diesel used', `${nf(dieselMonth)} L`, monthLabel(month), null, () => setParams({ tab: 'log' })]
      ]} />

      <Tabs value={tab} onChange={(e, v) => setParams({ tab: v })} sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
        <Tab value="list" label="Generators" />
        <Tab value="log" label="Run log" />
      </Tabs>

      {tab === 'list' && (!gens ? <LinearProgress /> : (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'repeat(2, 1fr)' }, gap: 1.5 }}>
          {list.map((g) => (
            <Paper key={g._id} id={`gen-${g._id}`} variant="outlined" sx={{ p: 2, outline: openId === g._id ? '2px solid #2563eb' : 'none' }}>
              <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1}>
                <Box>
                  <Stack direction="row" gap={1} alignItems="center"><Plate>{g.code}</Plate><Typography fontWeight={800}>{g.name}</Typography></Stack>
                  <Typography variant="caption" color="text.secondary">{[g.kva && `${g.kva} kVA`, g.make, g.model, g.location].filter(Boolean).join(' · ') || '—'}</Typography>
                </Box>
                <Stack direction="row" gap={0.5}><Pill state={GEN_STATE[g.status]}>{g.status}</Pill><Pill state={ATT[g.attention][0]}>{ATT[g.attention][1]}</Pill></Stack>
              </Stack>
              <Stack direction="row" gap={3} sx={{ my: 1.5 }} flexWrap="wrap">
                <Box><Typography variant="caption" color="text.secondary">Run hours</Typography><Typography variant="h6" fontWeight={800}>{nf(g.hours)}</Typography></Box>
                <Box><Typography variant="caption" color="text.secondary">Diesel / hour</Typography>
                  <Typography variant="h6" fontWeight={800} sx={{ color: g.lphFlag ? 'accent.991b1b' : undefined }}>{g.lph ? `${g.lph} L` : '—'}</Typography>
                  {g.expectedLph && <Typography variant="caption" color="text.secondary">expected {g.expectedLph}</Typography>}</Box>
                <Box><Typography variant="caption" color="text.secondary">Last run</Typography><Typography variant="h6" fontWeight={800}>{g.lastRun ? fd(g.lastRun) : '—'}</Typography></Box>
              </Stack>
              <Table size="small">
                <TableHead><TableRow><TableCell>Service</TableCell><TableCell>Every</TableCell><TableCell>Last done</TableCell><TableCell>Due</TableCell><TableCell>Status</TableCell><TableCell /></TableRow></TableHead>
                <TableBody>
                  {g.serviceItems.map((s) => (
                    <TableRow key={s._id}>
                      <TableCell>{s.name}</TableCell>
                      <TableCell>{nf(s.interval)} {s.basis}</TableCell>
                      <TableCell>{s.basis === 'hrs' ? (s.lastReading !== null && s.lastReading !== undefined ? `${nf(s.lastReading)} hrs` : '—') : fd(s.lastDate)}</TableCell>
                      <TableCell>{s.status.dueText}</TableCell>
                      <TableCell><Pill state={s.status.state}>{s.status.text}</Pill></TableCell>
                      <TableCell align="right">{meta?.canUpdate && <Button size="small" onClick={() => setSvcDlg({ gen: g, item: s })}>Done</Button>}</TableCell>
                    </TableRow>
                  ))}
                  {!g.serviceItems.length && <TableRow><TableCell colSpan={6}><Typography variant="caption" color="text.secondary">No service items. Add them with Update.</Typography></TableCell></TableRow>}
                </TableBody>
              </Table>
              {g.history?.length > 0 && (
                <Box sx={{ mt: 1.5 }}>
                  <Typography variant="caption" fontWeight={700} color="text.secondary">MAINTENANCE HISTORY</Typography>
                  {[...g.history].reverse().slice(0, 4).map((h) => (
                    <Typography key={h._id} variant="body2">{fd(h.date)} · {h.work}{h.hours !== null && h.hours !== undefined ? ` · ${nf(h.hours)} hrs` : ''}{h.cost ? ` · ${pkr(h.cost)}` : ''}{h.by ? ` · ${h.by}` : ''}</Typography>
                  ))}
                </Box>
              )}
              {g.notes && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{g.notes}</Typography>}
              {meta?.canUpdate && (
                <Stack direction="row" gap={0.5} sx={{ mt: 1.5 }}>
                  <Button size="small" variant="contained" onClick={() => setLogDlg({ generator: g._id })} disabled={g.status === 'Condemned'}>Log a run</Button>
                  <Button size="small" onClick={() => setGenDlg(g)}>Update</Button>
                  <Button size="small" onClick={() => setParams({ tab: 'log', gen: g._id })}>Run log</Button>
                </Stack>
              )}
            </Paper>
          ))}
          {!list.length && <Paper variant="outlined" sx={{ p: 4, textAlign: 'center', gridColumn: '1 / -1' }}><Typography color="text.secondary">No generators yet. Add each generator with its hour-meter reading today; the usual service items are added for you.</Typography></Paper>}
        </Box>
      ))}

      {tab === 'log' && (
        <Section title={`Run log — ${monthLabel(month)}`} sub="hours run and diesel used per run; enter the hour-meter reading and the hours are worked out"
          actions={<>
            <TextField select size="small" label="Generator" value={params.get('gen') || ''} onChange={(e) => setParams({ tab: 'log', ...(e.target.value ? { gen: e.target.value } : {}) })} sx={{ minWidth: 200 }}>
              <MenuItem value="">All generators</MenuItem>
              {list.map((g) => <MenuItem key={g._id} value={g._id}>{g.code} — {g.name}</MenuItem>)}
            </TextField>
            <TextField type="month" size="small" label="Month" InputLabelProps={{ shrink: true }} value={month} onChange={(e) => setMonth(e.target.value || thisMonth())} />
          </>}>
          {!logs ? <LinearProgress /> : (
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead><TableRow><TableCell>Date</TableCell><TableCell>Generator</TableCell><TableCell align="right">Hours</TableCell><TableCell align="right">Hour meter</TableCell><TableCell align="right">Diesel</TableCell><TableCell>Fuel slip</TableCell><TableCell>Reason</TableCell><TableCell>Operator</TableCell><TableCell /></TableRow></TableHead>
                <TableBody>
                  {pageLogs.map((l) => (
                    <TableRow key={l._id} hover>
                      <TableCell>{fd(l.date)}</TableCell>
                      <TableCell><Plate>{l.generator?.code}</Plate> {l.generator?.name}</TableCell>
                      <TableCell align="right"><b>{l.hours}</b></TableCell>
                      <TableCell align="right">{l.meter !== null && l.meter !== undefined ? nf(l.meter) : '—'}</TableCell>
                      <TableCell align="right">{l.diesel ? `${nf(l.diesel)} L` : '—'}</TableCell>
                      <TableCell>{l.fuelIssue ? `#${l.fuelIssue.slipNo} · ${l.tank?.name || ''}` : l.diesel ? 'Not from a workshop tank' : '—'}</TableCell>
                      <TableCell>{l.reason || '—'}{l.notes && <Typography variant="caption" color="text.secondary" display="block">{l.notes}</Typography>}</TableCell>
                      <TableCell>{l.operator || '—'}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{meta?.canUpdate && <>
                        <Button size="small" onClick={() => setLogDlg({ ...l, generator: l.generator?._id, tank: l.tank?._id || '' })}>Update</Button>
                        {meta?.canDelete && <Button size="small" color="error" onClick={() => window.confirm('Delete this run? Its fuel slip is deleted too.') && workshopApi.removeGeneratorLog(l._id).then(done).catch(fail)}>Delete</Button>}
                      </>}</TableCell>
                    </TableRow>
                  ))}
                  {!logList.length && <TableRow><TableCell colSpan={9}><Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>No runs logged in {monthLabel(month)}.</Typography></TableCell></TableRow>}
                </TableBody>
              </Table>
              {pageLogsPager}
            </Box>
          )}
        </Section>
      )}

      {genDlg && <GeneratorDialog gen={genDlg} canDelete={meta?.canDelete} onClose={() => setGenDlg(null)} onSaved={done} />}
      {logDlg && <RunLogDialog log={logDlg} gens={list.filter((g) => g.status !== 'Condemned' || g._id === logDlg.generator)} tanks={tanks.filter((t) => t.fuel === 'Diesel')} onClose={() => setLogDlg(null)} onSaved={done} />}
      {svcDlg && <ServiceDoneDialog {...svcDlg} onClose={() => setSvcDlg(null)} onSaved={done} />}
    </Box>
  );
}

const SVC_COLS = [
  { key: 'name', label: 'Service item', width: 170 },
  { key: 'basis', label: 'By', type: 'select', options: ['hrs', 'days'], width: 90, def: 'hrs' },
  { key: 'interval', label: 'Every', type: 'number', width: 90 },
  { key: 'lastReading', label: 'Last at (hrs)', type: 'number', width: 110 },
  { key: 'lastDate', label: 'Last date', width: 140 }
];

function GeneratorDialog({ gen, canDelete, onClose, onSaved }) {
  const [f, setF] = useState({ status: 'Standby', openingHours: 0, ...gen, openingDate: inputDate(gen.openingDate) || todayInput() });
  const [items, setItems] = useState((gen.serviceItems || []).map((s) => ({ _id: s._id, name: s.name, basis: s.basis, interval: s.interval, lastReading: s.lastReading ?? '', lastDate: inputDate(s.lastDate) })));
  const [error, setError] = useState('');
  const save = (fn) => fn().then(onSaved).catch((e) => setError(errMsg(e)));
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{gen._id ? `Update ${gen.code} — ${gen.name}` : 'New generator'}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack gap={2} sx={{ mt: 1 }}>
          <Stack direction="row" gap={2}>
            <TextField label="Name" required value={f.name || ''} onChange={set('name')} sx={{ flex: 2 }} placeholder="e.g. Taj Villas 250 kVA" />
            <TextField type="number" label="kVA" value={f.kva ?? ''} onChange={set('kva')} sx={{ flex: 1 }} />
            <TextField select label="Status" value={f.status} onChange={set('status')} sx={{ flex: 1 }}>{GEN_STATUS.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}</TextField>
          </Stack>
          <Stack direction="row" gap={2}>
            <TextField label="Make" value={f.make || ''} onChange={set('make')} sx={{ flex: 1 }} />
            <TextField label="Model" value={f.model || ''} onChange={set('model')} sx={{ flex: 1 }} />
            <TextField label="Serial no." value={f.serialNo || ''} onChange={set('serialNo')} sx={{ flex: 1 }} />
          </Stack>
          <Stack direction="row" gap={2}>
            <TextField label="Location" value={f.location || ''} onChange={set('location')} sx={{ flex: 2 }} />
            <TextField type="number" label="Hour meter on opening date" value={f.openingHours} onChange={set('openingHours')} sx={{ flex: 1 }} helperText={gen._id ? `Now ${nf(gen.hours)} hrs with logged runs` : ''} />
            <TextField type="date" label="Opening date" InputLabelProps={{ shrink: true }} value={f.openingDate} onChange={set('openingDate')} sx={{ flex: 1 }} />
            <TextField type="number" label="Expected diesel (L/hr)" value={f.expectedLph ?? ''} onChange={set('expectedLph')} sx={{ flex: 1 }} />
          </Stack>
          <TextField label="Notes" value={f.notes || ''} onChange={set('notes')} />
          {gen._id ? (
            <Box>
              <Typography fontWeight={700} sx={{ mb: 1 }}>Service schedule</Typography>
              <RowsEditor rows={items} onChange={setItems} cols={SVC_COLS} addLabel="Add service item" />
              <Typography variant="caption" color="text.secondary">Last date as YYYY-MM-DD. Hour-based items use "Last at", day-based items use "Last date".</Typography>
            </Box>
          ) : <Alert severity="info">Engine oil, oil filter, fuel filter, air filter, coolant and battery check are added, counted from today. Change them after saving.</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        {gen._id && canDelete && <Button color="error" sx={{ mr: 'auto' }} onClick={() => window.confirm(`Remove ${gen.name} from the list? Its logs are kept.`) && save(() => workshopApi.removeGenerator(gen._id))}>Remove</Button>}
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!String(f.name || '').trim()} onClick={() => save(() => workshopApi.saveGenerator({
          _id: f._id, name: f.name, kva: f.kva, status: f.status, make: f.make, model: f.model, serialNo: f.serialNo, location: f.location,
          openingHours: f.openingHours, openingDate: f.openingDate, expectedLph: f.expectedLph, notes: f.notes,
          ...(gen._id ? { serviceItems: items } : {})
        }))}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

function RunLogDialog({ log, gens, tanks, onClose, onSaved }) {
  const [f, setF] = useState(() => ({
    generator: log.generator || (gens.length === 1 ? gens[0]._id : ''), mode: log._id && log.meter === null ? 'hours' : 'meter',
    hours: log.hours ?? '', meter: log.meter ?? '', diesel: log.diesel || '', tank: log._id ? (log.tank || '') : (tanks.length === 1 ? tanks[0]._id : ''),
    operator: log.operator || '', reason: log.reason || '', notes: log.notes || '', status: '', date: inputDate(log.date) || todayInput()
  }));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const g = gens.find((x) => x._id === f.generator);
  const prior = g ? g.hours - (log._id && log.generator === g._id ? log.hours : 0) : 0;
  const hoursFromMeter = f.meter !== '' && g ? Math.round((Number(f.meter) - prior) * 10) / 10 : null;
  const tank = tanks.find((t) => t._id === f.tank);
  const save = async () => {
    setBusy(true); setError('');
    try {
      onSaved(await workshopApi.saveGeneratorLog({
        _id: log._id, generator: f.generator, date: f.date, ...(f.mode === 'meter' ? { meter: f.meter, hours: null } : { hours: f.hours, meter: null }),
        diesel: f.diesel, tank: Number(f.diesel) > 0 ? f.tank : '', operator: f.operator, reason: f.reason, notes: f.notes, status: f.status || undefined
      }));
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{log._id ? 'Update run' : 'Log a generator run'}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack gap={2} sx={{ mt: 1 }}>
          <Stack direction="row" gap={2}>
            <TextField select label="Generator" required value={f.generator} onChange={(e) => setF({ ...f, generator: e.target.value })} sx={{ flex: 1 }}
              helperText={g ? `Hour meter now ${nf(g.hours)}` : ''}>
              {gens.map((x) => <MenuItem key={x._id} value={x._id}>{x.code} — {x.name}</MenuItem>)}
            </TextField>
            <TextField type="date" label="Date" InputLabelProps={{ shrink: true }} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
          </Stack>
          <Stack direction="row" gap={2} alignItems="flex-start">
            <TextField select label="Enter" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })} sx={{ width: 190 }}>
              <MenuItem value="meter">Hour-meter reading</MenuItem><MenuItem value="hours">Hours run</MenuItem>
            </TextField>
            {f.mode === 'meter'
              ? <TextField type="number" label="Hour meter after the run" value={f.meter} onChange={(e) => setF({ ...f, meter: e.target.value })} sx={{ flex: 1 }}
                  error={hoursFromMeter !== null && hoursFromMeter < 0} helperText={hoursFromMeter !== null ? (hoursFromMeter < 0 ? `Lower than ${nf(prior)}` : `= ${hoursFromMeter} hrs run`) : ' '} />
              : <TextField type="number" label="Hours run" value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })} sx={{ flex: 1 }} />}
          </Stack>
          <Stack direction="row" gap={2}>
            <TextField type="number" label="Diesel filled (L)" value={f.diesel} onChange={(e) => setF({ ...f, diesel: e.target.value })} sx={{ flex: 1 }} />
            <TextField select label="From tank" value={f.tank} onChange={(e) => setF({ ...f, tank: e.target.value })} sx={{ flex: 1 }} disabled={!(Number(f.diesel) > 0)}
              helperText={tank ? `${nf(tank.stock)} L in tank · a fuel slip is written` : 'Not from a workshop tank: no slip'}>
              <MenuItem value="">Not from a workshop tank</MenuItem>
              {tanks.map((t) => <MenuItem key={t._id} value={t._id}>{t.name} — {nf(t.stock)} L</MenuItem>)}
            </TextField>
          </Stack>
          <Stack direction="row" gap={2}>
            <TextField label="Reason" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} sx={{ flex: 1 }} placeholder="Load-shedding, test run, event…" />
            <TextField label="Operator" value={f.operator} onChange={(e) => setF({ ...f, operator: e.target.value })} sx={{ flex: 1 }} />
          </Stack>
          <Stack direction="row" gap={2}>
            <TextField label="Notes" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} sx={{ flex: 2 }} />
            <TextField select label="Status after the run" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} sx={{ flex: 1 }}>
              <MenuItem value="">No change</MenuItem>
              {['Standby', 'Running', 'Out of Order'].map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
            </TextField>
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={busy || !f.generator || (f.mode === 'meter' ? f.meter === '' || hoursFromMeter < 0 : f.hours === '')} onClick={save}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

function ServiceDoneDialog({ gen, item, onClose, onSaved }) {
  const [f, setF] = useState({ date: todayInput(), reading: gen.hours, cost: '', by: '', notes: '' });
  const [error, setError] = useState('');
  return (
    <Dialog open onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{item.name} done — {gen.name}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack gap={2} sx={{ mt: 1 }}>
          <TextField type="date" label="Date" InputLabelProps={{ shrink: true }} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
          {item.basis === 'hrs' && <TextField type="number" label="Hour meter" value={f.reading} onChange={(e) => setF({ ...f, reading: e.target.value })} />}
          <TextField type="number" label="Cost (PKR)" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value })} />
          <TextField label="Done by" value={f.by} onChange={(e) => setF({ ...f, by: e.target.value })} />
          <TextField label="Notes" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={() => workshopApi.generatorServiceDone(gen._id, item._id, f).then(onSaved).catch((e) => setError(errMsg(e)))}>Mark as done</Button>
      </DialogActions>
    </Dialog>
  );
}

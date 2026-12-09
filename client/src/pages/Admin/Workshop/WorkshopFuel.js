import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Alert, Autocomplete, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, LinearProgress, MenuItem,
  Paper, Stack, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, ToggleButton, ToggleButtonGroup, Typography
} from '@mui/material';
import { Add as AddIcon, Download as DownloadIcon, LocalGasStation as PumpIcon } from '@mui/icons-material';
import * as XLSX from 'xlsx';
import workshopApi, { errMsg } from './workshopApi';
import { PageHead, Pill, Plate, Section, Tiles, fd, inputDate, nf, pkr, todayInput, usePaged } from './workshopUi';

const thisMonth = () => todayInput().slice(0, 7);
const monthLabel = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
const who = (u) => (u ? `${u.firstName || ''} ${u.lastName || ''}`.trim() : '');
const target = (s) => (s.vehicle ? <><Plate>{s.vehicle.plate}</Plate> {s.vehicle.name}</> : s.generator ? <><Plate>{s.generator.code}</Plate> {s.generator.name}</> : '—');
const targetText = (s) => (s.vehicle ? `${s.vehicle.plate} — ${s.vehicle.name}` : s.generator ? `${s.generator.code} — ${s.generator.name}` : '');

/** Fuel tank gauge card */
function TankCard({ t, onReceive, onIssue, onEdit, canUpdate }) {
  const low = t.percent < (t.lowPercent ?? 20);
  const colour = t.percent < 10 ? '#dc2626' : low ? '#d97706' : t.fuel === 'Diesel' ? '#0f766e' : '#2563eb';
  return (
    <Paper variant="outlined" sx={{ p: 2, display: 'flex', gap: 2, alignItems: 'stretch' }}>
      <Box sx={{ width: 34, borderRadius: 1, border: (t) => `2px solid ${t.palette.divider}`, position: 'relative', overflow: 'hidden', flexShrink: 0, minHeight: 110 }}>
        <Box sx={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: `${t.percent}%`, bgcolor: colour, transition: 'height .4s' }} />
        <Box sx={{ position: 'absolute', left: 0, right: 0, bottom: `${t.lowPercent ?? 20}%`, borderTop: '1px dashed #64748b' }} />
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="flex-start" gap={1}>
          <Box>
            <Typography fontWeight={800}>{t.name}</Typography>
            <Typography variant="caption" color="text.secondary">{t.fuel}{t.location ? ` · ${t.location}` : ''} · {pkr(t.rate)}/L</Typography>
          </Box>
          <Pill state={t.percent < 10 ? 'over' : low ? 'due' : 'ok'}>{t.percent}%</Pill>
        </Stack>
        <Typography variant="h5" fontWeight={800} sx={{ color: colour, mt: 0.5 }}>{nf(t.stock)} L <Typography component="span" variant="body2" color="text.secondary">of {nf(t.capacity)} L</Typography></Typography>
        <Typography variant="caption" color="text.secondary" display="block">This month: {nf(t.issuedLitres)} L issued ({t.slips} slips, {pkr(t.issuedAmount)}) · {nf(t.receivedLitres)} L received</Typography>
        {canUpdate && (
          <Stack direction="row" gap={0.5} sx={{ mt: 1 }} flexWrap="wrap">
            <Button size="small" variant="contained" onClick={onIssue} disabled={t.stock <= 0}>Issue fuel</Button>
            <Button size="small" variant="outlined" onClick={onReceive}>Tanker received</Button>
            <Button size="small" onClick={onEdit}>Update tank</Button>
          </Stack>
        )}
      </Box>
    </Paper>
  );
}

/** Workshop → Fuel: tanks, fuel slips, tanker receipts and the fuel average check. */
export default function WorkshopFuel() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') || 'slips';
  const [month, setMonth] = useState(thisMonth());
  const [summary, setSummary] = useState(null);
  const [slips, setSlips] = useState(null);
  const [receipts, setReceipts] = useState(null);
  const [averages, setAverages] = useState(null);
  const [days, setDays] = useState(90);
  const [meta, setMeta] = useState(null);
  const [search, setSearch] = useState('');
  const [msg, setMsg] = useState(null);
  const [tankDlg, setTankDlg] = useState(null);
  const [slipDlg, setSlipDlg] = useState(null);
  const [recDlg, setRecDlg] = useState(null);

  const load = useCallback(() => {
    workshopApi.fuelSummary(month).then((r) => setSummary(r.data)).catch((e) => setMsg({ type: 'error', text: errMsg(e) }));
    workshopApi.fuelIssues({ month }).then((r) => setSlips(r.data)).catch(() => {});
    workshopApi.fuelReceipts({ month }).then((r) => setReceipts(r.data)).catch(() => {});
  }, [month]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { workshopApi.meta().then((r) => setMeta(r.data)).catch(() => {}); }, []);
  useEffect(() => { setAverages(null); workshopApi.fuelAverages({ days }).then((r) => setAverages(r.data)).catch(() => {}); }, [days, slips]);

  const tanks = summary?.tanks || [];
  const done = (r) => { setMsg({ type: 'success', text: r.message }); setTankDlg(null); setSlipDlg(null); setRecDlg(null); load(); };
  const fail = (e) => setMsg({ type: 'error', text: errMsg(e) });
  const q = search.toLowerCase();
  const slipList = (slips || []).filter((s) => !q || `${s.slipNo} ${targetText(s)} ${s.driver?.name || s.driverName} ${s.tank?.name}`.toLowerCase().includes(q));
  const totalL = (slips || []).reduce((t, s) => t + s.litres, 0);
  const totalAmt = (slips || []).reduce((t, s) => t + (s.amount || 0), 0);
  const flagged = (averages || []).filter((a) => a.average?.flag).length;
  const lowTanks = tanks.filter((t) => t.percent < (t.lowPercent ?? 20)).length;

  const [pageSlips, pageSlipsPager] = usePaged(slipList);
  const [pageReceipts, pageReceiptsPager] = usePaged(receipts);
  const [pageAverages, pageAveragesPager] = usePaged(averages);
  const exportXlsx = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet((slips || []).map((s) => ({
      'Slip #': s.slipNo, Date: fd(s.date), Tank: s.tank?.name, Fuel: s.tank?.fuel, 'Vehicle / generator': targetText(s), Driver: s.driver?.name || s.driverName,
      Reading: s.reading ?? '', Litres: s.litres, Rate: s.rate, Amount: s.amount, 'Issued by': s.issuedBy, Notes: s.notes
    }))), 'Fuel slips');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet((receipts || []).map((r) => ({
      Date: fd(r.date), Tank: r.tank?.name, Litres: r.litres, Rate: r.rate, Amount: r.amount, Supplier: r.supplier, 'Bill / DC no.': r.ref, Notes: r.notes
    }))), 'Tanker receipts');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet((averages || []).map((a) => ({
      Vehicle: `${a.vehicle.plate} — ${a.vehicle.name}`, Department: a.vehicle.department, Slips: a.slips, Litres: a.litres, Amount: a.amount,
      Distance: a.average?.dist ?? '', Average: a.average ? `${a.average.avg} ${a.average.unitLbl}` : 'Not enough readings',
      Expected: a.average?.expected ?? a.vehicle.expectedAverage ?? '', Check: a.average?.flag ? 'HIGH FUEL USE' : ''
    }))), 'Average check');
    XLSX.writeFile(wb, `workshop-fuel-${month}.xlsx`);
  };

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <PageHead
        title="Fuel"
        sub="Petrol and diesel tanks, fuel slips to vehicles and generators, tanker receipts, and the fuel average check against each vehicle's expected average."
        actions={<>
          <TextField type="month" size="small" label="Month" InputLabelProps={{ shrink: true }} value={month} onChange={(e) => setMonth(e.target.value || thisMonth())} />
          <Button startIcon={<DownloadIcon />} onClick={exportXlsx} disabled={!slips}>Excel</Button>
          {meta?.canUpdate && <Button variant="contained" startIcon={<PumpIcon />} disabled={!tanks.length} onClick={() => setSlipDlg({})}>New fuel slip</Button>}
        </>}
      />
      {msg && <Alert severity={msg.type} sx={{ mb: 2 }} onClose={() => setMsg(null)}>{msg.text}</Alert>}
      <Tiles items={[
        ['Fuel issued', `${nf(totalL)} L`, `${slips?.length ?? 0} slips in ${monthLabel(month)}`],
        ['Fuel cost', pkr(totalAmt), 'at the tank rate on each slip'],
        ['Tanks low', lowTanks, 'below their warning level', lowTanks ? 'due' : 'ok'],
        ['High fuel use', flagged, `vehicles >15% worse than expected (${days} days)`, flagged ? 'over' : 'ok', () => setParams({ tab: 'average' })]
      ]} />

      {!summary ? <LinearProgress /> : (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(2, 1fr)', xl: 'repeat(3, 1fr)' }, gap: 1.5, mb: 2 }}>
          {tanks.map((t) => (
            <TankCard key={t._id} t={t} canUpdate={meta?.canUpdate}
              onIssue={() => setSlipDlg({ tank: t._id })} onReceive={() => setRecDlg({ tank: t._id, rate: t.rate })} onEdit={() => setTankDlg(t)} />
          ))}
          {meta?.canCreate && (
            <Paper variant="outlined" sx={{ p: 2, display: 'flex', alignItems: 'center', justifyContent: 'center', borderStyle: 'dashed', minHeight: 140 }}>
              <Stack alignItems="center" gap={1}>
                {!tanks.length && <Typography color="text.secondary" textAlign="center">No fuel tanks yet. Add the workshop's petrol and diesel tanks with their stock today.</Typography>}
                <Button startIcon={<AddIcon />} onClick={() => setTankDlg({})}>Add fuel tank</Button>
              </Stack>
            </Paper>
          )}
        </Box>
      )}

      <Tabs value={tab} onChange={(e, v) => setParams({ tab: v })} sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
        <Tab value="slips" label="Fuel slips" />
        <Tab value="receipts" label="Tanker receipts" />
        <Tab value="average" label={flagged ? `Average check (${flagged})` : 'Average check'} />
      </Tabs>

      {tab === 'slips' && (
        <Section title={`Fuel slips — ${monthLabel(month)}`} sub="a vehicle slip with a meter reading also goes into the mileage log; generator run logs write their own slips"
          actions={<TextField size="small" placeholder="Search slip, vehicle, driver" value={search} onChange={(e) => setSearch(e.target.value)} />}>
          {!slips ? <LinearProgress /> : (
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead><TableRow><TableCell>Slip #</TableCell><TableCell>Date</TableCell><TableCell>Vehicle / generator</TableCell><TableCell>Driver</TableCell><TableCell align="right">Reading</TableCell><TableCell align="right">Litres</TableCell><TableCell align="right">Amount</TableCell><TableCell>Tank</TableCell><TableCell /></TableRow></TableHead>
                <TableBody>
                  {pageSlips.map((s) => (
                    <TableRow key={s._id} hover>
                      <TableCell><b>#{s.slipNo}</b></TableCell>
                      <TableCell>{fd(s.date)}</TableCell>
                      <TableCell sx={{ cursor: s.vehicle ? 'pointer' : 'default' }} onClick={() => s.vehicle && navigate(`/admin/workshop/vehicles/${s.vehicle._id}?tab=fuel`)}>{target(s)}</TableCell>
                      <TableCell>{s.driver?.name || s.driverName || '—'}</TableCell>
                      <TableCell align="right">{s.reading !== null && s.reading !== undefined ? `${nf(s.reading)} ${s.vehicle?.unit || ''}` : '—'}</TableCell>
                      <TableCell align="right"><b>{nf(s.litres)}</b></TableCell>
                      <TableCell align="right">{nf(s.amount)}</TableCell>
                      <TableCell>{s.tank?.name}{s.issuedBy && <Typography variant="caption" color="text.secondary" display="block">by {s.issuedBy}</Typography>}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                        {s.genLog ? <Typography variant="caption" color="text.secondary">From run log</Typography> : meta?.canUpdate && <>
                          <Button size="small" onClick={() => setSlipDlg(s)}>Update</Button>
                          {meta?.canDelete && <Button size="small" color="error" onClick={() => window.confirm(`Delete slip #${s.slipNo}? The tank stock is put back.`) && workshopApi.removeFuelIssue(s._id).then(done).catch(fail)}>Delete</Button>}
                        </>}
                      </TableCell>
                    </TableRow>
                  ))}
                  {!slipList.length && <TableRow><TableCell colSpan={9}><Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>{slips.length ? 'No slip matches the search.' : `No fuel issued in ${monthLabel(month)}.`}</Typography></TableCell></TableRow>}
                </TableBody>
              </Table>
              {pageSlipsPager}
            </Box>
          )}
        </Section>
      )}

      {tab === 'receipts' && (
        <Section title={`Tanker receipts — ${monthLabel(month)}`} sub="fuel received into the tanks; the newest rate becomes the tank rate for new slips"
          actions={meta?.canUpdate && <Button size="small" variant="outlined" disabled={!tanks.length} onClick={() => setRecDlg({})}>+ Tanker received</Button>}>
          {!receipts ? <LinearProgress /> : (
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead><TableRow><TableCell>Date</TableCell><TableCell>Tank</TableCell><TableCell align="right">Litres</TableCell><TableCell align="right">Rate</TableCell><TableCell align="right">Amount</TableCell><TableCell>Supplier</TableCell><TableCell>Bill / DC no.</TableCell><TableCell>By</TableCell><TableCell /></TableRow></TableHead>
                <TableBody>
                  {pageReceipts.map((r) => (
                    <TableRow key={r._id} hover>
                      <TableCell>{fd(r.date)}</TableCell><TableCell>{r.tank?.name}</TableCell>
                      <TableCell align="right"><b>{nf(r.litres)}</b></TableCell><TableCell align="right">{nf(r.rate)}</TableCell><TableCell align="right">{nf(r.amount)}</TableCell>
                      <TableCell>{r.supplier || '—'}</TableCell><TableCell>{r.ref || '—'}{r.notes && <Typography variant="caption" color="text.secondary" display="block">{r.notes}</Typography>}</TableCell>
                      <TableCell>{who(r.enteredBy)}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{meta?.canUpdate && <>
                        <Button size="small" onClick={() => setRecDlg({ ...r, tank: r.tank?._id })}>Update</Button>
                        {meta?.canDelete && <Button size="small" color="error" onClick={() => window.confirm('Delete this receipt? The litres come off the tank stock.') && workshopApi.removeFuelReceipt(r._id).then(done).catch(fail)}>Delete</Button>}
                      </>}</TableCell>
                    </TableRow>
                  ))}
                  {!receipts.length && <TableRow><TableCell colSpan={9}><Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>No tanker received in {monthLabel(month)}.</Typography></TableCell></TableRow>}
                </TableBody>
              </Table>
              {pageReceiptsPager}
            </Box>
          )}
        </Section>
      )}

      {tab === 'average' && (
        <Section title="Fuel average check" sub="distance between the first and last fill ÷ litres filled after the first; flagged when more than 15% worse than the vehicle's expected average (set it on the vehicle)"
          actions={<ToggleButtonGroup size="small" exclusive value={days} onChange={(e, v) => v && setDays(v)}>
            {[30, 90, 180, 365].map((d) => <ToggleButton key={d} value={d}>{d} days</ToggleButton>)}
          </ToggleButtonGroup>}>
          {!averages ? <LinearProgress /> : (
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small">
                <TableHead><TableRow><TableCell>Vehicle</TableCell><TableCell>Department</TableCell><TableCell align="right">Slips</TableCell><TableCell align="right">Litres</TableCell><TableCell align="right">Amount</TableCell><TableCell align="right">Distance</TableCell><TableCell align="right">Average</TableCell><TableCell align="right">Expected</TableCell><TableCell>Check</TableCell></TableRow></TableHead>
                <TableBody>
                  {pageAverages.map((a) => (
                    <TableRow key={a.vehicle._id} hover sx={{ cursor: 'pointer', bgcolor: a.average?.flag ? 'tint.red' : undefined }} onClick={() => navigate(`/admin/workshop/vehicles/${a.vehicle._id}?tab=fuel`)}>
                      <TableCell><Plate>{a.vehicle.plate}</Plate> {a.vehicle.name}</TableCell>
                      <TableCell>{a.vehicle.department || '—'}</TableCell>
                      <TableCell align="right">{a.slips}</TableCell><TableCell align="right">{nf(a.litres)}</TableCell><TableCell align="right">{nf(a.amount)}</TableCell>
                      <TableCell align="right">{a.average ? `${nf(a.average.dist)} ${a.vehicle.unit === 'HRS' ? 'hrs' : 'km'}` : '—'}</TableCell>
                      <TableCell align="right"><b>{a.average ? `${a.average.avg} ${a.average.unitLbl}` : '—'}</b></TableCell>
                      <TableCell align="right">{a.average?.expected ?? a.vehicle.expectedAverage ?? '—'}</TableCell>
                      <TableCell>{!a.average ? <Pill>Needs 2 readings</Pill> : a.average.flag ? <Pill state="over">High fuel use</Pill> : a.average.expected ? <Pill state="ok">OK</Pill> : <Pill>No expected average</Pill>}</TableCell>
                    </TableRow>
                  ))}
                  {!averages.length && <TableRow><TableCell colSpan={9}><Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>No vehicle fuel slips in the last {days} days.</Typography></TableCell></TableRow>}
                </TableBody>
              </Table>
              {pageAveragesPager}
            </Box>
          )}
        </Section>
      )}

      {tankDlg && <TankDialog tank={tankDlg} canDelete={meta?.canDelete} onClose={() => setTankDlg(null)} onSaved={done} />}
      {slipDlg && <SlipDialog slip={slipDlg} tanks={tanks} drivers={meta?.drivers || []} onClose={() => setSlipDlg(null)} onSaved={done} />}
      {recDlg && <ReceiptDialog rec={recDlg} tanks={tanks} onClose={() => setRecDlg(null)} onSaved={done} />}
    </Box>
  );
}

function TankDialog({ tank, canDelete, onClose, onSaved }) {
  const [f, setF] = useState({ fuel: 'Diesel', capacity: '', opening: 0, rate: '', lowPercent: 20, location: '', ...tank, openingDate: inputDate(tank.openingDate) || todayInput() });
  const [error, setError] = useState('');
  const save = (fn) => fn().then(onSaved).catch((e) => setError(errMsg(e)));
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{tank._id ? `Update tank — ${tank.name}` : 'New fuel tank'}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack gap={2} sx={{ mt: 1 }}>
          <Stack direction="row" gap={2}>
            <TextField label="Tank name" required value={f.name || ''} onChange={(e) => setF({ ...f, name: e.target.value })} sx={{ flex: 1 }} placeholder="e.g. Workshop diesel tank" />
            <TextField select label="Fuel" value={f.fuel} onChange={(e) => setF({ ...f, fuel: e.target.value })} sx={{ width: 140 }}>
              <MenuItem value="Diesel">Diesel</MenuItem><MenuItem value="Petrol">Petrol</MenuItem>
            </TextField>
          </Stack>
          <Stack direction="row" gap={2}>
            <TextField type="number" label="Capacity (L)" required value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} />
            <TextField type="number" label="Stock on opening date (L)" value={f.opening} onChange={(e) => setF({ ...f, opening: e.target.value })} />
            <TextField type="date" label="Opening date" InputLabelProps={{ shrink: true }} value={f.openingDate} onChange={(e) => setF({ ...f, openingDate: e.target.value })} />
          </Stack>
          <Stack direction="row" gap={2}>
            <TextField type="number" label="Rate (PKR / L)" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} helperText="Updated by each tanker receipt" />
            <TextField type="number" label="Warn below (%)" value={f.lowPercent} onChange={(e) => setF({ ...f, lowPercent: e.target.value })} />
            <TextField label="Location" value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} />
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions>
        {tank._id && canDelete && <Button color="error" sx={{ mr: 'auto' }} onClick={() => window.confirm(`Remove ${tank.name}? A tank with slips or receipts is closed and its records kept.`) && save(() => workshopApi.removeTank(tank._id))}>Remove tank</Button>}
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!String(f.name || '').trim() || !(Number(f.capacity) > 0)} onClick={() => save(() => workshopApi.saveTank({
          _id: f._id, name: f.name, fuel: f.fuel, capacity: f.capacity, opening: f.opening, openingDate: f.openingDate, rate: f.rate, lowPercent: f.lowPercent, location: f.location
        }))}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Fuel slip to a vehicle or a generator. */
function SlipDialog({ slip, tanks, drivers, onClose, onSaved }) {
  const [vehicles, setVehicles] = useState([]);
  const [gens, setGens] = useState([]);
  const [f, setF] = useState(() => ({
    to: slip.generator ? 'generator' : 'vehicle', tank: slip.tank?._id || slip.tank || (tanks.length === 1 ? tanks[0]._id : ''),
    vehicle: slip.vehicle?._id || slip.vehicle || '', generator: slip.generator?._id || slip.generator || '', driver: slip.driver?._id || slip.driver || '',
    driverName: slip.driverName || '', reading: slip.reading ?? '', litres: slip.litres ?? '', issuedBy: slip.issuedBy || '', notes: slip.notes || '',
    date: inputDate(slip.date) || todayInput(), force: false
  }));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    workshopApi.vehicles({}).then((r) => setVehicles(r.data.filter((v) => v.status !== 'Condemned' || v._id === f.vehicle))).catch(() => {});
    workshopApi.generators().then((r) => setGens(r.data)).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const tank = tanks.find((t) => t._id === f.tank);
  const veh = vehicles.find((v) => v._id === f.vehicle) || null;
  const avail = tank ? tank.stock + (slip._id && (slip.tank?._id || slip.tank) === tank._id ? slip.litres : 0) : 0;
  const fuelMismatch = veh && tank && ['Petrol', 'Diesel'].includes(veh.fuel) && veh.fuel !== tank.fuel;
  const pickVehicle = (v) => {
    const d = v?.driver ? drivers.find((x) => x._id === (v.driver._id || v.driver)) : null;
    setF((x) => ({ ...x, vehicle: v?._id || '', driver: d?._id || x.driver }));
  };
  const save = async () => {
    setBusy(true); setError('');
    try {
      const body = { _id: slip._id, date: f.date, tank: f.tank, litres: f.litres, issuedBy: f.issuedBy, notes: f.notes, force: f.force };
      if (f.to === 'vehicle') Object.assign(body, { vehicle: f.vehicle, reading: f.reading, driver: f.driver || null, driverName: f.driver ? '' : f.driverName });
      else Object.assign(body, { generator: f.generator });
      onSaved(await workshopApi.saveFuelIssue(body));
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };
  const ok = f.tank && Number(f.litres) > 0 && (f.to === 'vehicle' ? f.vehicle : f.generator);
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{slip._id ? `Update fuel slip #${slip.slipNo}` : 'New fuel slip'}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack gap={2} sx={{ mt: 1 }}>
          <Stack direction="row" gap={2} alignItems="center">
            <ToggleButtonGroup size="small" exclusive value={f.to} onChange={(e, v) => v && setF({ ...f, to: v })}>
              <ToggleButton value="vehicle">Vehicle / machine</ToggleButton><ToggleButton value="generator">Generator</ToggleButton>
            </ToggleButtonGroup>
            <TextField type="date" size="small" label="Date" InputLabelProps={{ shrink: true }} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} sx={{ ml: 'auto' }} />
          </Stack>
          <TextField select label="From tank" required value={f.tank} onChange={(e) => setF({ ...f, tank: e.target.value })}
            helperText={tank ? `${nf(avail)} L available · ${pkr(tank.rate)}/L` : ''}>
            {tanks.map((t) => <MenuItem key={t._id} value={t._id}>{t.name} ({t.fuel}) — {nf(t.stock)} L</MenuItem>)}
          </TextField>
          {f.to === 'vehicle' ? <>
            <Autocomplete options={vehicles} value={veh} onChange={(e, v) => pickVehicle(v)}
              getOptionLabel={(v) => `${v.plate} — ${v.name}${v.department ? ` (${v.department})` : ''}`} isOptionEqualToValue={(a, b) => a._id === b._id}
              renderInput={(p) => <TextField {...p} label="Vehicle / machine" required helperText={veh ? `${veh.fuel || 'Fuel not recorded'} · last reading ${veh.reading !== null && veh.reading !== undefined ? `${nf(veh.reading)} ${veh.unit}` : '—'}` : ''} />} />
            {fuelMismatch && <Alert severity="warning">{veh.plate} runs on {veh.fuel}, but this tank holds {tank.fuel}.</Alert>}
            <Stack direction="row" gap={2}>
              <TextField type="number" label={`Meter reading (${veh?.unit || 'KM'})`} value={f.reading} onChange={(e) => setF({ ...f, reading: e.target.value })} sx={{ flex: 1 }} helperText="Needed for the fuel average" />
              <TextField type="number" label="Litres" required value={f.litres} onChange={(e) => setF({ ...f, litres: e.target.value })} sx={{ flex: 1 }}
                helperText={tank && Number(f.litres) > 0 ? pkr(Number(f.litres) * tank.rate) : ' '} error={Number(f.litres) > avail} />
            </Stack>
            <Stack direction="row" gap={2}>
              <TextField select label="Driver" value={f.driver} onChange={(e) => setF({ ...f, driver: e.target.value })} sx={{ flex: 1 }}>
                <MenuItem value="">Other / not listed</MenuItem>
                {drivers.map((d) => <MenuItem key={d._id} value={d._id}>{d.name}</MenuItem>)}
              </TextField>
              {!f.driver && <TextField label="Driver name" value={f.driverName} onChange={(e) => setF({ ...f, driverName: e.target.value })} sx={{ flex: 1 }} />}
            </Stack>
            {slip._id || f.reading !== '' ? <FormControlLabel control={<Checkbox size="small" checked={f.force} onChange={(e) => setF({ ...f, force: e.target.checked })} />} label="Save anyway if the reading does not fit the mileage log (meter changed / reset)" /> : null}
          </> : <>
            <TextField select label="Generator" required value={f.generator} onChange={(e) => setF({ ...f, generator: e.target.value })}>
              {gens.map((g) => <MenuItem key={g._id} value={g._id}>{g.code} — {g.name}{g.location ? ` (${g.location})` : ''}</MenuItem>)}
            </TextField>
            <TextField type="number" label="Litres" required value={f.litres} onChange={(e) => setF({ ...f, litres: e.target.value })}
              helperText={tank && Number(f.litres) > 0 ? pkr(Number(f.litres) * tank.rate) : 'To log hours run as well, use Generators → Log a run'} error={Number(f.litres) > avail} />
          </>}
          <Stack direction="row" gap={2}>
            <TextField label="Issued by (pump attendant)" value={f.issuedBy} onChange={(e) => setF({ ...f, issuedBy: e.target.value })} sx={{ flex: 1 }} />
            <TextField label="Notes" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} sx={{ flex: 1 }} />
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={busy || !ok || Number(f.litres) > avail} onClick={save}>{slip._id ? 'Save' : 'Issue fuel'}</Button>
      </DialogActions>
    </Dialog>
  );
}

function ReceiptDialog({ rec, tanks, onClose, onSaved }) {
  const [f, setF] = useState({ tank: tanks.length === 1 ? tanks[0]._id : '', litres: '', supplier: '', ref: '', notes: '', ...rec, rate: rec.rate ?? '', date: inputDate(rec.date) || todayInput() });
  const [error, setError] = useState('');
  const tank = tanks.find((t) => t._id === f.tank);
  const room = tank ? tank.capacity - tank.stock + (rec._id && rec.tank === tank._id ? rec.litres : 0) : 0;
  const amount = useMemo(() => (Number(f.litres) || 0) * (Number(f.rate) || 0), [f.litres, f.rate]);
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{rec._id ? 'Update tanker receipt' : 'Tanker received'}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        <Stack gap={2} sx={{ mt: 1 }}>
          <Stack direction="row" gap={2}>
            <TextField select label="Into tank" required value={f.tank} onChange={(e) => setF({ ...f, tank: e.target.value, rate: f.rate || tanks.find((t) => t._id === e.target.value)?.rate || '' })} sx={{ flex: 1 }}
              helperText={tank ? `Room for ${nf(room)} L` : ''}>
              {tanks.map((t) => <MenuItem key={t._id} value={t._id}>{t.name} ({t.fuel})</MenuItem>)}
            </TextField>
            <TextField type="date" label="Date" InputLabelProps={{ shrink: true }} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
          </Stack>
          <Stack direction="row" gap={2}>
            <TextField type="number" label="Litres received" required value={f.litres} onChange={(e) => setF({ ...f, litres: e.target.value })} error={tank && Number(f.litres) > room} sx={{ flex: 1 }} />
            <TextField type="number" label="Rate (PKR / L)" value={f.rate} onChange={(e) => setF({ ...f, rate: e.target.value })} helperText={amount ? pkr(amount) : ' '} sx={{ flex: 1 }} />
          </Stack>
          <Stack direction="row" gap={2}>
            <TextField label="Supplier / pump" value={f.supplier} onChange={(e) => setF({ ...f, supplier: e.target.value })} sx={{ flex: 1 }} />
            <TextField label="Bill / DC no." value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} sx={{ flex: 1 }} />
          </Stack>
          <TextField label="Notes" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!f.tank || !(Number(f.litres) > 0)} onClick={() => workshopApi.saveFuelReceipt({
          _id: f._id, tank: f.tank, date: f.date, litres: f.litres, rate: f.rate, supplier: f.supplier, ref: f.ref, notes: f.notes
        }).then(onSaved).catch((e) => setError(errMsg(e)))}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

export { SlipDialog };

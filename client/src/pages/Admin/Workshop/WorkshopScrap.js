import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Autocomplete, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, LinearProgress, MenuItem, Stack, Table,
  TableBody, TableCell, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Typography
} from '@mui/material';
import { Add as AddIcon, Download as DownloadIcon } from '@mui/icons-material';
import * as XLSX from 'xlsx';
import workshopApi, { errMsg } from './workshopApi';
import { PageHead, Pill, Plate, Section, Tiles, fd, inputDate, nf, pkr, todayInput, usePaged } from './workshopUi';

const CATS = ['Metal / parts', 'Batteries', 'Tyres', 'Used oil', 'Filters', 'Electrical', 'Rubber', 'Glass', 'Other'];
const UNITS = ['pc', 'pcs', 'set', 'kg', 'drum', 'litre', 'lot'];
const STATE = { 'In yard': 'due', Sold: 'ok', Disposed: 'none' };

/** Workshop → Scrap Dump: old parts brought back from repairs, and their sale. */
export default function WorkshopScrap() {
  const navigate = useNavigate();
  const [rows, setRows] = useState(null);
  const [totals, setTotals] = useState({});
  const [status, setStatus] = useState('In yard');
  const [search, setSearch] = useState('');
  const [sel, setSel] = useState([]);
  const [meta, setMeta] = useState(null);
  const [msg, setMsg] = useState(null);
  const [lotDlg, setLotDlg] = useState(null);
  const [sellDlg, setSellDlg] = useState(null);

  const load = useCallback(() => {
    workshopApi.scrap(status === 'all' ? {} : { status }).then((r) => { setRows(r.data); setTotals(r.totals || {}); setSel([]); }).catch((e) => setMsg({ type: 'error', text: errMsg(e) }));
  }, [status]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { workshopApi.meta().then((r) => setMeta(r.data)).catch(() => {}); }, []);
  const done = (r) => { setMsg({ type: 'success', text: r.message }); setLotDlg(null); setSellDlg(null); load(); };
  const fail = (e) => setMsg({ type: 'error', text: errMsg(e) });

  const q = search.toLowerCase();
  const list = (rows || []).filter((r) => !q || `${r.lotNo} ${r.description} ${r.category} ${r.vehicle?.plate || ''} ${r.vehicle?.name || ''} ${r.source} ${r.woNumber} ${r.buyer}`.toLowerCase().includes(q));
  const [pageList, pageListPager] = usePaged(list);
  const inYard = list.filter((r) => r.status === 'In yard');
  const selected = list.filter((r) => sel.includes(r._id));
  const remove = (r) => {
    const msgText = r.workOrder ? `${r.lotNo} came from ${r.woNumber}. Delete it anyway? (Better: untick "old part to scrap" on the job.)` : `Delete ${r.lotNo}?`;
    if (window.confirm(msgText)) workshopApi.removeScrap(r._id, !!r.workOrder).then(done).catch(fail);
  };

  const exportXlsx = () => {
    const ws = XLSX.utils.json_to_sheet(list.map((r) => ({
      Lot: r.lotNo, Date: fd(r.date), 'Part / lot': r.description, Category: r.category, 'Removed from': r.vehicle ? `${r.vehicle.plate} — ${r.vehicle.name}` : r.source,
      'WO no.': r.woNumber, Qty: r.qty, Unit: r.unit, 'Weight (kg)': r.weight, 'Est. value': r.estValue, 'Yard location': r.location, Status: r.status,
      Buyer: r.buyer, 'Sold for': r.soldAmount, 'Sold on': r.soldDate ? fd(r.soldDate) : '', 'Receipt / gate pass': r.receiptRef, Notes: r.notes
    })));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Scrap dump');
    XLSX.writeFile(wb, `workshop-scrap-${todayInput()}.xlsx`);
  };

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <PageHead
        title="Scrap Dump"
        sub='Old parts arrive here automatically when a job is completed with "old part to scrap" ticked, proving every replaced part came back. Add other lots (tyres, batteries, used oil) by hand.'
        actions={<>
          <Button startIcon={<DownloadIcon />} onClick={exportXlsx} disabled={!rows?.length}>Excel</Button>
          {meta?.canUpdate && <Button variant="contained" startIcon={<AddIcon />} onClick={() => setLotDlg({})}>Add scrap lot</Button>}
        </>}
      />
      {msg && <Alert severity={msg.type} sx={{ mb: 2 }} onClose={() => setMsg(null)}>{msg.text}</Alert>}
      {status === 'In yard' ? (
        <Tiles items={[
          ['Lots in yard', totals.inYard ?? '—', `${nf(totals.inYardWeight)} kg`],
          ['Estimated value', pkr(totals.inYardValue), 'waiting for sale / auction', 'due'],
          ['Selected', selected.length, selected.length ? pkr(selected.reduce((t, r) => t + (r.estValue || 0), 0)) : 'tick lots to sell together']
        ]} />
      ) : (
        <Tiles items={[
          ['Lots', list.length, status === 'all' ? 'all lots' : status],
          ['Recovered', pkr(totals.recovered), `${totals.sold || 0} lot(s) sold`, 'ok'],
          ['Disposed', totals.disposed || 0, 'without value']
        ]} />
      )}

      <Section
        title="Scrap lots"
        sub={status === 'In yard' ? 'tick lots and sell them together; the amount is split by estimated value' : 'sold and disposed lots are kept as a record'}
        actions={<>
          <ToggleButtonGroup size="small" exclusive value={status} onChange={(e, v) => v && setStatus(v)}>
            {['In yard', 'Sold', 'Disposed', 'all'].map((s) => <ToggleButton key={s} value={s}>{s === 'all' ? 'All' : s}</ToggleButton>)}
          </ToggleButtonGroup>
          <TextField size="small" placeholder="Search lot, part, vehicle, WO" value={search} onChange={(e) => setSearch(e.target.value)} />
          {meta?.canUpdate && status === 'In yard' && <Button variant="contained" size="small" disabled={!selected.length} onClick={() => setSellDlg(selected)}>Sell / dispose ({selected.length})</Button>}
        </>}>
        {!rows ? <LinearProgress /> : (
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  {status === 'In yard' && meta?.canUpdate && <TableCell padding="checkbox"><Checkbox size="small" checked={!!inYard.length && sel.length === inYard.length} indeterminate={!!sel.length && sel.length < inYard.length} onChange={(e) => setSel(e.target.checked ? inYard.map((r) => r._id) : [])} /></TableCell>}
                  <TableCell>Lot</TableCell><TableCell>Date</TableCell><TableCell>Part / lot</TableCell><TableCell>Removed from</TableCell><TableCell>WO no.</TableCell>
                  <TableCell align="right">Qty</TableCell><TableCell align="right">Weight</TableCell><TableCell align="right">Est. value</TableCell><TableCell>Status</TableCell><TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {pageList.map((r) => (
                  <TableRow key={r._id} hover selected={sel.includes(r._id)}>
                    {status === 'In yard' && meta?.canUpdate && <TableCell padding="checkbox"><Checkbox size="small" checked={sel.includes(r._id)} onChange={(e) => setSel(e.target.checked ? [...sel, r._id] : sel.filter((x) => x !== r._id))} /></TableCell>}
                    <TableCell><Plate>{r.lotNo}</Plate></TableCell>
                    <TableCell>{fd(r.date)}</TableCell>
                    <TableCell><b>{r.description}</b><Typography variant="caption" color="text.secondary" display="block">{[r.category, r.location].filter(Boolean).join(' · ')}</Typography></TableCell>
                    <TableCell>{r.vehicle ? <Box component="span" sx={{ cursor: 'pointer' }} onClick={() => navigate(`/admin/workshop/vehicles/${r.vehicle._id}`)}><Plate>{r.vehicle.plate}</Plate> {r.vehicle.name}</Box> : r.source || '—'}</TableCell>
                    <TableCell>{r.workOrder ? <Button size="small" onClick={() => navigate(`/admin/workshop/work-orders/${r.workOrder._id}`)}>{r.woNumber}</Button> : r.woNumber || '—'}</TableCell>
                    <TableCell align="right">{nf(r.qty)} {r.unit}</TableCell>
                    <TableCell align="right">{r.weight ? `${nf(r.weight)} kg` : '—'}</TableCell>
                    <TableCell align="right">{r.estValue ? nf(r.estValue) : '—'}</TableCell>
                    <TableCell>
                      <Pill state={STATE[r.status]}>{r.status}</Pill>
                      {r.status !== 'In yard' && <Typography variant="caption" color="text.secondary" display="block">{[r.buyer, r.soldAmount ? pkr(r.soldAmount) : '', r.soldDate ? fd(r.soldDate) : '', r.receiptRef].filter(Boolean).join(' · ')}</Typography>}
                    </TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{meta?.canUpdate && <>
                      {r.status === 'In yard' && <Button size="small" onClick={() => setSellDlg([r])}>Sell</Button>}
                      <Button size="small" onClick={() => setLotDlg(r)}>Update</Button>
                      {meta?.canDelete && r.status === 'In yard' && <Button size="small" color="error" onClick={() => remove(r)}>Delete</Button>}
                    </>}</TableCell>
                  </TableRow>
                ))}
                {!list.length && <TableRow><TableCell colSpan={11}><Typography color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>{rows.length ? 'No lot matches the search.' : status === 'In yard' ? 'The scrap yard is empty.' : 'No lots.'}</Typography></TableCell></TableRow>}
              </TableBody>
            </Table>
            {pageListPager}
          </Box>
        )}
      </Section>

      {lotDlg && <LotDialog lot={lotDlg} onClose={() => setLotDlg(null)} onSaved={done} />}
      {sellDlg && <SellDialog lots={sellDlg} onClose={() => setSellDlg(null)} onSaved={done} />}
    </Box>
  );
}

function LotDialog({ lot, onClose, onSaved }) {
  const [vehicles, setVehicles] = useState([]);
  const [f, setF] = useState({
    description: '', category: '', source: '', woNumber: '', qty: 1, unit: 'pc', weight: '', estValue: '', location: '', notes: '', status: 'In yard',
    ...lot, vehicle: lot.vehicle?._id || lot.vehicle || '', date: inputDate(lot.date) || todayInput(), soldDate: inputDate(lot.soldDate)
  });
  const [error, setError] = useState('');
  useEffect(() => { workshopApi.vehicles({}).then((r) => setVehicles(r.data)).catch(() => {}); }, []);
  const fromJob = !!lot.workOrder;
  const veh = vehicles.find((v) => v._id === f.vehicle) || null;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{lot._id ? `Update ${lot.lotNo}` : 'Add scrap lot'}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {fromJob && <Alert severity="info" sx={{ mb: 2 }}>From {lot.woNumber}: the vehicle and job stay linked.</Alert>}
        <Stack gap={2} sx={{ mt: 1 }}>
          <TextField label="Part / lot description" required value={f.description} onChange={set('description')} />
          <Stack direction="row" gap={2}>
            <Autocomplete freeSolo options={CATS} value={f.category || ''} onInputChange={(e, v) => setF((x) => ({ ...x, category: v }))} sx={{ flex: 1 }} renderInput={(p) => <TextField {...p} label="Category" helperText={lot._id ? '' : 'Guessed from the description if left empty'} />} />
            <TextField type="date" label="Date" InputLabelProps={{ shrink: true }} value={f.date} onChange={set('date')} />
          </Stack>
          {!fromJob && (
            <Stack direction="row" gap={2}>
              <Autocomplete options={vehicles} value={veh} onChange={(e, v) => setF({ ...f, vehicle: v?._id || '' })} sx={{ flex: 2 }}
                getOptionLabel={(v) => `${v.plate} — ${v.name}`} isOptionEqualToValue={(a, b) => a._id === b._id}
                renderInput={(p) => <TextField {...p} label="Removed from vehicle" />} />
              <TextField label="WO no. / reference" value={f.woNumber} onChange={set('woNumber')} sx={{ flex: 1 }} />
            </Stack>
          )}
          {!fromJob && !f.vehicle && <TextField label="Removed from (if not a vehicle)" value={f.source} onChange={set('source')} placeholder="e.g. Heavy machinery bay, generator GEN-02" />}
          <Stack direction="row" gap={2}>
            <TextField type="number" label="Quantity" value={f.qty} onChange={set('qty')} sx={{ flex: 1 }} />
            <Autocomplete freeSolo options={UNITS} value={f.unit || ''} onInputChange={(e, v) => setF((x) => ({ ...x, unit: v }))} sx={{ flex: 1 }} renderInput={(p) => <TextField {...p} label="Unit" />} />
            <TextField type="number" label="Weight (kg)" value={f.weight} onChange={set('weight')} sx={{ flex: 1 }} />
            <TextField type="number" label="Estimated value (PKR)" value={f.estValue} onChange={set('estValue')} sx={{ flex: 1.3 }} />
          </Stack>
          <Stack direction="row" gap={2}>
            <TextField label="Place in the yard" value={f.location} onChange={set('location')} sx={{ flex: 1 }} />
            {lot._id && <TextField select label="Status" value={f.status} onChange={set('status')} sx={{ flex: 1 }}>
              {['In yard', 'Sold', 'Disposed'].map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
            </TextField>}
          </Stack>
          {lot._id && f.status !== 'In yard' && (
            <Stack direction="row" gap={2}>
              <TextField label="Buyer" value={f.buyer || ''} onChange={set('buyer')} sx={{ flex: 1 }} />
              <TextField type="number" label="Sold for" value={f.soldAmount ?? ''} onChange={set('soldAmount')} sx={{ flex: 1 }} />
              <TextField type="date" label="Date" InputLabelProps={{ shrink: true }} value={f.soldDate || ''} onChange={set('soldDate')} />
              <TextField label="Receipt no." value={f.receiptRef || ''} onChange={set('receiptRef')} sx={{ flex: 1 }} />
            </Stack>
          )}
          <TextField label="Notes" value={f.notes} onChange={set('notes')} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={!String(f.description || '').trim()} onClick={() => workshopApi.saveScrap({
          _id: lot._id, description: f.description, category: f.category, date: f.date, vehicle: fromJob ? undefined : f.vehicle, woNumber: fromJob ? undefined : f.woNumber,
          source: f.vehicle ? '' : f.source, qty: f.qty, unit: f.unit, weight: f.weight, estValue: f.estValue, location: f.location, notes: f.notes,
          ...(lot._id ? { status: f.status, buyer: f.buyer, soldAmount: f.soldAmount, soldDate: f.soldDate, receiptRef: f.receiptRef } : {})
        }).then(onSaved).catch((e) => setError(errMsg(e)))}>Save</Button>
      </DialogActions>
    </Dialog>
  );
}

function SellDialog({ lots, onClose, onSaved }) {
  const est = lots.reduce((t, l) => t + (l.estValue || 0), 0);
  const [f, setF] = useState({ status: 'Sold', buyer: '', amount: est || '', date: todayInput(), receiptRef: '', notes: '' });
  const [error, setError] = useState('');
  const sold = f.status === 'Sold';
  return (
    <Dialog open onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{lots.length === 1 ? `Sell / dispose — ${lots[0].lotNo} ${lots[0].description}` : `Sell / dispose ${lots.length} lots`}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {lots.length > 1 && <Alert severity="info" sx={{ mb: 2 }}>{lots.map((l) => l.lotNo).join(', ')} · estimated {pkr(est)}. The amount is split over the lots by estimated value.</Alert>}
        <Stack gap={2} sx={{ mt: 1 }}>
          <ToggleButtonGroup size="small" exclusive value={f.status} onChange={(e, v) => v && setF({ ...f, status: v })}>
            <ToggleButton value="Sold">Sold / auctioned</ToggleButton><ToggleButton value="Disposed">Disposed (no value)</ToggleButton>
          </ToggleButtonGroup>
          <Stack direction="row" gap={2}>
            <TextField label={sold ? 'Buyer / auction' : 'Disposed to / how'} required={sold} value={f.buyer} onChange={(e) => setF({ ...f, buyer: e.target.value })} sx={{ flex: 2 }} />
            {sold && <TextField type="number" label="Amount received (PKR)" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} sx={{ flex: 1 }} />}
          </Stack>
          <Stack direction="row" gap={2}>
            <TextField type="date" label="Date" InputLabelProps={{ shrink: true }} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
            <TextField label="Receipt / gate pass no." value={f.receiptRef} onChange={(e) => setF({ ...f, receiptRef: e.target.value })} sx={{ flex: 1 }} />
          </Stack>
          <TextField label="Notes" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled={sold && !f.buyer.trim()} onClick={() => workshopApi.sellScrap({ ...f, ids: lots.map((l) => l._id) }).then(onSaved).catch((e) => setError(errMsg(e)))}>{sold ? 'Mark as sold' : 'Mark as disposed'}</Button>
      </DialogActions>
    </Dialog>
  );
}

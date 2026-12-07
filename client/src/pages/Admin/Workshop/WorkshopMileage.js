import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Autocomplete, Box, Button, Chip, LinearProgress, Stack, Table, TableBody, TableCell, TableHead, TableRow, TextField, Typography
} from '@mui/material';
import { UploadFile as UploadIcon } from '@mui/icons-material';
import * as XLSX from 'xlsx';
import workshopApi, { errMsg } from './workshopApi';
import { PageHead, Plate, Section, fd, nf, todayInput, usePaged } from './workshopUi';

const pickCol = (row, names) => {
  const key = Object.keys(row).find((k) => names.some((n) => k.toLowerCase().replace(/[^a-z]/g, '').includes(n)));
  return key ? row[key] : '';
};
const toIso = (v) => {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'number') { const p = XLSX.SSF.parse_date_code(v); return p ? `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}` : ''; }
  const s = String(v || '').trim();
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/); // dd/mm/yyyy (Pakistan)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const d = new Date(s); return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
};

/** Enter today's readings quickly and import tracker / Excel mileage reports. */
export default function WorkshopMileage() {
  const navigate = useNavigate();
  const [vehicles, setVehicles] = useState(null);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState(null);
  const [entry, setEntry] = useState({ vehicle: null, date: todayInput(), reading: '' });
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = () => workshopApi.vehicles({}).then((r) => setVehicles(r.data)).catch((e) => setError(errMsg(e)));
  useEffect(() => { load(); }, []);

  const stale = useMemo(() => (vehicles || []).filter((v) => v.status === 'Working')
    .map((v) => ({ ...v, age: v.readingDate ? Math.floor((Date.now() - new Date(v.readingDate)) / 86400000) : null }))
    .sort((a, b) => (b.age ?? 9e9) - (a.age ?? 9e9)), [vehicles]);

  const saveOne = async () => {
    setBusy(true);
    try {
      const r = await workshopApi.addReading(entry.vehicle._id, { date: entry.date, reading: entry.reading });
      setMsg({ type: 'success', text: `${entry.vehicle.plate}: ${r.message}` });
      setEntry({ vehicle: null, date: entry.date, reading: '' });
      load();
    } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); } finally { setBusy(false); }
  };

  const readFile = async (file) => {
    if (!file) return;
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
      const raw = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
      const rows = raw.map((r) => ({
        plate: String(pickCol(r, ['vehicle', 'regno', 'registration', 'plate', 'number', 'unit', 'device'])).trim(),
        date: toIso(pickCol(r, ['date', 'day'])),
        reading: Number(String(pickCol(r, ['odometer', 'reading', 'mileage', 'totalkm', 'km', 'hours', 'enginehours'])).replace(/,/g, ''))
      })).filter((r) => r.plate && r.date && Number.isFinite(r.reading) && r.reading > 0);
      if (!rows.length) return setMsg({ type: 'error', text: 'No rows found. The sheet needs columns for vehicle number, date and odometer / hours.' });
      setPreview({ name: file.name, rows });
    } catch (e) { setMsg({ type: 'error', text: `Could not read the file: ${e.message}` }); }
  };

  const doImport = async () => {
    setBusy(true);
    try {
      const r = await workshopApi.importReadings(preview.rows);
      setMsg({ type: r.data.unmatched.length ? 'warning' : 'success', text: `${r.message}${r.data.unmatched.length ? `: ${r.data.unmatched.slice(0, 15).join(', ')}${r.data.unmatched.length > 15 ? '…' : ''}` : ''}` });
      setPreview(null); load();
    } catch (e) { setMsg({ type: 'error', text: errMsg(e) }); } finally { setBusy(false); }
  };
  const [pageStale, pageStalePager] = usePaged(stale);

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <PageHead title="Mileage log" sub="Odometer KM and engine hours · service due dates are worked out from these readings" />
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {msg && <Alert severity={msg.type} sx={{ mb: 2 }} onClose={() => setMsg(null)}>{msg.text}</Alert>}

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' }, gap: 2 }}>
        <Section title="Enter a reading">
          <Stack gap={1.5} sx={{ p: 2 }}>
            <Autocomplete
              options={vehicles || []} value={entry.vehicle} onChange={(e, v) => setEntry({ ...entry, vehicle: v })}
              getOptionLabel={(v) => `${v.plate} — ${v.name}${v.reading ? ` (last ${nf(v.reading)} ${v.unit})` : ''}`}
              renderInput={(p) => <TextField {...p} size="small" label="Vehicle" />}
            />
            <Stack direction="row" gap={1.5}>
              <TextField size="small" type="date" label="Date" InputLabelProps={{ shrink: true }} value={entry.date} onChange={(e) => setEntry({ ...entry, date: e.target.value })} />
              <TextField size="small" type="number" label={entry.vehicle?.unit === 'HRS' ? 'Engine hours' : 'Odometer KM'} value={entry.reading} onChange={(e) => setEntry({ ...entry, reading: e.target.value })} sx={{ flex: 1 }} />
              <Button variant="contained" disabled={!entry.vehicle || entry.reading === '' || busy} onClick={saveOne}>Save</Button>
            </Stack>
          </Stack>
        </Section>

        <Section title="Import tracker / Excel report" sub="columns: vehicle number, date, odometer (or hours) · matched by vehicle number or Trakker device ID">
          <Box sx={{ p: 2 }}>
            <Button component="label" variant="outlined" startIcon={<UploadIcon />}>
              Choose Excel / CSV file
              <input hidden type="file" accept=".xlsx,.xls,.csv" onChange={(e) => { readFile(e.target.files?.[0]); e.target.value = ''; }} />
            </Button>
            {preview && (
              <Box sx={{ mt: 2 }}>
                <Typography variant="body2" sx={{ mb: 1 }}><b>{preview.name}</b>: {preview.rows.length} row(s) read. First rows:</Typography>
                <Table size="small"><TableBody>
                  {preview.rows.slice(0, 5).map((r, i) => <TableRow key={i}><TableCell>{r.plate}</TableCell><TableCell>{fd(r.date)}</TableCell><TableCell align="right">{nf(r.reading)}</TableCell></TableRow>)}
                </TableBody></Table>
                <Stack direction="row" gap={1} sx={{ mt: 1 }}>
                  <Button variant="contained" disabled={busy} onClick={doImport}>{busy ? 'Importing…' : `Import ${preview.rows.length} row(s)`}</Button>
                  <Button onClick={() => setPreview(null)}>Cancel</Button>
                </Stack>
              </Box>
            )}
          </Box>
        </Section>
      </Box>

      <Section title="Working vehicles — last reading" sub="oldest first: these need a reading so service due dates stay correct">
        {!vehicles ? <LinearProgress /> : (<>
          <Table size="small">
            <TableHead><TableRow><TableCell>Vehicle</TableCell><TableCell>Department</TableCell><TableCell align="right">Last reading</TableCell><TableCell>Date</TableCell><TableCell>Age</TableCell></TableRow></TableHead>
            <TableBody>
              {pageStale.map((v) => (
                <TableRow key={v._id} hover sx={{ cursor: 'pointer' }} onClick={() => navigate(`/admin/workshop/vehicles/${v._id}?tab=mileage`)}>
                  <TableCell><Plate>{v.plate}</Plate> {v.name}</TableCell><TableCell>{v.department || '—'}</TableCell>
                  <TableCell align="right">{v.reading ? `${nf(v.reading)} ${v.unit}` : '—'}</TableCell><TableCell>{fd(v.readingDate)}</TableCell>
                  <TableCell>{v.age === null ? <Chip size="small" label="Never" color="error" variant="outlined" /> : v.age > 7 ? <Chip size="small" label={`${v.age} days`} color="warning" variant="outlined" /> : `${v.age} day(s)`}</TableCell>
                </TableRow>
              ))}
              {!stale.length && <TableRow><TableCell colSpan={5}><Typography color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>No working vehicles.</Typography></TableCell></TableRow>}
            </TableBody>
          </Table>
          {pageStalePager}
        </>)}
      </Section>
    </Box>
  );
}

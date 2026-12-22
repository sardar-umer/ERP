import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, FormControlLabel, Grid, IconButton, MenuItem, Paper, Stack, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, TextField, Tooltip, Typography
} from '@mui/material';
import { Add as AddIcon, ArrowBack as BackIcon, Edit as EditIcon } from '@mui/icons-material';
import api from '../../../services/api';
import { FormWindow } from './SocietyCharges';
import { makeField, useWorkSetup } from './SocietyWorkParts';
import { fmtDateTime, fmtMoney } from './societyFormat';
import { WORK_URL } from './societyWork';

export const BOOKINGS_URL = '/taj-residencia/society-management/bookings';

function PriceWindow({ row, onSaved, onClose }) {
  const [f, setF] = useState({ price: row.price, processingFee: row.processingFee, isActive: row.isActive });
  const name = [row.sector, row.type, row.size].filter(Boolean).join(' · ');
  const field = (key, label) => (
    <Grid item xs={12} sm={6}>
      <TextField fullWidth required size="small" type="number" inputProps={{ min: 0, step: 'any' }} label={label} value={f[key]}
        helperText={Number(f[key]) ? fmtMoney(f[key]) : ' '} onChange={(e) => setF((v) => ({ ...v, [key]: e.target.value }))} />
    </Grid>
  );
  const save = async () => {
    await api.put(`${BOOKINGS_URL}/prices/${encodeURIComponent(row.code)}`, { ...f, rev: row.rev });
    onSaved(`${name} was changed`);
  };
  return (
    <FormWindow title={name} button="Save price" onSave={save} onClose={onClose}>
      <Grid container spacing={2} sx={{ pt: 1 }}>
        {field('price', 'Price (Rs)')}
        {field('processingFee', 'Processing fee (Rs)')}
        <Grid item xs={12}>
          <FormControlLabel control={<Checkbox checked={f.isActive} onChange={(e) => setF((v) => ({ ...v, isActive: e.target.checked }))} />} label="Offered for new bookings" />
        </Grid>
        <Grid item xs={12}><Typography variant="body2" color="text.secondary">The new price is used from the next booking. Orders already booked keep theirs.</Typography></Grid>
        {row.log?.length ? (
          <Grid item xs={12}>
            <Typography variant="subtitle2">Changes</Typography>
            {[...row.log].reverse().slice(0, 10).map((l) => <Typography key={`${l.at}${l.note}`} variant="body2" color="text.secondary">{fmtDateTime(l.at)} · {l.byName} · {l.note}</Typography>)}
          </Grid>
        ) : null}
      </Grid>
    </FormWindow>
  );
}

function SizeWindow({ onSaved, onClose }) {
  const [setup] = useWorkSetup('/inventory/setup');
  const [f, setF] = useState({ sectorCode: '', type: '', size: '', price: '', processingFee: '' });
  const field = makeField(f, setF);
  const number = { type: 'number', inputProps: { min: 0, step: 'any' } };
  const save = async () => { await api.post(`${WORK_URL}/inventory/sizes`, f); onSaved(`${f.size.trim()} was added to the price list`); };
  return (
    <FormWindow title="New plot size" button="Add size" onSave={save} onClose={onClose}>
      <Grid container spacing={2} sx={{ pt: 1 }}>
        {field('sectorCode', 'Sector', { required: true, choices: (setup.sectors || []).map((s) => ({ value: s.code, label: s.name })) })}
        {field('type', 'Plot type', { required: true, choices: (setup.types || []).map((t) => t.name) })}
        {field('size', 'Size, such as 25x50', { required: true, sm: 12 })}
        {field('price', 'Price (Rs)', { required: true, ...number })}
        {field('processingFee', 'Processing fee (Rs)', number)}
      </Grid>
    </FormWindow>
  );
}

/** Society Management → Sales Order and Inventory → Pricing: price of each plot size, used by new bookings */
export default function SocietyPriceList({ canChange, onBack, backLabel = 'Back to sales orders' }) {
  const [rows, setRows] = useState(null);
  const [filters, setFilters] = useState({ sector: '', type: '', size: '' });
  const [open, setOpen] = useState(null);
  const [message, setMessage] = useState(null);

  const load = useCallback(async () => {
    try {
      setRows((await api.get(`${BOOKINGS_URL}/prices`)).data.data);
    } catch (err) {
      setMessage({ severity: 'error', text: err.response?.data?.message || 'Could not load the price list' });
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const saved = (text) => { setOpen(null); setMessage({ severity: 'success', text }); load(); };
  const options = useMemo(() => ({
    sector: [...new Set((rows || []).map((r) => r.sector).filter(Boolean))], type: [...new Set((rows || []).map((r) => r.type).filter(Boolean))].sort()
  }), [rows]);
  const shown = (rows || []).filter((r) => (!filters.sector || r.sector === filters.sector) && (!filters.type || r.type === filters.type)
    && r.size.toLowerCase().includes(filters.size.trim().toLowerCase()));
  const choice = (key, label) => (
    <Grid item xs={12} sm={4}>
      <TextField fullWidth select size="small" label={label} value={filters[key]} InputLabelProps={{ shrink: true }} SelectProps={{ displayEmpty: true }}
        onChange={(e) => setFilters((v) => ({ ...v, [key]: e.target.value }))}>
        <MenuItem value="">All</MenuItem>
        {options[key].map((o) => <MenuItem key={o} value={o}>{o}</MenuItem>)}
      </TextField>
    </Grid>
  );

  return (
    <Box>
      <Button startIcon={<BackIcon />} onClick={onBack} sx={{ mb: 2 }}>{backLabel}</Button>
      <Stack direction="row" justifyContent="space-between" alignItems="center">
        <Typography variant="h6" fontWeight={700}>Plot price list</Typography>
        {canChange ? <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => { setMessage(null); setOpen('new'); }}>New size</Button> : null}
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
        New bookings take the price from here. Corner, boulevard, park face and golf view plots cost 10% more each, boulevards over 100 feet 15%.
      </Typography>
      {message ? <Alert severity={message.severity} sx={{ mb: 2 }} onClose={() => setMessage(null)}>{message.text}</Alert> : null}
      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Grid container spacing={1.5}>
          {choice('sector', 'Sector')}
          {choice('type', 'Type')}
          <Grid item xs={12} sm={4}><TextField fullWidth size="small" label="Size" value={filters.size} onChange={(e) => setFilters((v) => ({ ...v, size: e.target.value }))} /></Grid>
        </Grid>
      </Paper>
      {!rows && !message ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : null}
      {rows ? (
        <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: '65vh' }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell>Sector</TableCell><TableCell>Type</TableCell><TableCell>Size</TableCell>
                <TableCell align="right">Price (Rs)</TableCell><TableCell align="right">Processing fee (Rs)</TableCell><TableCell align="right">Free plots</TableCell>
                <TableCell>Status</TableCell>{canChange ? <TableCell align="right">Change</TableCell> : null}
              </TableRow>
            </TableHead>
            <TableBody>
              {shown.map((r) => (
                <TableRow key={r.code} hover>
                  <TableCell>{r.sector || '—'}</TableCell><TableCell>{r.type || '—'}</TableCell><TableCell>{r.size}</TableCell>
                  <TableCell align="right">{r.price ? fmtMoney(r.price) : '—'}</TableCell><TableCell align="right">{r.processingFee ? fmtMoney(r.processingFee) : '—'}</TableCell>
                  <TableCell align="right">{r.freePlots.toLocaleString('en-PK')}</TableCell>
                  <TableCell><Chip size="small" variant="outlined" color={r.isActive ? 'success' : 'default'} label={r.isActive ? 'Offered' : 'Not offered'} /></TableCell>
                  {canChange ? (
                    <TableCell align="right">
                      <Tooltip title="Change price"><IconButton size="small" aria-label={`Change price of ${r.sector} ${r.size}`} onClick={() => { setMessage(null); setOpen(r); }}><EditIcon fontSize="small" /></IconButton></Tooltip>
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
              {shown.length ? null : <TableRow><TableCell colSpan={8} align="center" sx={{ py: 4, color: 'text.secondary' }}>No size matches this search.</TableCell></TableRow>}
            </TableBody>
          </Table>
        </TableContainer>
      ) : null}
      {rows ? <Stack sx={{ mt: 1 }}><Typography variant="caption" color="text.secondary">{shown.length} of {rows.length} sizes</Typography></Stack> : null}
      {open === 'new' ? <SizeWindow onClose={() => setOpen(null)} onSaved={saved} /> : null}
      {open?.code ? <PriceWindow row={open} onClose={() => setOpen(null)} onSaved={saved} /> : null}
    </Box>
  );
}

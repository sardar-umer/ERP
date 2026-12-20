import React, { useState } from 'react';
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, Stack, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, TextField, Typography
} from '@mui/material';
import { Add as AddIcon, Delete as DeleteIcon } from '@mui/icons-material';
import api from '../../../services/api';

const PARTIES = [['seller', 'Seller – u/s 236C'], ['purchaser', 'Purchaser – u/s 236K']];
const STATUSES = [['filer', 'Filer'], ['nonFiler', 'Non-Filer']];

/** Tax rates and DC rates of the Statement of Dues (saved in Tovus, used by everyone) */
export default function SocietyDuesSettings({ settings, onClose, onSaved }) {
  const [form, setForm] = useState(() => JSON.parse(JSON.stringify(settings)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const readOnly = !settings.canEdit;

  const setRate = (party, status, i, value) => setForm((f) => ({
    ...f,
    rates: { ...f.rates, [party]: { ...f.rates[party], [status]: f.rates[party][status].map((r, n) => (n === i ? value : r)) } }
  }));
  const setDc = (i, change) => setForm((f) => ({ ...f, dcRates: f.dcRates.map((r, n) => (n === i ? { ...r, ...change } : r)) }));

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const { rates, defaultDcRate, dcRates, validDays } = form;
      const res = await api.put('/taj-residencia/society-management/dues/settings', { rates, defaultDcRate, dcRates, validDays });
      onSaved(res.data.data);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save the settings');
      setSaving(false);
    }
  };
  const number = (label, value, onChange) => ({
    size: 'small', type: 'number', value, disabled: readOnly, onChange: (e) => onChange(e.target.value), inputProps: { 'aria-label': label, min: 0, step: 'any' }
  });

  return (
    <Dialog open onClose={saving ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>Tax Rates &amp; DC Settings</DialogTitle>
      <DialogContent dividers>
        {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
        {readOnly ? <Alert severity="info" sx={{ mb: 2 }}>Your role can only view these rates.</Alert> : null}
        {!settings.isSaved ? (
          <Alert severity="warning" sx={{ mb: 2 }}>These are starting rates. Ask Finance or the tax consultant to check them, then press Save.</Alert>
        ) : null}
        <Typography fontWeight={700} gutterBottom>Tax rates (%) by value of the plot</Typography>
        <TableContainer sx={{ mb: 3 }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                {['Party / Section', 'Tax status', 'Up to 50 million', 'Above 50 to 100 million', 'Above 100 million'].map((h) => <TableCell key={h}>{h}</TableCell>)}
              </TableRow>
            </TableHead>
            <TableBody>
              {PARTIES.flatMap(([party, title]) => STATUSES.map(([status, label]) => (
                <TableRow key={party + status}>
                  <TableCell>{title}</TableCell>
                  <TableCell>{label}</TableCell>
                  {form.rates[party][status].map((r, i) => (
                    // eslint-disable-next-line react/no-array-index-key
                    <TableCell key={i}><TextField {...number(`${title}, ${label}, step ${i + 1}`, r, (v) => setRate(party, status, i, v))} sx={{ width: 110 }} /></TableCell>
                  ))}
                </TableRow>
              )))}
            </TableBody>
          </Table>
        </TableContainer>

        <Typography fontWeight={700} gutterBottom>DC rates (Rs per sq ft)</Typography>
        <Stack spacing={1} alignItems="flex-start" sx={{ mb: 3 }}>
          <Stack direction="row" spacing={1} alignItems="center">
            <Typography sx={{ width: { xs: 130, sm: 260 } }}>Default</Typography>
            <TextField {...number('Default DC rate', form.defaultDcRate, (v) => setForm((f) => ({ ...f, defaultDcRate: v })))} sx={{ width: 130 }} />
          </Stack>
          {form.dcRates.map((r, i) => (
            // eslint-disable-next-line react/no-array-index-key
            <Stack key={i} direction="row" spacing={1} alignItems="center">
              <TextField size="small" placeholder="Sector or area" value={r.name} disabled={readOnly} onChange={(e) => setDc(i, { name: e.target.value })} sx={{ width: { xs: 130, sm: 260 } }} />
              <TextField {...number(`DC rate ${i + 1}`, r.rate, (v) => setDc(i, { rate: v }))} sx={{ width: 130 }} />
              {!readOnly ? <IconButton aria-label={`Remove ${r.name || 'this DC rate'}`} onClick={() => setForm((f) => ({ ...f, dcRates: f.dcRates.filter((_, n) => n !== i) }))}><DeleteIcon fontSize="small" /></IconButton> : null}
            </Stack>
          ))}
          {!readOnly ? <Button size="small" startIcon={<AddIcon />} onClick={() => setForm((f) => ({ ...f, dcRates: [...f.dcRates, { name: '', rate: '' }] }))}>Add DC rate</Button> : null}
        </Stack>
        <Stack direction="row" spacing={1} alignItems="center">
          <Typography sx={{ width: { xs: 130, sm: 260 } }}>Days until the statement expires</Typography>
          <TextField {...number('Days until expiry', form.validDays, (v) => setForm((f) => ({ ...f, validDays: v })))} sx={{ width: 130 }} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>{readOnly ? 'Close' : 'Cancel'}</Button>
        {!readOnly ? <Button variant="contained" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button> : null}
      </DialogActions>
    </Dialog>
  );
}

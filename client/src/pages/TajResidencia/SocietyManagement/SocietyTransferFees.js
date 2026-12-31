import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Grid, IconButton,
  InputAdornment, LinearProgress, MenuItem, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TablePagination,
  TableRow, TableSortLabel, TextField, Tooltip, Typography
} from '@mui/material';
import { Add as AddIcon, Close as CloseIcon, Edit as EditIcon, FileDownload as ExportIcon, Refresh as RefreshIcon } from '@mui/icons-material';
import api from '../../../services/api';
import { fmtDateTime, fmtMoney } from './societyFormat';
import { pakistanDay } from '../../../utils/dateUtils';

const BASE = '/taj-residencia/society-management/transfer-fees';
const NO_SAVING = 'Not available yet: the Taj ERP has no API for saving transfer fees. Change it in the Taj ERP.';
const EMPTY_FEE = { typeName: '', plotSize: '', plotType: 'Residential', fee: '' };
const PLOT_TYPES = ['Residential', 'Commercial'];
const COLUMNS = [
  { key: 'typeName', label: 'Transfer type' },
  { key: 'plotSize', label: 'Product name' },
  { key: 'plotType', label: 'Plot type' },
  { key: 'fee', label: 'Transfer fee (Rs)', right: true }
];

const compare = (a, b) => (typeof a === 'number' && typeof b === 'number' ? a - b : String(a ?? '').localeCompare(String(b ?? ''), undefined, { numeric: true }));
const same = (f) => [f.typeName.trim().toLowerCase(), f.plotSize, f.plotType].join('|');
const choices = (fees, key) => [...new Set(fees.map((f) => f[key]).filter(Boolean))].sort(compare);

/** New fee, or a changed one (fee): shows at once what is already charged for the same plots. Can be saved once Tovus keeps the fees. */
function FeeDialog({ open, onClose, fees, fee: old, plotTypes, canSave, onSaved }) {
  const [form, setForm] = useState(EMPTY_FEE);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!open) return;
    setForm(old ? { typeName: old.typeName, plotSize: old.plotSize, plotType: old.plotType, fee: String(old.fee) } : EMPTY_FEE);
    setError('');
  }, [open, old]);
  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await (old ? api.put(`${BASE}/${old.tajId}`, form) : api.post(BASE, form));
      onSaved(`${form.typeName.trim()}, ${form.plotSize}: Rs ${fmtMoney(form.fee)} was saved`);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save the fee');
    } finally {
      setSaving(false);
    }
  };
  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const existing = fees.filter((f) => f.tajId !== old?.tajId && same(f) === same(form));
  const others = fees.filter((f) => f.plotSize === form.plotSize && f.plotType === form.plotType);

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="transfer-fee-title">
      <DialogTitle id="transfer-fee-title" sx={{ pr: 6 }}>
        {old ? 'Change transfer fee' : 'Add transfer fee'}
        <IconButton aria-label="Close" onClick={onClose} sx={{ position: 'absolute', right: 12, top: 12 }}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        <Grid container spacing={2}>
          <Grid item xs={12}>
            <Autocomplete
              freeSolo size="small" options={choices(fees, 'typeName')} inputValue={form.typeName} onInputChange={(_, v) => set('typeName', v)}
              renderInput={(params) => <TextField {...params} required label="Transfer type" helperText="Choose one, or type a new name" />}
            />
          </Grid>
          <Grid item xs={12} sm={6}>
            <Autocomplete
              size="small" disabled={Boolean(old)} options={choices(fees, 'plotSize')} value={form.plotSize || null} onChange={(_, v) => set('plotSize', v || '')}
              renderInput={(params) => <TextField {...params} required label="Product name (plot size)" />}
            />
          </Grid>
          <Grid item xs={12} sm={6}>
            <TextField select fullWidth size="small" required disabled={Boolean(old)} label="Plot type" value={form.plotType} onChange={(e) => set('plotType', e.target.value)}>
              {plotTypes.map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={12}>
            <TextField fullWidth size="small" required type="number" label="Transfer fee" value={form.fee} onChange={(e) => set('fee', e.target.value)}
              inputProps={{ min: 0 }} InputProps={{ startAdornment: <InputAdornment position="start">Rs</InputAdornment> }} />
          </Grid>
        </Grid>
        {existing.length ? (
          <Alert severity="warning" sx={{ mt: 2 }}>
            This transfer type already has a fee for these plots: {existing.map((f) => `Rs ${fmtMoney(f.fee)}`).join(' and ')}. Edit it instead of adding another.
          </Alert>
        ) : null}
        {form.plotSize && others.length ? (
          <Box sx={{ mt: 2 }}>
            <Typography variant="body2" fontWeight={700}>Fees now for {form.plotSize}, {form.plotType.toLowerCase()}</Typography>
            <Box sx={{ maxHeight: 180, overflow: 'auto' }}>
              {others.map((f) => (
                <Stack key={f.tajId} direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.25 }}>
                  <Typography variant="body2" color="text.secondary">{f.typeName}</Typography>
                  <Typography variant="body2">{fmtMoney(f.fee)}</Typography>
                </Stack>
              ))}
            </Box>
          </Box>
        ) : null}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5 }}>
        <Typography variant="body2" color={error ? 'error' : 'text.secondary'} sx={{ flex: 1 }}>
          {error || (canSave ? 'Transfers already created keep their fee.' : 'Fees are still added in the Taj ERP. Nothing is saved here yet.')}
        </Typography>
        <Button onClick={onClose} disabled={saving}>Close</Button>
        <Tooltip title={canSave ? '' : NO_SAVING}>
          <span><Button variant="contained" onClick={save} disabled={!canSave || saving || !form.typeName.trim() || !form.plotSize || form.fee === ''}>{saving ? 'Saving…' : old ? 'Save changes' : 'Create transfer fee'}</Button></span>
        </Tooltip>
      </DialogActions>
    </Dialog>
  );
}

/** Society Management → Transfer → Transfer Fee: what a transfer costs, per type and plot */
export default function SocietyTransferFees() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [open, setOpen] = useState(null); // { fee } or { fee: null } for a new one
  const [saved, setSaved] = useState('');
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [size, setSize] = useState('');
  const [plotType, setPlotType] = useState('');
  const [sort, setSort] = useState({ key: 'tajId', dir: 'asc' });
  const [page, setPage] = useState(0);
  const [limit, setLimit] = useState(25);

  const load = useCallback(async (refresh) => {
    setLoading(true);
    try {
      const res = await api.get(BASE, { params: refresh ? { refresh: 1 } : {} });
      setData(res.data?.data || null);
      setError('');
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load the transfer fees');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(false); }, [load]);

  const refreshing = Boolean(data?.sync?.refreshing);
  useEffect(() => {
    if (!refreshing) return undefined;
    const t = setInterval(() => load(false), 2500);
    return () => clearInterval(t);
  }, [refreshing, load]);

  const all = useMemo(() => data?.fees || [], [data]);
  const inTovus = Boolean(data?.inTovus);
  const canSave = Boolean(data?.canEdit);
  const plotTypes = data?.plotTypes || PLOT_TYPES;
  const repeated = useMemo(() => {
    const seen = new Map();
    all.forEach((f) => seen.set(same(f), [...(seen.get(same(f)) || []), f.fee]));
    return seen;
  }, [all]);
  const fees = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    const sign = sort.dir === 'asc' ? 1 : -1;
    return all
      .filter((f) => (!size || f.plotSize === size) && (!plotType || f.plotType === plotType))
      .filter((f) => { const t = `${f.typeName} ${f.plotSize} ${f.plotType} ${f.fee} ${fmtMoney(f.fee)}`.toLowerCase(); return words.every((w) => t.includes(w)); })
      .sort((a, b) => sign * compare(a[sort.key], b[sort.key]) || a.tajId - b.tajId);
  }, [all, search, size, plotType, sort]);
  useEffect(() => { setPage(0); }, [search, size, plotType, sort, limit]);
  const shownPage = Math.min(page, Math.max(0, Math.ceil(fees.length / limit) - 1));

  const sortBy = (key) => setSort((s) => ({ key, dir: s.key === key && s.dir === 'asc' ? 'desc' : 'asc' }));

  // The file holds what the list shows, in the same order
  const exportExcel = async () => {
    setExporting(true);
    setError('');
    try {
      const res = await api.get(`${BASE}/export`, { params: { ids: fees.map((f) => f.tajId).join(',') }, responseType: 'blob' });
      const url = window.URL.createObjectURL(res.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Society-Transfer-Fees-${pakistanDay()}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch {
      setError('Could not export the transfer fees');
    } finally {
      setExporting(false);
    }
  };

  const sync = data?.sync;
  return (
    <Box>
      <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" spacing={1.5} sx={{ mb: 2 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
          <TextField size="small" label="Search" value={search} onChange={(e) => setSearch(e.target.value)} sx={{ width: { sm: 240 } }} />
          <TextField select size="small" label="Product name" value={size} onChange={(e) => setSize(e.target.value)} InputLabelProps={{ shrink: true }} SelectProps={{ displayEmpty: true }} sx={{ width: { sm: 150 } }}>
            <MenuItem value="">All sizes</MenuItem>
            {choices(all, 'plotSize').map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Plot type" value={plotType} onChange={(e) => setPlotType(e.target.value)} InputLabelProps={{ shrink: true }} SelectProps={{ displayEmpty: true }} sx={{ width: { sm: 150 } }}>
            <MenuItem value="">All types</MenuItem>
            {plotTypes.map((t) => <MenuItem key={t} value={t}>{t}</MenuItem>)}
          </TextField>
        </Stack>
        <Stack direction="row" spacing={1} alignItems="center">
          <Button size="small" onClick={() => load(true)} disabled={refreshing} startIcon={refreshing ? <CircularProgress size={14} /> : <RefreshIcon />}>
            {refreshing ? 'Reading…' : 'Refresh'}
          </Button>
          <Button size="small" variant="outlined" onClick={exportExcel} disabled={exporting || !fees.length} startIcon={exporting ? <CircularProgress size={14} /> : <ExportIcon />}>Export</Button>
          <Button size="small" variant="contained" startIcon={<AddIcon />} disabled={inTovus && !canSave} onClick={() => { setSaved(''); setOpen({ fee: null }); }} sx={{ whiteSpace: 'nowrap' }}>Add Transfer Fee</Button>
        </Stack>
      </Stack>

      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      {saved ? <Alert severity="success" sx={{ mb: 2 }} onClose={() => setSaved('')}>{saved}</Alert> : null}
      {sync?.lastError ? (
        <Alert severity="warning" sx={{ mb: 2 }}>
          The Taj ERP did not give the fees{sync.lastSuccessAt ? `, so these are from ${fmtDateTime(sync.lastSuccessAt)}` : ''}. {sync.lastError}
        </Alert>
      ) : null}

      <Paper variant="outlined">
        <Box sx={{ height: 4 }}>{loading && !refreshing ? <LinearProgress /> : null}</Box>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow sx={{ '& th': { fontWeight: 700 } }}>
                <TableCell sx={{ width: 70 }}>Sr #</TableCell>
                {COLUMNS.map((c) => (
                  <TableCell key={c.key} align={c.right ? 'right' : 'left'} sortDirection={sort.key === c.key ? sort.dir : false}>
                    <TableSortLabel active={sort.key === c.key} direction={sort.key === c.key ? sort.dir : 'asc'} onClick={() => sortBy(c.key)}>{c.label}</TableSortLabel>
                  </TableCell>
                ))}
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {fees.slice(shownPage * limit, (shownPage + 1) * limit).map((f, i) => {
                const twins = repeated.get(same(f)) || [];
                return (
                  <TableRow key={f.tajId} hover>
                    <TableCell>{shownPage * limit + i + 1}</TableCell>
                    <TableCell>
                      {f.typeName || '—'}
                      {twins.length > 1 ? (
                        <Tooltip title={`Entered ${twins.length} times for the same plots: Rs ${twins.map(fmtMoney).join(', ')}`}>
                          <Chip size="small" color="warning" variant="outlined" label="Entered twice" sx={{ ml: 1 }} />
                        </Tooltip>
                      ) : null}
                    </TableCell>
                    <TableCell>{f.plotSize}</TableCell>
                    <TableCell>{f.plotType}</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700, color: f.fee ? 'text.primary' : 'text.secondary' }}>{fmtMoney(f.fee)}</TableCell>
                    <TableCell align="right">
                      <Tooltip title={canSave ? 'Change' : inTovus ? 'Your role needs the "approve" right for this' : NO_SAVING}>
                        <span><IconButton size="small" disabled={!canSave} onClick={() => { setSaved(''); setOpen({ fee: f }); }} aria-label={`Edit ${f.typeName} ${f.plotSize}`}><EditIcon fontSize="small" /></IconButton></span>
                      </Tooltip>
                    </TableCell>
                  </TableRow>
                );
              })}
              {data && !fees.length ? (
                <TableRow>
                  <TableCell colSpan={COLUMNS.length + 2} align="center" sx={{ py: 5, color: 'text.secondary' }}>
                    {refreshing && !all.length ? 'Reading the fees from the Taj ERP…' : all.length ? 'No fee matches this search.' : 'No fees.'}
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePagination component="div" count={fees.length} page={shownPage} rowsPerPage={limit} rowsPerPageOptions={[10, 25, 50, 100]}
          onPageChange={(_, p) => setPage(p)} onRowsPerPageChange={(e) => setLimit(Number(e.target.value))} />
      </Paper>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
        {inTovus ? 'A changed fee is used for new transfers only.'
          : `${sync?.lastSuccessAt ? `Read from the Taj ERP ${fmtDateTime(sync.lastSuccessAt)}. ` : ''}View only: fees are still changed in the Taj ERP. Its API gives fees one plot size at a time, so a fee for a size that no order has is not listed here.`}
      </Typography>
      <FeeDialog open={Boolean(open)} fee={open?.fee || null} onClose={() => setOpen(null)} fees={all} plotTypes={plotTypes} canSave={canSave}
        onSaved={(message) => { setOpen(null); setSaved(message); load(false); }} />
    </Box>
  );
}

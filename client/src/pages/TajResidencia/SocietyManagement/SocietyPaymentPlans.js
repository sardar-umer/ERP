import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Autocomplete, Button, Chip, FormControlLabel, Grid, IconButton, MenuItem, Stack, Switch, Table, TableBody, TableCell, TableContainer, TableHead, TablePagination,
  TableRow, TextField, Tooltip, Typography
} from '@mui/material';
import { DeleteOutline as DeleteIcon, EditOutlined as EditIcon, Refresh as RefreshIcon } from '@mui/icons-material';
import api from '../../../services/api';
import { ApprovalPage, SaveWindow, TABLE_LINES } from './SocietyApprovalParts';

const PLANS_URL = '/taj-residencia/society-management/payment-plans';
const PAGE_SIZES = [10, 25, 50, 100];
const NOT_SET = 'none';
const EMPTY = { catalogue: '', years: '', advancePercent: '', installments: '', gapMonths: '3', downPaymentSplit: '0', daysToStart: '90' };
const yearsText = (n) => (n === 0 ? 'Lump Sum' : `${n} ${n === 1 ? 'year' : 'years'}`);
const monthsText = (n) => `${n} ${n === 1 ? 'month' : 'months'}`;

/** What the plan means for a buyer, in one line, and what looks odd about it */
const explain = (form, lumpSum) => {
  if (lumpSum) return { text: 'The whole price is paid at once.' };
  const [years, advance, count, gap] = ['years', 'advancePercent', 'installments', 'gapMonths'].map((k) => (form[k] === '' ? NaN : Number(form[k])));
  if (![years, advance, count, gap].every(Number.isFinite) || advance < 0 || advance > 100 || count < 0) return {};
  const each = count ? Math.round(((100 - advance) / count) * 100) / 100 : 0;
  const months = count * gap;
  return {
    text: count ? `${advance}% advance, then ${count} installments of ${each}% every ${monthsText(gap)}: ${monthsText(months)} in all.` : `${advance}% advance and no installments.`,
    warning: count && months !== years * 12 ? `The installments take ${monthsText(months)}, but the duration is ${monthsText(years * 12)}.` : ''
  };
};

function PlanWindow({ plan, catalogues, onClose, onSaved }) {
  const [form, setForm] = useState(() => (plan ? Object.fromEntries(Object.keys(EMPTY).map((k) => [k, plan[k] === null ? '' : String(plan[k])])) : EMPTY));
  const [lumpSum, setLumpSum] = useState(plan?.years === 0);
  const [isActive, setActive] = useState(plan?.isActive !== false);
  const set = (key) => (e) => { const { value } = e.target; setForm((f) => ({ ...f, [key]: value })); };
  const number = (key, label, props = {}, required = true) => (
    <Grid item xs={12} sm={6}>
      <TextField fullWidth required={required} type="number" label={label} value={form[key]} onChange={set(key)} inputProps={{ min: 0, step: 1, ...props.inputProps }} helperText={props.helperText} />
    </Grid>
  );
  const { text, warning } = explain(form, lumpSum);
  const newCode = useRef(null);
  return (
    <SaveWindow title={plan ? `Edit Payment Plan ${plan.code}` : 'Add Payment Plan'} onClose={onClose}
      onSave={async () => {
        const body = { ...form, lumpSum, isActive };
        if (plan) await api.put(`${PLANS_URL}/${plan._id}`, body); else newCode.current = (await api.post(PLANS_URL, body)).data.data.code;
      }}
      onSaved={() => onSaved(`Payment plan ${plan ? `${plan.code} saved` : `${newCode.current} added`}`)}>
      <Autocomplete freeSolo options={catalogues} inputValue={form.catalogue} onInputChange={(_, catalogue) => setForm((f) => ({ ...f, catalogue }))}
        renderInput={(p) => <TextField {...p} label="Catalogue" helperText="The sector this plan is for. Leave empty if it is not known." />} />
      <Grid container rowSpacing={2} columnSpacing={2} sx={{ ml: '-16px !important', width: 'calc(100% + 16px) !important' }}>
        <Grid item xs={12} sx={{ display: 'flex', flexWrap: 'wrap' }}>
          <FormControlLabel control={<Switch checked={lumpSum} onChange={(e) => setLumpSum(e.target.checked)} />} label="Lump sum (all in one payment)" />
          <FormControlLabel control={<Switch checked={isActive} onChange={(e) => setActive(e.target.checked)} />} label="Active" />
        </Grid>
        {!lumpSum && number('years', 'Duration (years)', { inputProps: { min: 0.25, step: 0.25 } })}
        {!lumpSum && number('advancePercent', 'Advance %', { inputProps: { max: 100, step: 'any' } })}
        {!lumpSum && number('installments', 'Installments')}
        {!lumpSum && number('gapMonths', 'Gap (months)', { inputProps: { min: 1 } })}
        {number('downPaymentSplit', 'Down Payment Split')}
        {number('daysToStart', 'Days to Start', { helperText: 'Leave empty for N/A' }, false)}
      </Grid>
      {text ? <Alert severity="info">{text}</Alert> : null}
      {warning ? <Alert severity="warning">{warning}</Alert> : null}
    </SaveWindow>
  );
}

/** Society Management → Payment Plan, as in the Taj ERP */
export default function SocietyPaymentPlans() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [open, setOpen] = useState(null); // { window: 'edit' | 'delete', plan }
  const [filter, setFilter] = useState({ code: '', catalogue: '', years: '' });
  const [page, setPage] = useState(0);
  const [limit, setLimit] = useState(25);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData((await api.get(PLANS_URL)).data.data);
      setError('');
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load the payment plans');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const show = (window, plan) => { setMessage(''); setOpen({ window, plan }); };
  const windowProps = { onClose: () => setOpen(null), onSaved: (text) => { setOpen(null); setMessage(text); load(); } };
  const set = (key) => (e) => { const { value } = e.target; setFilter((f) => ({ ...f, [key]: value })); setPage(0); };
  const plans = data?.plans || [];
  const catalogues = [...new Set(plans.map((p) => p.catalogue).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const durations = [...new Set(plans.map((p) => p.years))].sort((a, b) => a - b);
  const rows = plans.filter((p) => String(p.code).includes(filter.code.trim())
    && (!filter.catalogue || (filter.catalogue === NOT_SET ? !p.catalogue : p.catalogue === filter.catalogue))
    && (!filter.years || p.years === Number(filter.years)));
  const at = Math.min(page, Math.max(0, Math.ceil(rows.length / limit) - 1));
  const select = { InputLabelProps: { shrink: true }, SelectProps: { displayEmpty: true } };

  return (
    <ApprovalPage title="Payment Plan Configuration" addLabel="Add Payment Plan" onAdd={data?.canEdit ? () => show('edit') : null} loading={loading} error={error} message={message}>
      <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1.5} sx={{ mb: 2 }}>
        <TextField size="small" label="Search by Plan Code" value={filter.code} onChange={set('code')} sx={{ width: { xs: '100%', sm: 260 } }} />
        <TextField select size="small" label="Catalogue" value={filter.catalogue} onChange={set('catalogue')} sx={{ minWidth: 180 }} {...select}>
          <MenuItem value="">All Catalogues</MenuItem>
          {catalogues.map((c) => <MenuItem key={c} value={c}>{c}</MenuItem>)}
          <MenuItem value={NOT_SET}>Not set</MenuItem>
        </TextField>
        <TextField select size="small" label="Duration" value={filter.years} onChange={set('years')} sx={{ minWidth: 150 }} {...select}>
          <MenuItem value="">All Durations</MenuItem>
          {durations.map((y) => <MenuItem key={y} value={String(y)}>{yearsText(y)}</MenuItem>)}
        </TextField>
        <Button startIcon={<RefreshIcon />} disabled={loading} onClick={load}>Refresh</Button>
      </Stack>
      {data ? (
        <>
          <TableContainer>
            <Table size="small" sx={TABLE_LINES}>
              <TableHead>
                <TableRow>{['Plan Code', 'Catalogue', 'Duration', 'Advance %', 'Installments', 'Gap (Months)', 'Down Payment Split', 'Days to Start', 'Orders', ...(data.canEdit ? ['Actions'] : [])].map((h) => <TableCell key={h}>{h}</TableCell>)}</TableRow>
              </TableHead>
              <TableBody>
                {rows.slice(at * limit, (at + 1) * limit).map((p) => (
                  <TableRow key={p._id} hover>
                    <TableCell>{p.code}{p.isActive === false ? <Chip size="small" label="Inactive" sx={{ ml: 1 }} /> : null}</TableCell>
                    <TableCell sx={p.catalogue ? undefined : { color: 'text.secondary' }}>{p.catalogue || 'Not set'}</TableCell>
                    <TableCell>{yearsText(p.years)}</TableCell>
                    <TableCell>{p.advancePercent}%</TableCell>
                    <TableCell><Chip size="small" color="primary" label={p.installments} /></TableCell>
                    <TableCell>{p.gapMonths ? monthsText(p.gapMonths) : '—'}</TableCell>
                    <TableCell>{p.downPaymentSplit}</TableCell>
                    <TableCell>{p.daysToStart === null ? 'N/A' : `${p.daysToStart} days`}</TableCell>
                    <TableCell>{p.orders.toLocaleString('en-PK')}</TableCell>
                    {data.canEdit ? (
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        <Tooltip title="Edit"><IconButton size="small" color="warning" aria-label={`Edit plan ${p.code}`} onClick={() => show('edit', p)}><EditIcon fontSize="small" /></IconButton></Tooltip>
                        <Tooltip title="Delete"><IconButton size="small" color="error" aria-label={`Delete plan ${p.code}`} onClick={() => show('delete', p)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
                {!rows.length ? <TableRow><TableCell colSpan={10} align="center" sx={{ py: 4, color: 'text.secondary' }}>No payment plan found.</TableCell></TableRow> : null}
              </TableBody>
            </Table>
          </TableContainer>
          <TablePagination component="div" count={rows.length} page={at} rowsPerPage={limit} rowsPerPageOptions={PAGE_SIZES} labelRowsPerPage="Records per page"
            onPageChange={(_, p) => setPage(p)} onRowsPerPageChange={(e) => { setLimit(Number(e.target.value)); setPage(0); }} />
          <Typography variant="body2" color="text.secondary">Kept in Tovus. A change here does not change the Taj ERP or any existing order.</Typography>
        </>
      ) : null}
      {open?.window === 'edit' ? <PlanWindow plan={open.plan} catalogues={data.catalogues} {...windowProps} /> : null}
      {open?.window === 'delete' ? (
        <SaveWindow title={`Delete payment plan ${open.plan.code}?`} saveLabel="Delete" color="error" maxWidth="xs" onClose={windowProps.onClose} onSave={() => api.delete(`${PLANS_URL}/${open.plan._id}`)} onSaved={() => windowProps.onSaved(`Payment plan ${open.plan.code} deleted`)}>
          <Typography>{yearsText(open.plan.years)}, {open.plan.advancePercent}% advance, {open.plan.installments} installments.{open.plan.orders ? ` ${open.plan.orders.toLocaleString('en-PK')} orders use it; they do not change.` : ' No order uses it.'}</Typography>
        </SaveWindow>
      ) : null}
    </ApprovalPage>
  );
}

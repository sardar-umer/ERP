import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Box, Button, Chip, CircularProgress, Grid, IconButton, LinearProgress, Link, MenuItem, Paper, Snackbar, Stack, Table, TableBody, TableCell,
  TableContainer, TableHead, TablePagination, TableRow, TextField, Tooltip, Typography
} from '@mui/material';
import {
  Add as AddIcon, ContentCut as UnapplyIcon, Delete as DeleteIcon, Edit as EditIcon, FileDownload as ExportIcon, PlaylistAddCheck as ApplyIcon,
  SwapHoriz as MoveIcon, VerifiedUser as VerifyIcon
} from '@mui/icons-material';
import api from '../../../services/api';
import SocietyCustomerPicker from './SocietyCustomerPicker';
import SocietyFinanceLink from './SocietyFinanceLink';
import { ApplyWindow, MoveWindow, ReasonWindow, VerifyWindow, RECEIPTS_URL, ReceiptDetails, ReceiptForm, receiptNumber } from './SocietyReceiptWindows';
import { fmtDay, fmtMoney } from './societyFormat';

const EMPTY = { instrument: '', bank: '', type: '', enteredBy: '', state: '', source: '', from: '', to: '', verified: '', dateBy: '', suspense: '', code: '' };
const messageOf = (err, fallback) => err.response?.data?.message || fallback;

/**
 * Bank deposits of customers. Two pages of the Taj ERP:
 *   Bank Deposits         receive, apply, un-apply, move to another customer
 *   Bank Reconciliation   Finance checks each deposit against the bank and verifies it
 */
export default function SocietyReceipts({ name }) {
  const isCheck = name === 'bank-reconciliation';
  const START = isCheck ? { ...EMPTY, verified: 'no' } : EMPTY;
  const [params, setParams] = useSearchParams();
  const customerId = params.get('customer') || '';
  const [setup, setSetup] = useState(null);
  const [customer, setCustomer] = useState(null);
  const [filters, setFilters] = useState(START);
  const [settled, setSettled] = useState(START);
  const [paging, setPaging] = useState({ page: 0, limit: 25 });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [exporting, setExporting] = useState(false);
  const [open, setOpen] = useState(null); // { window, receipt, line }
  const latest = useRef(0);

  useEffect(() => {
    api.get(`${RECEIPTS_URL}/setup`).then((res) => setSetup(res.data.data)).catch((err) => setError(messageOf(err, 'Could not load the page')));
  }, []);
  useEffect(() => {
    const t = setTimeout(() => setSettled(filters), 400);
    return () => clearTimeout(t);
  }, [filters]);
  // The address keeps the customer, so the page can be linked and refreshed
  useEffect(() => {
    if (!customerId) { setCustomer(null); return undefined; }
    let live = true;
    api.get(`/taj-residencia/society-management/customers/${customerId}`)
      .then((res) => { if (live) setCustomer(res.data.data?.customer || res.data.data); })
      .catch(() => { if (live) setCustomer({ tajId: Number(customerId), name: `Customer ${customerId}`, code: '' }); });
    return () => { live = false; };
  }, [customerId]);

  const active = Object.fromEntries(Object.entries({ ...settled, customer: customerId }).filter(([, v]) => String(v).trim()));
  const key = JSON.stringify({ ...active, page: paging.page + 1, limit: paging.limit });
  const load = useCallback(async () => {
    latest.current += 1;
    const mine = latest.current;
    setLoading(true);
    try {
      const res = await api.get(RECEIPTS_URL, { params: JSON.parse(key) });
      if (mine === latest.current) { setData(res.data.data); setError(''); }
    } catch (err) {
      if (mine === latest.current) setError(messageOf(err, 'Could not load the deposits'));
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [key]);
  useEffect(() => { load(); }, [load]);

  const firstPage = () => setPaging((p) => ({ ...p, page: 0 }));
  const set = (name) => (e) => { setFilters((f) => ({ ...f, [name]: e.target.value })); firstPage(); };
  const chooseCustomer = (c) => {
    setParams((p) => { const n = new URLSearchParams(p); if (c) n.set('customer', c.tajId); else n.delete('customer'); return n; }, { replace: true });
    firstPage();
    setOpen(null);
  };
  const done = (text) => { setOpen(null); setMessage(text); load(); };
  const saved = ({ sameElsewhere }) => done(sameElsewhere?.length
    ? `Deposit saved. The same instrument is also entered for ${sameElsewhere.map((s) => `${s.customerName} (Rs ${fmtMoney(s.amount)})`).join(', ')}.`
    : 'Deposit saved');

  const download = async () => {
    setExporting(true);
    try {
      const res = await api.get(`${RECEIPTS_URL}/export`, { params: active, responseType: 'blob', timeout: 300000 });
      const url = window.URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'Society-Bank-Deposits.csv';
      a.click();
      window.URL.revokeObjectURL(url);
    } catch {
      setError('Could not export the deposits');
    } finally {
      setExporting(false);
    }
  };

  const canEdit = Boolean(setup?.canEdit && setup?.isOn && !isCheck);
  const canVerify = Boolean(setup?.canVerify && setup?.isOn);
  const hasActions = canEdit || (isCheck && canVerify);
  const inSuspense = (r) => /^\s*suspense\b/i.test(r.customerName || '');
  const choice = (field, label, options) => (
    <Grid item xs={6} sm={4} md={2}>
      <TextField select fullWidth size="small" label={label} value={filters[field]} onChange={set(field)} InputLabelProps={{ shrink: true }} SelectProps={{ displayEmpty: true }}>
        <MenuItem value="">All</MenuItem>
        {options.map(([value, text]) => <MenuItem key={value} value={value}>{text}</MenuItem>)}
      </TextField>
    </Grid>
  );
  const total = data?.total || 0;

  return (
    <Box>
      {setup && !setup.isOn ? (
        <Alert severity="info" sx={{ mb: 2 }}>Payments are still received in the Taj ERP. This page is for viewing until the day of the switch-over.</Alert>
      ) : null}
      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Stack direction="row" flexWrap="wrap" useFlexGap spacing={3} alignItems="center" justifyContent="space-between">
          <Box>
            <Typography variant="caption" color="text.secondary">Customer Bank Deposits</Typography>
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="h6">{customer ? `${customer.name || 'No name'}${customer.code ? ` (code ${customer.code})` : ''}` : 'All customers'}</Typography>
              <Button size="small" onClick={() => setOpen({ window: 'customer' })}>{customer ? 'Change' : 'Choose customer'}</Button>
              {customer ? <Button size="small" onClick={() => chooseCustomer(null)}>Show all</Button> : null}
            </Stack>
          </Box>
          {[['Total Deposited', data?.totals.amount, 'info.main'], ['Adjusted', data?.totals.applied, 'warning.main'], ['Remaining', data?.totals.left, 'success.main']].map(([label, value, color]) => (
            <Box key={label}>
              <Typography variant="h6" fontWeight={700} color={color}>{value === undefined ? '—' : fmtMoney(value)}</Typography>
              <Typography variant="caption" color="text.secondary">{label} (Rs)</Typography>
            </Box>
          ))}
          <Stack direction="row" spacing={1}>
            <Button variant="outlined" startIcon={exporting ? <CircularProgress size={16} /> : <ExportIcon />} disabled={exporting || !total} onClick={download}>Export</Button>
            {isCheck && setup?.isAdmin ? <Button variant="outlined" onClick={() => setOpen({ window: 'finance' })}>Finance link</Button> : null}
            {canEdit ? <Button variant="contained" startIcon={<AddIcon />} onClick={() => setOpen({ window: 'form', receipt: null })}>Add New Bank Deposit</Button> : null}
          </Stack>
        </Stack>
      </Paper>

      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Grid container spacing={1.5}>
          <Grid item xs={6} sm={4} md={2}><TextField fullWidth size="small" label="Instrument No." value={filters.instrument} onChange={set('instrument')} /></Grid>
          {choice('bank', 'Bank', (setup?.banks || []).map((b) => [b.tajId, b.name]))}
          {choice('type', 'Deposit type', (setup?.types || []).map((t) => [t.code, t.name]))}
          {choice('state', 'Money', [['left', 'Some left to apply'], ['untouched', 'Not applied at all'], ['applied', 'Fully applied'], ['over', 'Applied more than received']])}
          {choice('enteredBy', 'Entry by', (setup?.people || []).map((p) => [p, p]))}
          {choice('source', 'Received in', [['tovus', 'Tovus only']])}
          {choice('verified', 'Status', [['yes', 'Verified'], ['no', 'Not verified']])}
          {choice('suspense', 'Customers', [['1', 'Suspense only']])}
          <Grid item xs={6} sm={4} md={2}><TextField fullWidth size="small" label="Customer Code" value={filters.code} onChange={set('code')} /></Grid>
          <Grid item xs={6} sm={4} md={2}>
            <TextField select fullWidth size="small" label="Dates are" value={filters.dateBy} onChange={set('dateBy')} InputLabelProps={{ shrink: true }} SelectProps={{ displayEmpty: true }}>
              <MenuItem value="">Deposit dates</MenuItem><MenuItem value="credit">Credit dates</MenuItem>
            </TextField>
          </Grid>
          <Grid item xs={6} sm={4} md={2}><TextField fullWidth size="small" type="date" label="From" value={filters.from} onChange={set('from')} InputLabelProps={{ shrink: true }} /></Grid>
          <Grid item xs={6} sm={4} md={2}><TextField fullWidth size="small" type="date" label="To" value={filters.to} onChange={set('to')} InputLabelProps={{ shrink: true }} /></Grid>
          <Grid item xs={12} sm={4} md={2}><Button onClick={() => { setFilters(START); firstPage(); }} disabled={JSON.stringify(filters) === JSON.stringify(START)}>Clear filters</Button></Grid>
        </Grid>
      </Paper>

      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      <Paper variant="outlined">
        {loading ? <LinearProgress /> : <Box sx={{ height: 4 }} />}
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Sr.No</TableCell><TableCell>Receipt</TableCell><TableCell>Customer</TableCell><TableCell>Bank</TableCell><TableCell>BSEQ / Ref</TableCell><TableCell>Instrument No.</TableCell>
                <TableCell>Narration</TableCell><TableCell>Deposit Date</TableCell><TableCell>Credit Date</TableCell><TableCell align="right">Amount</TableCell><TableCell align="right">Remaining</TableCell>
                {hasActions ? <TableCell align="right">Actions</TableCell> : null}
              </TableRow>
            </TableHead>
            <TableBody>
              {(data?.rows || []).map((r, i) => (
                <TableRow key={r._id} hover>
                  <TableCell>{(data.page - 1) * data.limit + i + 1}</TableCell>
                  <TableCell><Link component="button" onClick={() => setOpen({ window: 'details', receipt: r })} underline="hover">{receiptNumber(r)}</Link></TableCell>
                  <TableCell>
                    <Typography variant="body2">{r.customerName || '—'}</Typography>
                    <Typography variant="caption" color="text.secondary">{r.customerCode}</Typography>
                  </TableCell>
                  <TableCell>
                    <Typography variant="body2" noWrap>{r.bank || '—'}</Typography>
                    <Typography variant="caption" color="text.secondary">{r.type}</Typography>
                  </TableCell>
                  <TableCell sx={{ overflowWrap: 'anywhere' }}>{[r.bankSequence, r.bankReference].filter(Boolean).join(' / ') || '—'}</TableCell>
                  <TableCell sx={{ overflowWrap: 'anywhere' }}>{r.instrument}</TableCell>
                  <TableCell sx={{ maxWidth: 220, overflowWrap: 'anywhere' }}>{r.notes || '—'}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDay(r.depositDate)}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    {fmtDay(r.creditDate)}
                    {r.verifiedByFinance ? <Chip size="small" color="success" variant="outlined" label="Verified" sx={{ ml: 0.5 }} /> : null}
                  </TableCell>
                  <TableCell align="right">{fmtMoney(r.amount)}</TableCell>
                  <TableCell align="right" sx={{ color: r.left < 0 ? 'error.main' : undefined, fontWeight: r.left ? 700 : 400 }}>{fmtMoney(r.left)}</TableCell>
                  {isCheck && canVerify ? (
                    <TableCell align="right">
                      {r.amount > 0 ? (
                        <Button size="small" variant={r.verifiedByFinance ? 'text' : 'contained'} color="success" startIcon={<VerifyIcon />} aria-label={`${r.verifiedByFinance ? 'Change' : 'Verify'} ${r.instrument}`}
                          onClick={() => setOpen({ window: 'verify', receipt: r })}>{r.verifiedByFinance ? 'Change' : 'Verify'}</Button>
                      ) : null}
                    </TableCell>
                  ) : null}
                  {canEdit ? (
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {r.left > 0 && !r.isLocked && (inSuspense(r) || canVerify) ? <Tooltip title="Move to another customer"><IconButton size="small" color="info" aria-label={`Move ${r.instrument}`} onClick={() => setOpen({ window: 'move', receipt: r })}><MoveIcon fontSize="small" /></IconButton></Tooltip> : null}
                      {r.left > 0 && r.creditDate && !inSuspense(r) ? <Tooltip title="Apply"><IconButton size="small" color="success" aria-label={`Apply ${r.instrument}`} onClick={() => setOpen({ window: 'apply', receipt: r })}><ApplyIcon fontSize="small" /></IconButton></Tooltip> : null}
                      {r.applied > 0 && !r.isLocked && canVerify ? <Tooltip title="Un-apply"><IconButton size="small" color="warning" aria-label={`Un-apply ${r.instrument}`} onClick={() => setOpen({ window: 'unapply', receipt: r })}><UnapplyIcon fontSize="small" /></IconButton></Tooltip> : null}
                      {!r.verifiedByFinance && !r.isLocked ? <Tooltip title="Edit"><IconButton size="small" color="primary" aria-label={`Edit ${r.instrument}`} onClick={() => setOpen({ window: 'form', receipt: r })}><EditIcon fontSize="small" /></IconButton></Tooltip> : null}
                      {(!r.verifiedByFinance || !r.amount) && !r.applied && !r.isLocked ? <Tooltip title="Delete"><IconButton size="small" color="error" aria-label={`Delete ${r.instrument}`} onClick={() => setOpen({ window: 'delete', receipt: r })}><DeleteIcon fontSize="small" /></IconButton></Tooltip> : null}
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
              {data && !data.rows.length ? <TableRow><TableCell colSpan={hasActions ? 12 : 11} align="center" sx={{ py: 4, color: 'text.secondary' }}>No deposits found.</TableCell></TableRow> : null}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePagination component="div" count={total} page={total ? Math.min(paging.page, Math.ceil(total / paging.limit) - 1) : 0} rowsPerPage={paging.limit}
          rowsPerPageOptions={[25, 50, 100, 200]} onPageChange={(_, page) => setPaging((p) => ({ ...p, page }))}
          onRowsPerPageChange={(e) => setPaging({ page: 0, limit: Number(e.target.value) })} showFirstButton showLastButton />
      </Paper>

      {open?.window === 'customer' ? <SocietyCustomerPicker title="Whose deposits?" onPick={chooseCustomer} onClose={() => setOpen(null)} /> : null}
      {open?.window === 'form' ? <ReceiptForm receipt={open.receipt} customer={customer} setup={setup} onSaved={saved} onClose={() => setOpen(null)} /> : null}
      {open?.window === 'apply' ? <ApplyWindow receiptId={open.receipt._id} onSaved={() => done('Payment applied')} onClose={() => { setOpen(null); load(); }} /> : null}
      {open?.window === 'details' ? (
        <ReceiptDetails receiptId={open.receipt._id} canUnapply={canEdit && canVerify} canUnverify={isCheck && canVerify} onClose={() => setOpen(null)}
          onUnverify={(receipt) => setOpen({ window: 'unverify', receipt })} onUnapply={(receipt, line) => setOpen({ window: 'unapply', receipt, line })} />
      ) : null}
      {open?.window === 'unapply' ? (
        <ReasonWindow title={`Un-apply ${open.receipt.instrument}`} action="Un-apply" onClose={() => setOpen(null)}
          text={open.line ? `Rs ${fmtMoney(open.line.amount + open.line.surcharge)} is taken back from voucher ${open.line.voucherCode} (order ${open.line.orderNumber}).` : 'Everything applied from this deposit is taken back from its vouchers.'}
          onConfirm={async (reason) => { await api.post(`${RECEIPTS_URL}/${open.receipt._id}/unapply`, { reason, lineIds: open.line ? [open.line.id] : [] }); done('Payment un-applied'); }} />
      ) : null}
      {open?.window === 'move' ? <MoveWindow receipt={open.receipt} onClose={() => setOpen(null)} onSaved={(c) => done(`Moved to ${c.name || 'the customer'}. It is a new deposit there, ready to apply.`)} /> : null}
      {open?.window === 'verify' ? (
        <VerifyWindow receipt={open.receipt} onClose={() => setOpen(null)} onSaved={(twins) => done(twins.length
          ? `Saved. The same bank sequence is also on ${twins.map((t) => `${t.instrument} of ${t.customerName} (Rs ${fmtMoney(t.amount)})`).join(', ')}: please check.` : 'Payment verified')} />
      ) : null}
      {open?.window === 'unverify' ? (
        <ReasonWindow title={`Take back the verification of ${open.receipt.instrument}`} action="Take back" onClose={() => setOpen(null)}
          text="The deposit goes back to the list of those not verified. A voucher made for it in Finance is reversed."
          onConfirm={async (reason) => { await api.post(`${RECEIPTS_URL}/${open.receipt._id}/unverify`, { reason }); done('Verification taken back'); }} />
      ) : null}
      {open?.window === 'finance' ? <SocietyFinanceLink onClose={() => setOpen(null)} onSaved={() => done('Finance accounts saved')} /> : null}
      {open?.window === 'delete' ? (
        <ReasonWindow title={`Delete deposit ${open.receipt.instrument}`} action="Delete" onClose={() => setOpen(null)}
          text={`Rs ${fmtMoney(open.receipt.amount)} of ${open.receipt.customerName}. It goes off the list; who deleted it and why is kept.`}
          onConfirm={async (reason) => { await api.post(`${RECEIPTS_URL}/${open.receipt._id}/delete`, { reason }); done('Deposit deleted'); }} />
      ) : null}
      <Snackbar open={Boolean(message)} autoHideDuration={8000} onClose={() => setMessage('')} message={message} />
    </Box>
  );
}

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, Link, MenuItem,
  Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography
} from '@mui/material';
import { AttachFile as FileIcon, Print as PrintIcon } from '@mui/icons-material';
import api from '../../../services/api';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import SocietyCustomerPicker from './SocietyCustomerPicker';
import { printDeposit } from './societyLetterPrint';
import { fmtDateTime, fmtDay, fmtMoney } from './societyFormat';
import { pakistanDay } from '../../../utils/dateUtils';

export const RECEIPTS_URL = '/taj-residencia/society-management/receipts';
const messageOf = (err, fallback) => err.response?.data?.message || fallback;
const dayValue = (d) => (d ? String(d).slice(0, 10) : '');
const today = () => pakistanDay();
export const receiptNumber = (r) => (r.number ? `T-${r.number}` : String(r.tajId));

const OrderLink = ({ order }) => (
  <Link component={RouterLink} to={`${SOCIETY_BASE_PATH}/ops/order-master?order=${order}`} target="_blank" underline="hover" fontWeight={600}>{order}</Link>
);
const Figure = ({ label, value, color }) => (
  <Box>
    <Typography variant="caption" color="text.secondary" display="block">{label}</Typography>
    <Typography fontWeight={700} color={color}>{value}</Typography>
  </Box>
);

// ─── Add / edit a deposit ───

/** receipt: the one to change, or null for a new one; customer: chosen on the page already */
export function ReceiptForm({ receipt, customer: chosen, setup, onSaved, onClose }) {
  const [customer, setCustomer] = useState(receipt ? { tajId: receipt.customerTajId, code: receipt.customerCode, name: receipt.customerName } : chosen);
  const [picking, setPicking] = useState(false);
  const [f, setF] = useState({
    instrument: receipt?.instrument || '', bankId: receipt?.bankId ?? '', draweeBank: receipt?.draweeBank || '', amount: receipt?.amount ?? '',
    depositDate: receipt ? dayValue(receipt.depositDate) : today(), creditDate: dayValue(receipt?.creditDate), typeCode: receipt?.typeCode || '',
    bankReference: receipt?.bankReference || '', bankSequence: receipt?.bankSequence || '', notes: receipt?.notes || ''
  });
  const [file, setFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (key) => (e) => setF((v) => ({ ...v, [key]: e.target.value }));
  const banks = setup.banks.filter((b) => b.isActive || b.tajId === receipt?.bankId);
  const bank = banks.find((b) => b.tajId === Number(f.bankId));

  const save = async (e) => {
    e.preventDefault();
    if (!customer) { setError('Choose the customer'); return; }
    setSaving(true);
    setError('');
    const data = new FormData();
    Object.entries(f).forEach(([k, v]) => data.append(k, v));
    data.append('customerTajId', customer.tajId);
    if (file) data.append('file', file);
    try {
      const options = { headers: { 'Content-Type': 'multipart/form-data' } };
      const res = receipt ? await api.put(`${RECEIPTS_URL}/${receipt._id}`, data, options) : await api.post(RECEIPTS_URL, data, options);
      onSaved(receipt ? { receipt: res.data.data } : res.data.data);
    } catch (err) {
      setError(messageOf(err, 'Could not save the deposit'));
      setSaving(false);
    }
  };

  const text = (key, label, props = {}) => (
    <Grid item xs={12} sm={6} md={4}><TextField fullWidth size="small" label={label} value={f[key]} onChange={set(key)} {...props} /></Grid>
  );
  const date = { type: 'date', InputLabelProps: { shrink: true }, inputProps: { max: today() } };

  return (
    <Dialog open onClose={saving ? undefined : onClose} maxWidth="md" fullWidth>
      <Box component="form" onSubmit={save}>
        <DialogTitle>{receipt ? `Edit deposit ${receiptNumber(receipt)}` : 'Add New Bank Deposit'}</DialogTitle>
        <DialogContent>
          <Stack direction="row" alignItems="center" spacing={2} sx={{ mb: 2 }}>
            <Typography>{customer ? <><b>{customer.name || 'No name'}</b> · code {customer.code}</> : 'No customer chosen'}</Typography>
            {receipt ? null : <Button size="small" variant="outlined" onClick={() => setPicking(true)}>{customer ? 'Change customer' : 'Choose customer'}</Button>}
            {!receipt && setup.suspense?.length && customer?.tajId !== setup.suspense[0].tajId ? <Button size="small" onClick={() => setCustomer(setup.suspense[0])}>Not known yet: put in Suspense</Button> : null}
          </Stack>
          {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
          <Grid container spacing={2} sx={{ pt: 0.5 }}>
            {text('instrument', 'Instrument Number', { required: true, inputProps: { maxLength: 80 } })}
            {text('bankId', 'Deposit Bank', {
              required: true, select: true, helperText: bank?.noMoney ? 'An adjustment: no money comes into a bank' : bank?.accountNumber,
              children: banks.map((b) => <MenuItem key={b.tajId} value={b.tajId}>{b.name}</MenuItem>)
            })}
            {text('draweeBank', 'Drawee Bank', { placeholder: 'Cash, Cheque, Online…' })}
            {text('amount', 'Credit Amount (Rs)', { required: true, type: 'number', inputProps: { min: 1, step: 1 }, helperText: Number(f.amount) ? fmtMoney(f.amount) : ' ' })}
            {text('depositDate', 'Deposit Date', { ...date, required: true })}
            {text('creditDate', 'Credit Date', { ...date, helperText: 'When it reached the bank; needed to apply it' })}
            {text('typeCode', 'Deposit Type', {
              required: true, select: true, children: setup.types.map((t) => <MenuItem key={t.code} value={t.code}>{t.code} - {t.name}</MenuItem>)
            })}
            {text('bankReference', 'Bank Ref')}
            {text('bankSequence', 'Bank Sequence No.')}
            {text('notes', 'Notes', { multiline: true, minRows: 2, inputProps: { maxLength: 1000 } })}
            <Grid item xs={12} sm={6} md={4}>
              <Button component="label" variant="outlined" startIcon={<FileIcon />}>
                {file || receipt?.file?.id ? 'Change file' : 'Attach file'}
                <input hidden type="file" aria-label="Deposit slip" accept=".pdf,.jpg,.jpeg,.png,.doc,.docx,.xls,.xlsx" onChange={(e) => setFile(e.target.files?.[0] || null)} />
              </Button>
              <Typography variant="caption" display="block" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>{file?.name || receipt?.file?.name || 'Up to 10 MB'}</Typography>
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" variant="contained" disabled={saving}>{saving ? <CircularProgress size={20} /> : receipt ? 'Save changes' : 'Save New Deposit'}</Button>
        </DialogActions>
      </Box>
      {picking ? <SocietyCustomerPicker title="Whose deposit is it?" onClose={() => setPicking(false)} onPick={(c) => { setCustomer(c); setPicking(false); }} /> : null}
    </Dialog>
  );
}

// ─── Apply ───

const ALL = 'all';
const num = (v) => Math.round((Number(v) || 0) * 100) / 100;
/** Pay the vouchers in the order given until the money is used up */
export const fillOldestFirst = (vouchers, left) => {
  let rest = left;
  const now = {};
  [...vouchers].sort((a, b) => String(a.dueDate || '').localeCompare(String(b.dueDate || ''))).forEach((v) => {
    const amount = Math.min(v.open.amount, num(rest));
    if (amount > 0) { now[v.voucherCode] = { amount: String(amount), surcharge: '' }; rest = num(rest - amount); }
  });
  return now;
};

export function ApplyWindow({ receiptId, onSaved, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [order, setOrder] = useState(ALL);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [showPaid, setShowPaid] = useState(false);
  const [now, setNow] = useState({});

  const load = useCallback(async () => {
    try {
      const res = await api.get(`${RECEIPTS_URL}/${receiptId}/vouchers`);
      const d = res.data.data;
      setData(d);
      // A dealer can have hundreds of orders: one at a time then
      if (d.orders.length > 10) setOrder((o) => (o === ALL ? d.orders[0].orderNumber : o));
    } catch (err) {
      setError(messageOf(err, 'Could not load the vouchers'));
    }
  }, [receiptId]);
  useEffect(() => { load(); }, [load]);

  const all = useMemo(() => new Map((data?.orders || []).flatMap((o) => o.vouchers.map((v) => [v.voucherCode, { ...v, orderNumber: o.orderNumber }]))), [data]);
  const shown = (data?.orders || []).filter((o) => order === ALL || o.orderNumber === order).map((o) => ({
    ...o,
    vouchers: o.vouchers.filter((v) => (showPaid || v.open.amount + v.open.surcharge > 0)
      && (!from || dayValue(v.dueDate) >= from) && (!to || dayValue(v.dueDate) <= to))
  })).filter((o) => o.vouchers.length);

  const entries = Object.entries(now).filter(([, v]) => num(v.amount) || num(v.surcharge));
  const total = num(entries.reduce((s, [, v]) => s + num(v.amount) + num(v.surcharge), 0));
  const left = data?.receipt.left || 0;
  const wrong = (code, key) => { const v = num(now[code]?.[key]); return v < 0 || v > all.get(code).open[key]; };
  const anyWrong = entries.some(([code]) => wrong(code, 'amount') || wrong(code, 'surcharge'));
  const set = (code, key) => (e) => setNow((n) => ({ ...n, [code]: { ...n[code], [key]: e.target.value } }));

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await api.post(`${RECEIPTS_URL}/${receiptId}/apply`, {
        lines: entries.map(([voucherCode, v]) => ({ voucherCode, orderNumber: all.get(voucherCode).orderNumber, amount: num(v.amount), surcharge: num(v.surcharge) }))
      });
      onSaved();
    } catch (err) {
      setError(messageOf(err, 'Could not apply the payment'));
      setSaving(false);
      load(); // somebody may have paid the same vouchers meanwhile
    }
  };

  const input = (v, key) => (v.open[key] > 0 ? (
    <TextField size="small" type="number" value={now[v.voucherCode]?.[key] ?? ''} onChange={set(v.voucherCode, key)} error={wrong(v.voucherCode, key)}
      inputProps={{ min: 0, max: v.open[key], step: 'any', 'aria-label': `${key === 'amount' ? 'Amount' : 'Surcharge'} for voucher ${v.voucherCode}`, style: { textAlign: 'right' } }} sx={{ width: 120 }} />
  ) : '—');

  return (
    <Dialog open onClose={saving ? undefined : onClose} maxWidth="lg" fullWidth>
      <DialogTitle>Apply deposit{data ? ` ${data.receipt.instrument} · ${data.receipt.customerName}` : ''}</DialogTitle>
      <DialogContent>
        {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
        {!data && !error ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : null}
        {data ? (
          <>
            <Paper variant="outlined" sx={{ p: 2, mb: 2, position: 'sticky', top: 0, zIndex: 3 }}>
              <Stack direction="row" flexWrap="wrap" useFlexGap spacing={4} alignItems="center">
                <Figure label="Total receipt (Rs)" value={fmtMoney(data.receipt.amount)} />
                <Figure label="Unapplied (Rs)" value={fmtMoney(left)} />
                <Figure label="Now applying (Rs)" value={fmtMoney(total)} color="primary.main" />
                <Figure label="Left after this (Rs)" value={fmtMoney(num(left - total))} color={total > left ? 'error.main' : undefined} />
              </Stack>
            </Paper>
            <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1.5} alignItems="center" sx={{ mb: 2 }}>
              <TextField select size="small" label="Order" value={order} onChange={(e) => setOrder(e.target.value)} sx={{ minWidth: 220 }}>
                {data.orders.length <= 10 ? <MenuItem value={ALL}>All orders ({data.orders.length})</MenuItem> : null}
                {data.orders.map((o) => <MenuItem key={o.orderNumber} value={o.orderNumber}>{[o.orderNumber, o.block, o.plotSize].filter(Boolean).join(' · ')}</MenuItem>)}
              </TextField>
              <TextField size="small" type="date" label="Due from" value={from} onChange={(e) => setFrom(e.target.value)} InputLabelProps={{ shrink: true }} />
              <TextField size="small" type="date" label="Due to" value={to} onChange={(e) => setTo(e.target.value)} InputLabelProps={{ shrink: true }} />
              <FormControlLabel control={<Checkbox checked={showPaid} onChange={(e) => setShowPaid(e.target.checked)} />} label="Show paid vouchers" />
              <Button size="small" variant="outlined" onClick={() => setNow(fillOldestFirst(shown.flatMap((o) => o.vouchers), left))} disabled={!shown.length || left <= 0}>Fill oldest first</Button>
              <Button size="small" onClick={() => setNow({})} disabled={!entries.length}>Clear</Button>
            </Stack>
            {data.closedOrders.length ? (
              <Alert severity="info" sx={{ mb: 2 }}>
                Not shown, nothing can be received on them: {data.closedOrders.slice(0, 10).map((o) => `${o.orderNumber} (${o.status})`).join(', ')}{data.closedOrders.length > 10 ? ` and ${data.closedOrders.length - 10} more` : ''}.
              </Alert>
            ) : null}
            {!shown.length ? <Alert severity="info">No unpaid vouchers here.</Alert> : null}
            {shown.map((o) => (
              <Box key={o.orderNumber} sx={{ mb: 3 }}>
                <Typography fontWeight={700} sx={{ mb: 0.5 }}>Order Code: <OrderLink order={o.orderNumber} />
                  <Typography component="span" variant="body2" color="text.secondary"> {[o.block, o.plotSize, o.plotNumber && `plot ${o.plotNumber}`, o.status].filter(Boolean).join(' · ')}</Typography>
                </Typography>
                <TableContainer component={Paper} variant="outlined">
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>Voucher</TableCell><TableCell>Due Date</TableCell><TableCell>Type</TableCell>
                        <TableCell align="right">Bill</TableCell><TableCell align="right">Discount</TableCell><TableCell align="right">Surcharge</TableCell>
                        <TableCell align="right">Applied</TableCell><TableCell align="right">Balance</TableCell>
                        <TableCell align="right">Amount now</TableCell><TableCell align="right">Surcharge now</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {o.vouchers.map((v) => (
                        <TableRow key={v.voucherCode} hover>
                          <TableCell>{v.voucherCode}</TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDay(v.dueDate)}</TableCell>
                          <TableCell>{v.type || '—'}</TableCell>
                          <TableCell align="right">{fmtMoney(v.amount)}</TableCell>
                          <TableCell align="right">{fmtMoney(v.discount)}</TableCell>
                          <TableCell align="right">{fmtMoney((v.surcharge || 0) - (v.surchargeDiscount || 0))}</TableCell>
                          <TableCell align="right">{fmtMoney((v.paid || 0) + v.surchargePaid)}</TableCell>
                          <TableCell align="right">{fmtMoney(v.open.amount + v.open.surcharge)}</TableCell>
                          <TableCell align="right">{input(v, 'amount')}</TableCell>
                          <TableCell align="right">{input(v, 'surcharge')}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Box>
            ))}
          </>
        ) : null}
      </DialogContent>
      <DialogActions>
        {total > left ? <Typography color="error" variant="body2" sx={{ mr: 'auto', pl: 2 }}>More than this receipt has left.</Typography> : null}
        {anyWrong ? <Typography color="error" variant="body2" sx={{ mr: 'auto', pl: 2 }}>An amount is more than its voucher owes.</Typography> : null}
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving || !entries.length || total > left || anyWrong}>{saving ? <CircularProgress size={20} /> : `Apply Rs ${fmtMoney(total)}`}</Button>
      </DialogActions>
    </Dialog>
  );
}

// ─── Reason for un-apply and delete ───

export function ReasonWindow({ title, text, action, onConfirm, onClose }) {
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const go = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await onConfirm(reason.trim());
    } catch (err) {
      setError(messageOf(err, 'Could not save this'));
      setSaving(false);
    }
  };
  return (
    <Dialog open onClose={saving ? undefined : onClose} maxWidth="sm" fullWidth>
      <Box component="form" onSubmit={go}>
        <DialogTitle>{title}</DialogTitle>
        <DialogContent>
          <Typography sx={{ mb: 2 }}>{text}</Typography>
          {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
          <TextField autoFocus fullWidth required multiline minRows={2} label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} inputProps={{ maxLength: 500 }} />
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" color="error" variant="contained" disabled={saving || reason.trim().length < 3}>{saving ? <CircularProgress size={20} /> : action}</Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

// ─── Move to another customer ───

export function MoveWindow({ receipt, onSaved, onClose }) {
  const [customer, setCustomer] = useState(null);
  const [picking, setPicking] = useState(false);
  const [amount, setAmount] = useState(String(receipt.left));
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const tooMuch = Number(amount) > receipt.left;
  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await api.post(`${RECEIPTS_URL}/${receipt._id}/move`, { customerTajId: customer.tajId, amount: Number(amount), note });
      onSaved(customer);
    } catch (err) {
      setError(messageOf(err, 'Could not move the money'));
      setSaving(false);
    }
  };
  return (
    <Dialog open onClose={saving ? undefined : onClose} maxWidth="sm" fullWidth>
      <Box component="form" onSubmit={save}>
        <DialogTitle>Transfer Amount To Customer</DialogTitle>
        <DialogContent>
          <Stack direction="row" flexWrap="wrap" useFlexGap spacing={4} sx={{ mb: 2 }}>
            <Figure label="Instrument No." value={receipt.instrument} />
            <Figure label="From" value={receipt.customerName} />
            <Figure label="Remaining Amount (Rs)" value={fmtMoney(receipt.left)} />
          </Stack>
          {receipt.notes ? <Typography variant="body2" color="text.secondary" sx={{ mb: 2, overflowWrap: 'anywhere' }}>{receipt.notes}</Typography> : null}
          {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
          <Stack direction="row" alignItems="center" spacing={2} sx={{ mb: 2 }}>
            <Typography>{customer ? <>To <b>{customer.name || 'No name'}</b> · code {customer.code}</> : 'No customer chosen'}</Typography>
            <Button size="small" variant="outlined" onClick={() => setPicking(true)}>{customer ? 'Change' : 'Choose customer'}</Button>
          </Stack>
          <Stack spacing={2}>
            <TextField required size="small" type="number" label="Amount to move (Rs)" value={amount} onChange={(e) => setAmount(e.target.value)} inputProps={{ min: 1, step: 1 }}
              error={tooMuch} helperText={tooMuch ? 'More than this deposit has left' : 'The rest stays where it is'} />
            <TextField required size="small" multiline minRows={2} label="Narration" value={note} onChange={(e) => setNote(e.target.value)} inputProps={{ maxLength: 500 }} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" variant="contained" disabled={saving || !customer || tooMuch || !(Number(amount) > 0) || note.trim().length < 3}>{saving ? <CircularProgress size={20} /> : 'Move'}</Button>
        </DialogActions>
      </Box>
      {picking ? <SocietyCustomerPicker title="Whose money is it?" onClose={() => setPicking(false)} onPick={(c) => { setCustomer(c); setPicking(false); }} /> : null}
    </Dialog>
  );
}

// ─── Verify against the bank ───

export function VerifyWindow({ receipt, onSaved, onClose }) {
  const [creditDate, setCreditDate] = useState(dayValue(receipt.creditDate) || dayValue(receipt.depositDate));
  const [bankSequence, setBankSequence] = useState(/^x*$/i.test(receipt.bankSequence || '') ? '' : receipt.bankSequence);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const res = await api.post(`${RECEIPTS_URL}/${receipt._id}/verify`, { creditDate, bankSequence, note });
      onSaved(res.data.data?.sameSequence || []);
    } catch (err) {
      setError(messageOf(err, 'Could not save the verification'));
      setSaving(false);
    }
  };
  return (
    <Dialog open onClose={saving ? undefined : onClose} maxWidth="sm" fullWidth>
      <Box component="form" onSubmit={save}>
        <DialogTitle>{receipt.verifiedByFinance ? 'Change verification' : 'Verify Payment'}</DialogTitle>
        <DialogContent>
          <Stack direction="row" flexWrap="wrap" useFlexGap spacing={4} sx={{ mb: 2 }}>
            <Figure label="Customer" value={receipt.customerName || '—'} />
            <Figure label="Instrument" value={receipt.instrument} />
            <Figure label="Bank" value={receipt.bank} />
            <Figure label="Amount (Rs)" value={fmtMoney(receipt.amount)} />
            <Figure label="Deposit date" value={fmtDay(receipt.depositDate)} />
          </Stack>
          {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
          <Stack spacing={2} sx={{ pt: 0.5 }}>
            <TextField required size="small" type="date" label="Credit Date" value={creditDate} onChange={(e) => setCreditDate(e.target.value)} InputLabelProps={{ shrink: true }}
              inputProps={{ min: dayValue(receipt.depositDate), max: today() }} helperText="The day on the bank statement" />
            <TextField size="small" label="Bank Sequence #" value={bankSequence} onChange={(e) => setBankSequence(e.target.value)} inputProps={{ maxLength: 100 }} />
            <TextField size="small" label="Note" value={note} onChange={(e) => setNote(e.target.value)} inputProps={{ maxLength: 500 }} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" variant="contained" color="success" disabled={saving || !creditDate}>{saving ? <CircularProgress size={20} /> : receipt.verifiedByFinance ? 'Save' : 'Verify Payment'}</Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}

// ─── Details ───

const FINANCE_STATUS = {
  posted: 'booked', moved: 'booked with the deposit it was moved from', waiting: 'waiting to be booked', posting: 'being booked', pending: 'waiting', failed: 'could not be booked',
  off: 'not booked, the link is switched off', none: 'nothing to book'
};

export function ReceiptDetails({ receiptId, canUnapply, canUnverify, onUnapply, onUnverify, onClose }) {
  const [r, setR] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    api.get(`${RECEIPTS_URL}/${receiptId}`)
      .then((res) => { if (live) setR(res.data.data); })
      .catch((err) => { if (live) setError(messageOf(err, 'Could not load this deposit')); });
    return () => { live = false; };
  }, [receiptId]);

  const openFile = async () => {
    try {
      const res = await api.get(`${RECEIPTS_URL}/${receiptId}/file`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = r.file.name;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch {
      setError('Could not open the file');
    }
  };
  const print = () => {
    const result = printDeposit({ ...r, number: receiptNumber(r), customer: { name: r.customerName, code: r.customerCode, mobile: r.contact?.mobile, email: r.contact?.email } });
    if (result?.ok === false) setError(result.message);
  };
  const facts = r ? [
    ['Customer', `${r.customerName || 'No name'} (code ${r.customerCode})`], ['Bank', r.bank], ['Type', r.type], ['Drawee bank', r.draweeBank],
    ['Deposit date', fmtDay(r.depositDate)], ['Credit date', fmtDay(r.creditDate)], ['Bank reference', r.bankReference], ['Bank sequence', r.bankSequence],
    ['Verified by Finance', r.verifiedByFinance ? ['Yes', r.verifiedByName, r.verifiedAt && fmtDateTime(r.verifiedAt)].filter(Boolean).join(' · ') : 'Not yet'], ['Entered by', [r.enteredByName, r.enteredAt && fmtDateTime(r.enteredAt)].filter(Boolean).join(' · ')], ['Notes', r.notes]
  ] : [];

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>Deposit {r ? `${receiptNumber(r)} · ${r.instrument}` : ''}</DialogTitle>
      <DialogContent>
        {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
        {!r && !error ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : null}
        {r ? (
          <>
            <Stack direction="row" flexWrap="wrap" useFlexGap spacing={4} sx={{ mb: 2 }}>
              <Figure label="Amount (Rs)" value={fmtMoney(r.amount)} />
              <Figure label="Applied (Rs)" value={fmtMoney(r.applied)} />
              <Figure label="Remaining (Rs)" value={fmtMoney(r.left)} color={r.left < 0 ? 'error.main' : undefined} />
            </Stack>
            <Grid container spacing={1.5} sx={{ mb: 2 }}>
              {facts.map(([label, value]) => (
                <Grid item xs={6} sm={4} key={label}>
                  <Typography variant="caption" color="text.secondary" display="block">{label}</Typography>
                  <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{value || '—'}</Typography>
                </Grid>
              ))}
            </Grid>
            {r.verifiedByFinance && canUnverify ? <Button size="small" color="error" onClick={() => onUnverify(r)} sx={{ mb: 2, mr: 1 }}>Take back verification</Button> : null}
            <Button size="small" startIcon={<PrintIcon />} onClick={print} sx={{ mb: 2, mr: 1 }}>Print</Button>
            {r.file?.id ? <Button size="small" startIcon={<FileIcon />} onClick={openFile} sx={{ mb: 2 }}>{r.file.name}</Button> : null}
            <Typography fontWeight={600} sx={{ mb: 1 }}>Applied to ({r.lines.length})</Typography>
            <TableContainer component={Paper} variant="outlined" sx={{ mb: 2 }}>
              <Table size="small">
                <TableHead>
                  <TableRow><TableCell>Order</TableCell><TableCell>Voucher</TableCell><TableCell>Type</TableCell><TableCell align="right">Amount</TableCell><TableCell align="right">Surcharge</TableCell><TableCell>Applied by</TableCell><TableCell /></TableRow>
                </TableHead>
                <TableBody>
                  {r.lines.map((l) => (
                    <TableRow key={l.id} hover>
                      <TableCell>{l.orderNumber ? <OrderLink order={l.orderNumber} /> : '—'}</TableCell>
                      <TableCell>{l.voucherCode}</TableCell>
                      <TableCell>{l.type || '—'}</TableCell>
                      <TableCell align="right">{fmtMoney(l.amount)}</TableCell>
                      <TableCell align="right">{fmtMoney(l.surcharge)}</TableCell>
                      <TableCell>{[l.byName, l.at && fmtDateTime(l.at)].filter(Boolean).join(' · ') || '—'}</TableCell>
                      <TableCell align="right">
                        {l.inTaj ? <Chip size="small" variant="outlined" label="In Taj" /> : null}
                        {canUnapply && !r.isLocked ? <Button size="small" color="error" onClick={() => onUnapply(r, l)}>Un-apply</Button> : null}
                      </TableCell>
                    </TableRow>
                  ))}
                  {!r.lines.length ? <TableRow><TableCell colSpan={7} align="center" sx={{ py: 3, color: 'text.secondary' }}>Not applied to anything yet.</TableCell></TableRow> : null}
                </TableBody>
              </Table>
            </TableContainer>
            {r.parent ? <Typography variant="body2" sx={{ mb: 1 }}>This money was moved here from <b>{r.parent.customerName}</b> (code {r.parent.customerCode}).</Typography> : null}
            {r.parts?.length ? (
              <>
                <Typography fontWeight={600} sx={{ mb: 1 }}>Moved to other customers ({r.parts.length})</Typography>
                <TableContainer component={Paper} variant="outlined" sx={{ mb: 2 }}>
                  <Table size="small">
                    <TableHead><TableRow><TableCell>Receipt</TableCell><TableCell>Customer</TableCell><TableCell align="right">Amount</TableCell><TableCell align="right">Remaining</TableCell><TableCell>Moved by</TableCell></TableRow></TableHead>
                    <TableBody>
                      {r.parts.map((p) => (
                        <TableRow key={p._id}>
                          <TableCell>{receiptNumber(p)}</TableCell><TableCell>{p.customerName} (code {p.customerCode})</TableCell>
                          <TableCell align="right">{fmtMoney(p.amount)}</TableCell><TableCell align="right">{fmtMoney(p.left)}</TableCell>
                          <TableCell>{[p.enteredByName, p.enteredAt && fmtDateTime(p.enteredAt)].filter(Boolean).join(' · ')}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </>
            ) : null}
            <Typography fontWeight={600} sx={{ mb: 0.5 }}>Main Finance: {FINANCE_STATUS[r.finance?.status] || 'not booked by Tovus'}</Typography>
            {r.finance?.reason ? <Typography variant="body2" color="error.main">{r.finance.reason}</Typography> : null}
            <Box sx={{ mb: 2 }}>
              {r.booking?.reason ? <Typography variant="body2" color="text.secondary">Voucher: {r.booking.reason}</Typography> : null}
              {(r.booking?.vouchers || []).map((v) => (
                <Typography key={v.company} variant="body2" color="text.secondary">Voucher in {v.company}: Dr {v.debit}, Cr {v.credit}, Rs {fmtMoney(v.amount)}</Typography>
              ))}
            </Box>
            {r.history?.length ? (
              <>
                <Typography fontWeight={600} sx={{ mb: 1 }}>History</Typography>
                {[...r.history].reverse().map((h, i) => (
                  <Typography key={i} variant="body2" sx={{ mb: 0.5, overflowWrap: 'anywhere' }}><b>{h.action}</b> · {h.byName} · {fmtDateTime(h.at)}{h.note ? `: ${h.note}` : ''}</Typography>
                ))}
              </>
            ) : null}
          </>
        ) : null}
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

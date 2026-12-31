import React, { useEffect, useState } from 'react';
import {
  Alert, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Grid, IconButton, MenuItem, Paper, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Tooltip, Typography
} from '@mui/material';
import { Add as AddIcon, DeleteOutline as DeleteIcon, Edit as EditIcon, Print as PrintIcon, ReceiptLong as ChallanIcon } from '@mui/icons-material';
import api from '../../../services/api';
import { printChallan, printStatement } from './societyStatementPrint';
import { fmtDateTime, fmtDay, fmtMoney } from './societyFormat';
import { pakistanDay } from '../../../utils/dateUtils';

export const CHARGES_URL = '/taj-residencia/society-management/charges';
const NO_RIGHTS = { on: false, types: [], canAdd: false, canChange: false };
const messageOf = (err, fallback) => err.response?.data?.message || fallback;
const today = () => pakistanDay();
const shrink = { shrink: true };

/** What this user may do with charges, and whether they are kept in Tovus yet */
export const useChargeSetup = () => {
  const [setup, setSetup] = useState(NO_RIGHTS);
  useEffect(() => {
    let here = true;
    api.get(`${CHARGES_URL}/setup`).then((res) => { if (here) setSetup(res.data.data); }).catch(() => {}); // without it the page is view only
    return () => { here = false; };
  }, []);
  return setup;
};

/** A window with a form: stays open with the message when saving fails */
export function FormWindow({ title, button, color, maxWidth = 'sm', onSave, onClose, children }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    e.stopPropagation(); // a window opened from another form must not send that form too
    setSaving(true);
    setError('');
    try {
      await onSave();
    } catch (err) {
      setError(messageOf(err, 'Could not save'));
      setSaving(false);
    }
  };
  return (
    <Dialog open onClose={saving ? undefined : onClose} maxWidth={maxWidth} fullWidth PaperProps={{ component: 'form', onSubmit: submit }}>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
        {children}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button type="submit" variant="contained" color={color} disabled={saving}>{saving ? <CircularProgress size={20} /> : button}</Button>
      </DialogActions>
    </Dialog>
  );
}

export const Reason = ({ value, onChange }) => (
  <TextField fullWidth required size="small" multiline minRows={2} label="Reason" value={value} onChange={(e) => onChange(e.target.value)} inputProps={{ maxLength: 500 }} />
);

/** Create Invoice, as on the Taj ERP's Finance tab */
function AddWindow({ order, types, onSaved, onClose }) {
  const [f, setF] = useState({ amount: '', typeCode: '', dueDate: today(), narration: '' });
  const field = (key, label, props = {}) => (
    <Grid item xs={12} sm={6}><TextField fullWidth required size="small" label={label} value={f[key]} onChange={(e) => setF((v) => ({ ...v, [key]: e.target.value }))} {...props} /></Grid>
  );
  const save = async () => {
    const res = await api.post(`${CHARGES_URL}/${order.orderNumber}`, f);
    onSaved(`Voucher ${res.data.data.voucherCode} was added`);
  };
  return (
    <FormWindow title={`New charge on order ${order.orderCode}`} button="Add charge" onSave={save} onClose={onClose}>
      <Grid container spacing={2} sx={{ pt: 1 }}>
        {field('typeCode', 'Payment type', { select: true, children: types.map((t) => <MenuItem key={t.code} value={t.code}>{t.name}</MenuItem>) })}
        {field('amount', 'Amount (Rs)', { type: 'number', inputProps: { min: 1, step: 1 }, helperText: Number(f.amount) ? fmtMoney(f.amount) : ' ' })}
        {field('dueDate', 'Due date', { type: 'date', InputLabelProps: shrink })}
        <Grid item xs={12}>
          <TextField fullWidth required size="small" multiline minRows={2} label="Narration" value={f.narration} inputProps={{ maxLength: 500 }}
            onChange={(e) => setF((v) => ({ ...v, narration: e.target.value }))} />
        </Grid>
      </Grid>
    </FormWindow>
  );
}

function EditWindow({ order, voucher, onSaved, onClose }) {
  const [f, setF] = useState({
    amount: voucher.amount, discount: voucher.discount || 0, surcharge: voucher.surcharge || 0, surchargeDiscount: voucher.surchargeDiscount || 0,
    dueDate: voucher.dueDate ? voucher.dueDate.slice(0, 10) : '', reason: ''
  });
  const n = (key) => Number(f[key]) || 0;
  const left = n('amount') - n('discount') - (voucher.paid || 0) + n('surcharge') - n('surchargeDiscount') - (voucher.surchargePaid || 0);
  const field = (key, label, props = { type: 'number', inputProps: { min: 0, step: 'any' } }) => (
    <Grid item xs={12} sm={6}><TextField fullWidth required size="small" label={label} value={f[key]} onChange={(e) => setF((v) => ({ ...v, [key]: e.target.value }))} {...props} /></Grid>
  );
  const save = async () => {
    await api.put(`${CHARGES_URL}/${order.orderNumber}/${encodeURIComponent(voucher.voucherCode)}`, f);
    onSaved(`Voucher ${voucher.voucherCode} was changed`);
  };
  return (
    <FormWindow title={`Voucher ${voucher.voucherCode} · ${voucher.type || 'No type'}`} button="Save changes" onSave={save} onClose={onClose}>
      <Grid container spacing={2} sx={{ pt: 1 }}>
        {field('amount', 'Amount (Rs)')}
        {field('dueDate', 'Due date', { type: 'date', InputLabelProps: shrink })}
        {field('discount', 'Discount (Rs)')}
        <Grid item xs={12} sm={6}><Typography variant="body2" sx={{ pt: 1 }}>Paid: <b>Rs {fmtMoney(voucher.paid)}</b></Typography></Grid>
        {field('surcharge', 'Surcharge (Rs)')}
        {field('surchargeDiscount', 'Surcharge waived (Rs)')}
        <Grid item xs={12}><Typography>Left to pay after this: <b>Rs {fmtMoney(left)}</b></Typography></Grid>
        <Grid item xs={12}><Reason value={f.reason} onChange={(reason) => setF((v) => ({ ...v, reason }))} /></Grid>
      </Grid>
    </FormWindow>
  );
}

function DeleteWindow({ order, voucher, onSaved, onClose }) {
  const [reason, setReason] = useState('');
  const save = async () => {
    await api.post(`${CHARGES_URL}/${order.orderNumber}/${encodeURIComponent(voucher.voucherCode)}/delete`, { reason });
    onSaved(`Voucher ${voucher.voucherCode} was deleted`);
  };
  return (
    <FormWindow title={`Delete voucher ${voucher.voucherCode}?`} button="Delete" color="error" onSave={save} onClose={onClose}>
      <Typography sx={{ mb: 2 }}>{voucher.type || 'No type'}, Rs {fmtMoney(voucher.amount)}, due {fmtDay(voucher.dueDate)}. The customer will no longer owe it.</Typography>
      <Reason value={reason} onChange={setReason} />
    </FormWindow>
  );
}

/** Everything that can be done with an order's charges: the buttons, their windows and messages */
export function useCharges({ order, onChanged }) {
  const setup = useChargeSetup();
  const [open, setOpen] = useState(null); // { what: 'add' | 'edit' | 'delete', voucher }
  const [message, setMessage] = useState(null);
  const [printing, setPrinting] = useState('');
  const saved = (text) => { setOpen(null); setMessage({ severity: 'success', text }); onChanged?.(); };
  const close = () => setOpen(null);

  const print = async (key, url, show) => {
    setPrinting(key);
    setMessage(null);
    try {
      const result = show((await api.get(`${CHARGES_URL}/${order.orderNumber}/${url}`)).data.data);
      if (result?.ok === false) setMessage({ severity: 'error', text: result.message });
    } catch (err) {
      setMessage({ severity: 'error', text: messageOf(err, 'Could not prepare the print') });
    } finally {
      setPrinting('');
    }
  };

  const toolbar = (
    <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
      <Button size="small" variant="outlined" startIcon={printing === 'statement' ? <CircularProgress size={14} /> : <PrintIcon />} disabled={Boolean(printing)}
        onClick={() => print('statement', 'statement', printStatement)}>Account statement</Button>
      {setup.on && setup.canAdd ? <Button size="small" variant="contained" startIcon={<AddIcon />} onClick={() => { setMessage(null); setOpen({ what: 'add' }); }}>Add charge</Button> : null}
    </Stack>
  );

  const rowButtons = (i) => {
    const owes = i.balance - (i.discount || 0) + (i.surcharge || 0) - (i.surchargeDiscount || 0) - (i.surchargePaid || 0) > 0;
    const act = (what) => () => { setMessage(null); setOpen({ what, voucher: i }); };
    return (
      <Stack direction="row" justifyContent="flex-end">
        <Tooltip title={owes ? 'Print bank challan' : 'Nothing is left to pay'}>
          <span>
            <IconButton size="small" aria-label={`Print challan of voucher ${i.voucherCode}`} disabled={!owes || Boolean(printing)}
              onClick={() => print(i.voucherCode, `${encodeURIComponent(i.voucherCode)}/challan`, printChallan)}>
              {printing === i.voucherCode ? <CircularProgress size={18} /> : <ChallanIcon fontSize="small" />}
            </IconButton>
          </span>
        </Tooltip>
        {setup.on && setup.canChange ? (
          <>
            <Tooltip title="Change, discount or waive"><IconButton size="small" aria-label={`Change voucher ${i.voucherCode}`} onClick={act('edit')}><EditIcon fontSize="small" /></IconButton></Tooltip>
            <Tooltip title={i.paid ? 'Money was received on it' : 'Delete'}>
              <span><IconButton size="small" aria-label={`Delete voucher ${i.voucherCode}`} disabled={Boolean(i.paid)} onClick={act('delete')}><DeleteIcon fontSize="small" /></IconButton></span>
            </Tooltip>
          </>
        ) : null}
      </Stack>
    );
  };

  const windows = (
    <>
      {message ? <Alert severity={message.severity} onClose={() => setMessage(null)} sx={{ mb: 2 }}>{message.text}</Alert> : null}
      {open?.what === 'add' ? <AddWindow order={order} types={setup.types} onSaved={saved} onClose={close} /> : null}
      {open?.what === 'edit' ? <EditWindow order={order} voucher={open.voucher} onSaved={saved} onClose={close} /> : null}
      {open?.what === 'delete' ? <DeleteWindow order={order} voucher={open.voucher} onSaved={saved} onClose={close} /> : null}
    </>
  );
  return { setup, toolbar, rowButtons, windows };
}

/** Who changed which charge, when and why */
export function ChargeLog({ log }) {
  if (!log?.length) return null;
  return (
    <Paper variant="outlined" sx={{ mt: 2 }}>
      <Typography fontWeight={600} sx={{ p: 2, pb: 1 }}>Changes made to charges ({log.length})</Typography>
      <TableContainer>
        <Table size="small">
          <TableHead>
            <TableRow><TableCell>When</TableCell><TableCell>Who</TableCell><TableCell>Voucher</TableCell><TableCell>Change</TableCell><TableCell>Reason</TableCell></TableRow>
          </TableHead>
          <TableBody>
            {[...log].reverse().map((l, index) => (
              <TableRow key={`${l.at}-${l.voucherCode}-${index}`} sx={{ '& td': { verticalAlign: 'top' } }}>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDateTime(l.at)}</TableCell>
                <TableCell>{l.byName}</TableCell>
                <TableCell>{l.voucherCode}</TableCell>
                <TableCell><Chip size="small" variant="outlined" label={l.action} sx={{ mr: 1 }} />{l.note}</TableCell>
                <TableCell sx={{ overflowWrap: 'anywhere' }}>{l.reason}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Paper>
  );
}

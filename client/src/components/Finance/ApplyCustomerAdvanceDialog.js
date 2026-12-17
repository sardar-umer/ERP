import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Radio,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography
} from '@mui/material';
import { toast } from 'react-hot-toast';
import api from '../../services/api';

const pkr = (n) => `PKR ${(Number(n) || 0).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const todayInput = () => new Date().toISOString().slice(0, 10);

/**
 * Use a customer advance on a sales invoice.
 * Pass `advance` (pick one of the customer's open invoices) or `invoice` (pick one of the customer's unused advances).
 */
export default function ApplyCustomerAdvanceDialog({ open, advance, invoice, onClose, onApplied }) {
  const fromAdvance = Boolean(advance);
  const [loading, setLoading] = useState(false);
  const [options, setOptions] = useState([]);
  const [invoiceInfo, setInvoiceInfo] = useState(null);
  const [pickedId, setPickedId] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayInput());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setOptions([]);
    setPickedId('');
    setAmount('');
    setDate(todayInput());
    setError('');
    setLoading(true);
    const req = fromAdvance
      ? api.get(`/finance/customer-advances/${advance._id}/open-invoices`).then((r) => {
        setOptions(r.data?.data || []);
      })
      : api.get(`/finance/customer-advances/for-invoice/${invoice._id}`).then((r) => {
        setInvoiceInfo(r.data?.data?.invoice || null);
        setOptions(r.data?.data?.advances || []);
      });
    req
      .catch((err) => setError(err.response?.data?.message || 'Failed to load'))
      .finally(() => setLoading(false));
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const advanceLeft = fromAdvance ? round2(advance.remainingAmount ?? (advance.amount - (advance.appliedAmount || 0))) : null;
  const invoiceLeft = fromAdvance ? null : round2(invoiceInfo?.balanceDue ?? 0);

  // Most that can go on the picked pair: the smaller of what is left on the advance and on the invoice
  const maxFor = useMemo(() => (id) => {
    const row = options.find((o) => String(o._id) === String(id));
    if (!row) return 0;
    return fromAdvance
      ? round2(Math.min(advanceLeft, row.balanceDue))
      : round2(Math.min(row.remainingAmount, invoiceLeft));
  }, [options, fromAdvance, advanceLeft, invoiceLeft]);

  const pick = (id) => {
    setPickedId(id);
    setAmount(String(maxFor(id)));
    setError('');
  };

  const submit = async () => {
    setError('');
    const value = round2(amount);
    if (!pickedId) return setError(fromAdvance ? 'Select the invoice' : 'Select the advance');
    if (!(value > 0)) return setError('Enter the amount to use');
    if (value > maxFor(pickedId) + 0.009) return setError(`At most ${pkr(maxFor(pickedId))} can be used here`);
    const advanceId = fromAdvance ? advance._id : pickedId;
    const invoiceId = fromAdvance ? pickedId : invoice._id;
    setSaving(true);
    try {
      const res = await api.post(`/finance/customer-advances/${advanceId}/apply`, { invoiceId, amount: value, date });
      toast.success(res.data?.message || 'Advance applied');
      onApplied?.();
      onClose?.();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to apply the advance');
    } finally {
      setSaving(false);
    }
  };

  const title = fromAdvance
    ? `Use ${advance?.advanceNumber} on an invoice`
    : `Use a customer advance on ${invoice?.invoiceNumber}`;

  return (
    <Dialog open={open} onClose={() => !saving && onClose?.()} maxWidth="md" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {fromAdvance
            ? <>{advance?.customer?.name} — unused on this advance: <b>{pkr(advanceLeft)}</b></>
            : <>{invoice?.customer?.name} — still to pay on this invoice: <b>{pkr(invoiceLeft)}</b></>}
        </Typography>
        {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
        {loading ? (
          <Stack alignItems="center" sx={{ py: 3 }}><CircularProgress size={26} /></Stack>
        ) : options.length === 0 ? (
          <Alert severity="info">
            {fromAdvance
              ? 'This customer has no open sales invoice in this company yet. Make the invoice first, then use the advance on it.'
              : 'This customer has no unused advance in this company.'}
          </Alert>
        ) : (
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell padding="checkbox" />
                {fromAdvance ? (
                  <>
                    <TableCell>Invoice</TableCell>
                    <TableCell>Date</TableCell>
                    <TableCell>Due</TableCell>
                    <TableCell align="right">Total</TableCell>
                    <TableCell align="right">Still to pay</TableCell>
                  </>
                ) : (
                  <>
                    <TableCell>Advance</TableCell>
                    <TableCell>Received</TableCell>
                    <TableCell align="right">Amount</TableCell>
                    <TableCell align="right">Unused</TableCell>
                  </>
                )}
              </TableRow>
            </TableHead>
            <TableBody>
              {options.map((o) => (
                <TableRow key={o._id} hover selected={String(pickedId) === String(o._id)} onClick={() => pick(o._id)} sx={{ cursor: 'pointer' }}>
                  <TableCell padding="checkbox"><Radio size="small" checked={String(pickedId) === String(o._id)} /></TableCell>
                  {fromAdvance ? (
                    <>
                      <TableCell sx={{ fontWeight: 600 }}>{o.invoiceNumber}</TableCell>
                      <TableCell>{fmtDate(o.invoiceDate)}</TableCell>
                      <TableCell>{fmtDate(o.dueDate)}</TableCell>
                      <TableCell align="right">{pkr(o.totalAmount)}</TableCell>
                      <TableCell align="right">{pkr(o.balanceDue)}</TableCell>
                    </>
                  ) : (
                    <>
                      <TableCell sx={{ fontWeight: 600 }}>{o.advanceNumber}</TableCell>
                      <TableCell>{fmtDate(o.receivedDate)}</TableCell>
                      <TableCell align="right">{pkr(o.amount)}</TableCell>
                      <TableCell align="right">{pkr(o.remainingAmount)}</TableCell>
                    </>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {pickedId ? (
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mt: 2 }}>
            <TextField
              label="Amount to use (PKR)"
              type="number"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              helperText={`At most ${pkr(maxFor(pickedId))}`}
              inputProps={{ min: 0, step: '0.01' }}
            />
            <TextField
              label="Date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              InputLabelProps={{ shrink: true }}
            />
          </Stack>
        ) : null}
        {pickedId && round2(amount) > 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
            Voucher: Debit Advance from Customers / Credit Accounts Receivable — {pkr(amount)}. The invoice shows this as received.
          </Typography>
        ) : null}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Close</Button>
        <Button variant="contained" onClick={submit} disabled={saving || !pickedId}>
          {saving ? 'Applying…' : 'Apply advance'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

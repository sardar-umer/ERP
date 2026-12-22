import React, { useState } from 'react';
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Grid, IconButton,
  InputAdornment, Stack, TextField, Typography
} from '@mui/material';
import { Close as CloseIcon, Search as SearchIcon } from '@mui/icons-material';
import api from '../../../services/api';
import useSocietyOrder from './useSocietyOrder';
import { requestsUrl } from './societyOrderRequestKinds';
import { OrderAlerts, OrderSummary } from './SocietyOrderParts';
import { changeLines } from './societyUpgradeText';
import { RefundFields } from './SocietyClosingWindows';
import { fmtDateTime, fmtMoney } from './societyFormat';

/** Runs a save; the window stays open with the message when it fails */
export const useSave = (onSaved) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async (request, message) => {
    setBusy(true);
    setError('');
    try {
      await request();
      onSaved(message);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save');
      setBusy(false);
    }
  };
  return { busy, error, save };
};

const Line = ({ label, children }) => (
  <Stack direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.5 }}>
    <Typography variant="body2" color="text.secondary">{label}</Typography>
    <Typography variant="body2" fontWeight={600} align="right">{children || '—'}</Typography>
  </Stack>
);

const AMOUNT = /^-?\d{1,12}(\.\d{1,2})?$/;

/** "Premium Rs 50,000", "Discount Rs 20,000" or "None" */
export const premiumText = (n) => (n ? `${n > 0 ? 'Premium' : 'Discount'} Rs ${fmtMoney(Math.abs(n))}` : 'None');

/** Create a request, as in the Taj ERP: find the order, then the notes (for a buyback also the premium or discount) */
export function CreateWindow({ kind, startWith, on = false, taj, onClose, onSaved }) {
  const [typed, setTyped] = useState(startWith);
  const [orderCode, setOrderCode] = useState(startWith);
  const [amount, setAmount] = useState(taj?.premiumAmount ? String(taj.premiumAmount) : '');
  const [notes, setNotes] = useState(taj?.narration || '');
  const [money, setMoney] = useState({ refund: null, penalty: taj?.penalty ? String(taj.penalty) : '' });
  const asksRefund = on && kind.path === 'cancellations';
  const { data, loading, error: orderError } = useSocietyOrder(orderCode);
  const { busy, error, save } = useSave(onSaved);
  const order = data?.order;
  const ready = order && !loading && typed.trim() === orderCode;
  const usual = kind.usualStatus.test(order?.status || '');
  const plain = amount.replace(/[,\s]/g, '');
  const amountOk = !plain || AMOUNT.test(plain);
  let amountHelp = 'Type a minus for a discount, for example -50000. Leave empty if there is none.';
  if (!amountOk) amountHelp = 'Enter an amount, for example 50000 or -50000';
  else if (Number(plain)) amountHelp = premiumText(Number(plain));

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="lg" aria-labelledby="request-create-title">
      <DialogTitle id="request-create-title" sx={{ pr: 6 }}>
        Create {kind.title} Request
        <IconButton aria-label="Close window" disabled={busy} onClick={onClose} sx={{ position: 'absolute', right: 12, top: 12 }}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        <Stack component="form" direction="row" spacing={1} justifyContent="center" sx={{ mb: 2 }} onSubmit={(e) => { e.preventDefault(); setOrderCode(typed.trim()); }}>
          <TextField autoFocus={!startWith} size="small" label="Select Order" value={typed} onChange={(e) => setTyped(e.target.value)} />
          <Button type="submit" variant="outlined" aria-label="Search order" disabled={loading || !typed.trim()}>
            {loading ? <CircularProgress size={20} /> : <SearchIcon />}
          </Button>
        </Stack>
        {orderError ? <Alert severity="error" sx={{ mb: 2 }}>{orderError}</Alert> : null}
        {order && !usual ? (
          <Alert severity="warning" sx={{ mb: 2 }}>This order is &quot;{order.status || 'without status'}&quot;{on ? '' : ' in the Taj ERP'}. Check it before making a request.</Alert>
        ) : null}
        {data ? <OrderAlerts data={data} /> : null}
        <OrderSummary data={data} />

        <Typography variant="h6" textAlign="center" color="error.main" sx={{ mt: 4, mb: 2 }}>{kind.title} Details</Typography>
        <Grid container spacing={2}>
          {kind.hasAmount ? (
            <Grid item xs={12} md={6}>
              <TextField fullWidth label="Premium/Discount Amount" value={amount} error={!amountOk} helperText={amountHelp} onChange={(e) => setAmount(e.target.value)}
                InputProps={{ startAdornment: <InputAdornment position="start">Rs</InputAdornment> }} />
            </Grid>
          ) : null}
          <Grid item xs={12} md={kind.hasAmount ? 6 : 12}>
            <TextField required fullWidth multiline label="Notes" value={notes} inputProps={{ maxLength: 2000 }} helperText="Shown to the approvers as the narration" onChange={(e) => setNotes(e.target.value)} />
          </Grid>
        </Grid>
        {asksRefund ? <Box sx={{ mt: 2 }}><RefundFields {...money} onChange={(v) => setMoney((m) => ({ ...m, ...v }))} /></Box> : null}
        {on ? <Alert severity="info" sx={{ mt: 2 }}>It goes straight to the approvers in the Approval Master. The order is in progress until they decide.</Alert> : null}
        {error ? <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert> : null}
      </DialogContent>
      <DialogActions>
        <Button variant="outlined" disabled={busy} onClick={onClose}>Close</Button>
        <Button variant="contained" disabled={busy || (asksRefund && money.refund === null) || !ready || !amountOk || !notes.trim()}
          onClick={() => save(() => api.post(requestsUrl(kind), { order: orderCode, amount: plain, narration: notes, ...(asksRefund ? { refund: money.refund, penalty: money.penalty.replace(/[,\s]/g, '') } : {}) }), `${kind.title} request of order ${orderCode} created`)}>Create {kind.title} Request</Button>
      </DialogActions>
    </Dialog>
  );
}

/** Narration and everything that happened to the request */
export function NarrationWindow({ kind, request: b, steps, onClose }) {
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>
        Narration
        <Typography variant="body2" color="text.secondary">Order {b.orderCode}, {b.customerName}</Typography>
      </DialogTitle>
      <DialogContent dividers>
        <Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{b.narration}</Typography>
        <Divider sx={{ my: 2 }} />
        {changeLines(b.change).map(([label, value]) => <Line key={label} label={label}>{value}</Line>)}
        {kind.hasAmount ? <Line label="Premium/Discount Amount">{premiumText(b.premiumAmount)}</Line> : null}
        <Line label={`Created by ${b.createdByName}`}>{fmtDateTime(b.createdAt)}</Line>
        {b.approvals.map((a, i) => (
          <Box key={steps[i]}>
            <Line label={`${steps[i]}: approved by ${a.byName}`}>{fmtDateTime(a.at)}</Line>
            {a.note ? <Typography variant="body2" sx={{ pl: 2, overflowWrap: 'anywhere' }}>{a.note}</Typography> : null}
          </Box>
        ))}
        {b.state === 'deleted' ? (
          <>
            <Line label={`Deleted by ${b.deletedByName}`}>{fmtDateTime(b.closedAt)}</Line>
            {b.deleteReason ? <Typography variant="body2" sx={{ pl: 2, overflowWrap: 'anywhere' }}>{b.deleteReason}</Typography> : null}
          </>
        ) : null}
      </DialogContent>
      <DialogActions><Button variant="outlined" onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

/** Confirms an approval or a deletion, with an optional note */
export function ConfirmWindow({ kind, request: b, action, step, steps, onClose, onSaved }) {
  const [note, setNote] = useState('');
  const { busy, error, save } = useSave(onSaved);
  const approve = action === 'approve';
  const next = steps[step + 1];
  const submit = () => (approve
    ? save(() => api.post(`${requestsUrl(kind)}/${b._id}/approve`, { step, note }), next ? `Order ${b.orderCode} approved and sent to ${next}` : `${kind.title} of order ${b.orderCode} completed`)
    : save(() => api.post(`${requestsUrl(kind)}/${b._id}/delete`, { reason: note }), `${kind.title} request of order ${b.orderCode} deleted`));
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs">
      <DialogTitle>{approve ? `Approve this ${kind.word}?` : `Delete this ${kind.word} request?`}</DialogTitle>
      <DialogContent>
        <Typography gutterBottom>Order {b.orderCode}, {b.customerName}</Typography>
        {kind.hasAmount ? <Line label="Premium/Discount Amount">{premiumText(b.premiumAmount)}</Line> : null}
        {changeLines(b.change).map(([label, value]) => <Line key={label} label={label}>{value}</Line>)}
        {kind.hasChange ? <Typography variant="body2" sx={{ my: 1, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{b.narration}</Typography> : null}
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {approve
            ? next ? `You approve as ${steps[step]}. It then goes to ${next}.` : `You approve as ${steps[step]}. This is the last approval${kind.hasChange ? '. The order itself still has to be changed in the Taj ERP.' : ': the request moves to History.'}`
            : `Its approvals stop. It stays in ${kind.createInHistory ? 'the list' : 'History'} as deleted.`}
        </Typography>
        <TextField fullWidth multiline minRows={2} label={approve ? 'Note (optional)' : 'Reason (optional)'} value={note} inputProps={{ maxLength: 500 }} onChange={(e) => setNote(e.target.value)} />
        {error ? <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert> : null}
      </DialogContent>
      <DialogActions>
        <Button variant="contained" color={approve ? 'primary' : 'error'} disabled={busy} onClick={submit}>{approve ? 'Approve' : 'Delete'}</Button>
        <Button variant="outlined" disabled={busy} onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}

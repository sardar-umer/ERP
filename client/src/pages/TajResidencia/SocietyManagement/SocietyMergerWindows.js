import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, Grid, IconButton, LinearProgress, Stack, Table,
  TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography
} from '@mui/material';
import { Close as CloseIcon, Delete as DeleteIcon } from '@mui/icons-material';
import api from '../../../services/api';
import SocietyCustomerPicker from './SocietyCustomerPicker';
import { fmtDateTime, fmtMoney } from './societyFormat';

export const MERGERS_URL = '/taj-residencia/society-management/mergers';
const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;
const plain = (v) => String(v).replace(/[,\s]/g, '');
const round = (n) => Math.round(n * 100) / 100;
const valueOf = (v) => (AMOUNT.test(plain(v)) ? Number(plain(v)) : 0);
const messageOf = (err, fallback) => err.response?.data?.message || fallback;

const Figure = ({ label, value, color }) => (
  <TextField fullWidth size="small" label={label} value={value} InputProps={{ readOnly: true, sx: { bgcolor: 'action.hover' } }} InputLabelProps={{ shrink: true }}
    inputProps={{ 'aria-label': label }} sx={color ? { '& input': { color, fontWeight: 700 } } : undefined} />
);

/** Create or edit a merger request, laid out as in the Taj ERP. request: the one to edit. */
export function MergerWindow({ request, on = false, taj, onClose, onSaved }) {
  const [client, setClient] = useState(request?.client || taj?.start?.client || null);
  const [orders, setOrders] = useState([]);
  const [chosen, setChosen] = useState(() => (request ? request.orders.map((o) => o.orderNumber) : taj?.start?.orders || []));
  const [fee, setFee] = useState(String(request?.fee || taj?.fee || 0));
  // takesRest: this customer's amount is not typed, it is all that the others leave, and follows the orders and the fee
  const [typedTargets, setTargets] = useState(() => (request?.targets || taj?.start?.targets || [])
    .map((t) => ({ ...t, amount: String(t.amount), takesRest: request?.targets.length === 1 })));
  const [picking, setPicking] = useState(''); // 'client' or 'target'
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const latest = useRef(0);
  const justPicked = useRef(false);
  const clientId = client?.tajId;
  const requestId = request?._id;

  const loadOrders = useCallback(async () => {
    if (!clientId) return;
    latest.current += 1;
    const mine = latest.current;
    setLoading(true);
    try {
      const res = await api.get(`${MERGERS_URL}/client-orders`, { params: { client: clientId, ...(requestId ? { request: requestId } : {}) } });
      if (mine !== latest.current) return;
      const list = res.data.data.orders;
      setOrders(list);
      const free = list.filter((o) => !o.blocked);
      const onlyOne = justPicked.current && free.length === 1 && free[0].paid > 0;
      justPicked.current = false;
      // With one order there is nothing to choose: its amounts show at once
      setChosen((c) => (onlyOne ? [free[0].orderNumber] : c.filter((n) => free.some((o) => o.orderNumber === n))));
    } catch (err) {
      if (mine === latest.current) setError(messageOf(err, "Could not load the client's orders"));
    } finally {
      if (mine === latest.current) setLoading(false);
    }
  }, [clientId, requestId]);
  useEffect(() => { loadOrders(); }, [loadOrders]);

  const pickClient = (c) => {
    setPicking('');
    setError('');
    if (c.tajId === clientId) return;
    setOrders([]);
    setChosen([]);
    justPicked.current = true;
    setClient(c);
  };
  const pickTarget = (c) => {
    setPicking('');
    setTargets((list) => (list.some((t) => t.tajId === c.tajId) ? list : [...list, { ...c, amount: '', takesRest: !list.some((t) => t.takesRest) }]));
  };
  const setAmount = (tajId, amount) => setTargets((list) => list.map((t) => (t.tajId === tajId ? { ...t, amount, takesRest: false } : t)));
  const toggle = (n) => setChosen((c) => (c.includes(n) ? c.filter((x) => x !== n) : [...c, n]));

  const selected = orders.filter((o) => chosen.includes(o.orderNumber));
  const paid = round(selected.reduce((s, o) => s + (o.paid || 0), 0));
  const feeOk = !plain(fee) || AMOUNT.test(plain(fee));
  const toAdjust = round(paid - valueOf(fee));
  const rest = round(toAdjust - typedTargets.reduce((s, t) => s + (t.takesRest ? 0 : valueOf(t.amount)), 0));
  const targets = typedTargets.map((t) => (t.takesRest ? { ...t, amount: rest > 0 ? String(rest) : '' } : t));
  const given = round(targets.reduce((s, t) => s + valueOf(t.amount), 0));
  const remaining = round(toAdjust - given);
  const liens = selected.filter((o) => o.lien);
  const amountsOk = targets.length > 0 && targets.every((t) => valueOf(t.amount) > 0);
  const ready = selected.length > 0 && !loading && feeOk && toAdjust > 0 && amountsOk && remaining === 0;

  const allBlocked = Boolean(client) && !loading && orders.length > 0 && orders.every((o) => o.blocked);
  let hint = '';
  if (client && !loading && !selected.length && orders.some((o) => !o.blocked)) hint = 'Tick the orders to merge: the amounts fill in by themselves.';
  else if (selected.length && feeOk && toAdjust <= 0) hint = 'Nothing is left to move after the merger fee.';
  else if (selected.length && targets.length && remaining > 0) hint = `Rs ${fmtMoney(remaining)} still has to be given to a customer.`;
  else if (selected.length && targets.length && remaining < 0) hint = `The customers get Rs ${fmtMoney(-remaining)} too much.`;

  const save = async () => {
    setBusy(true);
    setError('');
    const body = {
      client: clientId, orders: chosen, paid, fee: valueOf(fee), revision: request?.revision, targets: targets.map((t) => ({ tajId: t.tajId, amount: valueOf(t.amount) }))
    };
    try {
      if (request) {
        await api.put(`${MERGERS_URL}/${request._id}`, body);
        onSaved(`Merger request TM-${request.requestNumber} changed`);
      } else {
        const res = await api.post(MERGERS_URL, body);
        onSaved(`Merger request TM-${res.data.data.requestNumber} created`);
      }
    } catch (err) {
      setError(messageOf(err, 'Could not save the merger request'));
      if (err.response?.data?.code === 'PAID_CHANGED') loadOrders(); // shows the new amount
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xl" aria-labelledby="merger-title">
      <DialogTitle id="merger-title" sx={{ pr: 6 }}>
        {request ? `Edit Merger Request TM-${request.requestNumber}` : 'Create Merger Request'}
        <IconButton aria-label="Close window" disabled={busy} onClick={onClose} sx={{ position: 'absolute', right: 12, top: 12 }}><CloseIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid item xs={12} md={6}><Figure label="Amount Paid" value={fmtMoney(paid)} /></Grid>
          <Grid item xs={12} md={6}>
            <TextField fullWidth size="small" label="Merger Fee" value={fee} error={!feeOk} helperText={feeOk ? '' : 'Enter an amount, for example 25000'}
              inputProps={{ inputMode: 'decimal' }} onChange={(e) => setFee(e.target.value)} />
          </Grid>
          <Grid item xs={12} md={6}><Figure label="Remaining" value={fmtMoney(remaining)} color={selected.length && remaining ? 'error.main' : undefined} /></Grid>
          <Grid item xs={12} md={6}><Figure label="Amount To Be Adjusted" value={fmtMoney(toAdjust)} /></Grid>
        </Grid>
        {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
        {hint ? <Alert severity="info" sx={{ mb: 2 }}>{hint}</Alert> : null}
        {allBlocked ? (
          <Alert severity="warning" sx={{ mb: 2 }}>
            No order of {client.name} can be selected now:
            {orders.map((o) => <Box key={o.orderNumber}>Order {o.orderCode}: {o.blocked}{/^Transfer \d+ is in progress/.test(o.blocked) ? '. Finish or cancel that transfer first.' : ''}</Box>)}
          </Alert>
        ) : null}
        {liens.map((o) => <Alert key={o.orderNumber} severity="warning" sx={{ mb: 2 }}>The plot of order {o.orderCode} is under lien: {o.lien}</Alert>)}

        <Grid container spacing={3}>
          <Grid item xs={12} lg={6}>
            <Typography variant="h6" gutterBottom>Select Client</Typography>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
              <Button variant="outlined" disabled={busy} onClick={() => setPicking('client')}>{client ? 'Change Client' : 'Select Client'}</Button>
              {client ? <Typography variant="body2"><b>{client.name}</b> · Code {client.code} · {client.cnic}</Typography> : null}
            </Stack>
            <Box sx={{ height: 4 }}>{loading ? <LinearProgress /> : null}</Box>
            <TableContainer sx={{ maxHeight: 380, border: 1, borderColor: 'divider' }}>
              <Table size="small" stickyHeader>
                <TableHead><TableRow>{['Select', 'Order Number', 'Status', 'Sector', 'Plot Size', 'Plot Number'].map((h) => <TableCell key={h}>{h}</TableCell>)}<TableCell align="right">Amount Paid</TableCell></TableRow></TableHead>
                <TableBody>
                  {orders.map((o) => (
                    <TableRow key={o.orderNumber} hover={!o.blocked}>
                      <TableCell padding="checkbox">
                        <Checkbox size="small" checked={chosen.includes(o.orderNumber)} disabled={busy || Boolean(o.blocked)} onChange={() => toggle(o.orderNumber)} inputProps={{ 'aria-label': `Select order ${o.orderCode}` }} />
                      </TableCell>
                      <TableCell>{o.orderCode}</TableCell>
                      <TableCell>{o.status}{o.blocked ? <Typography variant="caption" color="text.secondary" display="block">{o.blocked}</Typography> : null}</TableCell>
                      <TableCell>{o.block || '—'}</TableCell>
                      <TableCell>{o.plotSize || '—'}</TableCell>
                      <TableCell>{o.plotNumber || '—'}</TableCell>
                      <TableCell align="right">{o.paid === null ? 'Not read yet' : fmtMoney(o.paid)}</TableCell>
                    </TableRow>
                  ))}
                  {!orders.length && !loading ? (
                    <TableRow><TableCell colSpan={7} align="center" sx={{ py: 4, color: 'text.secondary' }}>{client ? 'This client has no orders.' : 'Select a client'}</TableCell></TableRow>
                  ) : null}
                </TableBody>
              </Table>
            </TableContainer>
            <Typography variant="caption" color="text.secondary">Amount Paid leaves out transfer, file opening, processing and merger fees.</Typography>
          </Grid>
          <Grid item xs={12} lg={6}>
            <Typography variant="h6" gutterBottom>Select Clients To Merge Into</Typography>
            <Button variant="outlined" disabled={busy} onClick={() => setPicking('target')} sx={{ mb: 1.5 }}>Add Client</Button>
            <Box sx={{ height: 4 }} />
            <TableContainer sx={{ maxHeight: 380, border: 1, borderColor: 'divider' }}>
              <Table size="small" stickyHeader>
                <TableHead><TableRow>{['Customer Code', 'Name', 'CNIC', 'Amount', ''].map((h) => <TableCell key={h}>{h}</TableCell>)}</TableRow></TableHead>
                <TableBody>
                  {targets.map((t) => (
                    <TableRow key={t.tajId}>
                      <TableCell>{t.code}</TableCell>
                      <TableCell>{t.name}</TableCell>
                      <TableCell>{t.cnic}</TableCell>
                      <TableCell>
                        <TextField size="small" value={t.amount} disabled={busy} error={Boolean(plain(t.amount)) && !AMOUNT.test(plain(t.amount))} sx={{ width: 140 }}
                          inputProps={{ inputMode: 'decimal', 'aria-label': `Amount for ${t.name}` }} onChange={(e) => setAmount(t.tajId, e.target.value)} />
                      </TableCell>
                      <TableCell padding="checkbox"><IconButton size="small" disabled={busy} aria-label={`Remove ${t.name}`} onClick={() => setTargets((list) => list.filter((x) => x.tajId !== t.tajId))}><DeleteIcon fontSize="small" /></IconButton></TableCell>
                    </TableRow>
                  ))}
                  {!targets.length ? <TableRow><TableCell colSpan={5} align="center" sx={{ py: 4, color: 'text.secondary' }}>Add the clients who get the money</TableCell></TableRow> : null}
                </TableBody>
              </Table>
            </TableContainer>
          </Grid>
        </Grid>
      </DialogContent>
      <DialogActions>
        <Button variant="outlined" disabled={busy} onClick={onClose}>Close</Button>
        <Button variant="contained" disabled={busy || !ready} onClick={save}>{busy ? (on ? 'Saving…' : 'Checking with the Taj ERP…') : request ? 'Save' : 'Create'}</Button>
      </DialogActions>
      {picking ? (
        <SocietyCustomerPicker title={picking === 'client' ? 'Select Client' : 'Select Client To Merge Into'} onClose={() => setPicking('')} onPick={picking === 'client' ? pickClient : pickTarget} />
      ) : null}
    </Dialog>
  );
}

const Line = ({ label, children }) => (
  <Stack direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.5 }}>
    <Typography variant="body2" color="text.secondary">{label}</Typography>
    <Typography variant="body2" fontWeight={600} align="right">{children}</Typography>
  </Stack>
);

const Money = ({ request: r }) => (
  <>
    <Typography fontWeight={700}>{r.client.name} (code {r.client.code})</Typography>
    {r.orders.map((o) => <Line key={o.orderNumber} label={['Order', o.orderCode, o.block, o.plotSize, o.plotNumber].filter(Boolean).join(' ')}>Rs {fmtMoney(o.paid)}</Line>)}
    <Line label="Merger fee">− Rs {fmtMoney(r.fee)}</Line>
    <Line label="Amount to be adjusted">Rs {fmtMoney(r.amount)}</Line>
    <Typography fontWeight={700} sx={{ mt: 1.5 }}>Merged into</Typography>
    {r.targets.map((t) => <Line key={t.tajId} label={`${t.name} (code ${t.code})`}>Rs {fmtMoney(t.amount)}</Line>)}
  </>
);

/** A request with all its figures and who did what */
export function MergerDetailsWindow({ request: r, onClose }) {
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Merger Request TM-{r.requestNumber}</DialogTitle>
      <DialogContent dividers>
        <Money request={r} />
        <Box sx={{ borderTop: 1, borderColor: 'divider', mt: 2, pt: 1 }}>
          <Line label={`Created by ${r.createdByName}`}>{fmtDateTime(r.createdAt)}</Line>
          {r.editedAt ? <Line label={`Last changed by ${r.editedByName}`}>{fmtDateTime(r.editedAt)}</Line> : null}
          {r.decidedAt ? <Line label={`${r.state === 'approved' ? 'Approved' : 'Rejected'} by ${r.decidedByName}`}>{fmtDateTime(r.decidedAt)}</Line> : null}
          {r.decisionNote ? <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{r.decisionNote}</Typography> : null}
        </Box>
      </DialogContent>
      <DialogActions><Button variant="outlined" onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

/** Confirms an approval or a rejection, with the money shown once more */
export function MergerDecisionWindow({ request: r, action, onClose, onSaved }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const approve = action === 'approve';
  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await api.post(`${MERGERS_URL}/${r._id}/${action}`, { revision: r.revision, note });
      onSaved(`Merger request TM-${r.requestNumber} ${approve ? 'approved' : 'rejected'}`);
    } catch (err) {
      setError(messageOf(err, 'Could not save'));
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{approve ? 'Approve' : 'Reject'} merger request TM-{r.requestNumber}?</DialogTitle>
      <DialogContent dividers>
        <Money request={r} />
        <Alert severity={approve ? 'warning' : 'info'} sx={{ my: 2 }}>
          {approve
            ? 'This cannot be undone here. It records the approval in Tovus only: the orders and payments still have to be changed in the Taj ERP.'
            : 'The request stays in the list as rejected, and its orders are free for a new request.'}
        </Alert>
        <TextField fullWidth multiline minRows={2} required={!approve} label={approve ? 'Note (optional)' : 'Reason'} value={note} inputProps={{ maxLength: 500 }} onChange={(e) => setNote(e.target.value)} />
        {error ? <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert> : null}
      </DialogContent>
      <DialogActions>
        <Button variant="outlined" disabled={busy} onClick={onClose}>Close</Button>
        <Button variant="contained" color={approve ? 'primary' : 'error'} disabled={busy || (!approve && !note.trim())} onClick={submit}>{approve ? 'Approve' : 'Reject'}</Button>
      </DialogActions>
    </Dialog>
  );
}

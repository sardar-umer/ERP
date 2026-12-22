import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Grid, Paper, Stack, Typography } from '@mui/material';
import { Print as PrintIcon } from '@mui/icons-material';
import api from '../../../services/api';
import { TRANSFERS_URL } from './SocietyTransferWindows';
import { printLetter } from './societyLetterPrint';
import { fmtDateTime } from './societyFormat';
import { WORK_URL, messageOf } from './societyWork';

export const LETTER_NAMES = { booking: 'Booking Confirmation', acceptance: 'Acceptance Letter', intimation: 'Transfer Intimation' };
const OTHER_PAPERS = [
  { kind: 'process', name: 'Process Sheet', about: 'Approval of the booking, with signatures and checklist' }, { kind: 'application', name: 'Booking Form', about: 'Application form with applicant, next of kin and plot' },
  { kind: 'plan', name: 'Payment Plan', about: 'Installments with due dates' }, { kind: 'plots', name: 'Plot History', about: 'Every plot this order had' }
];

const readPaper = async (kind, id) => (await api.get(`${WORK_URL}/letters/paper/${kind}/${id}`)).data.data;
const print = (data, options) => {
  const result = printLetter(data, options);
  if (result?.ok === false) throw Object.assign(new Error(result.message), { response: { data: { message: result.message } } });
};
const asPicture = async (tajId, kind) => {
  const { data } = await api.get(`${TRANSFERS_URL}/${tajId}/photos/${kind}`, { responseType: 'blob' });
  return new Promise((done, failed) => { const r = new FileReader(); r.onload = () => done(r.result); r.onerror = failed; r.readAsDataURL(data); });
};
/** The transfer form, with the photos that are in Tovus */
export const printTransferForm = async (tajId) => {
  const data = await readPaper('transfer', tajId);
  const pictures = {};
  await Promise.all(data.transfer.photos.map(async (kind) => { pictures[kind] = await asPicture(tajId, kind); }));
  print({ ...data, pictures });
};

/** A letter with a number. id: order number, or the transfer's ID for an intimation letter */
export function LetterWindow({ kind, id, onClose, onIssued }) {
  const [data, setData] = useState(null);
  const [logo, setLogo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let here = true;
    readPaper(kind, id).then((d) => { if (here) setData(d); }).catch((err) => { if (here) setError(messageOf(err, 'Could not prepare the letter')); });
    return () => { here = false; };
  }, [kind, id]);

  const run = async (work) => {
    setBusy(true);
    setError('');
    try { await work(); } catch (err) { setError(messageOf(err, 'Could not print the letter')); } finally { setBusy(false); }
  };
  const mayGive = data?.on && data.may.save;
  const give = () => run(async () => {
    const issued = mayGive ? (await api.post(`${WORK_URL}/letters`, { type: kind, id })).data.data : data;
    setData((d) => ({ ...issued, may: d.may }));
    print(issued, { logo });
    if (!data.letter) onIssued?.();
  });
  // Why a letter without a number cannot get one now
  const why = !data || data.letter ? '' : !data.on ? 'New letters are still given in the Taj ERP until the switch-over.'
    : !data.may.save ? 'Your role can only view Society Management.'
      : !data.text.confirmed ? 'An administrator has to confirm the wording first: Letters page, tab Wording.'
        : kind === 'intimation' && !data.transfer.done ? 'The letter gets its number when the transfer is finished.' : '';
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{LETTER_NAMES[kind]}{data ? `, order ${data.order.orderCode}` : ''}</DialogTitle>
      <DialogContent>
        {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
        {!data && !error ? <Box sx={{ py: 4, textAlign: 'center' }}><CircularProgress /></Box> : null}
        {data ? (
          <Stack spacing={1.5}>
            <Typography>{data.transfer ? data.transfer.purchaser.name : data.customer.name}, {[data.order.block, data.order.plotSize, data.order.plotNumber && `plot ${data.order.plotNumber}`].filter(Boolean).join(', ')}</Typography>
            {data.letter ? (
              <Alert severity="info">Number {data.letter.number}, given {fmtDateTime(data.letter.issuedAt)}{data.letter.byName ? ` by ${data.letter.byName}` : ''}{data.letter.inTaj ? ' in the Taj ERP' : ''}. A reprint keeps this number.</Alert>
            ) : <Typography>This letter has not been given yet. It gets its number when it is printed.</Typography>}
            {kind === 'acceptance' && !data.downPaymentOpen ? <Alert severity="info">No down payment is open on this order, so the letter does not ask for one. For a paid down payment, the Booking Confirmation is the usual letter.</Alert> : null}
            {why ? <Alert severity="warning">{why} A draft without a number can be printed.</Alert> : null}
            <FormControlLabel control={<Checkbox checked={logo} onChange={(e) => setLogo(e.target.checked)} />} label="Print the logo (for plain paper). Without it, the top stays free for the letterhead." />
          </Stack>
        ) : null}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>Close</Button>
        {data && !data.letter ? <Button disabled={busy} onClick={() => run(async () => print(data, { logo }))}>Print draft</Button> : null}
        {data && !why ? <Button variant="contained" startIcon={busy ? <CircularProgress size={16} /> : <PrintIcon />} disabled={busy} onClick={give}>{data.letter ? 'Print' : 'Give number and print'}</Button> : null}
      </DialogActions>
    </Dialog>
  );
}

const Item = ({ name, about, busy, onClick }) => (
  <Grid item xs={12} sm={6} md={4}>
    <Paper variant="outlined" sx={{ p: 2, height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 1 }}>
      <Typography fontWeight={700}>{name}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>{about}</Typography>
      <Button size="small" variant="outlined" startIcon={busy ? <CircularProgress size={14} /> : <PrintIcon />} disabled={busy} onClick={onClick} aria-label={`Print ${name}`}>Print</Button>
    </Paper>
  </Grid>
);

/** Sales Ops → Letters: everything that can be printed for one order */
export function OrderPapers({ order }) {
  const [open, setOpen] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const printNow = useCallback(async (kind) => {
    setBusy(kind);
    setError('');
    try { print(await readPaper(kind, order.orderNumber)); } catch (err) { setError(messageOf(err, 'Could not print this')); } finally { setBusy(''); }
  }, [order.orderNumber]);
  return (
    <Box>
      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
      <Grid container spacing={2}>
        <Item name={LETTER_NAMES.booking} about="Numbered letter that confirms the booking" onClick={() => setOpen('booking')} />
        <Item name={LETTER_NAMES.acceptance} about="Accepts the application and asks for the rest of the down payment" onClick={() => setOpen('acceptance')} />
        {OTHER_PAPERS.map((p) => <Item key={p.kind} {...p} busy={busy === p.kind} onClick={() => printNow(p.kind)} />)}
      </Grid>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>The account statement and the bank challans are under Finance.</Typography>
      {open ? <LetterWindow kind={open} id={order.orderNumber} onClose={() => setOpen('')} /> : null}
    </Box>
  );
}

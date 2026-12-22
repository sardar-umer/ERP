import React, { useState } from 'react';
import {
  Alert, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, IconButton, Radio, RadioGroup, Stack, TextField, Tooltip, Typography
} from '@mui/material';
import {
  Check as ApproveIcon, Close as RejectIcon, DeleteOutline as WithdrawIcon, DoneAll as FinishIcon, ListAlt as DetailsIcon, Payments as ChequeIcon, Send as SendIcon, Tune as SettleIcon
} from '@mui/icons-material';
import api from '../../../services/api';
import { FormWindow, Reason } from './SocietyCharges';
import { ClosingFacts, ClosingLog } from './SocietyClosingParts';
import { DecideWindow, Stages } from './SocietyApprovalDocuments';
import SocietyCustomerPicker from './SocietyCustomerPicker';
import { fmtDateTime, fmtMoney } from './societyFormat';

/** Buyback, cancellation and merger once society payments are kept in Tovus: their windows and buttons */
const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;
const plain = (v) => String(v ?? '').replace(/[,\s]/g, '');
const valueOf = (v) => (AMOUNT.test(plain(v)) ? Number(plain(v)) : 0);
const round = (n) => Math.round(n * 100) / 100;
const badAmount = (v) => Boolean(plain(v)) && !AMOUNT.test(plain(v));
const isMerger = (r) => r.kind === 'merger';
const isOpen = (r) => ['in_progress', 'pending'].includes(r.state);
const ordersOf = (r) => r.orders || [{ orderNumber: r.orderNumber, orderCode: r.orderCode }];
const requestOf = (r) => ({ now: r, orders: ordersOf(r), customer: r.client || { name: r.customerName, code: r.customerCode } });

export function RefundFields({ refund, penalty, onChange }) {
  return (
    <Stack spacing={1.5}>
      <Typography variant="body2" id="refund-choice">Does the customer get the paid money back?</Typography>
      <RadioGroup row aria-labelledby="refund-choice" value={refund === null ? '' : String(refund)} onChange={(e) => onChange({ refund: e.target.value === 'true' })}>
        <FormControlLabel value="true" control={<Radio />} label="Yes, less a penalty" />
        <FormControlLabel value="false" control={<Radio />} label="No, nothing is paid back" />
      </RadioGroup>
      {refund ? <TextField size="small" label="Penalty (Rs)" value={penalty} error={badAmount(penalty)} helperText="Kept by the society. Leave empty if there is none." sx={{ maxWidth: 320 }} onChange={(e) => onChange({ penalty: e.target.value })} /> : null}
      {refund !== null ? <Typography variant="body2" color="text.secondary">{refund ? 'The order becomes Cancel/Refund and its plot is reserved.' : 'The order becomes CANCELLED and its plot is free for sale.'}</Typography> : null}
    </Stack>
  );
}

/** What is kept for another plot; for a cancellation also the refund and penalty */
function SettleWindow({ request: r, url, onSaved, onClose }) {
  const [f, setF] = useState({ refund: r.refund, penalty: r.penalty ? String(r.penalty) : '' });
  const [kept, setKept] = useState(() => (r.kept || []).map((k) => ({ ...k, amount: String(k.amount) })));
  const [picking, setPicking] = useState(false);
  let due = r.paid + r.premiumAmount;
  if (r.kind === 'cancellation') due = f.refund ? r.paid - valueOf(f.penalty) : 0;
  const left = round(due - kept.reduce((s, k) => s + valueOf(k.amount), 0) - r.chequeTotal);
  const add = (c) => {
    setPicking(false);
    setKept((list) => (list.some((k) => k.tajId === c.tajId) ? list : [...list, { ...c, amount: left > 0 ? String(left) : '' }]));
  };
  const save = async () => {
    await api.post(`${url}/${r._id}/settle`, { ...f, penalty: plain(f.penalty), kept: kept.map((k) => ({ tajId: k.tajId, amount: plain(k.amount) })) });
    onSaved(`Settlement of ${r.label} saved`);
  };
  return (
    <>
      <FormWindow title={`Settlement of ${r.label}, order ${r.orderCode}`} button="Save" onSave={save} onClose={onClose}>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {r.kind === 'cancellation' ? <RefundFields {...f} onChange={(v) => setF((o) => ({ ...o, ...v }))} /> : null}
          <Typography>Due to the customer: <b>Rs {fmtMoney(due)}</b></Typography>
          <Typography variant="body2" color="text.secondary">Money kept for another plot becomes a receipt of the customer chosen here after the last approval. Apply it to the other order in Bank Deposits.</Typography>
          {kept.map((k) => (
            <Stack key={k.tajId} direction="row" spacing={1} alignItems="center">
              <Typography variant="body2" sx={{ flex: 1, overflowWrap: 'anywhere' }}><b>{k.name}</b>, code {k.code}</Typography>
              <TextField size="small" label="Amount (Rs)" value={k.amount} error={badAmount(k.amount)} sx={{ width: 160 }} inputProps={{ 'aria-label': `Amount kept for ${k.name}` }}
                onChange={(e) => { const { value } = e.target; setKept((list) => list.map((x) => (x.tajId === k.tajId ? { ...x, amount: value } : x))); }} />
              <IconButton size="small" aria-label={`Remove ${k.name}`} onClick={() => setKept((list) => list.filter((x) => x.tajId !== k.tajId))}><WithdrawIcon fontSize="small" /></IconButton>
            </Stack>
          ))}
          <Button variant="outlined" sx={{ alignSelf: 'flex-start' }} onClick={() => setPicking(true)}>Keep money for a customer</Button>
          <Alert severity={left < 0 ? 'error' : 'info'}>{left < 0 ? `Rs ${fmtMoney(-left)} more is given out than is due.` : `Rs ${fmtMoney(left)} is left to pay by cheque.`}</Alert>
        </Stack>
      </FormWindow>
      {picking ? <SocietyCustomerPicker title="Keep money for" onClose={() => setPicking(false)} onPick={add} /> : null}
    </>
  );
}

function ChequesWindow({ request: r, url, onSaved, onClose }) {
  const [rows, setRows] = useState(() => (r.cheques || []).map((c) => ({ ...c, amount: String(c.amount), issueDate: c.issueDate.slice(0, 10) })));
  const left = round(r.due - r.keptTotal - rows.reduce((s, c) => s + valueOf(c.amount), 0));
  const set = (i, key) => (e) => { const { value } = e.target; setRows((list) => list.map((c, n) => (n === i ? { ...c, [key]: value } : c))); };
  const save = async () => {
    await api.post(`${url}/${r._id}/cheques`, { cheques: rows.map((c) => ({ ...c, amount: plain(c.amount) })) });
    onSaved(`Cheques of ${r.label} saved`);
  };
  return (
    <FormWindow title={`Cheques of ${r.label}, order ${r.orderCode}`} button="Save" maxWidth="md" onSave={save} onClose={onClose}>
      <Stack spacing={2} sx={{ pt: 1 }}>
        <Typography variant="body2" color="text.secondary">A record of the cheques given out. After the request is completed, Finance makes the payment voucher of each cheque in Finance Link, Refund cheques.</Typography>
        {rows.map((c, i) => (
          // eslint-disable-next-line react/no-array-index-key
          <Stack key={c._id || i} direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <TextField size="small" required fullWidth label="Name on the cheque" value={c.title} inputProps={{ maxLength: 150 }} onChange={set(i, 'title')} />
            <TextField size="small" required label="Cheque number" value={c.number} inputProps={{ maxLength: 50 }} onChange={set(i, 'number')} />
            <TextField size="small" required label="Amount (Rs)" value={c.amount} error={badAmount(c.amount)} onChange={set(i, 'amount')} />
            <TextField size="small" required type="date" label="Issue date" value={c.issueDate} InputLabelProps={{ shrink: true }} onChange={set(i, 'issueDate')} />
            <IconButton size="small" aria-label={`Remove cheque ${c.number || i + 1}`} onClick={() => setRows((list) => list.filter((_, n) => n !== i))}><WithdrawIcon fontSize="small" /></IconButton>
          </Stack>
        ))}
        <Button variant="outlined" sx={{ alignSelf: 'flex-start' }} onClick={() => setRows((list) => [...list, { title: r.customerName, number: '', amount: left > 0 ? String(left) : '', issueDate: '' }])}>Add cheque</Button>
        <Alert severity={left < 0 ? 'error' : 'info'}>{left < 0 ? `The cheques are Rs ${fmtMoney(-left)} more than is due.` : `Rs ${fmtMoney(left)} is still to be paid.`}</Alert>
      </Stack>
    </FormWindow>
  );
}

function WithdrawWindow({ request: r, url, onSaved, onClose }) {
  const [reason, setReason] = useState('');
  const save = async () => {
    await api.post(`${url}/${r._id}/${isMerger(r) ? 'withdraw' : 'delete'}`, { reason });
    onSaved(`${r.label} was withdrawn`);
  };
  return (
    <FormWindow title={`Withdraw ${r.label}?`} button="Withdraw" color="error" onSave={save} onClose={onClose}>
      <Typography sx={{ mb: 2 }}>Its approval stops, and order {ordersOf(r).map((o) => o.orderCode).join(', ')} gets its old status back. It stays in the list as deleted.</Typography>
      <Reason value={reason} onChange={setReason} />
    </FormWindow>
  );
}

/** Sends one that was not sent, or carries out one whose last step was cut off */
function StepWindow({ request: r, url, step, onSaved, onClose }) {
  const isSend = step === 'send';
  const save = async () => {
    await api.post(`${url}/${r._id}/${step}`);
    onSaved(`${r.label} ${isSend ? 'was sent for approval' : 'is completed'}`);
  };
  return (
    <FormWindow title={isSend ? `Send ${r.label} for approval?` : `Finish ${r.label}?`} button={isSend ? 'Send for Approval' : 'Finish'} onSave={save} onClose={onClose}>
      <Typography>{isSend ? 'The order is then in progress and nothing else can be done with it until the request is decided.' : 'It has all its approvals, but the last step was cut off. This carries it out; nothing is done twice.'}</Typography>
    </FormWindow>
  );
}

function DetailsWindow({ request: r, onClose }) {
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>{r.label}, order {ordersOf(r).map((o) => o.orderCode).join(', ')}</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={1.5}>
          <ClosingFacts request={requestOf(r)} />
          <Typography variant="body2">Made by <b>{r.createdByName}</b>, {fmtDateTime(r.createdAt)}</Typography>
          {['rejected', 'deleted'].includes(r.state) ? (
            <Alert severity="warning">{r.state === 'rejected' ? 'Rejected' : 'Withdrawn'} by {r.deletedByName || r.decidedByName}, {fmtDateTime(r.closedAt || r.decidedAt)}: {r.deleteReason || r.decisionNote}</Alert>
          ) : null}
          {r.approval ? <Stages doc={r.approval} /> : null}
          <ClosingLog log={r.log} />
        </Stack>
      </DialogContent>
      <DialogActions><Button variant="outlined" onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  );
}

const STATES = {
  in_progress: ['Awaiting approval', 'warning'], pending: ['Awaiting approval', 'warning'], completed: ['Completed', 'success'], approved: ['Completed', 'success'], rejected: ['Rejected', 'error'], deleted: ['Withdrawn', 'default']
};
export function ClosingStatus({ row: r }) {
  const [label, color] = STATES[r.state];
  const { approval: a } = r;
  let where = '';
  if (r.canFinish) where = 'Approved: press Finish';
  else if (r.canSend) where = 'Not sent for approval yet';
  else if (a?.state === 'pending') where = `Stage ${a.stage + 1} of ${a.stages.length}: ${a.stages[a.stage].authorityName}${a.inAudit ? ' (in Audit → Pre Audit)' : ''}`;
  return (
    <>
      <Chip size="small" color={color} label={label} />
      {where ? <Typography variant="caption" color="text.secondary" display="block">{where}</Typography> : null}
    </>
  );
}

/** The buttons of a request made in Tovus. onOpen(window, row) */
export function ClosingActions({ row: r, canEdit, onOpen, children }) {
  const name = r.label;
  const button = (show, window, title, Icon, color) => (show ? (
    <Tooltip key={window} title={title}><IconButton size="small" color={color} aria-label={`${title} ${name}`} onClick={() => onOpen(window, r)}><Icon fontSize="small" /></IconButton></Tooltip>
  ) : null);
  const canDecide = Boolean(r.approval?.canDecide);
  const hasCheques = !isMerger(r) && (isOpen(r) || r.state === 'completed') && r.due > 0;
  return (
    <>
      {button(canDecide, 'approve', 'Approve', ApproveIcon, 'success')}
      {button(canDecide, 'reject', 'Reject', RejectIcon, 'error')}
      {button(canEdit && r.canSend, 'send', 'Send for approval', SendIcon, 'primary')}
      {button(canEdit && r.canFinish, 'finish', 'Finish', FinishIcon, 'success')}
      {button(canEdit && r.canSettle, 'settle', 'Settlement', SettleIcon, 'primary')}
      {button(canEdit && hasCheques, 'cheques', 'Cheques', ChequeIcon, 'primary')}
      {children}
      {button(true, 'details', 'Details', DetailsIcon, 'primary')}
      {button(canEdit && isOpen(r) && !r.canFinish, 'withdraw', 'Withdraw', WithdrawIcon, 'default')}
    </>
  );
}

const WINDOWS = { settle: SettleWindow, cheques: ChequesWindow, withdraw: WithdrawWindow, send: StepWindow, finish: StepWindow, details: DetailsWindow };
export function ClosingWindow({ window, row, url, onSaved, onClose }) {
  if (['approve', 'reject'].includes(window)) return <DecideWindow doc={{ ...row.approval, request: { ...row.approval.request, now: row } }} action={window} onSaved={onSaved} onClose={onClose} />;
  const Shown = WINDOWS[window];
  return Shown ? <Shown request={row} url={url} step={window} onSaved={onSaved} onClose={onClose} /> : null;
}
export const isClosingWindow = (window) => ['approve', 'reject'].includes(window) || Object.hasOwn(WINDOWS, window || '');

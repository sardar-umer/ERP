import React from 'react';
import { Alert, Link, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import { fmtDateTime, fmtDay, fmtMoney } from './societyFormat';

const rs = (n) => `Rs ${fmtMoney(n)}`;
const FINANCE_TEXT = {
  posted: 'voucher made in main Finance', off: 'not booked: the link with main Finance is switched off', pending: 'waiting', failed: 'not booked', posting: 'being booked', none: 'nothing to book'
};

/** The money of a buyback, cancellation or merger, as [label, value] */
export const moneyLines = (r) => {
  if (r.kind === 'merger') {
    return [
      ['Paid on the orders', rs(r.paid)], ['Merger fee', rs(r.fee)], ['Goes to customers', rs(r.amount)],
      ...r.targets.map((t) => [`${t.name} (code ${t.code})`, rs(t.amount)])
    ];
  }
  const undecided = r.kind === 'cancellation' && r.refund === null;
  return [
    ['Paid on the order', rs(r.paid)],
    ...(r.kind === 'buyback' ? [[r.premiumAmount < 0 ? 'Discount' : 'Premium', rs(Math.abs(r.premiumAmount))]] : []),
    ...(r.kind === 'cancellation' ? [['Refund to the customer', undecided ? 'not decided yet' : r.refund ? 'Yes' : 'No: the money stays with the society']] : []),
    ...(r.kind === 'cancellation' && r.refund ? [['Penalty', rs(r.penalty)]] : []),
    ...(undecided ? [] : [['Due to the customer', rs(r.due)]]),
    ...(r.kept || []).map((k) => [`Kept for another plot of ${k.name} (code ${k.code})`, rs(k.amount)]),
    ...(r.cheques || []).map((c) => [`Cheque ${c.number}, ${c.title}, ${fmtDay(c.issueDate)}`, rs(c.amount)]),
    ...(undecided || !r.due ? [] : [['Still to be paid by cheque', rs(r.left)]])
  ];
};

/** What an approver needs to know about a buyback, cancellation or merger, as it is now */
export function ClosingFacts({ request: q }) {
  const r = q.now;
  const text = ([label, value]) => <Typography key={label} variant="body2" sx={{ overflowWrap: 'anywhere' }}>{label}: <b>{value}</b></Typography>;
  return (
    <>
      {text(['Customer', `${q.customer?.name || 'No name'} (code ${q.customer?.code || '—'})`])}
      {!r ? <Alert severity="error">This request is no longer in Tovus.</Alert> : (
        <>
          {moneyLines(r).map(text)}
          {r.plot ? text(['Plot taken off the order', `${r.plot.plotNumber}, ${r.plot.sector}`]) : null}
          {r.narration ? <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>Notes: <b>{r.narration}</b></Typography> : null}
          {r.finance?.status ? text(['Finance', [FINANCE_TEXT[r.finance.status], ['pending', 'failed'].includes(r.finance.status) ? r.finance.reason : ''].filter(Boolean).join(': ')]) : null}
        </>
      )}
      {q.orders.map((o) => (
        <Stack key={o.orderNumber} direction="row" flexWrap="wrap" useFlexGap spacing={2}>
          <Link component={RouterLink} variant="body2" target="_blank" to={`${SOCIETY_BASE_PATH}/ops/sales-ops?order=${o.orderNumber}`}>Order {o.orderCode}</Link>
          <Link component={RouterLink} variant="body2" target="_blank" to={`${SOCIETY_BASE_PATH}/statement-of-dues?order=${o.orderNumber}`}>Statement of Dues</Link>
        </Stack>
      ))}
    </>
  );
}

export const ClosingLog = ({ log }) => (log?.length ? (
  <Stack spacing={0.5}>
    <Typography variant="subtitle2">Changes</Typography>
    {/* eslint-disable-next-line react/no-array-index-key */}
    {log.map((l, i) => <Typography key={i} variant="body2" sx={{ overflowWrap: 'anywhere' }}>{fmtDateTime(l.at)}, {l.byName}: {l.note}</Typography>)}
  </Stack>
) : null);

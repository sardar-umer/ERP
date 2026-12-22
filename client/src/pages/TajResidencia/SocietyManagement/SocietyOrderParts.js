import React from 'react';
import { Link as RouterLink } from 'react-router-dom';
import {
  Alert, Chip, Grid, Link, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography
} from '@mui/material';
import { SOCIETY_BASE_PATH } from '../../../config/societyManagementMenu';
import { ChargeLog, useCharges } from './SocietyCharges';
import { fmtDateTime, fmtDay, fmtMoney, planText } from './societyFormat';

const moneyOrDash = (n) => (Number(n) ? fmtMoney(n) : '—');
const INSTALLMENT_COLORS = {
  Paid: 'success', 'Partly paid': 'info', 'Not due yet': 'default', Overdue: 'error', 'Partly paid, overdue': 'error'
};

const Tile = ({ label, value, hint, color }) => (
  <Grid item xs={12} sm={6} md={3}>
    <Paper variant="outlined" sx={{ p: 2, height: '100%' }}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="h6" fontWeight={700} color={color}>{value}</Typography>
      {hint ? <Typography variant="caption" color="text.secondary">{hint}</Typography> : null}
    </Paper>
  </Grid>
);

/** What the reader has to know about the order's data: removed, old copy, not readable */
export function OrderAlerts({ data }) {
  const { order, detail } = data;
  return (
    <>
      {order.removedFromTajAt && !order.hiddenAt ? (
        <Alert severity="warning" sx={{ mb: 2 }}>This order is no longer in the Taj ERP (since {fmtDateTime(order.removedFromTajAt)}).</Alert>
      ) : null}
      {data.stale ? (
        <Alert severity="warning" sx={{ mb: 2 }}>
          The Taj ERP is not answering. These amounts are from {fmtDateTime(detail.fetchedAt)} and may have changed.
        </Alert>
      ) : null}
      {data.detailError ? (
        <Alert severity="error" sx={{ mb: 2 }}>Price and payments could not be read. {data.detailError}</Alert>
      ) : null}
      {detail && !detail.hasDetails ? (
        <Alert severity="info" sx={{ mb: 2 }}>The Taj ERP has no price details for this order.</Alert>
      ) : null}
    </>
  );
}

/** Totals, installments and payments, with everything that can be done to a charge. onChanged: read the order again */
export function OrderFinance({ order, detail, onChanged }) {
  const { totals, dues } = detail;
  const { setup, toolbar, rowButtons, windows } = useCharges({ order, onChanged });
  return (
    <>
      {windows}
      <Grid container spacing={2} sx={{ mb: 2 }}>
        <Tile label="Sale price (Rs)" value={detail.hasDetails ? fmtMoney(detail.salePrice) : '—'}
          hint={detail.discount || detail.categoryCharges ? [
            `List price ${fmtMoney(detail.listPrice)}`, detail.categoryCharges && `plot category ${fmtMoney(detail.categoryCharges)}`, detail.discount && `discount ${fmtMoney(detail.discount)}`
          ].filter(Boolean).join(', ') : null} />
        <Tile label="Paid (Rs)" value={fmtMoney(totals.paid)} hint={`of ${fmtMoney(totals.charged)} charged, with fees`} />
        <Tile label="Balance (Rs)" value={fmtMoney(totals.balance - totals.discount)} hint={totals.discount ? `Less ${fmtMoney(totals.discount)} discount, without surcharge` : 'Without surcharge'} />
        <Tile label="Payable now (Rs)" value={detail.payableNow === null ? '—' : fmtMoney(detail.payableNow)}
          hint={`Due up to today with surcharge${dues.paidAhead ? `, less ${fmtMoney(dues.paidAhead)} paid ahead` : ''}${dues.fees > 1 ? `. Unpaid fees ${fmtMoney(dues.fees)} not in it` : ''}`} color={detail.payableNow > 0 ? 'error.main' : undefined} />
      </Grid>
      <Paper variant="outlined" sx={{ mb: 2 }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" useFlexGap spacing={1} sx={{ p: 2, pb: 1 }}>
          <Typography fontWeight={600}>Installments and charges ({detail.installments.length})</Typography>
          {toolbar}
        </Stack>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Due date</TableCell>
                <TableCell>Type</TableCell>
                <TableCell>Voucher</TableCell>
                <TableCell align="right">Amount</TableCell>
                <TableCell align="right">Paid</TableCell>
                <TableCell align="right">Balance</TableCell>
                <TableCell align="right">Surcharge</TableCell>
                <TableCell align="right">Discount</TableCell>
                <TableCell>Status</TableCell>
                <TableCell align="right">Action</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {detail.installments.map((i, index) => (
                <TableRow key={`${i.voucherCode}-${index}`} hover>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDay(i.dueDate)}</TableCell>
                  <TableCell>{i.type || '—'}</TableCell>
                  <TableCell>{i.voucherCode}</TableCell>
                  <TableCell align="right">{fmtMoney(i.amount)}</TableCell>
                  <TableCell align="right">{moneyOrDash(i.paid)}</TableCell>
                  <TableCell align="right">{moneyOrDash(i.balance - (i.discount || 0))}</TableCell>
                  <TableCell align="right">{moneyOrDash(i.surcharge)}</TableCell>
                  <TableCell align="right">{moneyOrDash(i.discount + i.surchargeDiscount)}</TableCell>
                  <TableCell><Chip size="small" variant="outlined" color={INSTALLMENT_COLORS[i.status] || 'default'} label={i.status} /></TableCell>
                  <TableCell align="right" sx={{ py: 0 }}>{rowButtons(i)}</TableCell>
                </TableRow>
              ))}
              {detail.installments.length ? (
                <TableRow sx={{ '& td': { fontWeight: 700 } }}>
                  <TableCell colSpan={3}>Total</TableCell>
                  <TableCell align="right">{fmtMoney(totals.charged)}</TableCell>
                  <TableCell align="right">{fmtMoney(totals.paid)}</TableCell>
                  <TableCell align="right">{fmtMoney(totals.balance - totals.discount)}</TableCell>
                  <TableCell align="right">{fmtMoney(totals.surcharge)}</TableCell>
                  <TableCell align="right">{fmtMoney(totals.discount + totals.surchargeDiscount)}</TableCell>
                  <TableCell colSpan={2} />
                </TableRow>
              ) : (
                <TableRow><TableCell colSpan={10} align="center" sx={{ py: 3, color: 'text.secondary' }}>No installments.</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>
      <Paper variant="outlined">
        <Typography fontWeight={600} sx={{ p: 2, pb: 1 }}>Payments received ({detail.payments.length})</Typography>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Paid on</TableCell>
                <TableCell>Recorded on</TableCell>
                <TableCell>Against</TableCell>
                <TableCell>Voucher</TableCell>
                <TableCell>Receipt / instrument</TableCell>
                <TableCell align="right">Amount</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {detail.payments.map((p, index) => (
                <TableRow key={`${p.voucherCode}-${p.instrument}-${index}`} hover>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDay(p.paidOn)}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDay(p.recordedOn)}</TableCell>
                  <TableCell>{p.type || '—'}</TableCell>
                  <TableCell>{p.voucherCode}</TableCell>
                  <TableCell sx={{ overflowWrap: 'anywhere' }}>{p.instrument || '—'}</TableCell>
                  <TableCell align="right">{fmtMoney(p.amount)}</TableCell>
                </TableRow>
              ))}
              {detail.payments.length ? (
                <TableRow sx={{ '& td': { fontWeight: 700 } }}>
                  <TableCell colSpan={5}>Total</TableCell>
                  <TableCell align="right">{fmtMoney(totals.received)}</TableCell>
                </TableRow>
              ) : (
                <TableRow><TableCell colSpan={6} align="center" sx={{ py: 3, color: 'text.secondary' }}>No payments yet.</TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>
      <ChargeLog log={detail.chargeLog} />
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
        {detail.categoryCharges !== undefined ? 'Booked in Tovus.' : setup.on ? `Kept in Tovus. Last copied from the Taj ERP ${fmtDateTime(detail.fetchedAt)}.` : `Read from the Taj ERP ${fmtDateTime(detail.fetchedAt)}.`}
      </Typography>
    </>
  );
}

const PRINCIPAL = 'Principal';

/**
 * Number of installments and amount of one. The Taj ERP often has 0 for both although the installments exist;
 * then they come from the installments themselves (the amount only when all are the same).
 */
export const planOf = (detail) => {
  const principal = detail.installments.filter((i) => i.type === PRINCIPAL);
  const same = principal.length > 0 && principal.every((i) => i.amount === principal[0].amount);
  return {
    count: detail.numberOfInstallments || principal.length,
    amount: detail.installmentAmount || (same ? principal[0].amount : 0)
  };
};

/** Red heading with label/value lines, as in the Taj ERP */
export const Lines = ({ title, rows }) => (
  <Grid item xs={12} md={4}>
    <Typography variant="subtitle1" fontWeight={700} color="error.main" sx={{ pb: 1 }}>{title}</Typography>
    {rows.map(([label, value]) => (
      <Stack key={label} direction="row" alignItems="center" justifyContent="space-between" spacing={2} sx={{ py: 1, borderTop: 1, borderColor: 'divider' }}>
        <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'uppercase' }}>{label}</Typography>
        <Typography component="div" color="info.main" textAlign="right" sx={{ overflowWrap: 'break-word' }}>
          {value === 0 ? 0 : value || '—'}
        </Typography>
      </Stack>
    ))}
  </Grid>
);

/** An order's customer, plot and price in three columns, as on the Taj ERP's request forms (empty until an order is found) */
export function OrderSummary({ data }) {
  const order = data?.order;
  const detail = data?.detail;
  const price = (n) => (detail?.hasDetails ? fmtMoney(n) : '');
  let planStatus = '';
  if (detail?.installments.length) {
    planStatus = detail.installments.some((i) => i.balance - (i.discount || 0) > 1 && i.type !== 'Transfer Fee') ? 'Active' : 'Fully paid'; // same rule as the list
  }

  return (
    <Grid container spacing={4}>
      <Lines title="Customer Details" rows={[
        ['Customer', order?.customerTajId ? (
          <Link component={RouterLink} color="inherit" to={`${SOCIETY_BASE_PATH}/customers?view=${order.customerTajId}`}>{order.customerName || 'No name'}</Link>
        ) : order?.customerName],
        ['CNIC', order?.cnic],
        ['Mobile No', detail?.mobile],
        ['Landline', order ? 'Not in the Taj API' : '']
      ]} />
      <Lines title="Order Details" rows={[
        ['Order Code', order?.orderCode],
        ['Catalogue Name', order?.block],
        ['Item Size', order?.plotSize],
        ['Item Type Title', order?.orderType]
      ]} />
      <Lines title="Item Pricing" rows={[
        ['Item Price', price(detail?.listPrice)],
        ['Payment Plan Duration', planText(order)],
        ['Payment Plan Status', planStatus],
        ['Price After Discount', price(detail?.salePrice)]
      ]} />
    </Grid>
  );
}

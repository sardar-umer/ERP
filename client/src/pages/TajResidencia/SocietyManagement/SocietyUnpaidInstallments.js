import React, { useState } from 'react';
import {
  Alert, Box, Button, CircularProgress, Grid, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography
} from '@mui/material';
import { ArrowBack as BackIcon, Print as PrintIcon, Refresh as RefreshIcon } from '@mui/icons-material';
import useSocietyOrder from './useSocietyOrder';
import { Lines, OrderAlerts } from './SocietyOrderParts';
import { printUnpaid } from './societyUnpaidPrint';
import { fmtDateTime, fmtDay, fmtRupees } from './societyFormat';
import { pakistanDay } from '../../../utils/dateUtils';

const TEAL = '#36c6d3';
const dash = (n) => (Number(n) ? fmtRupees(n) : '—');

/** Installments due up to today that still owe something, with surcharge (transfer and file opening fees are not dues) */
export const dueRows = (detail) => {
  const today = pakistanDay();
  return detail.installments
    .filter((i) => i.inDues && i.dueDate && i.dueDate.slice(0, 10) <= today)
    .map((i) => {
      const netSurcharge = i.surcharge - i.surchargeDiscount - (i.surchargePaid || 0);
      return { ...i, netSurcharge, payable: i.balance - i.discount + netSurcharge };
    })
    .filter((i) => Math.abs(i.payable) > 1);
};

/** One order's unpaid installments, read from the Taj ERP when it is opened */
export default function SocietyUnpaidInstallments({ orderNumber, onBack, onSheet }) {
  const { data, loading, error, refresh } = useSocietyOrder(orderNumber);
  const [printError, setPrintError] = useState('');
  const order = data?.order;
  const detail = data?.detail;
  const rows = detail ? dueRows(detail) : [];
  // The Taj ERP's own figure counts; ours only when it gave none
  const payable = detail ? detail.payableNow ?? detail.dues.payable : 0;
  const differs = detail && Math.abs(payable - detail.dues.payable) > 2;

  const print = () => {
    const result = printUnpaid({ order, detail, payable, rows });
    setPrintError(result && result.ok === false ? result.message : '');
  };

  return (
    <Box>
      <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1} sx={{ mb: 2, '& .MuiButton-root': { whiteSpace: 'nowrap' } }}>
        <Button startIcon={<BackIcon />} onClick={onBack}>Back to the list</Button>
        <Box sx={{ flexGrow: 1 }} />
        <Button startIcon={loading ? <CircularProgress size={14} /> : <RefreshIcon />} disabled={loading} onClick={refresh}>Refresh</Button>
        <Button variant="outlined" onClick={onSheet}>Statement of Dues</Button>
        <Button variant="contained" startIcon={<PrintIcon />} disabled={!detail || loading} onClick={print}>Print</Button>
      </Stack>
      {error || printError ? <Alert severity="error" sx={{ mb: 2 }}>{error || printError}</Alert> : null}
      {loading && !data ? <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress /></Box> : null}

      {order ? (
        <>
          <Box sx={{ border: 1, borderColor: TEAL, px: 2, py: 1.25, mb: 2 }}>
            <Typography variant="h6" fontWeight={700} sx={{ color: TEAL }}>
              {[order.orderCode, order.status, order.plotSize, order.plotNumber].filter(Boolean).join(' - ').toUpperCase()}
            </Typography>
          </Box>
          <OrderAlerts data={data} />
        </>
      ) : null}

      {detail ? (
        <>
          {differs ? (
            <Alert severity="warning" sx={{ mb: 2 }}>
              The Taj ERP says Rs {fmtRupees(payable)} is payable, but its installments add up to Rs {fmtRupees(detail.dues.payable)}. Check this order before giving figures to the customer.
            </Alert>
          ) : null}
          <Grid container spacing={4} sx={{ mb: 3 }}>
            <Lines title="Customer Details" rows={[
              ['Customer', order.customerName], ['Customer code', order.customerCode], ['CNIC', order.cnic], ['Mobile', detail.mobile]
            ]} />
            <Lines title="Order Details" rows={[
              ['Booking date', fmtDay(order.orderDate)], ['Sector', order.block], ['Plot type', order.orderType], ['Payment plan', order.paymentPlan]
            ]} />
            <Lines title="Dues (Rs)" rows={[
              ['Overdue', fmtRupees(detail.dues.overdue)],
              ['Surcharge', fmtRupees(detail.dues.surcharge)],
              ...(detail.dues.paidAhead ? [['Paid ahead', `-${fmtRupees(detail.dues.paidAhead)}`]] : []),
              ['Payable now', <Typography key="p" component="span" fontWeight={700} color={payable > 0 ? 'error.main' : 'success.main'}>{fmtRupees(payable)}</Typography>],
              ['Not due yet', fmtRupees(detail.dues.notDue)]
            ]} />
          </Grid>
          <Paper variant="outlined">
            <Typography fontWeight={600} sx={{ p: 2, pb: 1 }}>Unpaid installments due until today ({rows.length})</Typography>
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Due date</TableCell>
                    <TableCell>Type</TableCell>
                    <TableCell>Voucher</TableCell>
                    {['Amount', 'Paid', 'Discount', 'Surcharge', 'Payable'].map((h) => <TableCell key={h} align="right">{h}</TableCell>)}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {rows.map((r, index) => (
                    <TableRow key={`${r.voucherCode}-${index}`} hover>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>{fmtDay(r.dueDate)}</TableCell>
                      <TableCell>{r.type || '—'}</TableCell>
                      <TableCell>{r.voucherCode}</TableCell>
                      <TableCell align="right">{fmtRupees(r.amount)}</TableCell>
                      <TableCell align="right">{dash(r.paid)}</TableCell>
                      <TableCell align="right">{dash(r.discount)}</TableCell>
                      <TableCell align="right">{dash(r.netSurcharge)}</TableCell>
                      <TableCell align="right">{fmtRupees(r.payable)}</TableCell>
                    </TableRow>
                  ))}
                  {rows.length ? (
                    <TableRow sx={{ '& td': { fontWeight: 700 } }}>
                      <TableCell colSpan={3}>Total</TableCell>
                      {['amount', 'paid', 'discount', 'netSurcharge', 'payable'].map((k) => (
                        <TableCell key={k} align="right">{fmtRupees(rows.reduce((s, r) => s + r[k], 0))}</TableCell>
                      ))}
                    </TableRow>
                  ) : (
                    <TableRow><TableCell colSpan={8} align="center" sx={{ py: 4, color: 'text.secondary' }}>Nothing is overdue on this order.</TableCell></TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
            Read from the Taj ERP {fmtDateTime(detail.fetchedAt)}.
          </Typography>
        </>
      ) : null}
    </Box>
  );
}

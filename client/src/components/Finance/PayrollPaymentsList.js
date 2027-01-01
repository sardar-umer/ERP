import { isLeftPayment, paymentKindLabel } from '../../utils/payrollBatchLabel';
import React, { useMemo, useState } from 'react';
import {
  Box, Button, Chip, Paper, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography
} from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import PrintDraftBpvButton from './PrintDraftBpvButton';

const fmt = (n) => `Rs. ${Math.round(Number(n) || 0).toLocaleString('en-PK')}`;
const fmtDate = (value) => new Date(value).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

const STATUS = {
  ready: { order: 0, color: 'primary', label: 'Signed — ready to mark as paid' },
  pending: { order: 1, color: 'warning', label: 'Waiting for GM Finance' },
  draft: { order: 2, color: 'default', label: 'Draft' },
  paid: { order: 3, color: 'success', label: 'Paid' }
};

const employeesOf = (app) => (app.payrollIds || []).length + (app.advanceBalancePayrollIds || []).length;

/** Every payment of the month (advance and regular, all companies) with its status and its own Mark as Paid button */
const PayrollPaymentsList = ({ companyPayments, markingPaidId, onMarkPaid, onSelect }) => {
  const [showPaid, setShowPaid] = useState(false);

  const rows = useMemo(() => (companyPayments || []).flatMap((line) => {
    const row = (app, status) => ({
      app, status, line, label: line.projectName ? `${line.companyName} — ${line.projectName}` : line.companyName
    });
    return [
      ...(line.approvedPayments || [line.latestApproval].filter(Boolean)).map((app) => row(app, app.paidAt ? 'paid' : 'ready')),
      ...(line.pendingPayment ? [row(line.pendingPayment, 'pending')] : []),
      ...(line.draftPayment ? [row(line.draftPayment, 'draft')] : [])
    ];
  }).sort((a, b) => STATUS[a.status].order - STATUS[b.status].order
    || Number(b.line.isAdvance) - Number(a.line.isAdvance)
    || (a.line.advanceBatchNumber || '').localeCompare(b.line.advanceBatchNumber || '')
    || a.label.localeCompare(b.label)), [companyPayments]);

  if (!rows.length) return null;
  const paidCount = rows.filter((r) => r.status === 'paid').length;
  const readyCount = rows.filter((r) => r.status === 'ready').length;
  const visible = showPaid ? rows : rows.filter((r) => r.status !== 'paid');

  return (
    <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
      <Stack direction="row" alignItems="center" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: visible.length ? 1 : 0 }}>
        <Typography variant="subtitle1">Payments of this month</Typography>
        {readyCount ? <Chip size="small" color="primary" label={`${readyCount} ready to mark as paid`} /> : null}
        <Box sx={{ flexGrow: 1 }} />
        {paidCount ? (
          <Button size="small" onClick={() => setShowPaid((v) => !v)}>
            {showPaid ? 'Hide paid' : `Show paid (${paidCount})`}
          </Button>
        ) : null}
      </Stack>
      {visible.length ? (
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Company / Project</TableCell>
                <TableCell>Type</TableCell>
                <TableCell align="right">Employees</TableCell>
                <TableCell align="right">Amount</TableCell>
                <TableCell>Voucher</TableCell>
                <TableCell>Status</TableCell>
                <TableCell align="right">Action</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {visible.map(({ app, status, line, label }) => (
                <TableRow key={app._id} hover>
                  <TableCell>
                    <Button size="small" onClick={() => onSelect(line)} sx={{ textTransform: 'none', textAlign: 'left', p: 0 }}>
                      {label}
                    </Button>
                  </TableCell>
                  <TableCell>
                    <Chip
                      size="small"
                      variant="outlined"
                      color={line.isAdvance ? 'success' : isLeftPayment(line) ? 'secondary' : 'default'}
                      label={paymentKindLabel(line)}
                    />
                  </TableCell>
                  <TableCell align="right">{employeesOf(app)}</TableCell>
                  <TableCell align="right">{fmt(app.amount)}</TableCell>
                  <TableCell>
                    {app.journalEntryId?._id ? (
                      <Button size="small" component={RouterLink} to={`/finance/vouchers/${app.journalEntryId._id}`}>
                        {app.journalEntryId.entryNumber || 'View'}
                      </Button>
                    ) : '—'}
                  </TableCell>
                  <TableCell>
                    <Chip
                      size="small"
                      color={STATUS[status].color}
                      label={status === 'paid' ? `Paid on ${fmtDate(app.paidAt)}` : STATUS[status].label}
                    />
                  </TableCell>
                  <TableCell align="right">
                    {status === 'draft' ? <PrintDraftBpvButton payment={app} size="small" sx={{ whiteSpace: 'nowrap' }} /> : null}
                    {status === 'ready' ? (
                      <Button
                        variant="contained"
                        color="success"
                        size="small"
                        disabled={Boolean(markingPaidId)}
                        onClick={() => onMarkPaid(app, paymentKindLabel(line) === 'Regular' ? label : `${label} (${paymentKindLabel(line)})`)}
                        sx={{ whiteSpace: 'nowrap' }}
                      >
                        {markingPaidId === app._id ? 'Marking…' : 'Mark as Paid'}
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      ) : null}
    </Paper>
  );
};

export default PayrollPaymentsList;

import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography
} from '@mui/material';
import api from '../../services/api';

const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-PK');

/**
 * Hold (stop) the salaries of some employees in ONE payroll payment. Only this payment's voucher changes:
 * a signed voucher is reversed and replaced by a corrected one for GM Finance to sign again.
 */
export default function SalaryHoldDialog({ open, payment, payrolls = [], scopeLabel = '', onClose, onDone }) {
  const [selectedIds, setSelectedIds] = useState([]);
  const [reason, setReason] = useState('');
  const [decidedBy, setDecidedBy] = useState('President');
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setSelectedIds([]);
    setReason('');
    setDecidedBy('President');
    setSearch('');
    setError('');
  }, [open, payment?._id]);

  // Salaries of this payment, plus (regular payment) the advance salary balances it pays: fuel + 5%
  const paymentRows = useMemo(() => {
    const ids = new Set((payment?.payrollIds || []).map((id) => String(id?._id || id)));
    const balanceIds = new Set((payment?.advanceBalancePayrollIds || []).map((id) => String(id?._id || id)));
    return payrolls
      .filter((row) => ids.has(String(row._id)) || balanceIds.has(String(row._id)))
      .map((row) => (balanceIds.has(String(row._id)) && !ids.has(String(row._id))
        ? { ...row, isBalanceRow: true, holdAmount: Math.round(Number(row.advanceSplit?.heldAmount) || 0) }
        : { ...row, holdAmount: Math.round(Number(row.netSalary) || 0) }));
  }, [payment, payrolls]);

  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return paymentRows;
    return paymentRows.filter((row) => [row.employee?.employeeId, row.employee?.name, row.employee?.idCard]
      .some((v) => String(v || '').toLowerCase().includes(q)));
  }, [paymentRows, search]);

  const selectedTotal = useMemo(() => paymentRows
    .filter((row) => selectedIds.includes(String(row._id)))
    .reduce((sum, row) => sum + row.holdAmount, 0), [paymentRows, selectedIds]);

  const toggle = (id) => setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const stage = payment?.workflowStatus;
  const voucherNo = payment?.journalEntryId?.entryNumber || 'the voucher';
  const stageNote = stage === 'fully_approved'
    ? `${voucherNo} is already signed by GM Finance. It will be reversed on its own date and a corrected voucher (without these salaries in the bank payment) goes to GM Finance to sign again. Any bank letter printed for this payment is cancelled; print it again after signing.`
    : stage === 'pending_authority'
      ? `${voucherNo} is waiting for signatures. It is rebuilt with the new amount and the signatures start again.`
      : 'The draft voucher is rebuilt with the new amount.';

  const handleSave = async () => {
    if (!selectedIds.length) { setError('Select at least one employee.'); return; }
    if (!reason.trim()) { setError('Enter the reason for the hold.'); return; }
    if (!decidedBy.trim()) { setError('Enter who decided the hold.'); return; }
    if (selectedIds.length >= paymentRows.length) {
      setError('At least one employee must stay in the payment. To stop everyone, return or delete the payment instead.');
      return;
    }
    if (!window.confirm(`Hold the salaries of ${selectedIds.length} employee(s) (${fmt(selectedTotal)}) in ${scopeLabel}?`)) return;
    try {
      setSaving(true);
      setError('');
      const res = await api.post(`/finance/payroll-period-payments/${payment._id}/hold-salaries`, {
        payrollIds: selectedIds,
        reason: reason.trim(),
        decidedBy: decidedBy.trim()
      });
      onDone?.(res.data?.message || 'Salaries put on hold');
    } catch (err) {
      setError(err.response?.data?.message || 'Could not hold the salaries');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>Hold Salaries — {scopeLabel}</DialogTitle>
      <DialogContent dividers>
        <Alert severity="warning" sx={{ mb: 2 }}>
          Only this payment changes. {stageNote} The held salaries stay owed (Salaries Payable) until they are released;
          no loan or advance is deducted from them.
          {paymentRows.some((row) => row.isBalanceRow) ? ' Rows marked "Advance balance" already got 95% with the advance salary: holding them stops only the remaining fuel + 5%.' : ''}
        </Alert>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2 }}>
          <TextField
            label="Decided by"
            size="small"
            value={decidedBy}
            onChange={(e) => setDecidedBy(e.target.value)}
            sx={{ minWidth: 200 }}
            required
          />
          <TextField
            label="Reason"
            size="small"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            fullWidth
            required
          />
        </Stack>
        <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 1 }}>
          <TextField
            size="small"
            placeholder="Search by ID, name or CNIC"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            sx={{ minWidth: 260 }}
          />
          <Typography variant="body2" color="text.secondary">
            {selectedIds.length} selected · {fmt(selectedTotal)} held · payment becomes {fmt((Number(payment?.amount) || 0) - selectedTotal)}
          </Typography>
        </Stack>
        <TableContainer sx={{ maxHeight: 360, border: 1, borderColor: 'divider', borderRadius: 1 }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell padding="checkbox" />
                <TableCell>Employee ID</TableCell>
                <TableCell>Name</TableCell>
                <TableCell>Project</TableCell>
                <TableCell align="right">Amount held</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {visibleRows.length === 0 ? (
                <TableRow><TableCell colSpan={5} align="center">No employees found in this payment.</TableCell></TableRow>
              ) : visibleRows.map((row) => {
                const id = String(row._id);
                return (
                  <TableRow key={id} hover onClick={() => toggle(id)} sx={{ cursor: 'pointer' }}>
                    <TableCell padding="checkbox">
                      <Checkbox size="small" checked={selectedIds.includes(id)} />
                    </TableCell>
                    <TableCell>{row.employee?.employeeId || '—'}</TableCell>
                    <TableCell>
                      {row.employee?.name || '—'}
                      {row.isBalanceRow ? (
                        <Typography component="span" variant="caption" sx={{ ml: 1, color: 'warning.main', fontWeight: 600 }}>
                          Advance balance (fuel + 5%)
                        </Typography>
                      ) : null}
                    </TableCell>
                    <TableCell>{row.employee?.project || '—'}</TableCell>
                    <TableCell align="right">{fmt(row.holdAmount)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
        {error ? <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert> : null}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" color="warning" onClick={handleSave} disabled={saving || !selectedIds.length}>
          {saving ? 'Holding…' : `Hold ${selectedIds.length || ''} Salary(ies)`}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

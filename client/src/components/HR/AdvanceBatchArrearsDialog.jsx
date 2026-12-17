import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography
} from '@mui/material';
import api from '../../services/authService';

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-PK');
const period = (a) => (a.month && a.year ? `${MONTH_SHORT[a.month - 1]} ${a.year}` : 'no month');
const tickKey = (payrollId, type) => `${payrollId}:${type}`;
const LABELS = {
  salaryAdjustment: 'Salary adjustment',
  bonusPayment: 'Bonus payment',
  overtimePayment: 'Overtime payment',
  allowanceAdjustment: 'Allowance adjustment',
  deductionReversal: 'Deduction reversal',
  other: 'Other'
};

/**
 * Apply pending arrears to the employees of an advance batch still in Draft. The arrears are paid 100% with
 * the advance (tax worked out again) and marked Paid; removing the employee from the batch puts them back.
 * batch: { _id, batchNumber, month, year }
 */
const AdvanceBatchArrearsDialog = ({ open, batch, onClose, onDone }) => {
  const [rows, setRows] = useState([]);
  const [editable, setEditable] = useState(true);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [ticks, setTicks] = useState({});

  useEffect(() => {
    if (!open || !batch?._id) return undefined;
    let cancelled = false;
    setRows([]);
    setResult(null);
    setError('');
    setLoading(true);
    api.get(`/payroll/advance-batches/${batch._id}/arrears`)
      .then((res) => {
        if (cancelled) return;
        const data = res.data?.data || {};
        setEditable(Boolean(data.editable));
        setRows(data.employees || []);
        // Arrears dated the batch month or earlier ticked by default
        const t = {};
        (data.employees || []).forEach((r) => r.pending.forEach((a) => {
          t[tickKey(r.payrollId, a.arrearsType)] = ((a.year || 0) * 12 + (a.month || 0)) <= Number(batch.year) * 12 + Number(batch.month);
        }));
        setTicks(t);
      })
      .catch((err) => { if (!cancelled) setError(err.response?.data?.message || 'Could not load arrears'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [open, batch]);

  const picked = useMemo(() => rows
    .map((r) => ({ payrollId: r.payrollId, arrearsTypes: r.pending.filter((a) => ticks[tickKey(r.payrollId, a.arrearsType)]).map((a) => a.arrearsType) }))
    .filter((it) => it.arrearsTypes.length), [rows, ticks]);
  const pickedTotal = rows.reduce((t, r) => t + r.pending
    .filter((a) => ticks[tickKey(r.payrollId, a.arrearsType)])
    .reduce((s, a) => s + a.amount, 0), 0);
  const pendingCount = rows.reduce((t, r) => t + r.pending.length, 0);

  const handleApply = async () => {
    if (!picked.length) return;
    if (!window.confirm(`Apply arrears of Rs ${fmt(pickedTotal)} to ${picked.length} employee(s) in ${batch.batchNumber}?\n\nThey are paid in full with the advance (tax worked out again) and marked Paid.`)) return;
    setSaving(true);
    setError('');
    try {
      const res = await api.post(`/payroll/advance-batches/${batch._id}/apply-arrears`, { items: picked });
      setResult({ message: res.data?.message, ...(res.data?.data || {}) });
      onDone?.();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to apply arrears');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>Apply arrears — {batch?.batchNumber}</DialogTitle>
      <DialogContent dividers>
        {loading ? <Box sx={{ py: 3, textAlign: 'center' }}><CircularProgress size={24} /></Box> : result ? (
          <Box>
            <Alert severity={(result.applied || []).length ? 'success' : 'warning'} sx={{ mb: 2 }}>{result.message}</Alert>
            {(result.applied || []).length > 0 && (
              <TableContainer sx={{ maxHeight: 360, border: 1, borderColor: 'divider', borderRadius: 1, mb: 2 }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell>Employee</TableCell>
                      <TableCell align="right">Arrears</TableCell>
                      <TableCell align="right">Tax change</TableCell>
                      <TableCell align="right">Net before</TableCell>
                      <TableCell align="right">Net now</TableCell>
                      <TableCell align="right">Advance now</TableCell>
                      <TableCell align="right">Held</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {result.applied.map((a) => (
                      <TableRow key={a.payrollId}>
                        <TableCell>{a.employeeId} {a.name}</TableCell>
                        <TableCell align="right">{fmt(a.arrears)}</TableCell>
                        <TableCell align="right">{a.taxChange ? fmt(a.taxChange) : '—'}</TableCell>
                        <TableCell align="right">{fmt(a.netBefore)}</TableCell>
                        <TableCell align="right">{fmt(a.netAfter)}</TableCell>
                        <TableCell align="right"><strong>{fmt(a.advanceAmount)}</strong></TableCell>
                        <TableCell align="right">{fmt(a.heldAmount)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
            {(result.skipped || []).map((s, i) => (
              <Typography key={i} variant="body2" color="warning.main">{s.employeeId} {s.name}: {s.reason}</Typography>
            ))}
          </Box>
        ) : (
          <Box>
            <Alert severity="info" sx={{ mb: 2 }}>
              Pending arrears of this batch's employees. Ticked ones are added to their {batch?.batchNumber} payroll,
              paid <strong>100% with the advance</strong> (tax is worked out again) and marked Paid. Unticked ones stay
              pending. Removing an employee from the batch puts their arrears back to pending.
            </Alert>
            {!editable && (
              <Alert severity="warning" sx={{ mb: 2 }}>This batch has an approval already, so arrears can no longer be applied to it.</Alert>
            )}
            {!rows.length ? (
              <Typography variant="body2" color="text.secondary">No employee in this batch has pending arrears.</Typography>
            ) : (
              <TableContainer sx={{ maxHeight: 420, border: 1, borderColor: 'divider', borderRadius: 1 }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell>Employee</TableCell>
                      <TableCell>Pending arrears</TableCell>
                      <TableCell>Already in this advance</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {rows.map((r) => (
                      <TableRow key={r.payrollId}>
                        <TableCell>{r.employee?.employeeId} {r.employee?.name}</TableCell>
                        <TableCell>
                          {r.pending.length ? r.pending.map((a) => (
                            <Box key={a.arrearsType} sx={{ display: 'flex', alignItems: 'center' }}>
                              <Checkbox
                                size="small" sx={{ p: 0.25 }}
                                disabled={!editable}
                                checked={Boolean(ticks[tickKey(r.payrollId, a.arrearsType)])}
                                onChange={() => setTicks((p) => ({ ...p, [tickKey(r.payrollId, a.arrearsType)]: !p[tickKey(r.payrollId, a.arrearsType)] }))}
                              />
                              <Typography variant="body2" title={a.description || ''}>
                                {a.label} · {period(a)} · Rs {fmt(a.amount)}
                              </Typography>
                            </Box>
                          )) : '—'}
                        </TableCell>
                        <TableCell>
                          {r.applied.length ? r.applied.map((a) => (
                            <Typography key={`${a.arrearsType}-${a.month}-${a.year}`} variant="body2" color="text.secondary">
                              {LABELS[a.arrearsType] || a.arrearsType} · {period(a)} · Rs {fmt(a.amount)}
                            </Typography>
                          )) : r.arrears ? `Rs ${fmt(r.arrears)}` : '—'}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
            {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
          </Box>
        )}
      </DialogContent>
      <DialogActions>
        {result ? (
          <Button variant="contained" onClick={onClose}>Close</Button>
        ) : (
          <>
            <Button onClick={onClose} disabled={saving}>Cancel</Button>
            <Button
              variant="contained"
              onClick={handleApply}
              disabled={saving || !editable || !picked.length || !pendingCount}
              startIcon={saving ? <CircularProgress size={18} /> : null}
            >
              Apply arrears{picked.length ? ` (Rs ${fmt(pickedTotal)})` : ''}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
};

export default AdvanceBatchArrearsDialog;

import React, { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Grid, MenuItem, TextField, Typography
} from '@mui/material';
import { Pause as PauseIcon } from '@mui/icons-material';
import { loanService } from '../../services/loanService';
import { formatPKR } from '../../utils/currency';

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MAX_MONTHS = 36;

/** Loans whose installment payroll deducts */
export const PAUSABLE_LOAN_STATUSES = ['Approved', 'Active', 'Disbursed'];

const keyOf = (p) => p.year * 12 + p.month - 1;
const fromKey = (key) => ({ month: (key % 12) + 1, year: Math.floor(key / 12) });
const longLabel = (p) => `${MONTH_NAMES[p.month - 1]} ${p.year}`;
const shortLabel = (p) => `${MONTH_NAMES[p.month - 1].slice(0, 3)} ${p.year}`;
const thisMonthKey = () => {
  const now = new Date();
  return now.getFullYear() * 12 + now.getMonth();
};

/** "Paused until Mar 2027" / "Pause from Jan 2027", or '' when no pause is running or coming */
export const loanPauseLabel = (loan) => {
  if (!PAUSABLE_LOAN_STATUSES.includes(loan?.status)) return '';
  const keys = new Set((loan.pausedMonths || []).map(keyOf));
  const now = thisMonthKey();
  if (keys.has(now)) {
    let last = now;
    while (keys.has(last + 1)) last += 1;
    return `Paused until ${shortLabel(fromKey(last))}`;
  }
  const coming = [...keys].filter((k) => k > now).sort((a, b) => a - b)[0];
  return coming === undefined ? '' : `Pause from ${shortLabel(fromKey(coming))}`;
};

/** Pause a loan's salary deduction for chosen months, and resume months already paused */
const PauseLoanDialog = ({ loan, onClose, onDone }) => {
  const [form, setForm] = useState({ month: 1, year: 2026, count: '1', reason: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const loanId = loan?._id;

  useEffect(() => {
    setForm({ ...fromKey(thisMonthKey()), count: '1', reason: '' });
    setError('');
  }, [loanId]);

  if (!loan) return null;

  const count = Number(form.count);
  const validCount = Number.isInteger(count) && count >= 1 && count <= MAX_MONTHS;
  const validYear = Number.isInteger(form.year) && form.year >= 2020 && form.year <= 2100;
  const valid = validCount && validYear;
  const paused = [...(loan.pausedMonths || [])].sort((a, b) => keyOf(a) - keyOf(b));
  const pausedKeys = new Set(paused.map(keyOf));
  const chosen = valid ? Array.from({ length: count }, (_, i) => fromKey(keyOf(form) + i)) : [];
  let restart = valid ? keyOf(form) + count : 0;
  while (pausedKeys.has(restart)) restart += 1;
  const upcoming = paused.filter((p) => keyOf(p) >= thisMonthKey());

  const run = async (action) => {
    try {
      setSaving(true);
      setError('');
      const result = await action();
      onDone(result.message);
    } catch (err) {
      setError(err?.message || (typeof err === 'string' ? err : 'The loan could not be changed'));
    } finally {
      setSaving(false);
    }
  };
  const pause = () => run(() => loanService.pauseMonths(loanId, {
    startMonth: form.month, startYear: form.year, monthCount: count, reason: form.reason
  }));
  const resume = (months) => run(() => loanService.resumeMonths(loanId, months));

  return (
    <Dialog open onClose={saving ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>
        <PauseIcon sx={{ mr: 1, verticalAlign: 'middle', color: 'warning.main' }} />
        Pause Loan
      </DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {[loan.employee?.firstName, loan.employee?.lastName].filter(Boolean).join(' ')}
          {loan.employee?.employeeId ? ` (${loan.employee.employeeId})` : ''}
          {' · '}{loan.loanType} loan{' · '}Installment <strong>{formatPKR(loan.monthlyInstallment)}</strong>
          {' · '}Outstanding <strong>{formatPKR(loan.outstandingBalance)}</strong>
        </Typography>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}

        <Grid container spacing={2}>
          <Grid item xs={12} sm={5}>
            <TextField
              select fullWidth label="Stop from month" value={form.month}
              onChange={(e) => setForm((f) => ({ ...f, month: Number(e.target.value) }))}
            >
              {MONTH_NAMES.map((name, i) => <MenuItem key={name} value={i + 1}>{name}</MenuItem>)}
            </TextField>
          </Grid>
          <Grid item xs={6} sm={3}>
            <TextField
              fullWidth type="number" label="Year" value={form.year || ''} error={!validYear}
              onChange={(e) => setForm((f) => ({ ...f, year: Number(e.target.value) }))}
            />
          </Grid>
          <Grid item xs={6} sm={4}>
            <TextField
              fullWidth type="number" label="For how many months" value={form.count} error={!validCount}
              helperText={validCount ? '' : `1 to ${MAX_MONTHS}`}
              onChange={(e) => setForm((f) => ({ ...f, count: e.target.value }))}
              inputProps={{ min: 1, max: MAX_MONTHS }}
            />
          </Grid>
          <Grid item xs={12}>
            <TextField
              fullWidth multiline minRows={2} label="Reason (optional)" value={form.reason}
              inputProps={{ maxLength: 300 }}
              onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))}
            />
          </Grid>
        </Grid>

        {valid && (
          <Alert severity="info" sx={{ mt: 2 }}>
            No loan deduction in payroll for <strong>{longLabel(chosen[0])}</strong>
            {count > 1 && <> to <strong>{longLabel(chosen[count - 1])}</strong></>}.
            {' '}Deduction starts again in <strong>{longLabel(fromKey(restart))}</strong>.
            {' '}The amount owed stays the same; the remaining installments move forward.
          </Alert>
        )}

        {upcoming.length > 0 && (
          <>
            <Divider sx={{ my: 2 }} />
            <Box display="flex" justifyContent="space-between" alignItems="center" mb={1}>
              <Typography variant="subtitle2">Already paused (press × to resume a month)</Typography>
              <Button size="small" color="success" disabled={saving} onClick={() => resume(upcoming)}>Resume all</Button>
            </Box>
            <Box display="flex" flexWrap="wrap" gap={0.5}>
              {upcoming.map((p) => (
                <Chip
                  key={keyOf(p)} size="small" color="warning" label={shortLabel(p)}
                  disabled={saving} onDelete={() => resume([p])}
                />
              ))}
            </Box>
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" color="warning" onClick={pause} disabled={saving || !valid}>
          {saving ? 'Saving…' : 'Pause Loan'}
        </Button>
      </DialogActions>
    </Dialog>
  );
};

export default PauseLoanDialog;

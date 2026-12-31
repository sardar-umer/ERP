import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Grid, MenuItem, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, TextField, Typography
} from '@mui/material';
import api from '../../services/authService';
import { useAuth } from '../../contexts/AuthContext';
import { fetchPayrollAuthorityCandidates, userOptionLabel } from '../../services/payrollApprovalAuthorityService';
import { pakistanDay } from '../../utils/dateUtils';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const idOf = (u) => String(u?._id || u?.id || '');
const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-PK');
const day = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Karachi' }) : '—');

/**
 * Payroll for employees left out of a month's run, e.g. "Approval not given" was switched off afterwards.
 * They get a batch of their own (LEFT-2026-12-01) with its own GM HR approval and Finance payment, like an advance;
 * the month's general payroll is not touched. Calculated by the same POST /payroll as Bulk Create: same tax, full salary.
 * addToBatch: add employees to that batch while it is in Draft.
 */
export default function LeftEmployeesPayrollDialog({ open, addToBatch = null, onClose, onDone }) {
  const { user } = useAuth();
  const myId = idOf(user);
  const [thisYear, thisMonth] = pakistanDay().split('-').map(Number);
  const [month, setMonth] = useState(thisMonth);
  const [year, setYear] = useState(thisYear);
  const [data, setData] = useState(null);
  const [chosen, setChosen] = useState(new Set());
  const [gmHr, setGmHr] = useState(null);
  const [gmHrOptions, setGmHrOptions] = useState([]);
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const period = `${MONTHS[month - 1]} ${year}`;

  useEffect(() => {
    if (!open || !addToBatch) return;
    setMonth(addToBatch.month);
    setYear(addToBatch.year);
  }, [open, addToBatch]);

  useEffect(() => {
    if (open && !addToBatch) fetchPayrollAuthorityCandidates('').then(setGmHrOptions).catch(() => {});
  }, [open, addToBatch]);

  useEffect(() => {
    if (!open) return undefined;
    let current = true;
    setData(null);
    setChosen(new Set());
    setSearch('');
    setError('');
    setResult(null);
    if (!(year >= 2020 && year <= 2100)) return undefined;
    api.get(`/payroll/left-employees/${month}/${year}`).then((res) => {
      if (!current) return;
      setData(res.data.data);
      // The month's own GM HR to start with
      const monthGmHr = res.data.data.gmHr;
      setGmHr(monthGmHr && idOf(monthGmHr) !== myId ? monthGmHr : null);
      setChosen(new Set(res.data.data.employees.filter((e) => e.approvalGivenOn).map((e) => e._id)));
    }).catch((err) => { if (current) setError(err.response?.data?.message || 'Could not load the employees'); });
    return () => { current = false; };
  }, [open, month, year, myId]);

  const employees = useMemo(() => data?.employees || [], [data]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? employees.filter((e) => `${e.employeeId} ${e.name} ${e.company} ${e.department}`.toLowerCase().includes(q)) : employees;
  }, [employees, search]);
  const allShown = shown.length > 0 && shown.every((e) => chosen.has(e._id));
  const toggle = (ids, on) => setChosen((old) => {
    const next = new Set(old);
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
    return next;
  });

  const create = async () => {
    setSaving(true);
    setError('');
    try {
      const res = await api.post('/payroll', {
        month,
        year,
        leftEmployees: true,
        employeeIds: [...chosen],
        ...(addToBatch ? { advanceBatchId: addToBatch._id } : { gmHrUserId: idOf(gmHr) })
      }, { timeout: 600000 });
      setResult(res.data.data);
      onDone?.();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not create the payrolls');
    } finally {
      setSaving(false);
    }
  };

  const problems = result ? [...(result.skippedEmployees || []), ...(result.errors || [])] : [];
  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>{addToBatch ? `Add employees to ${addToBatch.batchNumber}` : 'Payroll for left employees'}</DialogTitle>
      <DialogContent>
        {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}
        {result ? (
          <>
            <Alert severity={result.payrolls.length ? 'success' : 'warning'} sx={{ mb: 2 }}>
              {result.payrolls.length
                ? `${result.payrolls.length} payroll(s) created in ${result.advanceBatch?.batchNumber} for ${period}. It has its own row on this page: approve it there, then GM HR approves it and it goes to Finance.`
                : `No payroll was created for ${period}.`}
            </Alert>
            {result.payrolls.length ? (
              <TableContainer>
                <Table size="small">
                  <TableHead><TableRow>{['ID', 'Name', 'Gross', 'Tax', 'Deductions', 'Net'].map((h, i) => <TableCell key={h} align={i > 1 ? 'right' : 'left'}>{h}</TableCell>)}</TableRow></TableHead>
                  <TableBody>
                    {result.payrolls.map((p) => (
                      <TableRow key={p._id}>
                        <TableCell>{p.employee?.employeeId}</TableCell><TableCell>{p.employee?.firstName} {p.employee?.lastName}</TableCell>
                        <TableCell align="right">{fmt(p.grossSalary)}</TableCell><TableCell align="right">{fmt(p.incomeTax)}</TableCell>
                        <TableCell align="right">{fmt(p.totalDeductions)}</TableCell><TableCell align="right">{fmt(p.netSalary)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            ) : null}
            {problems.length ? (
              <Alert severity="warning" sx={{ mt: 2 }}>
                Not created:{problems.map((s) => <div key={`${s.employeeId}-${s.name}`}>{s.employeeId} {s.name}: {s.reason || s.error}</div>)}
              </Alert>
            ) : null}
          </>
        ) : (
          <>
            <Grid container spacing={2} sx={{ pt: 1, mb: 2 }}>
              <Grid item xs={6} sm={3}>
                <TextField select fullWidth size="small" label="Month" value={month} onChange={(e) => setMonth(Number(e.target.value))} disabled={saving || Boolean(addToBatch)}>
                  {MONTHS.map((m, i) => <MenuItem key={m} value={i + 1}>{m}</MenuItem>)}
                </TextField>
              </Grid>
              <Grid item xs={6} sm={3}><TextField fullWidth size="small" type="number" label="Year" value={year || ''} onChange={(e) => setYear(Number(e.target.value))} disabled={saving || Boolean(addToBatch)} /></Grid>
              {addToBatch ? null : (
                <Grid item xs={12} sm={6}>
                  <Autocomplete
                    options={gmHrOptions.filter((u) => idOf(u) !== myId)}
                    value={gmHr}
                    onChange={(_e, v) => setGmHr(v)}
                    onInputChange={(_e, text, why) => { if (why === 'input') fetchPayrollAuthorityCandidates(text).then(setGmHrOptions).catch(() => {}); }}
                    filterOptions={(opts) => opts}
                    getOptionLabel={(u) => userOptionLabel(u) || ''}
                    isOptionEqualToValue={(a, b) => idOf(a) === idOf(b)}
                    disabled={saving}
                    renderInput={(params) => <TextField {...params} size="small" required label="GM HR (approves this batch)" />}
                  />
                </Grid>
              )}
              <Grid item xs={12} sm={addToBatch ? 6 : 12}><TextField fullWidth size="small" label="Search ID, name, company or department" value={search} onChange={(e) => setSearch(e.target.value)} /></Grid>
            </Grid>
            {!data && !error ? <Box sx={{ textAlign: 'center', py: 4 }}><CircularProgress size={28} /></Box> : null}
            {data && !data.payrollCount ? <Alert severity="info" sx={{ mb: 2 }}>{period} has no payroll yet. Use Bulk Create Payroll for the whole month.</Alert> : null}
            {data?.payrollCount ? (
              <>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                  Active employees without a {period} payroll. The ones whose approval was given later are ticked. Tax, attendance, loans and other deductions are calculated as in Bulk Create Payroll, and they get their full salary. The general payroll of {period} does not change.
                </Typography>
                <TableContainer sx={{ maxHeight: 420 }}>
                  <Table size="small" stickyHeader>
                    <TableHead>
                      <TableRow>
                        <TableCell padding="checkbox"><Checkbox size="small" checked={allShown} disabled={!shown.length || saving} onChange={(e) => toggle(shown.map((x) => x._id), e.target.checked)} inputProps={{ 'aria-label': 'Choose all' }} /></TableCell>
                        <TableCell>ID</TableCell><TableCell>Name</TableCell><TableCell>Company / Department</TableCell><TableCell>Joined</TableCell><TableCell align="right">Gross</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {shown.map((e) => (
                        <TableRow key={e._id} hover>
                          <TableCell padding="checkbox"><Checkbox size="small" checked={chosen.has(e._id)} disabled={saving} onChange={(x) => toggle([e._id], x.target.checked)} inputProps={{ 'aria-label': `Choose ${e.employeeId}` }} /></TableCell>
                          <TableCell>{e.employeeId}</TableCell>
                          <TableCell>{e.name}{e.approvalGivenOn ? <Chip size="small" color="success" variant="outlined" label={`Approval given ${day(e.approvalGivenOn)}`} sx={{ ml: 1 }} /> : null}</TableCell>
                          <TableCell>{[e.company, e.department].filter(Boolean).join(' / ') || '—'}</TableCell>
                          <TableCell sx={{ whiteSpace: 'nowrap' }}>{day(e.joinedOn)}</TableCell>
                          <TableCell align="right">{fmt(e.gross)}</TableCell>
                        </TableRow>
                      ))}
                      {!shown.length ? <TableRow><TableCell colSpan={6} align="center" sx={{ py: 4, color: 'text.secondary' }}>{employees.length ? 'Nobody found' : 'Every active employee has a payroll for this month'}</TableCell></TableRow> : null}
                    </TableBody>
                  </Table>
                </TableContainer>
              </>
            ) : null}
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>{result ? 'Close' : 'Cancel'}</Button>
        {result ? null : (
          <Button variant="contained" onClick={create} disabled={saving || !chosen.size || !data?.payrollCount || (!addToBatch && !gmHr)}>
            {saving ? <CircularProgress size={20} /> : `Create ${chosen.size || ''} payroll${chosen.size === 1 ? '' : 's'}`}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

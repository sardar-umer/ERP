import React, { useMemo, useState, useEffect } from 'react';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  Grid,
  InputLabel,
  MenuItem,
  Select,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography
} from '@mui/material';
import api from '../../services/authService';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

const nameOf = (v) => (v && typeof v === 'object' ? v.name || '' : v || '');
const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-PK');
const isEligible = (e) =>
  ['Active', 'Reinstated'].includes(e.employmentStatus) && Number(e.salary?.gross) > 0;

/**
 * Advance salary: make a month's payroll early for the selected employees only (special occasions).
 * Full month, no absence deduction; the month's normal payroll run skips them later.
 * Paid in two parts: 95% of (net − fuel) now, fuel + 5% held for the regular monthly payroll payment.
 * Optional one-time special allowance (tax free, this month only, e.g. Christmas): same amount for all
 * selected by default, changeable per employee; paid 100% with the advance.
 */
const AdvanceSalaryDialog = ({ open, onClose, employees = [], onDone }) => {
  const now = new Date();
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [reason, setReason] = useState('');
  const [search, setSearch] = useState('');
  const [department, setDepartment] = useState('');
  const [project, setProject] = useState('');
  const [religion, setReligion] = useState('');
  // One-time special allowance: default amount for everyone selected + per-employee changes
  const [specialAmount, setSpecialAmount] = useState('');
  const [specialReason, setSpecialReason] = useState('');
  const [specialByEmployee, setSpecialByEmployee] = useState({});
  const [selected, setSelected] = useState(() => new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [loadedEmployees, setLoadedEmployees] = useState(null);
  const [loadingEmployees, setLoadingEmployees] = useState(false);

  // Load a fresh employee list each time the dialog opens (the shared list may not be loaded on this page)
  useEffect(() => {
    if (!open) return undefined;
    setSelected(new Set());
    setSearch('');
    setReason('');
    setReligion('');
    setSpecialAmount('');
    setSpecialReason('');
    setSpecialByEmployee({});
    setError('');
    setResult(null);
    let cancelled = false;
    setLoadingEmployees(true);
    api.get('/hr/employees', { params: { getAll: true } })
      .then((res) => { if (!cancelled) setLoadedEmployees(res.data?.data || []); })
      .catch(() => { if (!cancelled) setError('Could not load employees'); })
      .finally(() => { if (!cancelled) setLoadingEmployees(false); });
    return () => { cancelled = true; };
  }, [open]);

  const sourceEmployees = loadedEmployees || employees;
  const eligible = useMemo(
    () => sourceEmployees.filter(isEligible).sort((a, b) => (parseInt(a.employeeId, 10) || 0) - (parseInt(b.employeeId, 10) || 0)),
    [sourceEmployees]
  );
  const departments = useMemo(
    () => [...new Set(eligible.map((e) => nameOf(e.placementDepartment)).filter(Boolean))].sort(),
    [eligible]
  );
  const projects = useMemo(
    () => [...new Set(eligible.map((e) => nameOf(e.placementProject)).filter(Boolean))].sort(),
    [eligible]
  );

  const religions = useMemo(
    () => [...new Set(eligible.map((e) => e.religion).filter(Boolean))].sort(),
    [eligible]
  );

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return eligible.filter((e) => {
      if (religion && e.religion !== religion) return false;
      if (department && nameOf(e.placementDepartment) !== department) return false;
      if (project && nameOf(e.placementProject) !== project) return false;
      if (!q) return true;
      return `${e.firstName || ''} ${e.lastName || ''} ${e.employeeId || ''}`.toLowerCase().includes(q);
    });
  }, [eligible, search, department, project, religion]);

  const allVisibleSelected = visible.length > 0 && visible.every((e) => selected.has(e._id));
  const toggle = (id) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const toggleAllVisible = () => setSelected((prev) => {
    const next = new Set(prev);
    if (allVisibleSelected) visible.forEach((e) => next.delete(e._id));
    else visible.forEach((e) => next.add(e._id));
    return next;
  });

  const period = `${MONTHS[month - 1]} ${year}`;

  const toAmount = (v) => Math.max(0, Math.round(Number(v) || 0));
  const defaultSpecial = toAmount(specialAmount);
  const specialFor = (id) => (specialByEmployee[id] !== undefined ? toAmount(specialByEmployee[id]) : defaultSpecial);
  const hasSpecialChanges = Object.keys(specialByEmployee).some((id) => selected.has(id));
  const specialInUse = defaultSpecial > 0 || hasSpecialChanges;
  const specialTotal = specialInUse ? [...selected].reduce((t, id) => t + specialFor(id), 0) : 0;
  const specialCount = specialInUse ? [...selected].filter((id) => specialFor(id) > 0).length : 0;
  const setSpecialFor = (id, value) => setSpecialByEmployee((prev) => ({ ...prev, [id]: value }));

  const handleCreate = async () => {
    if (selected.size === 0) return;
    const specialLine = specialCount > 0
      ? `\n\nOne-time special allowance (tax free): Rs ${fmt(specialTotal)} for ${specialCount} employee(s), paid in full with the advance.`
      : '';
    if (!window.confirm(`Make advance salary for ${selected.size} employee(s) for ${period}?\n\n95% of their ${period} net salary (after removing fuel allowance) will be paid early.\nFuel allowance + 5% stays held and is paid with the regular ${period} payroll.${specialLine}`)) return;
    setSaving(true);
    setError('');
    try {
      const res = await api.post('/payroll', {
        month,
        year,
        advance: true,
        employeeIds: [...selected],
        advanceReason: reason.trim(),
        ...(specialInUse ? {
          oneTimeAllowances: [...selected].map((id) => ({ employeeId: id, amount: specialFor(id) })),
          oneTimeAllowanceReason: (specialReason.trim() || reason.trim())
        } : {})
      }, { timeout: 600000 });
      const data = res.data?.data || {};
      setResult({
        message: res.data?.message,
        created: data.summary?.payrollsCreated || 0,
        payrolls: data.payrolls || [],
        skipped: data.skippedEmployees || [],
        errors: data.errors || []
      });
      if (onDone) onDone();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to make advance salary');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="md" fullWidth>
      <DialogTitle>Advance Salary</DialogTitle>
      <DialogContent dividers>
        {result ? (
          <Box>
            <Alert severity={result.created > 0 ? 'success' : 'warning'} sx={{ mb: 2 }}>
              {result.message || `Advance salary made for ${result.created} employee(s)`}
            </Alert>
            {result.created > 0 && (
              <Typography variant="body2" sx={{ mb: 2 }}>
                The payrolls are in Draft with an <strong>Advance</strong> tag. Approve them as usual.
              </Typography>
            )}
            {result.payrolls.length > 0 && (
              <TableContainer sx={{ maxHeight: 320, mb: 2, border: 1, borderColor: 'divider', borderRadius: 1 }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell>Employee</TableCell>
                      <TableCell align="right">Net salary</TableCell>
                      <TableCell align="right">Special (tax free)</TableCell>
                      <TableCell align="right">Fuel held</TableCell>
                      <TableCell align="right">Advance (95%)</TableCell>
                      <TableCell align="right">Held for monthly payroll</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {result.payrolls.map((p) => {
                      const sp = p.advanceSplit || {};
                      const emp = p.employee || {};
                      return (
                        <TableRow key={p._id}>
                          <TableCell>{emp.employeeId} {`${emp.firstName || ''} ${emp.lastName || ''}`.trim()}</TableCell>
                          <TableCell align="right">{fmt(sp.netSalary ?? p.netSalary)}</TableCell>
                          <TableCell align="right">{fmt(p.oneTimeAllowance?.amount)}</TableCell>
                          <TableCell align="right">{fmt(sp.fuelHeld)}</TableCell>
                          <TableCell align="right"><strong>{fmt(sp.advanceAmount)}</strong></TableCell>
                          <TableCell align="right">{fmt(sp.heldAmount)}</TableCell>
                        </TableRow>
                      );
                    })}
                    <TableRow>
                      <TableCell><strong>Total</strong></TableCell>
                      <TableCell align="right"><strong>{fmt(result.payrolls.reduce((t, p) => t + (p.advanceSplit?.netSalary ?? p.netSalary ?? 0), 0))}</strong></TableCell>
                      <TableCell align="right"><strong>{fmt(result.payrolls.reduce((t, p) => t + (p.oneTimeAllowance?.amount || 0), 0))}</strong></TableCell>
                      <TableCell align="right"><strong>{fmt(result.payrolls.reduce((t, p) => t + (p.advanceSplit?.fuelHeld || 0), 0))}</strong></TableCell>
                      <TableCell align="right"><strong>{fmt(result.payrolls.reduce((t, p) => t + (p.advanceSplit?.advanceAmount || 0), 0))}</strong></TableCell>
                      <TableCell align="right"><strong>{fmt(result.payrolls.reduce((t, p) => t + (p.advanceSplit?.heldAmount || 0), 0))}</strong></TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </TableContainer>
            )}
            {result.skipped.length + result.errors.length > 0 && (
              <TableContainer sx={{ maxHeight: 320 }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell>Employee</TableCell>
                      <TableCell>Not made because</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {[...result.skipped, ...result.errors.map((e) => ({ ...e, reason: e.error }))].map((row, i) => (
                      <TableRow key={`${row.employeeId}-${i}`}>
                        <TableCell>{row.employeeId} {row.name}</TableCell>
                        <TableCell>{row.reason}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Box>
        ) : (
          <Grid container spacing={2}>
            <Grid item xs={12}>
              <Alert severity="info">
                Makes the <strong>{period}</strong> payroll now for the employees you select: full month salary
                (tax, EOBI, loan installment deducted as usual), no absence deduction. The {period} payroll run for
                everyone will skip them.
                <br />
                <strong>Paid in two parts:</strong> 95% of (net salary − fuel allowance) is paid now as advance.
                Fuel allowance + 5% stays held and is paid with the regular {period} payroll.
                <br />
                <strong>One-time special allowance</strong> (optional, e.g. Christmas): tax free, {period} only, paid
                100% with the advance.
              </Alert>
            </Grid>
            <Grid item xs={6} sm={3}>
              <FormControl fullWidth size="small">
                <InputLabel>Month</InputLabel>
                <Select value={month} label="Month" onChange={(e) => setMonth(Number(e.target.value))}>
                  {MONTHS.map((m, i) => <MenuItem key={m} value={i + 1}>{m}</MenuItem>)}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={6} sm={3}>
              <TextField
                fullWidth size="small" type="number" label="Year" value={year}
                onChange={(e) => setYear(parseInt(e.target.value, 10) || now.getFullYear())}
                inputProps={{ min: 2020, max: 2100 }}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth size="small" label="Reason / occasion" placeholder="e.g. Eid ul Adha"
                value={reason} onChange={(e) => setReason(e.target.value)} inputProps={{ maxLength: 300 }}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth size="small" type="number" label="One-time special allowance (each, Rs)"
                placeholder="e.g. 10000" value={specialAmount}
                onChange={(e) => setSpecialAmount(e.target.value)}
                inputProps={{ min: 0, step: 500 }}
                helperText="Tax free, this month only. Same for everyone selected; change one person in the list."
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth size="small" label="Special allowance reason" placeholder={reason.trim() || 'e.g. Christmas 2026'}
                value={specialReason} onChange={(e) => setSpecialReason(e.target.value)} inputProps={{ maxLength: 300 }}
                helperText="Shown on the payroll. Blank = the reason / occasion above."
              />
            </Grid>
            <Grid item xs={12} sm={3}>
              <TextField
                fullWidth size="small" label="Search name or ID" value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </Grid>
            <Grid item xs={6} sm={3}>
              <FormControl fullWidth size="small">
                <InputLabel>Religion</InputLabel>
                <Select value={religion} label="Religion" onChange={(e) => setReligion(e.target.value)}>
                  <MenuItem value="">All</MenuItem>
                  {religions.map((r) => <MenuItem key={r} value={r}>{r}</MenuItem>)}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={6} sm={3}>
              <FormControl fullWidth size="small">
                <InputLabel>Department</InputLabel>
                <Select value={department} label="Department" onChange={(e) => setDepartment(e.target.value)}>
                  <MenuItem value="">All</MenuItem>
                  {departments.map((d) => <MenuItem key={d} value={d}>{d}</MenuItem>)}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={6} sm={3}>
              <FormControl fullWidth size="small">
                <InputLabel>Project</InputLabel>
                <Select value={project} label="Project" onChange={(e) => setProject(e.target.value)}>
                  <MenuItem value="">All</MenuItem>
                  {projects.map((p) => <MenuItem key={p} value={p}>{p}</MenuItem>)}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                <Chip size="small" color="primary" label={`${selected.size} selected`} />
                <Typography variant="caption" color="text.secondary">
                  Showing {visible.length} of {eligible.length} active employees with salary
                </Typography>
                {specialCount > 0 && (
                  <Chip size="small" color="success" variant="outlined"
                    label={`Special: Rs ${fmt(specialTotal)} for ${specialCount}`} />
                )}
                {selected.size > 0 && (
                  <Button size="small" onClick={() => setSelected(new Set())}>Clear selection</Button>
                )}
              </Box>
              <TableContainer sx={{ maxHeight: 360, border: 1, borderColor: 'divider', borderRadius: 1 }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell padding="checkbox">
                        <Checkbox
                          checked={allVisibleSelected}
                          indeterminate={!allVisibleSelected && visible.some((e) => selected.has(e._id))}
                          onChange={toggleAllVisible}
                        />
                      </TableCell>
                      <TableCell>ID</TableCell>
                      <TableCell>Name</TableCell>
                      <TableCell>Department</TableCell>
                      <TableCell>Project</TableCell>
                      <TableCell>Religion</TableCell>
                      <TableCell align="right" sx={{ width: 140 }}>Special (Rs)</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {visible.map((e) => (
                      <TableRow key={e._id} hover onClick={() => toggle(e._id)} sx={{ cursor: 'pointer' }}>
                        <TableCell padding="checkbox">
                          <Checkbox checked={selected.has(e._id)} />
                        </TableCell>
                        <TableCell>{e.employeeId}</TableCell>
                        <TableCell>{`${e.firstName || ''} ${e.lastName || ''}`.trim()}</TableCell>
                        <TableCell>{nameOf(e.placementDepartment)}</TableCell>
                        <TableCell>{nameOf(e.placementProject)}</TableCell>
                        <TableCell>{e.religion || ''}</TableCell>
                        <TableCell align="right" onClick={(ev) => ev.stopPropagation()}>
                          {selected.has(e._id) ? (
                            <TextField
                              size="small" type="number" variant="standard"
                              value={specialByEmployee[e._id] !== undefined ? specialByEmployee[e._id] : (defaultSpecial || '')}
                              placeholder="0"
                              onChange={(ev) => setSpecialFor(e._id, ev.target.value)}
                              inputProps={{ min: 0, step: 500, style: { textAlign: 'right' } }}
                              sx={{ width: 110 }}
                            />
                          ) : ''}
                        </TableCell>
                      </TableRow>
                    ))}
                    {visible.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={7} align="center">
                          {loadingEmployees ? <CircularProgress size={20} /> : 'No employees match'}
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            </Grid>
            {error && (
              <Grid item xs={12}>
                <Alert severity="error">{error}</Alert>
              </Grid>
            )}
          </Grid>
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
              onClick={handleCreate}
              disabled={saving || selected.size === 0}
              startIcon={saving ? <CircularProgress size={18} /> : null}
            >
              Make Advance Salary ({selected.size})
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
};

export default AdvanceSalaryDialog;

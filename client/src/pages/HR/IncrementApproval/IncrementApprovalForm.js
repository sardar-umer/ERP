import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert, Autocomplete, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle,
  Grid, IconButton, InputAdornment, MenuItem, Paper, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, TextField, Tooltip, Typography, CircularProgress
} from '@mui/material';
import { Add as AddIcon, Delete as DeleteIcon } from '@mui/icons-material';
import { alpha, useTheme } from '@mui/material/styles';
import toast from 'react-hot-toast';
import api from '../../../services/api';
import incrementApprovalService from '../../../services/incrementApprovalService';
import {
  formatSheetDate, formatRs, INCREMENT_STAGE_LABELS
} from '../../../utils/incrementApproval';

const firstOfNextMonth = () => {
  const d = new Date();
  const n = new Date(d.getFullYear(), d.getMonth() + 1, 1);
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-01`;
};
const toInputDate = (v) => {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const idOf = (v) => String(v?._id || v || '');
const emptyRow = () => ({
  key: Math.random().toString(36).slice(2), employee: '', proposedGross: '', remarks: '',
  lastIncrementDate: '', lastIncrementAmount: '', snap: null, loading: false
});
const todayInput = () => toInputDate(new Date());
const num = (v) => {
  const n = Number(String(v ?? '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : 0;
};

/**
 * Create / edit / resubmit an increment request.
 * HR picks employees; their columns come from the employee record. HR types only
 * the after-increment package and remarks.
 */
const IncrementApprovalForm = ({ open, onClose, record, onSaved }) => {
  const theme = useTheme();
  const isEdit = Boolean(record?._id);
  const status = record?.workflowStatus || 'Draft';
  const isResubmit = status === 'Returned' || status === 'Rejected by CEO';

  const [employees, setEmployees] = useState([]);
  const [users, setUsers] = useState([]);
  const [loadingLists, setLoadingLists] = useState(false);
  const [effectiveDate, setEffectiveDate] = useState(firstOfNextMonth());
  const [description, setDescription] = useState('');
  const [approvers, setApprovers] = useState({ assignedHod: '', assignedChairman: '', assignedSrDirector: '' });
  const [rows, setRows] = useState([emptyRow()]);
  const [resubmitComment, setResubmitComment] = useState('');
  const [obsResponses, setObsResponses] = useState({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Reset whenever the dialog opens
  useEffect(() => {
    if (!open) return;
    setError('');
    setResubmitComment('');
    setObsResponses({});
    if (record) {
      setEffectiveDate(toInputDate(record.effectiveDate) || firstOfNextMonth());
      setDescription(record.description || '');
      setApprovers({
        assignedHod: idOf(record.assignedHod),
        assignedChairman: idOf(record.assignedChairman),
        assignedSrDirector: idOf(record.assignedSrDirector)
      });
      setRows((record.employees || []).map((e) => ({
        key: String(e._id || Math.random()),
        employee: idOf(e.employee),
        proposedGross: e.proposedGross != null ? String(e.proposedGross) : '',
        lastIncrementDate: toInputDate(e.lastIncrementDate),
        lastIncrementAmount: e.lastIncrementAmount ? String(e.lastIncrementAmount) : '',
        remarks: e.remarks || '',
        snap: e,
        loading: false
      })));
    } else {
      setEffectiveDate(firstOfNextMonth());
      setDescription('');
      setApprovers({ assignedHod: '', assignedChairman: '', assignedSrDirector: '' });
      setRows([emptyRow()]);
    }
  }, [open, record]);

  // Employees + users (approver pickers), once per open
  useEffect(() => {
    if (!open) return;
    let alive = true;
    (async () => {
      setLoadingLists(true);
      try {
        const [empRes, userRes] = await Promise.all([
          api.get('/hr/employees?isActive=true&employmentStatus=Active&getAll=true'),
          api.get('/auth/users', { params: { limit: 1000, active: true, dropdown: true } })
        ]);
        if (!alive) return;
        setEmployees(empRes.data?.data || []);
        const list = userRes.data?.data?.users || (Array.isArray(userRes.data?.data) ? userRes.data.data : []);
        setUsers(list);
        if (!record) {
          // Same default approvers as New-Hiring Approval
          const lc = (s) => String(s || '').toLowerCase();
          const hod = list.find((u) => lc(u.department) === 'human resource' && lc(u.position) === 'general manager');
          const chairman = list.find((u) => lc(u.position) === 'chairman steering committee');
          const sr = list.find((u) => {
            const full = lc(`${u.firstName || ''} ${u.lastName || ''}`.trim());
            return full === 'hamza tanveer' || (full.includes('hamza') && full.includes('tanveer'));
          });
          setApprovers((prev) => ({
            assignedHod: prev.assignedHod || idOf(hod?.id || hod?._id),
            assignedChairman: prev.assignedChairman || idOf(chairman?.id || chairman?._id),
            assignedSrDirector: prev.assignedSrDirector || idOf(sr?.id || sr?._id)
          }));
        }
      } catch (e) {
        if (alive) setError('Could not load employees or approvers. Please reopen the form.');
      } finally {
        if (alive) setLoadingLists(false);
      }
    })();
    return () => { alive = false; };
  }, [open, record]);

  const employeeById = useMemo(() => new Map(employees.map((e) => [String(e._id), e])), [employees]);
  const pickedIds = new Set(rows.map((r) => r.employee).filter(Boolean));

  const updateRow = (key, patch) => setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const pickEmployee = async (key, emp) => {
    if (!emp) { updateRow(key, { employee: '', snap: null }); return; }
    updateRow(key, { employee: String(emp._id), snap: null, loading: true });
    try {
      const res = await incrementApprovalService.getEmployeeSnapshot(emp._id, record?._id);
      const snap = res.data;
      if (snap?.openRequest) {
        toast.error(`${snap.name} is already in increment request ${snap.openRequest.recordNumber} (${snap.openRequest.workflowStatus}).`);
        updateRow(key, { employee: '', snap: null, loading: false });
        return;
      }
      // Prefilled from Increment History; HR can change or type it
      updateRow(key, {
        snap,
        loading: false,
        lastIncrementDate: toInputDate(snap.lastIncrementDate),
        lastIncrementAmount: snap.lastIncrementAmount ? String(snap.lastIncrementAmount) : ''
      });
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not load this employee');
      updateRow(key, { employee: '', snap: null, loading: false });
    }
  };

  const userLabel = (u) => `${u.firstName || ''} ${u.lastName || ''}`.trim() + (u.position ? ` — ${u.position}` : '');

  const observations = Array.isArray(record?.returnObservations) ? record.returnObservations : [];
  const obsKey = (o, i) => (o?._id ? String(o._id) : `idx-${i}`);

  const totals = rows.reduce((acc, r) => {
    if (!r.snap) return acc;
    acc.current += Number(r.snap.currentGross) || 0;
    acc.after += num(r.proposedGross);
    return acc;
  }, { current: 0, after: 0 });

  const save = async (submit) => {
    setError('');
    const filled = rows.filter((r) => r.employee);
    if (!filled.length) { setError('Add at least one employee.'); return; }
    if (!effectiveDate) { setError('Select the effective date.'); return; }
    for (let i = 0; i < filled.length; i += 1) {
      const r = filled[i];
      const after = num(r.proposedGross);
      const name = r.snap?.name || `Row ${i + 1}`;
      if (!after) { setError(`${name}: enter the after-increment monthly package.`); return; }
      if (r.snap && after <= Number(r.snap.currentGross || 0)) {
        setError(`${name}: after-increment package must be more than the current package (${formatRs(r.snap.currentGross)}).`);
        return;
      }
    }
    const halfLast = filled.find((r) => r.lastIncrementAmount && !r.lastIncrementDate);
    if (halfLast) { setError(`${halfLast.snap?.name || 'An employee'}: select the last increment date for the amount you entered.`); return; }
    if (submit && !approvers.assignedHod) { setError('Select the HOD HR approver.'); return; }
    if (submit && isResubmit && !resubmitComment.trim()) {
      setError('Please write your comment on the observations before resubmitting.');
      return;
    }

    const payload = {
      effectiveDate,
      description,
      ...approvers,
      employees: filled.map((r) => ({
        employee: r.employee,
        proposedGross: num(r.proposedGross),
        remarks: r.remarks,
        lastIncrementDate: r.lastIncrementDate || '',
        lastIncrementAmount: r.lastIncrementAmount ? num(r.lastIncrementAmount) : ''
      })),
      submit
    };
    if (isResubmit && submit) {
      payload.resubmitComment = resubmitComment.trim();
      payload.observationResponses = observations.map((o, i) => ({
        observationId: o._id, index: i, response: obsResponses[obsKey(o, i)] || ''
      }));
    }

    setSaving(true);
    try {
      const res = isEdit
        ? await incrementApprovalService.updateRecord(record._id, payload)
        : await incrementApprovalService.createRecord(payload);
      const saved = res.data;
      toast.success(
        submit
          ? `${saved.recordNumber} sent to ${INCREMENT_STAGE_LABELS[saved.workflowStatus] || saved.workflowStatus}`
          : `${saved.recordNumber} saved`
      );
      onSaved?.(saved);
    } catch (e) {
      setError(e.response?.data?.error || e.response?.data?.message || 'Could not save the increment request');
    } finally {
      setSaving(false);
    }
  };

  const headSx = { fontWeight: 700, fontSize: 12, bgcolor: alpha(theme.palette.text.primary, 0.08), whiteSpace: 'nowrap' };

  return (
    <Dialog open={open} onClose={saving ? undefined : onClose} maxWidth="xl" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>
        {isEdit ? `Edit Increment Request ${record.recordNumber || ''}` : 'New Increment Request'}
        {isEdit && <Chip size="small" label={status} sx={{ ml: 1.5 }} />}
      </DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}

        {isResubmit && (
          <Paper variant="outlined" sx={{ p: 2, mb: 2, borderColor: 'error.light', bgcolor: alpha(theme.palette.error.main, 0.04) }}>
            <Typography variant="subtitle2" color="error" fontWeight={700} gutterBottom>
              {status === 'Rejected by CEO' ? 'Rejected by CEO' : `Returned by ${INCREMENT_STAGE_LABELS[record.returnedFromStatus] || 'approver'}`}
              {record.returnedBy ? ` — ${record.returnedBy.firstName || ''} ${record.returnedBy.lastName || ''}` : ''}
            </Typography>
            {record.returnComments && <Typography variant="body2" sx={{ mb: 1, whiteSpace: 'pre-wrap' }}>{record.returnComments}</Typography>}
            {observations.map((o, i) => (
              <Box key={obsKey(o, i)} sx={{ mb: 1.5 }}>
                <Typography variant="body2" color="error.main" fontWeight={600}>{i + 1}. {o.observation}</Typography>
                <TextField
                  size="small" fullWidth placeholder="Your answer to this observation"
                  value={obsResponses[obsKey(o, i)] || ''}
                  onChange={(e) => setObsResponses((p) => ({ ...p, [obsKey(o, i)]: e.target.value }))}
                  sx={{ mt: 0.5 }}
                />
              </Box>
            ))}
            <TextField
              label="Your comment on the observations *" fullWidth multiline minRows={2} size="small"
              value={resubmitComment} onChange={(e) => setResubmitComment(e.target.value)} sx={{ mt: 1 }}
            />
            <Typography variant="caption" color="text.secondary">
              On resubmit it goes back to {INCREMENT_STAGE_LABELS[record.returnedFromStatus] || 'the approver who returned it'}; earlier approvals stay.
            </Typography>
          </Paper>
        )}

        <Grid container spacing={2} sx={{ mb: 2 }}>
          <Grid item xs={12} sm={4} md={3}>
            <TextField
              label="Effective date *" type="date" fullWidth size="small" InputLabelProps={{ shrink: true }}
              value={effectiveDate} onChange={(e) => setEffectiveDate(e.target.value)}
              helperText="New salary applies from this date"
            />
          </Grid>
          <Grid item xs={12} sm={8} md={9}>
            <TextField
              label="Note (optional)" fullWidth size="small" value={description}
              onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Annual increments — TIGES Academics"
            />
          </Grid>
          {[
            ['assignedHod', 'HOD HR *'],
            ['assignedChairman', 'Chairman Steering Committee'],
            ['assignedSrDirector', 'Sr Director']
          ].map(([field, label]) => (
            <Grid item xs={12} sm={4} key={field}>
              <TextField
                select fullWidth size="small" label={label} value={approvers[field] || ''}
                onChange={(e) => setApprovers((p) => ({ ...p, [field]: e.target.value }))}
                disabled={status !== 'Draft' && isEdit}
              >
                <MenuItem value=""><em>Not selected</em></MenuItem>
                {users.map((u) => (
                  <MenuItem key={idOf(u.id || u._id)} value={idOf(u.id || u._id)}>{userLabel(u)}</MenuItem>
                ))}
              </TextField>
            </Grid>
          ))}
        </Grid>

        <TableContainer component={Paper} variant="outlined">
          <Table size="small">
            <TableHead>
              <TableRow>
                {['Sr #', 'Employee', 'Designation · Department · Project · DOJ',
                  'Last Increment Date', 'Last Increment', 'Current Monthly Package', 'After Increment Monthly Package *', 'Remarks', ''].map((h) => (
                  <TableCell key={h} sx={headSx}>{h}</TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r, idx) => {
                const s = r.snap;
                const after = num(r.proposedGross);
                const inc = s ? after - Number(s.currentGross || 0) : 0;
                const pct = s && s.currentGross ? Math.round((inc / s.currentGross) * 10000) / 100 : 0;
                return (
                  <TableRow key={r.key} hover>
                    <TableCell>{idx + 1}</TableCell>
                    <TableCell sx={{ minWidth: 240 }}>
                      <Autocomplete
                        size="small"
                        options={employees}
                        loading={loadingLists}
                        value={employeeById.get(r.employee) || (r.employee && s ? { _id: r.employee, firstName: s.name, lastName: '', employeeId: s.employeeCode } : null)}
                        isOptionEqualToValue={(o, v) => String(o._id) === String(v._id)}
                        getOptionDisabled={(o) => pickedIds.has(String(o._id)) && String(o._id) !== r.employee}
                        getOptionLabel={(o) => `${o.firstName || ''} ${o.lastName || ''}`.trim() + (o.employeeId ? ` (${o.employeeId})` : '')}
                        filterOptions={(opts, { inputValue }) => {
                          const q = inputValue.toLowerCase().trim();
                          const list = q
                            ? opts.filter((o) => `${o.firstName || ''} ${o.lastName || ''} ${o.employeeId || ''}`.toLowerCase().includes(q))
                            : opts;
                          return list.slice(0, 60);
                        }}
                        onChange={(e, v) => pickEmployee(r.key, v)}
                        renderInput={(params) => <TextField {...params} placeholder="Search name or Emp.ID" />}
                      />
                    </TableCell>
                    {r.loading ? (
                      <TableCell colSpan={4}><CircularProgress size={16} /></TableCell>
                    ) : (
                      <>
                        <TableCell sx={{ minWidth: 170 }}>
                          {s ? (
                            <>
                              <Typography variant="body2" fontWeight={600}>{s.designation || '—'}</Typography>
                              <Typography variant="caption" color="text.secondary" display="block">
                                {[s.department, s.project].filter(Boolean).join(' · ') || '—'}
                              </Typography>
                              <Typography variant="caption" color="text.secondary">
                                Emp.ID {s.employeeCode || '—'} · DOJ {formatSheetDate(s.dateOfJoining)}
                              </Typography>
                            </>
                          ) : '—'}
                        </TableCell>
                        <TableCell sx={{ minWidth: 150 }}>
                          <TextField
                            type="date" size="small" fullWidth value={r.lastIncrementDate}
                            disabled={!r.employee}
                            inputProps={{ max: todayInput() }}
                            onChange={(e) => updateRow(r.key, { lastIncrementDate: e.target.value })}
                          />
                        </TableCell>
                        <TableCell sx={{ minWidth: 130 }}>
                          <TextField
                            size="small" fullWidth value={r.lastIncrementAmount} placeholder="e.g. 4,500"
                            disabled={!r.employee}
                            onChange={(e) => updateRow(r.key, { lastIncrementAmount: e.target.value.replace(/[^0-9.,]/g, '') })}
                            InputProps={{ startAdornment: <InputAdornment position="start">Rs.</InputAdornment> }}
                          />
                        </TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap', textAlign: 'right' }}>{s ? formatRs(s.currentGross) : '—'}</TableCell>
                      </>
                    )}
                    <TableCell sx={{ minWidth: 160 }}>
                      <TextField
                        size="small" fullWidth value={r.proposedGross} placeholder="e.g. 55,000"
                        onChange={(e) => updateRow(r.key, { proposedGross: e.target.value.replace(/[^0-9.,]/g, '') })}
                        InputProps={{ startAdornment: <InputAdornment position="start">Rs.</InputAdornment> }}
                        error={Boolean(s && after && inc <= 0)}
                        helperText={s && after ? (inc > 0 ? `+${inc.toLocaleString()} (${pct}%)` : 'Must be more than current') : ' '}
                      />
                    </TableCell>
                    <TableCell sx={{ minWidth: 150 }}>
                      <TextField size="small" fullWidth multiline maxRows={3} value={r.remarks}
                        onChange={(e) => updateRow(r.key, { remarks: e.target.value })} />
                    </TableCell>
                    <TableCell>
                      <Tooltip title="Remove row">
                        <span>
                          <IconButton size="small" color="error" disabled={rows.length === 1}
                            onClick={() => setRows((p) => p.filter((x) => x.key !== r.key))}>
                            <DeleteIcon fontSize="small" />
                          </IconButton>
                        </span>
                      </Tooltip>
                    </TableCell>
                  </TableRow>
                );
              })}
              <TableRow>
                <TableCell colSpan={3}>
                  <Button size="small" startIcon={<AddIcon />} onClick={() => setRows((p) => [...p, emptyRow()])}>Add employee</Button>
                </TableCell>
                <TableCell colSpan={2} sx={{ fontWeight: 700, textAlign: 'right' }}>Total</TableCell>
                <TableCell sx={{ fontWeight: 700, whiteSpace: 'nowrap', textAlign: 'right' }}>{formatRs(totals.current)}</TableCell>
                <TableCell sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                  {formatRs(totals.after)}
                  <Typography variant="caption" display="block" color="success.main">+{(totals.after - totals.current).toLocaleString()} / month</Typography>
                </TableCell>
                <TableCell colSpan={2} />
              </TableRow>
            </TableBody>
          </Table>
        </TableContainer>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>
          Employee columns come from the employee record. Salaries change only after the CEO approves.
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        {isResubmit ? (
          <>
            <Button variant="outlined" onClick={() => save(false)} disabled={saving}>Save changes</Button>
            <Button variant="contained" onClick={() => save(true)} disabled={saving}>
              {saving ? 'Sending…' : 'Resubmit'}
            </Button>
          </>
        ) : status === 'Draft' ? (
          <>
            <Button variant="outlined" onClick={() => save(false)} disabled={saving}>Save draft</Button>
            <Button variant="contained" onClick={() => save(true)} disabled={saving}>
              {saving ? 'Sending…' : 'Save & submit to HOD HR'}
            </Button>
          </>
        ) : (
          <Button variant="contained" onClick={() => save(false)} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
        )}
      </DialogActions>
    </Dialog>
  );
};

export default IncrementApprovalForm;

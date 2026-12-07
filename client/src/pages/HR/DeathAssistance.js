import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Alert, Autocomplete, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  Divider, FormControl, Grid, IconButton, InputAdornment, InputLabel, MenuItem, Paper, Select, Stack, Tab, Table,
  TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, ToggleButton, ToggleButtonGroup,
  Tooltip, Typography
} from '@mui/material';
import {
  Add as AddIcon, AttachFile as AttachIcon, CheckCircle as ApproveIcon, Close as CloseIcon, Edit as EditIcon,
  Print as PrintIcon, Refresh as RefreshIcon, Search as SearchIcon, Send as SendIcon, Undo as ReturnIcon,
  VolunteerActivism as AssistIcon
} from '@mui/icons-material';
import { toast } from 'react-hot-toast';
import api from '../../services/api';
import { getImageUrl } from '../../utils/imageService';
import { printDeathAssistance } from '../../utils/deathAssistancePrint';
import CostCenterSelect from '../../components/CostCenter/CostCenterSelect';

/**
 * HR → Death Assistance, two types:
 *  - Employee death: paid to the family of an employee who passed away.
 *  - Relative death: paid to an employee whose close relative passed away.
 * HR creates → forwards to GM HR → GM HR approves → Finance gets a payable bill → Paid.
 * GM HR can return a case to HR (edit and forward again) or reject it.
 */

const BASE = '/hr/death-assistance';
const RELATIONS = ['Wife', 'Husband', 'Son', 'Daughter', 'Father', 'Mother', 'Brother', 'Sister', 'Other'];
const RELATIVE_RELATIONS = ['Father', 'Mother', 'Wife', 'Husband', 'Son', 'Daughter', 'Brother', 'Sister'];
const TYPE_LABEL = { employee: 'Employee death', relative: 'Relative death' };
const STATUS_COLOR = {
  Draft: 'default',
  'Pending GM HR': 'info',
  Returned: 'error',
  Approved: 'warning',
  'Pending Finance': 'warning',
  Paid: 'success',
  Rejected: 'error',
  Cancelled: 'default'
};
const TABS = ['all', 'Draft', 'Pending GM HR', 'Returned', 'Pending Finance', 'Paid', 'Rejected', 'Cancelled'];
const EDITABLE = ['Draft', 'Returned'];

const pkr = (n) => `PKR ${(Number(n) || 0).toLocaleString('en-PK')}`;
const fmtDate = (d) => {
  if (!d) return '—';
  const x = new Date(d);
  return Number.isNaN(x.getTime()) ? '—' : x.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};
const toInput = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const person = (u) => (u && typeof u === 'object' ? [u.firstName, u.lastName].filter(Boolean).join(' ') : '');

/** Older cases (before GM HR approval was added) were approved on the signed memo */
const isLegacyDirect = (c) => !c.forwardedAt && !c.assignedGmHr && ['Pending Finance', 'Paid'].includes(c.status);
const TypeChip = ({ type }) => (
  <Chip size="small" variant="outlined" color={type === 'relative' ? 'secondary' : 'primary'} label={TYPE_LABEL[type] || TYPE_LABEL.employee} />
);
/** "Late Ali Khan" / "Father of Ali Khan" */
const headline = (c) => (c.caseType === 'relative'
  ? `${c.deceasedRelation || 'Relative'}${c.deceasedName ? ` (${c.deceasedName})` : ''} of ${c.employeeName}`
  : `late ${c.employeeName}`);
const paidTo = (c) => (c.caseType === 'relative'
  ? `${c.employeeName} (employee)`
  : `${c.recipientName || 'Family'}${c.recipientRelation ? ` (${c.recipientRelation})` : ''}`);
const approvalText = (c) => {
  if (isLegacyDirect(c)) return 'Direct Approval';
  if (c.gmHrApprovedAt) return `GM HR approved${person(c.gmHrApprovedBy) ? ` · ${person(c.gmHrApprovedBy)}` : ''}`;
  if (c.status === 'Pending GM HR') return `With GM HR${person(c.assignedGmHr) ? ` · ${person(c.assignedGmHr)}` : ''}`;
  if (c.status === 'Returned') return 'Returned by GM HR';
  if (c.status === 'Rejected') return 'Rejected by GM HR';
  return 'Not forwarded';
};

const emptyForm = () => ({
  caseType: 'employee',
  employee: null, employeeName: '', employeeCode: '', employeeCnic: '', designation: '', department: '', location: '', dateOfDeath: '',
  deceasedName: '', deceasedRelation: '',
  recipientName: '', recipientRelation: '', recipientCnic: '', recipientPhone: '',
  amount: '50000', paymentMethod: 'Cash', bankName: '', accountTitle: '', accountNumber: '',
  remarks: '', companyId: '', costCenter: ''
});
const formFrom = (c) => ({
  ...emptyForm(),
  ...Object.fromEntries(Object.keys(emptyForm()).map((k) => [k, c[k] ?? emptyForm()[k]])),
  caseType: c.caseType || 'employee',
  employee: c.employee || null,
  amount: String(c.amount || ''),
  companyId: c.companyId ? String(c.companyId) : '',
  costCenter: c.costCenter ? String(c.costCenter._id || c.costCenter) : '',
  dateOfDeath: toInput(c.dateOfDeath)
});

/** New / edit form */
const CaseForm = ({ open, editing, employees, companies, onClose, onSaved }) => {
  const [form, setForm] = useState(emptyForm());
  const [files, setFiles] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    setForm(editing ? formFrom(editing) : emptyForm());
    setFiles([]);
    setError('');
  }, [open, editing]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const relative = form.caseType === 'relative';
  // Relative death: the employee is alive, so only active employees
  const employeeOptions = useMemo(
    () => (relative ? employees.filter((e) => e.isActive !== false) : employees),
    [employees, relative]
  );
  const pickedEmployee = employees.find((e) => String(e._id) === String(form.employee)) || null;

  const pickEmployee = (emp) => {
    if (!emp) { setForm((f) => ({ ...f, employee: null })); return; }
    const name = [emp.firstName, emp.lastName].filter(Boolean).join(' ').trim();
    setForm((f) => {
      const next = {
        ...f,
        employee: emp._id,
        employeeName: name,
        employeeCode: String(emp.employeeId || ''),
        employeeCnic: emp.idCard || f.employeeCnic || '',
        designation: f.designation || emp.placementDesignation?.title || emp.position?.title || '',
        department: f.department || emp.placementDepartment?.name || emp.department?.name || '',
        companyId: f.companyId || String(emp.placementCompany?._id || emp.placementCompany || '')
      };
      // Relative death is paid to the employee: use the employee's own CNIC, phone and bank account
      if (f.caseType === 'relative') {
        const acct = emp.bankAccountNumber || emp.accountNumber || '';
        Object.assign(next, {
          recipientPhone: f.recipientPhone || emp.phone || '',
          bankName: f.bankName || (typeof emp.bankName === 'object' ? emp.bankName?.name : '') || '',
          accountTitle: f.accountTitle || (acct ? name : ''),
          accountNumber: f.accountNumber || acct
        });
      }
      return next;
    });
  };

  const save = async () => {
    if (!form.employeeName.trim()) { setError('Enter the employee name'); return; }
    if (relative && !form.deceasedName.trim()) { setError('Enter the name of the relative who passed away'); return; }
    if (relative && !form.deceasedRelation) { setError('Select the relation to the employee'); return; }
    if (!(Number(form.amount) > 0)) { setError('Enter the amount'); return; }
    if (!form.companyId) { setError('Select the company that pays it'); return; }
    const fd = new FormData();
    Object.entries(form).forEach(([k, v]) => fd.append(k, v ?? ''));
    files.forEach((f) => fd.append('attachments', f));
    fd.append('names', JSON.stringify(files.map((f) => f.name)));
    try {
      setSaving(true);
      const res = editing ? await api.put(`${BASE}/${editing._id}`, fd) : await api.post(BASE, fd);
      toast.success(res.data?.message || 'Saved');
      onSaved(res.data?.data);
    } catch (e) {
      setError(e.response?.data?.message || 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={() => !saving && onClose()} maxWidth="md" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        {editing ? `Edit ${editing.caseNumber}` : 'New Death Assistance'}
      </DialogTitle>
      <DialogContent dividers>
        {editing?.status === 'Returned' && editing.returnComments && (
          <Alert severity="error" sx={{ mb: 2 }}><b>Returned by GM HR:</b> {editing.returnComments}</Alert>
        )}
        <Typography variant="subtitle2" sx={{ mb: 1 }}>Who passed away?</Typography>
        <ToggleButtonGroup
          exclusive
          color="primary"
          size="small"
          value={form.caseType}
          onChange={(_, v) => v && setForm((f) => ({ ...f, caseType: v }))}
          sx={{ mb: 2, flexWrap: 'wrap' }}
        >
          <ToggleButton value="employee">Employee death</ToggleButton>
          <ToggleButton value="relative">Relative of employee</ToggleButton>
        </ToggleButtonGroup>

        <Typography variant="subtitle2" sx={{ mb: 1 }}>{relative ? 'Employee (receives the assistance)' : 'Late employee'}</Typography>
        <Grid container spacing={1.5}>
          <Grid item xs={12}>
            <Autocomplete
              options={employeeOptions}
              value={pickedEmployee}
              onChange={(_, v) => pickEmployee(v)}
              getOptionLabel={(e) => `${[e.firstName, e.lastName].filter(Boolean).join(' ')} (${e.employeeId || '—'})`}
              isOptionEqualToValue={(a, b) => String(a._id) === String(b._id)}
              renderInput={(p) => <TextField {...p} size="small" label="Select employee" helperText="Fills name, employee # and CNIC — you can still type everything by hand" />}
            />
          </Grid>
          <Grid item xs={12} md={5}><TextField fullWidth size="small" required label="Employee name" value={form.employeeName} onChange={set('employeeName')} /></Grid>
          <Grid item xs={6} md={3}><TextField fullWidth size="small" label="Employee #" value={form.employeeCode} onChange={set('employeeCode')} /></Grid>
          <Grid item xs={6} md={4}><TextField fullWidth size="small" label="Employee CNIC" value={form.employeeCnic} onChange={set('employeeCnic')} placeholder="12345-1234567-1" /></Grid>
          {!relative && (
            <Grid item xs={6} md={3}><TextField fullWidth size="small" type="date" label="Date of death" InputLabelProps={{ shrink: true }} value={form.dateOfDeath} onChange={set('dateOfDeath')} /></Grid>
          )}
          <Grid item xs={12} md={relative ? 4 : 3}><TextField fullWidth size="small" label="Designation" value={form.designation} onChange={set('designation')} /></Grid>
          <Grid item xs={12} md={relative ? 4 : 3}><TextField fullWidth size="small" label="Department" value={form.department} onChange={set('department')} /></Grid>
          <Grid item xs={12} md={relative ? 4 : 3}><TextField fullWidth size="small" label="Location" value={form.location} onChange={set('location')} /></Grid>
        </Grid>

        {relative && (
          <>
            <Typography variant="subtitle2" sx={{ mt: 2.5, mb: 1 }}>Relative who passed away</Typography>
            <Grid container spacing={1.5}>
              <Grid item xs={12} md={5}><TextField fullWidth size="small" required label="Name of deceased" value={form.deceasedName} onChange={set('deceasedName')} /></Grid>
              <Grid item xs={6} md={4}>
                <FormControl fullWidth size="small" required>
                  <InputLabel>Relation to employee</InputLabel>
                  <Select label="Relation to employee" value={form.deceasedRelation} onChange={set('deceasedRelation')}>
                    {RELATIVE_RELATIONS.map((r) => <MenuItem key={r} value={r}>{r}</MenuItem>)}
                  </Select>
                </FormControl>
              </Grid>
              <Grid item xs={6} md={3}><TextField fullWidth size="small" type="date" label="Date of death" InputLabelProps={{ shrink: true }} value={form.dateOfDeath} onChange={set('dateOfDeath')} /></Grid>
            </Grid>
          </>
        )}

        <Typography variant="subtitle2" sx={{ mt: 2.5, mb: 1 }}>{relative ? 'Paid to the employee' : 'Paid to (family member)'}</Typography>
        <Grid container spacing={1.5}>
          {!relative && (
            <>
              <Grid item xs={12} md={6}><TextField fullWidth size="small" label="Family member name (optional)" value={form.recipientName} onChange={set('recipientName')} /></Grid>
              <Grid item xs={12} md={6}>
                <FormControl fullWidth size="small">
                  <InputLabel>Relation</InputLabel>
                  <Select label="Relation" value={form.recipientRelation} onChange={set('recipientRelation')}>
                    {RELATIONS.map((r) => <MenuItem key={r} value={r}>{r}</MenuItem>)}
                  </Select>
                </FormControl>
              </Grid>
            </>
          )}
          {!relative && (
            <Grid item xs={12} md={6}><TextField fullWidth size="small" label="Family member CNIC" value={form.recipientCnic} onChange={set('recipientCnic')} placeholder="12345-1234567-1" /></Grid>
          )}
          <Grid item xs={12} md={6}><TextField fullWidth size="small" label="Phone" value={form.recipientPhone} onChange={set('recipientPhone')} /></Grid>
          <Grid item xs={12} md={4}>
            <TextField fullWidth size="small" required type="number" label="Amount" value={form.amount} onChange={set('amount')}
              InputProps={{ startAdornment: <InputAdornment position="start">Rs</InputAdornment> }} inputProps={{ min: 0 }} />
          </Grid>
          <Grid item xs={12} md={4}>
            <FormControl fullWidth size="small">
              <InputLabel>Payment method</InputLabel>
              <Select label="Payment method" value={form.paymentMethod} onChange={set('paymentMethod')}>
                {['Cash', 'Bank Transfer', 'Cheque'].map((m) => <MenuItem key={m} value={m}>{m}</MenuItem>)}
              </Select>
            </FormControl>
          </Grid>
          <Grid item xs={12} md={4}>
            <FormControl fullWidth size="small" required>
              <InputLabel>Company (pays it)</InputLabel>
              <Select label="Company (pays it)" value={form.companyId} onChange={set('companyId')}>
                {companies.map((c) => <MenuItem key={c._id} value={String(c._id)}>{c.name}</MenuItem>)}
              </Select>
            </FormControl>
          </Grid>
          <Grid item xs={12} md={4}>
            <CostCenterSelect
              size="small"
              value={form.costCenter}
              onChange={(id) => setForm((f) => ({ ...f, costCenter: id || '' }))}
              companyId={form.companyId || undefined}
              disabled={!form.companyId}
              helperText={!form.companyId ? 'Pick the company first' : undefined}
            />
          </Grid>
          {form.paymentMethod !== 'Cash' && (
            <>
              <Grid item xs={12} md={4}><TextField fullWidth size="small" label="Bank" value={form.bankName} onChange={set('bankName')} /></Grid>
              <Grid item xs={12} md={4}><TextField fullWidth size="small" label="Account title" value={form.accountTitle} onChange={set('accountTitle')} /></Grid>
              <Grid item xs={12} md={4}><TextField fullWidth size="small" label="Account number / IBAN" value={form.accountNumber} onChange={set('accountNumber')} /></Grid>
            </>
          )}
        </Grid>

        <TextField fullWidth size="small" multiline minRows={2} label="Remarks" value={form.remarks} onChange={set('remarks')} sx={{ mt: 2.5 }} />

        <Typography variant="subtitle2" sx={{ mt: 2.5, mb: 1 }}>Attachments</Typography>
        <Stack direction="row" gap={1} flexWrap="wrap" alignItems="center">
          {(editing?.documents || []).map((d) => (
            <Chip key={d._id} size="small" label={d.name} component="a" href={getImageUrl(d.filePath)} target="_blank" rel="noopener noreferrer" clickable />
          ))}
          {files.map((f, i) => (
            <Chip key={`${f.name}-${i}`} size="small" color="primary" variant="outlined" label={f.name}
              onDelete={() => setFiles((list) => list.filter((_, k) => k !== i))} />
          ))}
          <input ref={fileRef} type="file" multiple hidden accept="application/pdf,image/*,.doc,.docx"
            onChange={(e) => { setFiles((list) => [...list, ...Array.from(e.target.files || [])]); e.target.value = ''; }} />
          <Button size="small" variant="outlined" startIcon={<AttachIcon />} onClick={() => fileRef.current?.click()}>
            Attach death certificate / documents
          </Button>
        </Stack>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
          {relative
            ? 'Attach the death certificate and proof of relation (CNIC / B-form / nikah nama). Required before forwarding to GM HR.'
            : 'Attach the death certificate and any supporting documents. Required before forwarding to GM HR.'}
        </Typography>
        {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={save} disabled={saving} startIcon={saving ? <CircularProgress size={16} /> : null}>Save</Button>
      </DialogActions>
    </Dialog>
  );
};

/** HR → GM HR: pick the GM HR (defaults to the HR department's General Manager) */
const ForwardDialog = ({ c, onClose, onDone }) => {
  const [users, setUsers] = useState([]);
  const [gm, setGm] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!c) return;
    setError('');
    api.get('/auth/users', { params: { limit: 1000, active: true, dropdown: true } })
      .then((res) => {
        const list = res.data.data?.users || (Array.isArray(res.data.data) ? res.data.data : []);
        setUsers(list);
        const gmHr = list.find((u) => String(u.department || '').toLowerCase() === 'human resource'
          && String(u.position || '').toLowerCase() === 'general manager');
        const prev = c.assignedGmHr?._id || c.assignedGmHr;
        setGm(prev || (gmHr ? gmHr.id || gmHr._id : ''));
      })
      .catch(() => setError('Could not load users'));
  }, [c]);

  const submit = async () => {
    if (!gm) { setError('Select the GM HR'); return; }
    try {
      setSaving(true);
      const res = await api.post(`${BASE}/${c._id}/forward`, { assignedGmHr: gm });
      toast.success(res.data?.message || 'Forwarded');
      onDone();
    } catch (e) {
      setError(e.response?.data?.message || 'Could not forward');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={Boolean(c)} onClose={() => !saving && onClose()} maxWidth="sm" fullWidth>
      <DialogTitle>Forward to GM HR — {c?.caseNumber}</DialogTitle>
      <DialogContent dividers>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {c && `${TYPE_LABEL[c.caseType || 'employee']} · ${pkr(c.amount)} to ${paidTo(c)}.`} After GM HR approves, it goes
          straight to Finance as a payable bill.
        </Typography>
        <FormControl fullWidth size="small">
          <InputLabel>GM HR</InputLabel>
          <Select label="GM HR" value={gm} onChange={(e) => setGm(e.target.value)}>
            {users.map((u) => (
              <MenuItem key={u.id || u._id} value={u.id || u._id}>
                {[u.firstName, u.lastName].filter(Boolean).join(' ') || u.email}{u.position ? ` — ${u.position}` : ''}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
        {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={submit} disabled={saving} startIcon={saving ? <CircularProgress size={16} /> : <SendIcon />}>
          Forward
        </Button>
      </DialogActions>
    </Dialog>
  );
};

/** View one case + actions (HR: edit / forward / cancel; GM HR: approve / return / reject) */
const CaseView = ({ id, onClose, onEdit, onChanged }) => {
  const [c, setC] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [comments, setComments] = useState('');
  const [forwarding, setForwarding] = useState(null);

  const load = useCallback(() => {
    if (!id) return;
    api.get(`${BASE}/${id}`).then((r) => setC(r.data?.data)).catch((e) => setError(e.response?.data?.message || 'Could not load'));
  }, [id]);
  useEffect(() => { setC(null); setError(''); setComments(''); load(); }, [load]);

  const run = async (kind, request) => {
    try {
      setBusy(kind);
      setError('');
      const res = await request();
      toast.success(res.data?.message || 'Done');
      setComments('');
      load();
      onChanged();
    } catch (e) {
      setError(e.response?.data?.message || 'Action failed');
    } finally {
      setBusy('');
    }
  };
  const cancelCase = () => window.confirm(`Cancel ${c.caseNumber}?`)
    && run('cancel', () => api.post(`${BASE}/${id}/cancel`));
  const resend = () => run('send', () => api.post(`${BASE}/${id}/send-to-finance`));
  const gmHr = (action) => {
    if (action !== 'approve' && !comments.trim()) { setError(`Write comments to ${action} this case`); return; }
    if (action === 'approve' && !window.confirm(`Approve ${c.caseNumber}? A payable bill of ${pkr(c.amount)} for ${paidTo(c)} goes to Finance.`)) return;
    if (action === 'reject' && !window.confirm(`Reject ${c.caseNumber}? This cannot be undone.`)) return;
    run(action, () => api.post(`${BASE}/${id}/gm-hr`, { action, comments }));
  };

  const Field = ({ label, children }) => (
    <Grid item xs={6} md={4}>
      <Typography variant="caption" color="text.secondary">{label}</Typography>
      <Typography variant="body2" fontWeight={600}>{children || '—'}</Typography>
    </Grid>
  );
  const relative = c?.caseType === 'relative';
  const manage = c?.canManage !== false;

  return (
    <Dialog open={Boolean(id)} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
        <span>{c ? `${c.caseNumber} — ${headline(c)}` : 'Death Assistance'}</span>
        <Stack direction="row" alignItems="center" gap={1}>
          {c && <TypeChip type={c.caseType} />}
          {c && <Chip label={c.status} color={STATUS_COLOR[c.status] || 'default'} />}
          <IconButton size="small" onClick={onClose}><CloseIcon fontSize="small" /></IconButton>
        </Stack>
      </DialogTitle>
      <DialogContent dividers>
        {!c && !error && <Box p={4} textAlign="center"><CircularProgress size={28} /></Box>}
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {c && (
          <>
            {c.financePostError && ['Draft', 'Approved'].includes(c.status) && <Alert severity="warning" sx={{ mb: 2 }}>{c.financePostError}</Alert>}
            {c.status === 'Returned' && c.returnComments && (
              <Alert severity="error" sx={{ mb: 2 }}><b>Returned by GM HR:</b> {c.returnComments} — edit the case and forward it again.</Alert>
            )}
            {c.status === 'Rejected' && c.gmHrComments && <Alert severity="error" sx={{ mb: 2 }}><b>Rejected by GM HR:</b> {c.gmHrComments}</Alert>}
            {c.canGmHrAct && (
              <Alert severity="info" sx={{ mb: 2 }}>This case is waiting for your approval as GM HR.</Alert>
            )}

            <Typography variant="subtitle2" sx={{ mb: 1 }}>{relative ? 'Employee' : 'Late employee'}</Typography>
            <Grid container spacing={1.5}>
              <Field label="Name">{c.employeeName}</Field>
              <Field label="Employee #">{c.employeeCode}</Field>
              <Field label="CNIC">{c.employeeCnic || (relative ? c.recipientCnic : '')}</Field>
              {!relative && <Field label="Date of death">{fmtDate(c.dateOfDeath)}</Field>}
              <Field label="Designation">{c.designation}</Field>
              <Field label="Department">{c.department}</Field>
              <Field label="Location">{c.location}</Field>
            </Grid>
            {relative && (
              <>
                <Divider sx={{ my: 2 }} />
                <Typography variant="subtitle2" sx={{ mb: 1 }}>Relative who passed away</Typography>
                <Grid container spacing={1.5}>
                  <Field label="Name">{c.deceasedName}</Field>
                  <Field label="Relation to employee">{c.deceasedRelation}</Field>
                  <Field label="Date of death">{fmtDate(c.dateOfDeath)}</Field>
                </Grid>
              </>
            )}
            <Divider sx={{ my: 2 }} />
            <Typography variant="subtitle2" sx={{ mb: 1 }}>Paid to</Typography>
            <Grid container spacing={1.5}>
              <Field label={relative ? 'Employee' : 'Family member'}>{paidTo(c)}</Field>
              {!relative && <Field label="Family member CNIC">{c.recipientCnic}</Field>}
              <Field label="Phone">{c.recipientPhone}</Field>
              <Field label="Amount">{pkr(c.amount)}</Field>
              <Field label="Payment method">{c.paymentMethod}</Field>
              <Field label="Company">{c.companyName}</Field>
              <Field label="Cost center">{c.costCenter?.code ? `${c.costCenter.code} — ${c.costCenter.path || c.costCenter.name}` : ''}</Field>
              {c.paymentMethod !== 'Cash' && <Field label="Bank">{[c.bankName, c.accountTitle, c.accountNumber].filter(Boolean).join(' / ')}</Field>}
            </Grid>
            <Divider sx={{ my: 2 }} />
            <Typography variant="subtitle2" sx={{ mb: 1 }}>Approval &amp; Finance</Typography>
            <Grid container spacing={1.5}>
              <Field label="Approval">{approvalText(c)}</Field>
              <Field label="Forwarded">{c.forwardedAt ? `${fmtDate(c.forwardedAt)}${person(c.forwardedBy) ? ` · ${person(c.forwardedBy)}` : ''}` : ''}</Field>
              <Field label="GM HR approved">{c.gmHrApprovedAt ? fmtDate(c.gmHrApprovedAt) : ''}</Field>
              <Field label="Finance bill">{c.financeApBillNumber}</Field>
              <Field label="Sent to Finance">{c.financePostedAt ? fmtDate(c.financePostedAt) : ''}</Field>
              <Field label="Paid">{fmtDate(c.paidAt)}</Field>
            </Grid>
            {c.gmHrComments && c.gmHrApprovedAt && <Typography variant="body2" sx={{ mt: 1.5 }}><b>GM HR comments:</b> {c.gmHrComments}</Typography>}
            {c.remarks && <Typography variant="body2" sx={{ mt: 1.5 }}><b>Remarks:</b> {c.remarks}</Typography>}
            <Typography variant="subtitle2" sx={{ mt: 2, mb: 1 }}>Attachments</Typography>
            <Stack direction="row" gap={1} flexWrap="wrap">
              {(c.documents || []).length === 0 && <Typography variant="body2" color="text.secondary">None — attach the death certificate before forwarding to GM HR.</Typography>}
              {(c.documents || []).map((d) => (
                <Chip key={d._id} size="small" icon={<AttachIcon />} label={d.name} component="a" href={getImageUrl(d.filePath)} target="_blank" rel="noopener noreferrer" clickable />
              ))}
            </Stack>
            <Typography variant="subtitle2" sx={{ mt: 2, mb: 0.5 }}>History</Typography>
            {(c.history || []).map((h, i) => (
              <Typography key={h._id || i} variant="body2" color="text.secondary">
                {fmtDate(h.at)} — {h.action}{person(h.by) ? ` · ${person(h.by)}` : ''}{h.comments ? ` · ${h.comments}` : ''}
              </Typography>
            ))}

            {c.canGmHrAct && (
              <TextField fullWidth size="small" multiline minRows={2} sx={{ mt: 2 }} label="GM HR comments (required to return or reject)"
                value={comments} onChange={(e) => setComments(e.target.value)} />
            )}
          </>
        )}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        {c && <Button startIcon={<PrintIcon />} onClick={() => printDeathAssistance(c)}>Print</Button>}
        <Box sx={{ flex: 1 }} />
        {c?.canGmHrAct && (
          <>
            <Button color="error" disabled={!!busy} onClick={() => gmHr('reject')}>Reject</Button>
            <Button color="warning" startIcon={<ReturnIcon />} disabled={!!busy} onClick={() => gmHr('return')}>Return to HR</Button>
            <Button variant="contained" color="success" startIcon={busy === 'approve' ? <CircularProgress size={16} /> : <ApproveIcon />}
              disabled={!!busy} onClick={() => gmHr('approve')}>
              Approve &amp; send to Finance
            </Button>
          </>
        )}
        {manage && c && EDITABLE.includes(c.status) && (
          <>
            <Button color="error" disabled={!!busy} onClick={cancelCase}>Cancel case</Button>
            <Button startIcon={<EditIcon />} disabled={!!busy} onClick={() => onEdit(c)}>Edit</Button>
            <Button variant="contained" startIcon={<SendIcon />} disabled={!!busy} onClick={() => setForwarding(c)}>
              Forward to GM HR
            </Button>
          </>
        )}
        {manage && c?.status === 'Approved' && (
          <Button variant="contained" startIcon={busy === 'send' ? <CircularProgress size={16} /> : <SendIcon />} disabled={!!busy} onClick={resend}>
            Send to Finance again
          </Button>
        )}
      </DialogActions>
      <ForwardDialog
        c={forwarding}
        onClose={() => setForwarding(null)}
        onDone={() => { setForwarding(null); load(); onChanged(); }}
      />
    </Dialog>
  );
};

const DeathAssistance = () => {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [searchParams, setSearchParams] = useSearchParams();
  const [employees, setEmployees] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [viewId, setViewId] = useState(null);

  // Notifications / GM HR's approvals inbox link here with ?open=<case id>
  useEffect(() => {
    const open = searchParams.get('open');
    if (!open) return;
    setViewId(open);
    const next = new URLSearchParams(searchParams);
    next.delete('open');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get(BASE);
      setRows(res.data?.data || []);
    } catch (e) {
      setError(e.response?.data?.message || 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    api.get('/hr/employees?limit=1000').then((r) => setEmployees(r.data?.data || [])).catch(() => {});
    api.get('/indents/companies').then((r) => setCompanies(r.data?.data || [])).catch(() => {});
  }, [load]);

  const typed = useMemo(
    () => rows.filter((r) => typeFilter === 'all' || (r.caseType || 'employee') === typeFilter),
    [rows, typeFilter]
  );
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return typed.filter((r) => (tab === 'all' || r.status === tab)
      && (!q || `${r.caseNumber} ${r.employeeName} ${r.employeeCode} ${r.recipientName} ${r.deceasedName}`.toLowerCase().includes(q)));
  }, [typed, tab, search]);
  const countOf = (t) => (t === 'all' ? typed.length : typed.filter((r) => r.status === t).length);

  return (
    <Box sx={{ p: { xs: 1, md: 3 } }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} gap={1.5} sx={{ mb: 2 }}>
        <Stack direction="row" alignItems="center" gap={1}>
          <AssistIcon color="primary" />
          <Typography variant="h5" fontWeight={700}>Death Assistance</Typography>
        </Stack>
        <Stack direction="row" gap={1}>
          <Button variant="outlined" startIcon={<RefreshIcon />} onClick={load} disabled={loading}>Refresh</Button>
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => { setEditing(null); setFormOpen(true); }}>New</Button>
        </Stack>
      </Stack>

      <Alert severity="info" sx={{ mb: 2 }}>
        Two types: <b>Employee death</b> (paid to the family) and <b>Relative death</b> (paid to the employee when a close
        relative passes away). HR creates the case and attaches the documents → forwards it to <b>GM HR</b> → after GM HR
        approves it goes to <b>Finance</b>, which pays it from Payables.
      </Alert>
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}

      <Paper variant="outlined">
        <Box sx={{ bgcolor: 'grey.100' }}>
          <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto">
            {TABS.map((t) => <Tab key={t} value={t} label={`${t === 'all' ? 'All' : t} (${countOf(t)})`} />)}
          </Tabs>
        </Box>
        <Stack direction={{ xs: 'column', sm: 'row' }} gap={1.5} sx={{ p: 2 }} alignItems={{ sm: 'center' }}>
          <TextField size="small" placeholder="Search case, employee or family member" value={search} onChange={(e) => setSearch(e.target.value)}
            sx={{ minWidth: { sm: 300 } }} InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
          <ToggleButtonGroup exclusive size="small" value={typeFilter} onChange={(_, v) => v && setTypeFilter(v)}>
            <ToggleButton value="all">All types</ToggleButton>
            <ToggleButton value="employee">Employee death</ToggleButton>
            <ToggleButton value="relative">Relative death</ToggleButton>
          </ToggleButtonGroup>
        </Stack>
        {loading ? (
          <Box p={4} textAlign="center"><CircularProgress size={28} /></Box>
        ) : filtered.length === 0 ? (
          <Box p={4} textAlign="center"><Typography color="text.secondary">No cases here.</Typography></Box>
        ) : (
          <TableContainer sx={{ overflowX: 'auto' }}>
            <Table size="small" sx={{ minWidth: 1000 }}>
              <TableHead>
                <TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'grey.50' } }}>
                  <TableCell>Case #</TableCell>
                  <TableCell>Type</TableCell>
                  <TableCell>Employee</TableCell>
                  <TableCell>Paid to</TableCell>
                  <TableCell align="right">Amount</TableCell>
                  <TableCell>Approval</TableCell>
                  <TableCell>Finance bill</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {filtered.map((r) => (
                  <TableRow key={r._id} hover sx={{ cursor: 'pointer' }} onClick={() => setViewId(r._id)}>
                    <TableCell sx={{ fontWeight: 600 }}>{r.caseNumber}</TableCell>
                    <TableCell>
                      <TypeChip type={r.caseType} />
                      {r.caseType === 'relative' && (
                        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.25 }}>
                          {r.deceasedRelation}{r.deceasedName ? ` · ${r.deceasedName}` : ''}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600}>{r.caseType === 'relative' ? r.employeeName : `Late ${r.employeeName}`}</Typography>
                      <Typography variant="caption" color="text.secondary">{[r.employeeCode, r.designation].filter(Boolean).join(' · ')}</Typography>
                    </TableCell>
                    <TableCell>{paidTo(r)}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{pkr(r.amount)}</TableCell>
                    <TableCell><Typography variant="body2">{approvalText(r)}</Typography></TableCell>
                    <TableCell>{r.financeApBillNumber || '—'}</TableCell>
                    <TableCell><Chip size="small" label={r.status} color={STATUS_COLOR[r.status] || 'default'} /></TableCell>
                    <TableCell align="right" onClick={(e) => e.stopPropagation()}>
                      <Tooltip title="Print"><IconButton size="small" onClick={() => api.get(`${BASE}/${r._id}`).then((res) => printDeathAssistance(res.data?.data || r)).catch(() => printDeathAssistance(r))}><PrintIcon fontSize="small" /></IconButton></Tooltip>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Paper>

      <CaseForm
        open={formOpen}
        editing={editing}
        employees={employees}
        companies={companies}
        onClose={() => setFormOpen(false)}
        onSaved={(doc) => { setFormOpen(false); load(); if (doc?._id) setViewId(doc._id); }}
      />
      <CaseView
        id={formOpen ? null : viewId}
        onClose={() => setViewId(null)}
        onEdit={(c) => { setEditing(c); setFormOpen(true); }}
        onChanged={load}
      />
    </Box>
  );
};

export default DeathAssistance;

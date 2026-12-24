import React, { useEffect, useMemo, useState } from 'react';
import {
  Button, TextField, MenuItem, Table, TableHead, TableBody, TableRow, TableCell,
  TableContainer, Checkbox, Box, Typography, Alert, Chip, IconButton, Tooltip,
  CircularProgress, Stack, Paper, Collapse
} from '@mui/material';
import {
  Add as AddIcon, Delete as DeleteIcon, Send as SendIcon,
  ExpandMore as ExpandIcon, ExpandLess as CollapseIcon
} from '@mui/icons-material';
import toast from 'react-hot-toast';
import api from '../../services/api';
import manualSalaryService from '../../services/manualSalaryService';
import { useAuth } from '../../contexts/AuthContext';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

// Money columns on each row (special allowance is not carried over: it starts at 0)
const MONEY_COLS = [
  ['basicSalary', 'Basic'],
  ['houseRentAllowance', 'House Rent'],
  ['medicalAllowance', 'Medical'],
  ['conveyanceAllowance', 'Conv.'],
  ['vehicleAllowance', 'Vehicle'],
  ['fuelAllowance', 'Fuel'],
  ['foodAllowance', 'Food'],
  ['specialAllowance', 'Special'],
  ['otherAllowance', 'Other'],
  ['incomeTax', 'Tax'],
  ['eobi', 'EOBI']
];
const EARNING_KEYS = MONEY_COLS.map(([k]) => k).filter((k) => k !== 'incomeTax' && k !== 'eobi');
// Rejected or returned last month: start unticked so nobody is paid by mistake
const UNTICKED_STATUSES = ['Rejected by CEO', 'Returned'];

const num = (v) => Number(v) || 0;
export const monthIndex = (m, y) => Number(y) * 12 + Number(m);
// Keep in step with server/utils/manualSalaryPerson.js
/** "N/A", "-", "nil"… mean no Emp ID; 6537 and 06537 are the same employee */
const cleanEmpId = (value) => {
  const id = String(value ?? '').trim().toLowerCase();
  if (/^(n\s*[/.\\-]?\s*a\.?|nil|none|null|[-.0]+)?$/.test(id)) return '';
  return id.replace(/^0+(?=\d)/, '');
};
const cleanName = (value) => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
/** Same person: by Emp ID when both rows have one, otherwise by name */
const samePerson = (a, b) => {
  const idA = cleanEmpId(a?.empId);
  const idB = cleanEmpId(b?.empId);
  if (idA && idB) return idA === idB;
  const name = cleanName(a?.name);
  return !!name && name === cleanName(b?.name);
};
const grossOf = (row) => EARNING_KEYS.reduce((sum, k) => sum + num(row[k]), 0);
const netOf = (row) => grossOf(row) - num(row.incomeTax) - num(row.eobi);
const fmt = (n) => `Rs ${Math.round(n).toLocaleString('en-PK')}`;
const userLabel = (u) => `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.email || u._id;

let tempId = 0;
const newKey = () => `new-${Date.now()}-${tempId++}`;

const fromRecord = (r) => ({
  key: String(r._id),
  isNew: false,
  checked: !UNTICKED_STATUSES.includes(r.workflowStatus),
  lastStatus: r.workflowStatus || '',
  empId: r.empId || '',
  name: r.name || '',
  designation: r.designation || '',
  project: r.project || '',
  doj: r.doj || '',
  companyId: r.companyId?._id || r.companyId || '',
  ...Object.fromEntries(MONEY_COLS.map(([k]) => [k, k === 'specialAllowance' ? 0 : num(r[k])]))
});

const blankRow = () => ({
  key: newKey(),
  isNew: true,
  checked: true,
  lastStatus: '',
  empId: '',
  name: '',
  designation: '',
  project: '',
  doj: '',
  companyId: '',
  ...Object.fromEntries(MONEY_COLS.map(([k]) => [k, 0]))
});

/**
 * Shown on the Manual Salary Sheet for the selected month.
 * - Month has no entries yet: last month's people load automatically, ready to send for approval.
 * - Month already has entries: a folded list of last month's people who are not on it yet.
 * Sending creates normal entries; the approval flow (GM HR → Finance) is unchanged.
 */
const ManualSalaryMonthPrefill = ({ month, year, manualSalaries = [], onDone }) => {
  const { user } = useAuth();
  const [rows, setRows] = useState([]);
  const [users, setUsers] = useState([]);
  const [companies, setCompanies] = useState([]);
  const [assignedHod, setAssignedHod] = useState('');
  const [saving, setSaving] = useState(false);
  const [expanded, setExpanded] = useState(false);

  const monthRecords = useMemo(
    () => manualSalaries.filter((r) => Number(r.month) === Number(month) && Number(r.year) === Number(year)),
    [manualSalaries, month, year]
  );
  const monthHasEntries = monthRecords.length > 0;

  // Latest sheet before this month (a gap is fine)
  const source = useMemo(() => {
    const t = monthIndex(month, year);
    let best = null;
    manualSalaries.forEach((r) => {
      const idx = monthIndex(r.month, r.year);
      if (idx < t && (!best || idx > monthIndex(best.month, best.year))) best = { month: Number(r.month), year: Number(r.year) };
    });
    return best;
  }, [manualSalaries, month, year]);

  // People already on this month never show here, so nobody is paid twice
  const takenKey = useMemo(
    () => JSON.stringify(monthRecords.map((r) => [cleanEmpId(r.empId), cleanName(r.name)]).sort()),
    [monthRecords]
  );

  // Rebuild when the month, its source month, or who is already on it changes (not on every refresh)
  useEffect(() => {
    const taken = JSON.parse(takenKey).map(([empId, name]) => ({ empId, name }));
    const list = source
      ? manualSalaries
        .filter((r) => Number(r.month) === source.month && Number(r.year) === source.year)
        .filter((r) => !taken.some((t) => samePerson(t, r)))
        .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
        .map(fromRecord)
      : [];
    setRows(list);
    setExpanded(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [month, year, source?.month, source?.year, takenKey]);

  useEffect(() => {
    api.get('/hr/companies').then((res) => setCompanies(res.data?.data || [])).catch(() => setCompanies([]));
    api.get('/auth/users', { params: { limit: 1000, active: true, dropdown: true } })
      .then((res) => {
        const list = res.data.data?.users || (Array.isArray(res.data.data) ? res.data.data : []);
        setUsers(list);
        const hod = list.find((u) =>
          String(u.department || '').toLowerCase() === 'human resource'
          && String(u.position || '').toLowerCase() === 'general manager');
        setAssignedHod((prev) => prev || (hod ? hod.id || hod._id : ''));
      })
      .catch(() => setUsers([]));
  }, []);

  const willCreate = rows.filter((r) => r.checked);
  const totals = willCreate.reduce(
    (t, r) => ({ gross: t.gross + grossOf(r), net: t.net + netOf(r) }),
    { gross: 0, net: 0 }
  );
  const setRow = (key, patch) => setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const allChecked = rows.length > 0 && rows.every((r) => r.checked);
  const monthLabel = `${MONTHS[month - 1]} ${year}`;

  const handleSend = async () => {
    if (!assignedHod) { toast.error('Select GM HR'); return; }
    if (!willCreate.length) { toast.error('Tick at least one person'); return; }
    const missing = willCreate.find((r) => !String(r.name).trim() || !r.companyId);
    if (missing) { toast.error(`${missing.name || 'New person'}: name and company are required`); return; }
    if (!window.confirm(`Send ${willCreate.length} salar${willCreate.length === 1 ? 'y' : 'ies'} for ${monthLabel} (net ${fmt(totals.net)}) to GM HR for approval?`)) return;
    try {
      setSaving(true);
      const requesterSignature = user?.digitalSignature
        || (user?.firstName ? `${user.firstName} ${user.lastName || ''}`.trim() : user?.email || '');
      const res = await manualSalaryService.bulkCreate({
        month,
        year,
        assignedHod,
        requesterSignature,
        rows: willCreate.map(({ key, isNew, checked, lastStatus, ...rest }) => rest)
      });
      const { created = 0, skipped = [] } = res.data?.data || {};
      toast.success(`${created} sent to GM HR for ${monthLabel}`);
      if (skipped.length) toast(`Skipped (already on this month): ${skipped.join(', ')}`, { duration: 6000 });
      onDone();
    } catch (error) {
      toast.error(error.response?.data?.message || error.response?.data?.errors?.[0]?.msg || 'Failed to send');
    } finally {
      setSaving(false);
    }
  };

  // Month already started and nobody from last month is missing: nothing to show
  if (monthHasEntries && rows.length === 0) return null;
  // Nothing to carry over and nothing on the month: just a hint
  if (!monthHasEntries && !source) {
    return (
      <Alert severity="info" sx={{ mb: 3 }}>
        No entries for {monthLabel} and no earlier sheet to start from. Use &quot;Add Entry&quot;.
      </Alert>
    );
  }

  const cell = { py: 0.5, px: 0.5 };
  const moneyInput = { width: 92, '& input': { textAlign: 'right', py: 0.6, px: 0.75, fontSize: 13 } };
  const open = !monthHasEntries || expanded;

  return (
    <Paper variant="outlined" sx={{ mb: 3, p: 2, borderColor: 'primary.main' }}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }}>
        <Box sx={{ flex: 1 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
            {monthHasEntries
              ? `${rows.length} from ${MONTHS[source.month - 1]} ${source.year} not on ${monthLabel} yet`
              : `${monthLabel}: ready from ${MONTHS[source.month - 1]} ${source.year}`}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Untick anyone not being paid, change any amount, or add a person. Special allowance starts at 0.
            Nothing is saved until you press Send.
          </Typography>
        </Box>
        {monthHasEntries && (
          <Button
            size="small"
            onClick={() => setExpanded((v) => !v)}
            endIcon={expanded ? <CollapseIcon /> : <ExpandIcon />}
          >
            {expanded ? 'Hide' : 'Show'}
          </Button>
        )}
      </Stack>

      <Collapse in={open} unmountOnExit>
        <TableContainer sx={{ mt: 2, border: 1, borderColor: 'divider', borderRadius: 1, maxHeight: '60vh' }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell padding="checkbox">
                  <Checkbox
                    checked={allChecked}
                    indeterminate={!allChecked && rows.some((r) => r.checked)}
                    onChange={(e) => setRows((prev) => prev.map((r) => ({ ...r, checked: e.target.checked })))}
                  />
                </TableCell>
                <TableCell sx={{ minWidth: 220 }}>Person</TableCell>
                <TableCell sx={{ minWidth: 180 }}>Company</TableCell>
                {MONEY_COLS.map(([k, label]) => <TableCell key={k} align="right">{label}</TableCell>)}
                <TableCell align="right">Gross</TableCell>
                <TableCell align="right">Net</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.key} sx={{ opacity: r.checked ? 1 : 0.5 }}>
                  <TableCell padding="checkbox">
                    <Checkbox checked={r.checked} onChange={(e) => setRow(r.key, { checked: e.target.checked })} />
                  </TableCell>
                  <TableCell sx={cell}>
                    {r.isNew ? (
                      <Stack spacing={0.5}>
                        <TextField size="small" placeholder="Name *" value={r.name} onChange={(e) => setRow(r.key, { name: e.target.value })} />
                        <Stack direction="row" spacing={0.5}>
                          <TextField size="small" placeholder="Emp ID" value={r.empId} onChange={(e) => setRow(r.key, { empId: e.target.value })} />
                          <TextField size="small" placeholder="Designation" value={r.designation} onChange={(e) => setRow(r.key, { designation: e.target.value })} />
                        </Stack>
                        <TextField size="small" placeholder="Project" value={r.project} onChange={(e) => setRow(r.key, { project: e.target.value })} />
                      </Stack>
                    ) : (
                      <Box>
                        <Typography variant="body2" sx={{ fontWeight: 600 }}>{r.name}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          {[r.empId, r.designation, r.project].filter(Boolean).join(' · ') || '—'}
                        </Typography>
                        {UNTICKED_STATUSES.includes(r.lastStatus) && (
                          <Chip size="small" color="error" variant="outlined" label={`Last month: ${r.lastStatus}`} sx={{ ml: 1 }} />
                        )}
                      </Box>
                    )}
                  </TableCell>
                  <TableCell sx={cell}>
                    <TextField select size="small" fullWidth value={r.companyId} onChange={(e) => setRow(r.key, { companyId: e.target.value })}>
                      {companies.map((c) => <MenuItem key={c._id} value={c._id}>{c.name}</MenuItem>)}
                    </TextField>
                  </TableCell>
                  {MONEY_COLS.map(([k]) => (
                    <TableCell key={k} sx={cell} align="right">
                      <TextField
                        size="small" type="number" value={r[k]}
                        onChange={(e) => setRow(r.key, { [k]: e.target.value })}
                        inputProps={{ min: 0 }} sx={moneyInput}
                      />
                    </TableCell>
                  ))}
                  <TableCell sx={cell} align="right">{fmt(grossOf(r))}</TableCell>
                  <TableCell sx={{ ...cell, fontWeight: 600 }} align="right">{fmt(netOf(r))}</TableCell>
                  <TableCell sx={cell}>
                    {r.isNew && (
                      <Tooltip title="Remove this new row">
                        <IconButton size="small" color="error" onClick={() => setRows((prev) => prev.filter((x) => x.key !== r.key))}>
                          <DeleteIcon fontSize="small" />
                        </IconButton>
                      </Tooltip>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>

        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} alignItems={{ md: 'center' }} sx={{ mt: 2 }}>
          <Button startIcon={<AddIcon />} variant="outlined" onClick={() => setRows((prev) => [...prev, blankRow()])}>
            Add person
          </Button>
          <Typography variant="body2" sx={{ flex: 1 }}>
            <strong>{willCreate.length}</strong> selected · Gross <strong>{fmt(totals.gross)}</strong> · Net <strong>{fmt(totals.net)}</strong>
          </Typography>
          <TextField
            select size="small" label="GM HR (HOD)" value={assignedHod}
            onChange={(e) => setAssignedHod(e.target.value)} sx={{ minWidth: 240 }} required
          >
            {users.map((u) => <MenuItem key={u.id || u._id} value={u.id || u._id}>{userLabel(u)}</MenuItem>)}
          </TextField>
          <Button
            variant="contained" onClick={handleSend}
            disabled={saving || willCreate.length === 0}
            startIcon={saving ? <CircularProgress size={16} color="inherit" /> : <SendIcon />}
          >
            Send {willCreate.length} for approval
          </Button>
        </Stack>
      </Collapse>
    </Paper>
  );
};

export default ManualSalaryMonthPrefill;

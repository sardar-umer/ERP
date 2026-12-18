import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, Grid, IconButton, MenuItem, Paper, Stack, Tab, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, Tabs, TextField, Tooltip, Typography
} from '@mui/material';
import {
  Add as AddIcon, Edit as EditIcon, Delete as DeleteIcon, Visibility as ViewIcon, Print as PrintIcon,
  Send as SendIcon, CheckCircle as ApproveIcon, Undo as ReturnIcon, Cancel as RejectIcon, TrendingUp as TrendingUpIcon
} from '@mui/icons-material';
import { alpha, useTheme } from '@mui/material/styles';
import toast from 'react-hot-toast';
import { useAuth } from '../../../contexts/AuthContext';
import incrementApprovalService from '../../../services/incrementApprovalService';
import { DigitalSignatureImage } from '../../../components/common/DigitalSignatureImage';
import { printIncrementApproval } from '../../../utils/incrementApprovalPrint';
import {
  INCREMENT_STAGES, INCREMENT_STAGE_LABELS, incrementStatusColor, formatSheetDate, formatLongDate, formatRs,
  formatLastIncrement, formatIncrease, incrementTotals, getIncrementAuthorityCards, personName, isSignatureImage
} from '../../../utils/incrementApproval';
import IncrementApprovalForm from './IncrementApprovalForm';

const TABS = [
  { key: 'mine', label: 'Needs my action' },
  { key: 'all', label: 'All' },
  { key: 'draft', label: 'Drafts' },
  { key: 'inApproval', label: 'In approval' },
  { key: 'returned', label: 'Returned / Rejected' },
  { key: 'approved', label: 'Approved' }
];

const matchesTab = (r, key) => {
  const s = r.workflowStatus;
  switch (key) {
    case 'mine': return r.canAct || (r.isInitiator && ['Draft', 'Returned', 'Rejected by CEO'].includes(s));
    case 'draft': return s === 'Draft';
    case 'inApproval': return INCREMENT_STAGES.includes(s);
    case 'returned': return s === 'Returned' || s === 'Rejected by CEO';
    case 'approved': return s === 'Approved by CEO';
    default: return true;
  }
};

const notifyApprovalsChanged = () => {
  try { window.dispatchEvent(new Event('sgc:approvals-changed')); } catch (e) { /* ignore */ }
};

/** HR's increment sheet: Sr #, Emp.ID, Name, … After Increment Monthly Package, Remarks */
export const IncrementSheetTable = ({ record }) => {
  const theme = useTheme();
  const t = incrementTotals(record);
  const headSx = {
    fontWeight: 700, fontSize: 12, textAlign: 'center', verticalAlign: 'middle',
    bgcolor: alpha(theme.palette.text.primary, 0.12), border: `1px solid ${theme.palette.divider}`
  };
  const cellSx = { border: `1px solid ${theme.palette.divider}`, verticalAlign: 'middle' };
  return (
    <TableContainer component={Paper} variant="outlined">
      <Table size="small">
        <TableHead>
          <TableRow>
            {['Sr #', 'Emp.ID', 'Name', 'Current Designation', 'Department', 'Project', 'DOJ', 'Last Increment Date',
              'Current Monthly Package', 'After Increment Monthly Package', 'Remarks'].map((h) => (
              <TableCell key={h} sx={headSx}>{h}</TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {(record.employees || []).map((e, i) => (
            <TableRow key={e._id || i}>
              <TableCell sx={{ ...cellSx, textAlign: 'center' }}>{i + 1}</TableCell>
              <TableCell sx={{ ...cellSx, textAlign: 'center' }}>{e.employeeCode || '—'}</TableCell>
              <TableCell sx={{ ...cellSx, fontWeight: 600 }}>{e.name || '—'}</TableCell>
              <TableCell sx={cellSx}>{e.designation || '—'}</TableCell>
              <TableCell sx={cellSx}>{e.department || '—'}</TableCell>
              <TableCell sx={cellSx}>{e.project || '—'}</TableCell>
              <TableCell sx={{ ...cellSx, whiteSpace: 'nowrap' }}>{formatSheetDate(e.dateOfJoining)}</TableCell>
              <TableCell sx={{ ...cellSx, whiteSpace: 'nowrap' }}>{formatLastIncrement(e)}</TableCell>
              <TableCell sx={{ ...cellSx, textAlign: 'right', whiteSpace: 'nowrap' }}>
                {formatRs(e.currentGross)}
                <Typography variant="caption" display="block" color="text.secondary">gross per month</Typography>
              </TableCell>
              <TableCell sx={{ ...cellSx, textAlign: 'right', whiteSpace: 'nowrap' }}>
                <b>{formatRs(e.proposedGross)}</b>
                <Typography variant="caption" display="block" color="success.main">{formatIncrease(e)}</Typography>
                {e.applyStatus && (
                  <Tooltip title={e.applyNote || ''}>
                    <Chip
                      size="small"
                      sx={{ mt: 0.5, height: 20, fontSize: 11 }}
                      color={e.applyStatus === 'applied' ? 'success' : e.applyStatus === 'scheduled' ? 'info' : 'error'}
                      label={e.applyStatus === 'applied' ? 'Salary updated'
                        : e.applyStatus === 'scheduled' ? `From ${formatLongDate(record.effectiveDate)}` : 'Not applied'}
                    />
                  </Tooltip>
                )}
              </TableCell>
              <TableCell sx={{ ...cellSx, whiteSpace: 'pre-wrap', minWidth: 140 }}>{e.remarks || '—'}</TableCell>
            </TableRow>
          ))}
          <TableRow sx={{ bgcolor: alpha(theme.palette.text.primary, 0.04) }}>
            <TableCell colSpan={8} sx={{ ...cellSx, textAlign: 'right', fontWeight: 700 }}>
              Total ({t.count} {t.count === 1 ? 'employee' : 'employees'}) — monthly increase {formatRs(t.increase)}
            </TableCell>
            <TableCell sx={{ ...cellSx, textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>{formatRs(t.current)}</TableCell>
            <TableCell sx={{ ...cellSx, textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap' }}>{formatRs(t.after)}</TableCell>
            <TableCell sx={cellSx} />
          </TableRow>
        </TableBody>
      </Table>
    </TableContainer>
  );
};

const AuthorityCards = ({ record }) => {
  const theme = useTheme();
  const cards = getIncrementAuthorityCards(record);
  const colors = { approved: theme.palette.success.main, waiting: theme.palette.warning.main, pending: theme.palette.text.disabled };
  return (
    <Grid container spacing={1.5}>
      {cards.map((c) => (
        <Grid item xs={12} sm={6} md={3} key={c.key}>
          <Paper variant="outlined" sx={{ p: 1.5, height: '100%', borderTop: `3px solid ${colors[c.statusKind]}` }}>
            <Typography variant="caption" color="text.secondary" fontWeight={700}>{c.label}</Typography>
            <Typography variant="body2" fontWeight={700}>{c.statusLabel}</Typography>
            {c.at && <Typography variant="caption" color="text.secondary">{new Date(c.at).toLocaleString('en-GB')}</Typography>}
            {c.comments && (
              <Typography variant="caption" display="block" sx={{ mt: 0.5, whiteSpace: 'pre-wrap' }}><b>Remarks:</b> {c.comments}</Typography>
            )}
            {c.sig && (
              <Box sx={{ mt: 1, pt: 0.75, borderTop: `1px dashed ${theme.palette.divider}` }}>
                {isSignatureImage(c.sig)
                  ? <DigitalSignatureImage userOrPath={c.sig} alt={`${c.label} signature`} sx={{ maxHeight: 50 }} />
                  : <Typography sx={{ fontFamily: '"Brush Script MT", "Segoe Script", cursive', fontSize: 22, lineHeight: 1.2 }}>{c.sig}</Typography>}
              </Box>
            )}
          </Paper>
        </Grid>
      ))}
    </Grid>
  );
};

const ReturnFeedback = ({ record }) => {
  const theme = useTheme();
  const obs = Array.isArray(record.returnObservations) ? record.returnObservations : [];
  const history = Array.isArray(record.resubmissionHistory) ? record.resubmissionHistory : [];
  const returned = record.workflowStatus === 'Returned' || record.workflowStatus === 'Rejected by CEO';
  if (!returned && !history.length) return null;
  return (
    <Box sx={{ mt: 2 }}>
      {returned && (
        <Paper variant="outlined" sx={{ p: 1.5, mb: 1.5, borderColor: 'error.light', bgcolor: alpha(theme.palette.error.main, 0.04) }}>
          <Typography variant="subtitle2" color="error" fontWeight={700}>
            {record.workflowStatus === 'Rejected by CEO' ? 'Rejected by CEO' : `Returned by ${INCREMENT_STAGE_LABELS[record.returnedFromStatus] || 'approver'}`}
            {record.returnedBy ? ` — ${personName(record.returnedBy)}` : ''}
          </Typography>
          {record.returnComments && <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{record.returnComments}</Typography>}
          {obs.map((o, i) => (
            <Typography key={o._id || i} variant="body2" color="error.main" sx={{ mt: 0.5 }}>{i + 1}. {o.observation}</Typography>
          ))}
        </Paper>
      )}
      {history.length > 0 && (
        <Paper variant="outlined" sx={{ p: 1.5 }}>
          <Typography variant="subtitle2" fontWeight={700} gutterBottom>Return & resubmission history</Typography>
          {history.map((h, i) => (
            <Box key={i} sx={{ mb: 1.5, pl: 1.5, borderLeft: `3px solid ${theme.palette.divider}` }}>
              <Typography variant="caption" color="text.secondary">
                Returned by {h.returnedByName || INCREMENT_STAGE_LABELS[h.returnedFromStatus] || '—'}
                {h.returnedAt ? ` on ${formatLongDate(h.returnedAt)}` : ''} · resubmitted by {h.resubmittedByName || '—'}
                {h.resubmittedAt ? ` on ${formatLongDate(h.resubmittedAt)}` : ''}
              </Typography>
              {h.returnComments && <Typography variant="body2"><b>Remarks:</b> {h.returnComments}</Typography>}
              {(h.observations || []).map((o, j) => (
                <Box key={j} sx={{ ml: 1 }}>
                  <Typography variant="body2" color="error.main">{j + 1}. {o.observation}</Typography>
                  {o.response && <Typography variant="body2" color="success.main" sx={{ ml: 2 }}>Answer: {o.response}</Typography>}
                </Box>
              ))}
              {h.initiatorComment && <Typography variant="body2"><b>HR comment:</b> {h.initiatorComment}</Typography>}
            </Box>
          ))}
        </Paper>
      )}
    </Box>
  );
};

const IncrementApproval = () => {
  const theme = useTheme();
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState('mine');
  const [form, setForm] = useState({ open: false, record: null });
  const [view, setView] = useState(null);
  const [action, setAction] = useState({ type: null, record: null });
  const [comments, setComments] = useState('');
  const [agree, setAgree] = useState(false);
  const [observations, setObservations] = useState([{ observation: '', severity: 'medium' }]);
  const [busy, setBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);

  const fetchRecords = useCallback(async () => {
    setLoading(true);
    try {
      const res = await incrementApprovalService.getRecords();
      setRecords(res.data || []);
      return res.data || [];
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not load increment requests');
      return [];
    } finally {
      setLoading(false);
    }
  }, []);

  // ?open=<id> (from notifications and the CEO dashboard) opens that request
  useEffect(() => {
    (async () => {
      const list = await fetchRecords();
      const openId = new URLSearchParams(location.search).get('open');
      if (!openId) return;
      const hit = list.find((r) => r._id === openId);
      if (hit) { setView(hit); return; }
      try {
        const res = await incrementApprovalService.getRecordById(openId);
        if (res.data) setView(res.data);
      } catch (e) {
        toast.error('This increment request is not available to you');
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Land on "All" when nothing needs this user
  const counts = useMemo(() => Object.fromEntries(TABS.map((t) => [t.key, records.filter((r) => matchesTab(r, t.key)).length])), [records]);
  useEffect(() => {
    if (!loading && records.length && tab === 'mine' && counts.mine === 0) setTab('all');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, records]);

  const visible = records.filter((r) => matchesTab(r, tab));

  const refreshAfter = async (updated) => {
    notifyApprovalsChanged();
    const list = await fetchRecords();
    if (view && updated) setView(list.find((r) => r._id === updated._id) || null);
  };

  const closeView = () => {
    setView(null);
    if (new URLSearchParams(location.search).get('open')) navigate(location.pathname, { replace: true });
  };

  const openAction = (type, record) => {
    setAction({ type, record });
    setComments('');
    setAgree(false);
    setObservations([{ observation: '', severity: 'medium' }]);
  };

  const submitAction = async () => {
    const { type, record } = action;
    if (!record) return;
    const obs = observations.filter((o) => o.observation.trim());
    if (type === 'approve' && !agree) { toast.error('Please tick the confirmation'); return; }
    if (type !== 'approve' && !comments.trim() && !obs.length) { toast.error('Please write the reason'); return; }
    setBusy(true);
    try {
      const signature = user?.digitalSignature || `${user?.firstName || ''} ${user?.lastName || ''}`.trim();
      let res;
      if (type === 'approve') res = await incrementApprovalService.approve(record._id, { comments, signature });
      else if (type === 'return') res = await incrementApprovalService.returnToInitiator(record._id, { comments, observations: obs });
      else res = await incrementApprovalService.rejectByCEO(record._id, { comments, observations: obs });
      const saved = res.data;
      toast.success(
        type === 'approve'
          ? (saved.workflowStatus === 'Approved by CEO' ? `${saved.recordNumber} approved` : `${saved.recordNumber} sent to ${INCREMENT_STAGE_LABELS[saved.workflowStatus]}`)
          : `${saved.recordNumber} ${type === 'return' ? 'returned' : 'rejected'}`
      );
      setAction({ type: null, record: null });
      await refreshAfter(saved);
    } catch (e) {
      toast.error(e.response?.data?.error || 'Action failed');
    } finally {
      setBusy(false);
    }
  };

  const submitDraft = async (record) => {
    setBusy(true);
    try {
      const res = await incrementApprovalService.submitDraft(record._id);
      toast.success(`${res.data.recordNumber} sent to HOD HR`);
      await refreshAfter(res.data);
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not submit');
    } finally {
      setBusy(false);
    }
  };

  const doDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await incrementApprovalService.deleteRecord(deleteTarget._id);
      toast.success(`${deleteTarget.recordNumber} deleted`);
      setDeleteTarget(null);
      if (view?._id === deleteTarget._id) setView(null);
      await fetchRecords();
    } catch (e) {
      toast.error(e.response?.data?.error || 'Could not delete');
    } finally {
      setBusy(false);
    }
  };

  const print = async (record) => {
    const r = await printIncrementApproval(record);
    if (r && r.ok === false) toast.error(r.message || 'Unable to print');
  };

  const isDev = user?.email === 'developer@tovus.net' || user?.role === 'developer';
  const canEdit = (r) => (r.isInitiator || isDev) && ['Draft', 'Pending HOD HR', 'Returned', 'Rejected by CEO'].includes(r.workflowStatus);
  const canDelete = (r) => (r.isInitiator || isDev) && ['Draft', 'Pending HOD HR', 'Returned', 'Rejected by CEO'].includes(r.workflowStatus);

  const rowActions = (r, { inView = false } = {}) => (
    <Stack direction="row" spacing={0.5} justifyContent={inView ? 'flex-end' : 'center'} flexWrap="wrap" useFlexGap>
      {!inView && (
        <Tooltip title="View"><IconButton size="small" color="primary" onClick={() => setView(r)}><ViewIcon fontSize="small" /></IconButton></Tooltip>
      )}
      <Tooltip title="Print"><IconButton size="small" onClick={() => print(r)}><PrintIcon fontSize="small" /></IconButton></Tooltip>
      {r.canAct && (
        <>
          <Tooltip title="Approve"><IconButton size="small" color="success" onClick={() => openAction('approve', r)}><ApproveIcon fontSize="small" /></IconButton></Tooltip>
          <Tooltip title="Return to HR"><IconButton size="small" color="warning" onClick={() => openAction('return', r)}><ReturnIcon fontSize="small" /></IconButton></Tooltip>
          {r.workflowStatus === 'Forwarded to CEO' && (
            <Tooltip title="Reject"><IconButton size="small" color="error" onClick={() => openAction('reject', r)}><RejectIcon fontSize="small" /></IconButton></Tooltip>
          )}
        </>
      )}
      {r.workflowStatus === 'Draft' && (r.isInitiator || isDev) && (
        <Tooltip title="Submit to HOD HR"><span><IconButton size="small" color="primary" disabled={busy} onClick={() => submitDraft(r)}><SendIcon fontSize="small" /></IconButton></span></Tooltip>
      )}
      {canEdit(r) && (
        <Tooltip title={['Returned', 'Rejected by CEO'].includes(r.workflowStatus) ? 'Answer & resubmit' : 'Edit'}>
          <IconButton size="small" color="info" onClick={() => setForm({ open: true, record: r })}><EditIcon fontSize="small" /></IconButton>
        </Tooltip>
      )}
      {canDelete(r) && (
        <Tooltip title="Delete"><IconButton size="small" color="error" onClick={() => setDeleteTarget(r)}><DeleteIcon fontSize="small" /></IconButton></Tooltip>
      )}
    </Stack>
  );

  const actionTitle = { approve: 'Approve', return: 'Return to HR', reject: 'Reject' }[action.type] || '';

  return (
    <Box sx={{ p: { xs: 1.5, md: 3 } }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1.5} sx={{ mb: 2 }}>
        <Box>
          <Typography variant="h5" fontWeight={700} sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <TrendingUpIcon color="primary" /> Increment Approval
          </Typography>
          <Typography variant="body2" color="text.secondary">
            HOD HR → Chairman Steering Committee → Sr Director → CEO. Salaries change only after the CEO approves.
          </Typography>
        </Box>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setForm({ open: true, record: null })}>New increment request</Button>
      </Stack>

      <Paper variant="outlined" sx={{ mb: 2 }}>
        <Tabs value={tab} onChange={(e, v) => setTab(v)} variant="scrollable" scrollButtons="auto">
          {TABS.map((t) => <Tab key={t.key} value={t.key} label={`${t.label} (${counts[t.key] || 0})`} />)}
        </Tabs>
      </Paper>

      <TableContainer component={Paper} variant="outlined">
        <Table size="small">
          <TableHead>
            <TableRow sx={{ '& th': { fontWeight: 700, bgcolor: alpha(theme.palette.primary.main, 0.06) } }}>
              <TableCell>Ref No.</TableCell>
              <TableCell>Employees</TableCell>
              <TableCell align="right">Current (monthly)</TableCell>
              <TableCell align="right">After increment</TableCell>
              <TableCell align="right">Increase</TableCell>
              <TableCell>Effective</TableCell>
              <TableCell>Status</TableCell>
              <TableCell>Raised by</TableCell>
              <TableCell align="center">Actions</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading && (
              <TableRow><TableCell colSpan={9} align="center" sx={{ py: 4 }}><CircularProgress size={24} /></TableCell></TableRow>
            )}
            {!loading && visible.length === 0 && (
              <TableRow><TableCell colSpan={9} align="center" sx={{ py: 4, color: 'text.secondary' }}>No increment requests here.</TableCell></TableRow>
            )}
            {!loading && visible.map((r) => {
              const t = incrementTotals(r);
              const names = (r.employees || []).map((e) => e.name).filter(Boolean);
              return (
                <TableRow key={r._id} hover sx={r.canAct ? { bgcolor: alpha(theme.palette.warning.main, 0.06) } : undefined}>
                  <TableCell sx={{ fontWeight: 700, cursor: 'pointer', color: 'primary.main' }} onClick={() => setView(r)}>{r.recordNumber}</TableCell>
                  <TableCell>
                    <Typography variant="body2" fontWeight={600}>{names.slice(0, 2).join(', ')}{names.length > 2 ? ` +${names.length - 2} more` : ''}</Typography>
                    <Typography variant="caption" color="text.secondary">{t.count} employee{t.count === 1 ? '' : 's'}</Typography>
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{formatRs(t.current)}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap', fontWeight: 600 }}>{formatRs(t.after)}</TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap', color: 'success.main' }}>+{t.increase.toLocaleString()}</TableCell>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatLongDate(r.effectiveDate)}</TableCell>
                  <TableCell>
                    <Chip size="small" color={incrementStatusColor(r.workflowStatus)} label={r.workflowStatus}
                      variant={r.workflowStatus === 'Approved by CEO' ? 'filled' : 'outlined'} />
                    {r.canAct && <Typography variant="caption" display="block" color="warning.main" fontWeight={700}>Your approval</Typography>}
                  </TableCell>
                  <TableCell>{personName(r.initiator) || '—'}</TableCell>
                  <TableCell>{rowActions(r)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>

      {/* View */}
      <Dialog open={Boolean(view)} onClose={closeView} maxWidth="xl" fullWidth>
        {view && (
          <>
            <DialogTitle sx={{ bgcolor: alpha(theme.palette.primary.main, 0.05), borderBottom: '1px solid', borderColor: 'divider' }}>
              <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} spacing={1}>
                <Box>
                  <Typography variant="h6" fontWeight={700}>Increment Approval {view.recordNumber}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    Effective {formatLongDate(view.effectiveDate)} · raised by {personName(view.initiator) || '—'}
                    {view.createdAt ? ` on ${formatLongDate(view.createdAt)}` : ''}
                  </Typography>
                </Box>
                <Stack direction="row" spacing={1} alignItems="center">
                  <Chip color={incrementStatusColor(view.workflowStatus)} label={view.workflowStatus} />
                  {rowActions(view, { inView: true })}
                </Stack>
              </Stack>
            </DialogTitle>
            <DialogContent sx={{ pt: 2 }}>
              {view.canAct && (
                <Alert severity="warning" sx={{ my: 1.5 }}>
                  Waiting for your approval as {INCREMENT_STAGE_LABELS[view.workflowStatus]}. Use Approve or Return above.
                </Alert>
              )}
              {view.workflowStatus === 'Approved by CEO' && (() => {
                const lines = view.employees || [];
                const n = (st) => lines.filter((l) => l.applyStatus === st).length;
                if (view.applyError) {
                  return <Alert severity="error" sx={{ my: 1.5 }}>Approved, but salaries could not be updated yet: {view.applyError}. It will be retried automatically tonight.</Alert>;
                }
                if (!lines.some((l) => l.applyStatus)) return null;
                return (
                  <Alert severity={n('skipped') ? 'warning' : 'success'} sx={{ my: 1.5 }}>
                    {n('applied') > 0 && `${n('applied')} salar${n('applied') === 1 ? 'y' : 'ies'} updated and recorded in Increment History. `}
                    {n('scheduled') > 0 && `${n('scheduled')} salar${n('scheduled') === 1 ? 'y' : 'ies'} will change on ${formatLongDate(view.effectiveDate)}. `}
                    {n('skipped') > 0 && `${n('skipped')} not applied (see the red tag). `}
                    Payrolls already created are not changed.
                  </Alert>
                );
              })()}
              {view.description && <Typography variant="body2" sx={{ my: 1.5, whiteSpace: 'pre-wrap' }}>{view.description}</Typography>}
              <Box sx={{ mt: 1.5 }}><IncrementSheetTable record={view} /></Box>
              <ReturnFeedback record={view} />
              <Typography variant="subtitle2" fontWeight={700} sx={{ mt: 2.5, mb: 1 }}>Approval authorities</Typography>
              <AuthorityCards record={view} />
            </DialogContent>
            <DialogActions>
              {view.canAct && (
                <>
                  <Button color="warning" startIcon={<ReturnIcon />} onClick={() => openAction('return', view)}>Return to HR</Button>
                  {view.workflowStatus === 'Forwarded to CEO' && (
                    <Button color="error" startIcon={<RejectIcon />} onClick={() => openAction('reject', view)}>Reject</Button>
                  )}
                  <Button variant="contained" color="success" startIcon={<ApproveIcon />} onClick={() => openAction('approve', view)}>Approve</Button>
                </>
              )}
              <Button startIcon={<PrintIcon />} onClick={() => print(view)}>Print</Button>
              <Button onClick={closeView}>Close</Button>
            </DialogActions>
          </>
        )}
      </Dialog>

      {/* Approve / return / reject */}
      <Dialog open={Boolean(action.type)} onClose={busy ? undefined : () => setAction({ type: null, record: null })} maxWidth="sm" fullWidth>
        <DialogTitle>{actionTitle} — {action.record?.recordNumber}</DialogTitle>
        <DialogContent dividers>
          {action.record && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              {incrementTotals(action.record).count} employees · monthly increase {formatRs(incrementTotals(action.record).increase)} · effective {formatLongDate(action.record.effectiveDate)}
            </Typography>
          )}
          <TextField
            label={action.type === 'approve' ? 'Remarks (optional)' : 'Reason *'}
            fullWidth multiline minRows={3} value={comments} onChange={(e) => setComments(e.target.value)}
          />
          {action.type !== 'approve' && (
            <Box sx={{ mt: 2 }}>
              <Typography variant="subtitle2" gutterBottom>Observations (HR must answer each one)</Typography>
              {observations.map((o, i) => (
                <Stack direction="row" spacing={1} key={i} sx={{ mb: 1 }}>
                  <TextField size="small" fullWidth placeholder={`Observation ${i + 1}`} value={o.observation}
                    onChange={(e) => setObservations((p) => p.map((x, j) => (j === i ? { ...x, observation: e.target.value } : x)))} />
                  <TextField select size="small" sx={{ width: 120 }} value={o.severity}
                    onChange={(e) => setObservations((p) => p.map((x, j) => (j === i ? { ...x, severity: e.target.value } : x)))}>
                    {['low', 'medium', 'high', 'critical'].map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
                  </TextField>
                </Stack>
              ))}
              <Button size="small" startIcon={<AddIcon />} onClick={() => setObservations((p) => [...p, { observation: '', severity: 'medium' }])}>Add observation</Button>
            </Box>
          )}
          {action.type === 'approve' && (
            <FormControlLabel sx={{ mt: 1.5 }}
              control={<Checkbox checked={agree} onChange={(e) => setAgree(e.target.checked)} />}
              label={action.record?.workflowStatus === 'Forwarded to CEO'
                ? 'I give final approval to these increments.'
                : 'I approve these increments and confirm the details are correct.'} />
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAction({ type: null, record: null })} disabled={busy}>Cancel</Button>
          <Button variant="contained" disabled={busy || (action.type === 'approve' && !agree)}
            color={action.type === 'approve' ? 'success' : action.type === 'return' ? 'warning' : 'error'} onClick={submitAction}>
            {busy ? 'Please wait…' : actionTitle}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Delete */}
      <Dialog open={Boolean(deleteTarget)} onClose={() => setDeleteTarget(null)} maxWidth="xs" fullWidth>
        <DialogTitle>Delete {deleteTarget?.recordNumber}?</DialogTitle>
        <DialogContent dividers><Typography variant="body2">This increment request will be deleted. This cannot be undone.</Typography></DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteTarget(null)} disabled={busy}>Cancel</Button>
          <Button color="error" variant="contained" onClick={doDelete} disabled={busy}>Delete</Button>
        </DialogActions>
      </Dialog>

      <IncrementApprovalForm
        open={form.open}
        record={form.record}
        onClose={() => setForm({ open: false, record: null })}
        onSaved={async (saved) => {
          setForm({ open: false, record: null });
          await refreshAfter(saved);
          if (saved.workflowStatus === 'Draft') setTab('draft');
        }}
      />
    </Box>
  );
};

export default IncrementApproval;

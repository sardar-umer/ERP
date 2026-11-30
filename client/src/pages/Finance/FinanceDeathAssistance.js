import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Grid,
  IconButton, InputAdornment, Paper, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow,
  Tabs, TextField, Tooltip, Typography
} from '@mui/material';
import {
  AttachFile as AttachIcon, Close as CloseIcon, OpenInNew as OpenIcon, Print as PrintIcon, Refresh as RefreshIcon,
  Search as SearchIcon, VolunteerActivism as AssistIcon
} from '@mui/icons-material';
import { useNavigate, useSearchParams } from 'react-router-dom';
import api from '../../services/api';
import FinanceCompanyPageHeader from '../../components/Finance/FinanceCompanyPageHeader';
import { useFinanceCompanyReload } from '../../hooks/useFinanceCompanyReload';
import { getImageUrl } from '../../utils/imageService';
import { printDeathAssistance } from '../../utils/deathAssistancePrint';

/**
 * Finance → Death Assistance (read-only): every case HR records, from the moment it is created.
 * HR sends it to Finance, which creates the payable bill; Finance pays it from Payables.
 */

const STATUS_COLOR = { Draft: 'default', 'Pending Finance': 'warning', Paid: 'success' };
const TABS = [
  { value: 'all', label: 'All' },
  { value: 'Draft', label: 'Draft (with HR)' },
  { value: 'Pending Finance', label: 'Pending Finance' },
  { value: 'Paid', label: 'Paid' }
];
const pkr = (n) => `PKR ${(Number(n) || 0).toLocaleString('en-PK')}`;
const fmtDate = (d) => {
  if (!d) return '—';
  const x = new Date(d);
  return Number.isNaN(x.getTime()) ? '—' : x.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};
const person = (u) => (u && typeof u === 'object' ? [u.firstName, u.lastName].filter(Boolean).join(' ') : '');
const payee = (c) => `${c.recipientName || 'Family'}${c.recipientRelation ? ` (${c.recipientRelation})` : ''}`;
const DirectChip = () => <Chip size="small" color="info" label="Direct Approval" />;

const Field = ({ label, children }) => (
  <Grid item xs={6} md={4}>
    <Typography variant="caption" color="text.secondary">{label}</Typography>
    <Typography variant="body2" fontWeight={600}>{children || '—'}</Typography>
  </Grid>
);

const CaseDialog = ({ id, onClose }) => {
  const navigate = useNavigate();
  const [c, setC] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!id) return;
    setC(null);
    setError('');
    api.get(`/finance/death-assistance/${id}`)
      .then((r) => setC(r.data?.data || null))
      .catch((e) => setError(e.response?.data?.message || 'Could not load the case'));
  }, [id]);

  return (
    <Dialog open={Boolean(id)} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
        <span>{c ? `${c.caseNumber} — late ${c.employeeName}` : 'Death Assistance'}</span>
        <Stack direction="row" alignItems="center" gap={1}>
          {c && <DirectChip />}
          {c && <Chip label={c.status} color={STATUS_COLOR[c.status] || 'default'} />}
          <IconButton size="small" onClick={onClose}><CloseIcon fontSize="small" /></IconButton>
        </Stack>
      </DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error">{error}</Alert>}
        {!c && !error && <Box p={4} textAlign="center"><CircularProgress size={28} /></Box>}
        {c && (
          <>
            {c.status === 'Draft' && (
              <Alert severity="info" sx={{ mb: 2 }}>With HR — the payable bill is created when HR sends it to Finance.</Alert>
            )}
            <Typography variant="subtitle2" sx={{ mb: 1 }}>Late employee</Typography>
            <Grid container spacing={1.5}>
              <Field label="Name">{c.employeeName}</Field>
              <Field label="Employee #">{c.employeeCode}</Field>
              <Field label="Date of death">{fmtDate(c.dateOfDeath)}</Field>
              <Field label="Designation">{c.designation}</Field>
              <Field label="Department">{c.department}</Field>
              <Field label="Location">{c.location}</Field>
            </Grid>
            <Divider sx={{ my: 2 }} />
            <Typography variant="subtitle2" sx={{ mb: 1 }}>Paid to</Typography>
            <Grid container spacing={1.5}>
              <Field label="Family member">{payee(c)}</Field>
              <Field label="CNIC">{c.recipientCnic}</Field>
              <Field label="Phone">{c.recipientPhone}</Field>
              <Field label="Amount">{pkr(c.amount)}</Field>
              <Field label="Payment method">{c.paymentMethod}</Field>
              <Field label="Company">{c.companyName}</Field>
              {c.paymentMethod !== 'Cash' && <Field label="Bank">{[c.bankName, c.accountTitle, c.accountNumber].filter(Boolean).join(' / ')}</Field>}
            </Grid>
            <Divider sx={{ my: 2 }} />
            <Typography variant="subtitle2" sx={{ mb: 1 }}>Finance</Typography>
            <Grid container spacing={1.5}>
              <Field label="Created by HR">{`${fmtDate(c.createdAt)}${person(c.createdBy) ? ` · ${person(c.createdBy)}` : ''}`}</Field>
              <Field label="Sent to Finance">{c.financePostedAt ? `${fmtDate(c.financePostedAt)}${person(c.financePostedBy) ? ` · ${person(c.financePostedBy)}` : ''}` : ''}</Field>
              <Field label="Finance bill">{c.financeApBillNumber}</Field>
              <Field label="Paid">{fmtDate(c.paidAt)}</Field>
            </Grid>
            {c.remarks && <Typography variant="body2" sx={{ mt: 1.5 }}><b>Remarks:</b> {c.remarks}</Typography>}
            <Typography variant="subtitle2" sx={{ mt: 2, mb: 1 }}>Attachments</Typography>
            <Stack direction="row" gap={1} flexWrap="wrap">
              {(c.documents || []).length === 0 && <Typography variant="body2" color="text.secondary">None yet.</Typography>}
              {(c.documents || []).map((d) => (
                <Chip key={d._id} size="small" icon={<AttachIcon />} label={d.name} component="a"
                  href={getImageUrl(d.filePath)} target="_blank" rel="noopener noreferrer" clickable />
              ))}
            </Stack>
            {(c.history || []).length > 0 && (
              <>
                <Typography variant="subtitle2" sx={{ mt: 2, mb: 0.5 }}>History</Typography>
                {c.history.map((h, i) => (
                  <Typography key={h._id || i} variant="body2" color="text.secondary">
                    {fmtDate(h.at)} — {h.action}{person(h.by) ? ` · ${person(h.by)}` : ''}
                  </Typography>
                ))}
              </>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions>
        {c && <Button startIcon={<PrintIcon />} onClick={() => printDeathAssistance(c)}>Print</Button>}
        <Box sx={{ flex: 1 }} />
        {c?.financeApBillId && (
          <Button variant="contained" startIcon={<OpenIcon />}
            onClick={() => navigate(`/finance/payables-hub/document/bill/${c.financeApBillId}`)}>
            Open bill in Payables
          </Button>
        )}
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
};

const FinanceDeathAssistance = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('all');
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [openId, setOpenId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/finance/death-assistance');
      setRows(res.data?.data || []);
    } catch (e) {
      setError(e.response?.data?.message || 'Failed to load death assistance cases');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useFinanceCompanyReload(load, { skipInitial: true });

  // /finance/death-assistance?open=<id> (link from the notification) opens that case
  useEffect(() => {
    const id = searchParams.get('open');
    if (!id) return;
    setOpenId(id);
    searchParams.delete('open');
    setSearchParams(searchParams, { replace: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const fromD = from ? new Date(`${from}T00:00:00`) : null;
    const toD = to ? new Date(`${to}T23:59:59`) : null;
    return rows.filter((r) => {
      if (tab !== 'all' && r.status !== tab) return false;
      if (q && !`${r.caseNumber} ${r.employeeName} ${r.employeeCode} ${r.recipientName}`.toLowerCase().includes(q)) return false;
      const at = r.createdAt ? new Date(r.createdAt) : null;
      if (fromD && (!at || at < fromD)) return false;
      if (toD && (!at || at > toD)) return false;
      return true;
    });
  }, [rows, tab, search, from, to]);

  const totals = useMemo(() => filtered.reduce((t, r) => ({
    amount: t.amount + (Number(r.amount) || 0),
    unpaid: t.unpaid + (r.status === 'Paid' ? 0 : Number(r.amount) || 0)
  }), { amount: 0, unpaid: 0 }), [filtered]);
  const countOf = (v) => (v === 'all' ? rows.length : rows.filter((r) => r.status === v).length);

  return (
    <Box sx={{ p: { xs: 1, md: 3 } }}>
      <FinanceCompanyPageHeader title="Death Assistance" icon={AssistIcon}>
        <Button variant="outlined" startIcon={<RefreshIcon />} onClick={load} disabled={loading}>Refresh</Button>
      </FinanceCompanyPageHeader>

      <Alert severity="info" sx={{ mb: 2 }}>
        Financial assistance to the families of employees who passed away (Direct Approval). View only — HR records the
        cases and sends them to Finance; pay the bill from Payables.
      </Alert>
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}

      <Paper variant="outlined">
        <Box sx={{ bgcolor: 'grey.100' }}>
          <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" scrollButtons="auto">
            {TABS.map((t) => <Tab key={t.value} value={t.value} label={`${t.label} (${countOf(t.value)})`} />)}
          </Tabs>
        </Box>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ p: 2 }} alignItems={{ md: 'center' }}>
          <TextField size="small" placeholder="Search case, employee or family member" value={search}
            onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 280 }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
          <TextField size="small" type="date" label="Created from" InputLabelProps={{ shrink: true }} value={from} onChange={(e) => setFrom(e.target.value)} />
          <TextField size="small" type="date" label="Created to" InputLabelProps={{ shrink: true }} value={to} onChange={(e) => setTo(e.target.value)} />
          <Box sx={{ flex: 1 }} />
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Chip label={`${filtered.length} cases`} />
            <Chip label={`Total ${pkr(totals.amount)}`} color="primary" variant="outlined" />
            <Chip label={`Unpaid ${pkr(totals.unpaid)}`} color="warning" variant="outlined" />
          </Stack>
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
                  <TableCell>Late employee</TableCell>
                  <TableCell>Paid to</TableCell>
                  <TableCell align="right">Amount</TableCell>
                  <TableCell>Approval</TableCell>
                  <TableCell>Created</TableCell>
                  <TableCell>Finance bill</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {filtered.map((r) => (
                  <TableRow key={r._id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpenId(r._id)}>
                    <TableCell sx={{ fontWeight: 600 }}>{r.caseNumber}</TableCell>
                    <TableCell>
                      <Typography variant="body2" fontWeight={600}>{r.employeeName}</Typography>
                      <Typography variant="caption" color="text.secondary">{[r.employeeCode, r.designation].filter(Boolean).join(' · ')}</Typography>
                    </TableCell>
                    <TableCell>{payee(r)}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{pkr(r.amount)}</TableCell>
                    <TableCell><DirectChip /></TableCell>
                    <TableCell>
                      <Typography variant="body2">{fmtDate(r.createdAt)}</Typography>
                      <Typography variant="caption" color="text.secondary">{person(r.createdBy)}</Typography>
                    </TableCell>
                    <TableCell>{r.financeApBillNumber || '—'}</TableCell>
                    <TableCell><Chip size="small" label={r.status === 'Draft' ? 'With HR' : r.status} color={STATUS_COLOR[r.status] || 'default'} /></TableCell>
                    <TableCell align="right" onClick={(e) => e.stopPropagation()}>
                      <Tooltip title="Print"><IconButton size="small" onClick={() => printDeathAssistance(r)}><PrintIcon fontSize="small" /></IconButton></Tooltip>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Paper>

      <CaseDialog id={openId} onClose={() => setOpenId(null)} />
    </Box>
  );
};

export default FinanceDeathAssistance;

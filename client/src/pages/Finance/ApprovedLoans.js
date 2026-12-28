import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Divider,
  FormControl, Grid, InputAdornment, InputLabel, MenuItem, Paper, Select, Stack, Tab, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, Tabs, TextField, Typography
} from '@mui/material';
import {
  AssignmentTurnedIn as ApprovedIcon,
  Refresh as RefreshIcon,
  Search as SearchIcon,
  PictureAsPdf as PdfIcon
} from '@mui/icons-material';
import { useNavigate, useSearchParams } from 'react-router-dom';
import api from '../../services/api';
import FinanceCompanyPageHeader from '../../components/Finance/FinanceCompanyPageHeader';
import { useFinanceCompanyReload } from '../../hooks/useFinanceCompanyReload';
import { loanApprovalSteps } from '../../components/HR/LoanWorkflow';
import LoanAttachments from '../../components/HR/LoanAttachments';
import { downloadLoanDetailPDF } from '../../utils/loanDetailPDF';

/**
 * Finance → Approved Employee Loans: read-only list of loans the CEO approved or that were activated
 * through Loan – Direct Approval (plus older loans approved before the approval chain).
 */

const formatPKR = (n) => `PKR ${(Number(n) || 0).toLocaleString('en-PK', { maximumFractionDigits: 0 })}`;
const formatDate = (d) => {
  if (!d) return '—';
  const x = new Date(d);
  return Number.isNaN(x.getTime()) ? '—' : x.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};
const formatDateTime = (d) => (d ? new Date(d).toLocaleString('en-GB', {
  day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
}) : '');

const TYPE_TABS = [
  { value: 'all', label: 'All' },
  { value: 'ceo', label: 'CEO approved' },
  { value: 'direct', label: 'Direct Approval' },
  { value: 'other', label: 'Before approval chain' }
];
const TYPE_CHIP = {
  ceo: { label: 'CEO approved', color: 'success' },
  direct: { label: 'Direct Approval', color: 'info' },
  other: { label: 'Before approval chain', color: 'default' }
};
const STATUS_COLOR = { Approved: 'warning', 'Pending Finance': 'warning', Disbursed: 'info', Active: 'success', Completed: 'default', Defaulted: 'error' };
const STATUSES = ['Pending Finance', 'Approved', 'Disbursed', 'Active', 'Completed', 'Defaulted'];

const empName = (e) => [e?.firstName, e?.lastName].filter(Boolean).join(' ').trim() || e?.employeeId || '—';

const LoanDetailDialog = ({ loanId, onClose }) => {
  const [loan, setLoan] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!loanId) return;
    setLoan(null);
    setError('');
    api.get(`/finance/approved-loans/${loanId}`)
      .then((res) => setLoan(res.data?.data || null))
      .catch((err) => setError(err.response?.data?.message || 'Could not load the loan'));
  }, [loanId]);

  const emp = loan?.employee || {};
  const type = loan ? TYPE_CHIP[loan.approvalType] : null;
  const figures = loan ? [
    ['Loan Amount', formatPKR(loan.loanAmount)],
    ...(loan.donationAmount > 0 ? [['Donation (not recovered)', formatPKR(loan.donationAmount)]] : []),
    ['Term', `${loan.loanTerm || 0} months`],
    ['Monthly Installment', formatPKR(loan.monthlyInstallment)],
    ['Total Payable', formatPKR(loan.totalPayable)],
    ['Paid So Far', formatPKR(loan.totalPaid)],
    ['Outstanding', formatPKR(loan.outstandingBalance)]
  ] : [];

  return (
    <Dialog open={Boolean(loanId)} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, flexWrap: 'wrap' }}>
        <Box>
          <Typography variant="h6" component="div">{loan ? empName(emp) : 'Loan'}</Typography>
          {loan && (
            <Typography variant="body2" color="text.secondary">
              {[emp.employeeId, emp.placementDepartment?.name || emp.department?.name, `${loan.loanType || ''} loan`].filter(Boolean).join(' · ')}
            </Typography>
          )}
        </Box>
        {loan && (
          <Stack direction="row" spacing={1}>
            {type && <Chip label={type.label} color={type.color} />}
            <Chip label={loan.status} color={STATUS_COLOR[loan.status] || 'default'} variant="outlined" />
          </Stack>
        )}
      </DialogTitle>
      <DialogContent dividers>
        {error && <Alert severity="error">{error}</Alert>}
        {!loan && !error && <Box p={4} textAlign="center"><CircularProgress size={28} /></Box>}
        {loan && (
          <>
            <Grid container spacing={1.5} sx={{ mb: 2 }}>
              {figures.map(([label, v]) => (
                <Grid item xs={6} md={4} key={label}>
                  <Paper variant="outlined" sx={{ p: 1.25, bgcolor: label === 'Loan Amount' ? 'tint.yellow' : undefined }}>
                    <Typography variant="caption" color="text.secondary">{label}</Typography>
                    <Typography variant="body1" fontWeight={label === 'Loan Amount' ? 700 : 600}>{v}</Typography>
                  </Paper>
                </Grid>
              ))}
            </Grid>
            <Stack spacing={0.5} sx={{ mb: 1 }}>
              {loan.purpose && <Typography variant="body2"><b>Purpose:</b> {loan.purpose}</Typography>}
              <Typography variant="body2">
                <b>Approved:</b> {[loan.approvedByName, formatDate(loan.approvedAt)].filter((x) => x && x !== '—').join(' · ') || '—'}
              </Typography>
              {loan.financeApBillNumber && <Typography variant="body2"><b>Finance bill:</b> {loan.financeApBillNumber}{loan.status === 'Pending Finance' ? ' — waiting for payment (pay it from Payables)' : ''}</Typography>}
              <Typography variant="body2"><b>Disbursed:</b> {formatDate(loan.disbursementDate)}</Typography>
              {loan.guarantor?.name && <Typography variant="body2"><b>Guarantor:</b> {loan.guarantor.name}</Typography>}
            </Stack>

            <Typography variant="subtitle2" sx={{ mt: 2, mb: 0.5 }}>Attachments</Typography>
            <LoanAttachments documents={loan.documents || []} />

            <Divider sx={{ my: 2 }} />
            <Typography variant="subtitle2" sx={{ mb: 1.5 }}>Approval trail</Typography>
            {loan.isOngoingLoan && !loan.forwardedAt && !loan.directApproval ? (
              <Typography variant="body2" color="text.secondary">Loan entered from before the ERP approval chain.</Typography>
            ) : (
              <Stack spacing={1}>
                {loanApprovalSteps(loan).map((st) => (
                  <Paper key={st.label} variant="outlined"
                    sx={{ p: 1.25, borderLeft: 4, borderLeftColor: st.done ? 'success.main' : st.current ? 'warning.main' : 'grey.300' }}>
                    <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
                      <Typography variant="body2" fontWeight={700}>{st.label}</Typography>
                      <Chip size="small" label={st.done ? 'Done' : st.current ? 'Waiting' : 'Not yet'}
                        color={st.done ? 'success' : st.current ? 'warning' : 'default'} variant={st.done ? 'filled' : 'outlined'} />
                    </Stack>
                    <Typography variant="body2" color="text.secondary">
                      {[st.by, st.at ? formatDateTime(st.at) : ''].filter(Boolean).join(' · ') || '—'}
                    </Typography>
                    {st.note ? <Typography variant="body2" sx={{ mt: 0.5 }}>“{st.note}”</Typography> : null}
                  </Paper>
                ))}
              </Stack>
            )}

            {loan.loanSchedule?.length > 0 && (
              <>
                <Divider sx={{ my: 2 }} />
                <Typography variant="subtitle2" sx={{ mb: 1 }}>Installment schedule</Typography>
                <TableContainer component={Paper} variant="outlined" sx={{ maxHeight: 320 }}>
                  <Table size="small" stickyHeader>
                    <TableHead>
                      <TableRow>
                        <TableCell>#</TableCell>
                        <TableCell>Due Date</TableCell>
                        <TableCell align="right">Amount</TableCell>
                        <TableCell align="right">Paid</TableCell>
                        <TableCell align="right">Balance</TableCell>
                        <TableCell>Status</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {loan.loanSchedule.map((row, i) => (
                        <TableRow key={row._id || i}>
                          <TableCell>{row.installmentNumber || i + 1}</TableCell>
                          <TableCell>{formatDate(row.dueDate)}</TableCell>
                          <TableCell align="right">{formatPKR(row.amount)}</TableCell>
                          <TableCell align="right">{formatPKR(row.paidAmount)}</TableCell>
                          <TableCell align="right">{formatPKR(row.balance)}</TableCell>
                          <TableCell>
                            <Chip size="small" label={row.status} variant="outlined"
                              color={row.status === 'Paid' ? 'success' : row.status === 'Overdue' ? 'error' : 'default'} />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </>
            )}
          </>
        )}
      </DialogContent>
      <DialogActions>
        {loan && (
          <Button startIcon={<PdfIcon />} onClick={() => downloadLoanDetailPDF(loan)}>Download PDF</Button>
        )}
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  );
};

const ApprovedLoans = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [type, setType] = useState('all');
  const navigate = useNavigate();
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [openId, setOpenId] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/finance/approved-loans');
      setRows(res.data?.data || []);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load approved loans');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useFinanceCompanyReload(load, { skipInitial: true });

  // /finance/approved-loans?open=<id> (link from the notification) opens that loan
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
      if (type !== 'all' && r.approvalType !== type) return false;
      if (status !== 'all' && r.status !== status) return false;
      if (q && !`${r.employee?.name} ${r.employee?.employeeId} ${r.employee?.department}`.toLowerCase().includes(q)) return false;
      const at = r.approvedAt ? new Date(r.approvedAt) : null;
      if (fromD && (!at || at < fromD)) return false;
      if (toD && (!at || at > toD)) return false;
      return true;
    });
  }, [rows, type, status, search, from, to]);

  const totals = useMemo(() => filtered.reduce((t, r) => ({
    amount: t.amount + (Number(r.loanAmount) || 0),
    donation: t.donation + (Number(r.donationAmount) || 0),
    outstanding: t.outstanding + (Number(r.outstandingBalance) || 0)
  }), { amount: 0, donation: 0, outstanding: 0 }), [filtered]);

  const countOf = (v) => (v === 'all' ? rows.length : rows.filter((r) => r.approvalType === v).length);

  return (
    <Box sx={{ p: { xs: 1, md: 3 } }}>
      <FinanceCompanyPageHeader title="Approved Employee Loans" icon={ApprovedIcon}>
        <Button variant="outlined" startIcon={<RefreshIcon />} onClick={load} disabled={loading}>Refresh</Button>
      </FinanceCompanyPageHeader>

      <Alert severity="info" sx={{ mb: 2 }}>
        Employee loans approved by the CEO or through Loan – Direct Approval. Each approved loan comes with a bill to the
        employee: pay it from <b>Payables</b> (type “Employee loans (HR)”). Once paid, the loan is Active and payroll
        deducts installments from the start month HR chose, not before the month it is paid.
      </Alert>
      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}

      <Paper variant="outlined">
        <Box sx={{ bgcolor: 'grey.100' }}>
          <Tabs value={type} onChange={(_, v) => setType(v)} variant="scrollable" scrollButtons="auto">
            {TYPE_TABS.map((t) => <Tab key={t.value} value={t.value} label={`${t.label} (${countOf(t.value)})`} />)}
          </Tabs>
        </Box>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ p: 2 }} alignItems={{ md: 'center' }}>
          <TextField size="small" placeholder="Search employee, ID or department" value={search}
            onChange={(e) => setSearch(e.target.value)} sx={{ minWidth: 260 }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }} />
          <FormControl size="small" sx={{ minWidth: 150 }}>
            <InputLabel>Status</InputLabel>
            <Select label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
              <MenuItem value="all">All statuses</MenuItem>
              {STATUSES.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
            </Select>
          </FormControl>
          <TextField size="small" type="date" label="Approved from" InputLabelProps={{ shrink: true }} value={from} onChange={(e) => setFrom(e.target.value)} />
          <TextField size="small" type="date" label="Approved to" InputLabelProps={{ shrink: true }} value={to} onChange={(e) => setTo(e.target.value)} />
          <Box sx={{ flex: 1 }} />
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Chip label={`${filtered.length} loans`} />
            <Chip label={`Amount ${formatPKR(totals.amount)}`} color="primary" variant="outlined" />
            {totals.donation > 0 && <Chip label={`Donation ${formatPKR(totals.donation)}`} variant="outlined" />}
            <Chip label={`Outstanding ${formatPKR(totals.outstanding)}`} color="warning" variant="outlined" />
          </Stack>
        </Stack>

        {loading ? (
          <Box p={4} textAlign="center"><CircularProgress size={28} /></Box>
        ) : filtered.length === 0 ? (
          <Box p={4} textAlign="center"><Typography color="text.secondary">No approved loans here.</Typography></Box>
        ) : (
          <TableContainer sx={{ overflowX: 'auto' }}>
            <Table size="small" sx={{ minWidth: 1100 }}>
              <TableHead>
                <TableRow sx={{ '& th': { fontWeight: 700, bgcolor: 'grey.50' } }}>
                  <TableCell>Employee</TableCell>
                  <TableCell>Loan Type</TableCell>
                  <TableCell align="right">Amount</TableCell>
                  <TableCell align="right">Donation</TableCell>
                  <TableCell align="right">Term</TableCell>
                  <TableCell align="right">Monthly</TableCell>
                  <TableCell align="right">Outstanding</TableCell>
                  <TableCell>Approved</TableCell>
                  <TableCell>Status</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {filtered.map((r) => {
                  const chip = TYPE_CHIP[r.approvalType] || TYPE_CHIP.other;
                  return (
                    <TableRow key={r._id} hover sx={{ cursor: 'pointer' }} onClick={() => setOpenId(r._id)}>
                      <TableCell>
                        <Typography variant="body2" fontWeight={600}>{r.employee?.name}</Typography>
                        <Typography variant="caption" color="text.secondary">
                          {[r.employee?.employeeId, r.employee?.department].filter(Boolean).join(' · ')}
                        </Typography>
                      </TableCell>
                      <TableCell>{r.loanType}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{formatPKR(r.loanAmount)}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{r.donationAmount > 0 ? formatPKR(r.donationAmount) : '—'}</TableCell>
                      <TableCell align="right">{r.loanTerm} mo</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{formatPKR(r.monthlyInstallment)}</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{formatPKR(r.outstandingBalance)}</TableCell>
                      <TableCell>
                        <Chip size="small" label={chip.label} color={chip.color} sx={{ mb: 0.5 }} />
                        <Typography variant="caption" display="block" color="text.secondary">
                          {[r.approvedByName, formatDate(r.approvedAt)].filter((x) => x && x !== '—').join(' · ') || '—'}
                        </Typography>
                      </TableCell>
                      <TableCell>
                        <Chip size="small" label={r.status} color={STATUS_COLOR[r.status] || 'default'} variant="outlined" />
                        {r.status === 'Pending Finance' && r.financeApBillNumber && (
                          <Button size="small" sx={{ display: 'block', mt: 0.5, p: 0, minWidth: 0 }}
                            onClick={(e) => { e.stopPropagation(); navigate('/finance/payables-hub'); }}>
                            Pay {r.financeApBillNumber}
                          </Button>
                        )}
                        {r.status === 'Pending Finance' && !r.financeApBillNumber && (
                          <Typography variant="caption" display="block" color="error.main">{r.financePostError || 'No bill yet — HR to send again'}</Typography>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Paper>

      <LoanDetailDialog loanId={openId} onClose={() => setOpenId(null)} />
    </Box>
  );
};

export default ApprovedLoans;

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Accordion, AccordionDetails, AccordionSummary, Alert, Box, Button, Chip, CircularProgress, FormControl, Grid, InputAdornment, InputLabel, MenuItem, Paper, Select,
  Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TablePagination, TableRow, Tabs, TextField,
  Tooltip, Typography
} from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { ExpandMore as ExpandIcon, MenuBook as BooksIcon, Refresh as RefreshIcon, Search as SearchIcon, Sync as SyncIcon, School as SchoolIcon, AccountTree as MappingIcon } from '@mui/icons-material';
import api from '../../services/api';
import SchoolMappingDialog from '../../components/Finance/SchoolMappingDialog';
import SchoolReport from '../../components/Finance/SchoolReport';
import SchoolPostingDialog from '../../components/Finance/SchoolPostingDialog';

/**
 * Finance → School Receivables (TIGES): what the hourly sync copied from the school system, the mapping to
 * Tovus accounts, and "Post to the books" (preview first, then post).
 */

const formatPKR = (n) => `PKR ${(Number(n) || 0).toLocaleString('en-PK', { maximumFractionDigits: 0 })}`;
const formatAmount = (n) => (Number(n) || 0).toLocaleString('en-PK', { maximumFractionDigits: 0 });
const formatDate = (d) => {
  if (!d) return '—';
  const x = new Date(d);
  return Number.isNaN(x.getTime()) ? '—' : x.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};
const formatDateTime = (d) => (d ? new Date(d).toLocaleString('en-GB', {
  day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
}) : '—');

const formatMonth = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

const STATUS_COLOR = {
  paid: 'success', partial: 'warning', unpaid: 'default', cancelled: 'error',
  active: 'success', reversed: 'error', suspense: 'warning', left: 'default'
};
const StatusChip = ({ value }) => (value
  ? <Chip size="small" label={value} color={STATUS_COLOR[value] || 'default'} variant="outlined" />
  : '—');

const TABS = [
  { value: 'vouchers', label: 'Fee Vouchers', month: true, statuses: ['unpaid', 'partial', 'paid', 'cancelled'] },
  { value: 'payments', label: 'Received', month: true, statuses: ['active', 'suspense', 'reversed'] },
  { value: 'suspense', label: 'Suspense', month: true, statuses: [] },
  { value: 'adjustments', label: 'Adjustments', month: true, statuses: ['active', 'reversed', 'cancelled'] },
  { value: 'opening-balances', label: 'Opening Balances', statuses: [] },
  { value: 'students', label: 'Students', statuses: ['active', 'left'] }
];

const BookedCell = ({ row }) => (row.booked
  ? <Chip size="small" color="success" variant="outlined" clickable component={RouterLink} to={`/finance/vouchers/${row.booked.journalEntryId}`} label={row.booked.entryNumber || 'Booked'} />
  : <Typography variant="body2" color="text.secondary">—</Typography>);
const BOOKED = { label: 'In the books', render: (r) => <BookedCell row={r} /> };

const campusLabel = (campuses, code) => {
  if (!code) return 'No campus';
  const c = campuses.find((x) => x.code === code);
  return c ? `${code} · ${c.name.replace(/^TIGES\s*-\s*/i, '')}` : code;
};

const BankCell = ({ row }) => {
  if (row.mode === 'cash') return <Typography variant="body2">Cash</Typography>;
  if (!row.bankAccountNumber) return <Chip size="small" color="warning" label="No bank account" />;
  return (
    <Box>
      <Typography variant="body2">{row.bankName || '—'} …{String(row.bankAccountNumber).slice(-4)}</Typography>
      {row.tovusBankAccount
        ? <Typography variant="caption" color="text.secondary">Tovus {row.tovusBankAccount}</Typography>
        : <Typography variant="caption" color="error">Not linked in Tovus</Typography>}
    </Box>
  );
};

const FeeDetail = ({ row }) => (
  <Box>
    {(row.feeHeads || []).map((h, i) => <div key={`${h.code || h.head}-${i}`}>{h.head}: {formatAmount(h.amount)}</div>)}
    {row.discount > 0 && <div>Discount: {formatAmount(row.discount)}</div>}
    <div>Due date: {formatDate(row.dueDate)}</div>
  </Box>
);

const COLUMNS = {
  // Same layout as the school's own voucher report (it does not send the class)
  vouchers: [
    { label: 'Voucher #', render: (r) => <Typography variant="body2" fontWeight={600}>{r.voucherNumber}</Typography> },
    {
      label: 'Student',
      render: (r) => (
        <>
          <Typography variant="body2" fontWeight={600}>{r.studentName || r.studentId}</Typography>
          {r.rollNumber && <Typography variant="caption" color="text.secondary">Roll: {r.rollNumber}</Typography>}
        </>
      )
    },
    { label: 'Campus', campus: true },
    { label: 'Fee month', render: (r) => (r.feeMonth ? formatMonth(r.feeMonth) : '—') },
    { label: 'Generated date', render: (r) => formatDate(r.issueDate) },
    { label: 'Payment date', render: (r) => formatDate(r.figures?.paidOn) },
    { label: 'Current fee', align: 'right', total: 'fee', render: (r) => <Tooltip title={<FeeDetail row={r} />}><span>{formatAmount(r.amount)}</span></Tooltip> },
    { label: 'Arrears', align: 'right', total: 'arrears', repeats: true, render: (r) => formatAmount(r.figures?.arrears) },
    { label: 'Total due', align: 'right', total: 'totalDue', repeats: true, render: (r) => <b>{formatAmount(r.figures?.totalDue)}</b> },
    {
      label: 'Paid amount',
      align: 'right',
      total: 'paid',
      render: (r) => (
        <>
          <Typography variant="body2" fontWeight={600} color="success.main">{formatAmount(r.figures?.paid)}</Typography>
          {r.figures?.paidElsewhere && <Typography variant="caption" color="text.secondary">Fee settled on another voucher</Typography>}
        </>
      )
    },
    {
      label: 'Balance',
      align: 'right',
      total: 'balance',
      repeats: true,
      render: (r) => <Typography variant="body2" fontWeight={600} color={r.figures?.balance > 0 ? 'error.main' : 'success.main'}>{formatAmount(r.figures?.balance)}</Typography>
    },
    { label: 'Status', render: (r) => <StatusChip value={r.status} /> },
    {
      label: 'Bank / FT #',
      render: (r) => (r.figures?.receipts?.length ? r.figures.receipts.map((x) => (
        <Box key={`${x.bank}|${x.reference}`}>
          <Typography variant="body2">{x.bank || '—'}</Typography>
          <Typography variant="caption" color="text.secondary">{x.reference}</Typography>
        </Box>
      )) : '—')
    },
    BOOKED
  ],
  payments: [
    { label: 'Receipt #', render: (r) => r.paymentId },
    { label: 'Student', render: (r) => (r.status === 'suspense' ? 'Not matched yet' : r.studentName || r.studentId) },
    { label: 'Campus', campus: true },
    { label: 'Received date', render: (r) => formatDate(r.receivedDate) },
    { label: 'Vouchers', render: (r) => (r.voucherNumbers || []).map((v) => v.voucherNumber).join(', ') || '—' },
    { label: 'Bank', render: (r) => <BankCell row={r} /> },
    { label: 'Reference', render: (r) => r.bankReference || '—' },
    { label: 'Amount', align: 'right', render: (r) => formatPKR(r.amount) },
    { label: 'Status', render: (r) => <StatusChip value={r.status} /> },
    BOOKED
  ],
  suspense: [
    { label: 'Entry #', render: (r) => r.paymentId },
    { label: 'Received date', render: (r) => formatDate(r.receivedDate) },
    { label: 'Campus', campus: true },
    { label: 'Bank', render: (r) => <BankCell row={r} /> },
    { label: 'Reference', render: (r) => r.bankReference || '—' },
    { label: 'Remarks', render: (r) => r.remarks || '—' },
    { label: 'Amount', align: 'right', render: (r) => formatPKR(r.amount) },
    { label: 'Status', render: (r) => <StatusChip value={r.status} /> }
  ],
  adjustments: [
    { label: 'Type', render: (r) => <Chip size="small" label={r.type || '—'} /> },
    { label: 'Voucher #', render: (r) => r.voucherNumber || '—' },
    { label: 'Student', render: (r) => r.studentName || r.studentId },
    { label: 'Campus', campus: true },
    { label: 'Date', render: (r) => formatDate(r.date) },
    { label: 'Reason', render: (r) => r.reason || '—' },
    { label: 'Amount', align: 'right', render: (r) => formatPKR(r.amount) },
    { label: 'Status', render: (r) => <StatusChip value={r.status} /> },
    BOOKED
  ],
  'opening-balances': [
    { label: 'Student', render: (r) => r.studentName || r.studentId },
    { label: 'Roll #', render: (r) => r.rollNumber || '—' },
    { label: 'Campus', campus: true },
    { label: 'Vouchers', render: (r) => (r.voucherNumbers || []).join(', ') || '—' },
    { label: 'School balance', align: 'right', render: (r) => formatPKR(r.balance) },
    BOOKED
  ],
  students: [
    { label: 'Name', render: (r) => r.name },
    { label: 'Roll #', render: (r) => r.rollNumber || '—' },
    { label: 'Enrollment #', render: (r) => r.enrollmentNumber || '—' },
    { label: 'Campus', campus: true },
    { label: 'Status', render: (r) => <StatusChip value={r.status} /> }
  ]
};

const SummaryCard = ({ title, children }) => (
  <Paper variant="outlined" sx={{ p: 2, height: '100%' }}>
    <Typography variant="subtitle2" color="text.secondary" gutterBottom>{title}</Typography>
    {children}
  </Paper>
);

const SchoolReceivables = () => {
  const [summary, setSummary] = useState(null);
  const [summaryError, setSummaryError] = useState('');
  const [syncing, setSyncing] = useState(false); // false | 'new' | 'full'
  const [syncMessage, setSyncMessage] = useState(null);
  const [mappingOpen, setMappingOpen] = useState(false);
  const [postingOpen, setPostingOpen] = useState(false);

  const [tab, setTab] = useState('vouchers');
  const [campus, setCampus] = useState('');
  const [status, setStatus] = useState('');
  const [month, setMonth] = useState('');
  const [issue, setIssue] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(50);
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [listTotals, setListTotals] = useState(null); // grand total of the voucher list
  const [loading, setLoading] = useState(false);
  const [listError, setListError] = useState('');
  const [reportKey, setReportKey] = useState(0); // bumped to read the school report again

  const summaryRequest = useRef(0);
  const loadSummary = useCallback(async () => {
    const id = ++summaryRequest.current; // a slow answer for an earlier month must not replace a newer one
    try {
      setSummaryError('');
      const res = await api.get('/finance/school-receivables/summary', { params: month ? { month } : {} });
      if (id === summaryRequest.current) setSummary(res.data.data);
    } catch (err) {
      if (id === summaryRequest.current) setSummaryError(err.response?.data?.message || 'Could not load the school summary');
    }
  }, [month]);

  const loadRows = useCallback(async () => {
    setLoading(true);
    setListError('');
    try {
      const params = { page: page + 1, limit: rowsPerPage };
      if (campus) params.campus = campus;
      if (status) params.status = status;
      if (month && TABS.find((t) => t.value === tab).month) params.month = month;
      if (search) params.search = search;
      if (issue && tab === 'payments') params.issue = issue;
      const res = await api.get(`/finance/school-receivables/${tab}`, { params });
      setRows(res.data.data || []);
      setTotal(res.data.pagination?.total || 0);
      setListTotals(res.data.totals || null);
    } catch (err) {
      setRows([]);
      setTotal(0);
      setListTotals(null);
      setListError(err.response?.data?.message || 'Could not load records');
    } finally {
      setLoading(false);
    }
  }, [tab, campus, status, month, search, issue, page, rowsPerPage]);

  useEffect(() => { loadSummary(); }, [loadSummary]);
  useEffect(() => { loadRows(); }, [loadRows]);
  useEffect(() => {
    const t = setTimeout(() => { setSearch(searchInput.trim()); setPage(0); }, 400);
    return () => clearTimeout(t);
  }, [searchInput]);

  // full = read every school record again, also ones corrected without a new "updated" time
  const syncNow = async (full = false) => {
    if (full && !window.confirm('Read all school records again? This picks up corrections the hourly sync can miss. It can take a minute or two, and nothing is posted to the books.')) return;
    setSyncing(full ? 'full' : 'new');
    setSyncMessage(null);
    try {
      const res = await api.post('/finance/school-receivables/sync', { full }, { timeout: 10 * 60 * 1000 });
      const r = res.data.data;
      const changed = Object.values(r.lists || {}).reduce((s, l) => s + (l.inserted || 0) + (l.updated || 0), 0);
      setSyncMessage(r.errors?.length
        ? { severity: 'warning', text: `Sync finished with problems: ${r.errors.join(' | ')}` }
        : { severity: 'success', text: `${full ? 'Full sync' : 'Sync'} done in ${r.seconds}s: ${changed} new or changed record(s).` });
      setReportKey((k) => k + 1);
      await Promise.all([loadSummary(), loadRows()]);
    } catch (err) {
      setSyncMessage({ severity: 'error', text: err.response?.data?.message || 'Sync failed' });
    } finally {
      setSyncing(false);
    }
  };

  const changeTab = (_, value) => {
    setTab(value);
    setStatus('');
    setIssue('');
    setPage(0);
  };

  const campuses = summary?.masters?.campuses || [];
  const issues = summary?.issues || {};
  const tabCfg = TABS.find((t) => t.value === tab);
  const columns = COLUMNS[tab];
  const firstTotal = columns.findIndex((c) => c.total);
  const months = summary?.months || [];
  const shownCampuses = (summary?.campuses || []).filter((c) => !campus || (c.code || 'none') === campus);
  const add = (pick) => shownCampuses.reduce((sum, c) => sum + (pick(c) || 0), 0);
  const totals = {
    vouchers: { count: add((c) => c.vouchers.count), amount: add((c) => c.vouchers.amount) },
    payments: { count: add((c) => c.payments.count), amount: add((c) => c.payments.amount) },
    suspense: { count: add((c) => c.suspense?.count), amount: add((c) => c.suspense?.amount) },
    refunds: { count: add((c) => c.refunds.count), amount: add((c) => c.refunds.amount) },
    arrears: { count: add((c) => c.arrears.count), amount: add((c) => c.arrears.amount) },
    owed: { count: add((c) => c.owed.count), amount: add((c) => c.owed.amount) }
  };
  const clearScope = () => { setCampus(''); setMonth(''); setPage(0); };
  const showPayments = ({ issue: i = '', campus: c = '' }) => { setTab('payments'); setIssue(i); setCampus(c); setMonth(''); setStatus(''); setPage(0); };

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={2} mb={2}>
        <Box>
          <Stack direction="row" spacing={1} alignItems="center">
            <SchoolIcon color="primary" />
            <Typography variant="h5" fontWeight={700}>School Receivables · TIGES</Typography>
          </Stack>
          <Typography variant="body2" color="text.secondary">
            Copied from the school system every hour. Entries reach the books only with Post to the books.
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} alignItems="center">
          <Typography variant="caption" color="text.secondary" textAlign="right">
            Last sync: {formatDateTime(summary?.sync?.lastRunAt)}
            {summary?.sync?.running ? ' (running…)' : ''}
          </Typography>
          <Button variant="outlined" startIcon={<MappingIcon />} onClick={() => setMappingOpen(true)}>Mapping</Button>
          <Button variant="outlined" startIcon={<BooksIcon />} onClick={() => setPostingOpen(true)}>Post to the books</Button>
          <Button variant="outlined" startIcon={<RefreshIcon />} onClick={() => { loadSummary(); loadRows(); setReportKey((k) => k + 1); }}>Refresh</Button>
          <Tooltip title="Reads every school record again, including corrections the hourly sync can miss">
            <span>
              <Button
                variant="outlined"
                startIcon={syncing === 'full' ? <CircularProgress size={16} color="inherit" /> : <SyncIcon />}
                disabled={Boolean(syncing) || summary?.configured === false}
                onClick={() => syncNow(true)}
              >
                {syncing === 'full' ? 'Syncing all…' : 'Full sync'}
              </Button>
            </span>
          </Tooltip>
          <Button
            variant="contained"
            startIcon={syncing === 'new' ? <CircularProgress size={16} color="inherit" /> : <SyncIcon />}
            disabled={Boolean(syncing) || summary?.configured === false}
            onClick={() => syncNow()}
          >
            Sync now
          </Button>
        </Stack>
      </Stack>

      {summaryError && <Alert severity="error" sx={{ mb: 2 }}>{summaryError}</Alert>}
      {summary?.configured === false && (
        <Alert severity="warning" sx={{ mb: 2 }}>The school API is not configured on this server (SCHOOL_ERP_BASE_URL / SCHOOL_ERP_API_KEY).</Alert>
      )}
      {syncMessage && <Alert severity={syncMessage.severity} sx={{ mb: 2 }} onClose={() => setSyncMessage(null)}>{syncMessage.text}</Alert>}
      {summary?.sync?.lastError && !syncMessage && (
        <Alert severity="warning" sx={{ mb: 2 }}>Last sync had problems: {summary.sync.lastError}</Alert>
      )}

      {summary?.mapping && (summary.mapping.problems.length > 0 || !summary.mapping.saved) && (
        <Alert
          severity="warning"
          sx={{ mb: 2 }}
          action={<Button color="inherit" size="small" onClick={() => setMappingOpen(true)}>Open mapping</Button>}
        >
          {!summary.mapping.saved
            ? 'Finance has not saved the school mapping yet (campus, bank and fee head links are only suggestions).'
            : `Mapping incomplete: ${summary.mapping.problems.join('; ')}.`}
          {!summary.mapping.saved && summary.mapping.problems.length > 0 && ` Also needed: ${summary.mapping.problems.join('; ')}.`}
        </Alert>
      )}

      {summary && (issues.vouchersMissing || issues.unmappedFeeHeadVouchers > 0 || issues.bankPaymentsNoAccount > 0 || issues.unknownCampusPayments > 0 || issues.bankPaymentsUnknownAccount > 0) && (
        <Alert severity="info" sx={{ mb: 2 }}>
          <Typography variant="subtitle2" gutterBottom>Needed from the school system before Tovus can book these</Typography>
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            {issues.vouchersMissing && <li>No fee vouchers received yet, so there are no bills to book.</li>}
            {issues.bankPaymentsNoAccount > 0 && (
              <li>
                {issues.bankPaymentsNoAccount.toLocaleString()} bank payment(s) have no bank account, so Tovus can't tell which bank received them.{' '}
                <Button size="small" onClick={() => showPayments({ issue: 'no-bank' })}>Show</Button>
              </li>
            )}
            {issues.bankPaymentsUnknownAccount > 0 && (
              <li>
                {issues.bankPaymentsUnknownAccount.toLocaleString()} payment(s) went to a bank account not linked in Tovus.{' '}
                <Button size="small" onClick={() => showPayments({ issue: 'unknown-bank' })}>Show</Button>
              </li>
            )}
            {issues.unmappedFeeHeadVouchers > 0 && (
              <li>{issues.unmappedFeeHeadVouchers.toLocaleString()} voucher(s) have a fee head with no Tovus account (see Mapping).</li>
            )}
            {issues.unknownCampusPayments > 0 && (
              <li>
                {issues.unknownCampusPayments.toLocaleString()} payment(s) have no campus, so no cost center.{' '}
                <Button size="small" onClick={() => showPayments({ campus: 'none' })}>Show</Button>
              </li>
            )}
          </Box>
        </Alert>
      )}

      <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
          <FormControl size="small" sx={{ minWidth: 220 }}>
            <InputLabel>Campus</InputLabel>
            <Select label="Campus" value={campus} onChange={(e) => { setCampus(e.target.value); setPage(0); }}>
              <MenuItem value="">All campuses</MenuItem>
              {campuses.map((c) => <MenuItem key={c.code} value={c.code}>{campusLabel(campuses, c.code)}</MenuItem>)}
              <MenuItem value="none">No campus</MenuItem>
            </Select>
          </FormControl>
          <FormControl size="small" sx={{ minWidth: 180 }}>
            <InputLabel>Month</InputLabel>
            <Select
              label="Month"
              value={month}
              onChange={(e) => { setMonth(e.target.value); setPage(0); }}
              MenuProps={{ PaperProps: { sx: { maxHeight: 360 } } }}
            >
              <MenuItem value="">All months</MenuItem>
              {(month && !months.includes(month) ? [month, ...months] : months).map((m) => <MenuItem key={m} value={m}>{formatMonth(m)}</MenuItem>)}
            </Select>
          </FormControl>
          {(campus || month) && <Button size="small" onClick={clearScope}>Clear</Button>}
          <Typography variant="caption" color="text.secondary">
            Applies to the whole page. Vouchers go by fee month; received and refunds by the date received or refunded.
          </Typography>
        </Stack>
      </Paper>

      {summary?.configured && <SchoolReport month={month} campus={campus} refreshKey={reportKey} />}

      {summary && (
        <Accordion variant="outlined" disableGutters sx={{ mb: 3 }}>
          <AccordionSummary expandIcon={<ExpandIcon />}>
            <Box>
              <Typography variant="subtitle1" fontWeight={700}>Tovus check{month ? ` · ${formatMonth(month)}` : ' · all months'}</Typography>
              <Typography variant="caption" color="text.secondary">
                Worked out from each voucher, receipt and refund. Posting to the books uses these records, not the school report.
              </Typography>
            </Box>
          </AccordionSummary>
          <AccordionDetails>
            <Grid container spacing={2} sx={{ mb: 2 }}>
              <Grid item xs={12} sm={6} md={3}>
                <SummaryCard title="Fee vouchers billed">
                  <Typography variant="h6">{formatPKR(totals.vouchers.amount)}</Typography>
                  <Typography variant="caption" color="text.secondary">{totals.vouchers.count.toLocaleString()} voucher(s), cancelled excluded</Typography>
                </SummaryCard>
              </Grid>
              <Grid item xs={12} sm={6} md={3}>
                <SummaryCard title="Received">
                  <Typography variant="h6">{formatPKR(totals.payments.amount)}</Typography>
                  <Typography variant="caption" color="text.secondary">{totals.payments.count.toLocaleString()} receipt(s), reversed excluded</Typography>
                  {totals.suspense.count > 0 && (
                    <Typography variant="caption" color="warning.main" display="block">Includes {formatPKR(totals.suspense.amount)} in suspense</Typography>
                  )}
                </SummaryCard>
              </Grid>
              <Grid item xs={12} sm={6} md={3}>
                <SummaryCard title="Refunds">
                  <Typography variant="h6">{formatPKR(totals.refunds.amount)}</Typography>
                  <Typography variant="caption" color="text.secondary">{totals.refunds.count.toLocaleString()} refund(s)</Typography>
                </SummaryCard>
              </Grid>
              <Grid item xs={12} sm={6} md={3}>
                <SummaryCard title="Arrears">
                  <Typography variant="h6">{formatPKR(totals.arrears.amount)}</Typography>
                  <Typography variant="caption" color="text.secondary" display="block">
                    {totals.arrears.count.toLocaleString()} student(s), {summary.month
                      ? `unpaid from earlier months at the start of ${formatMonth(summary.month)}`
                      : `still unpaid today for months before ${formatMonth(summary.arrearsBefore)}`}
                  </Typography>
                  {!summary.month && <Typography variant="caption" color="text.secondary">Total owed today, with the latest fees: {formatPKR(totals.owed.amount)}</Typography>}
                </SummaryCard>
              </Grid>
            </Grid>
            <TableContainer component={Paper} variant="outlined">
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Campus</TableCell>
                    <TableCell>Cost center</TableCell>
                    <TableCell align="right">Students (active)</TableCell>
                    <TableCell align="right">Vouchers</TableCell>
                    <TableCell align="right">Received</TableCell>
                    <TableCell align="right">Refunds</TableCell>
                    <TableCell align="right">Arrears</TableCell>
                    {!summary.month && <TableCell align="right">Opening balance ({formatDate(summary.openingAsOf)})</TableCell>}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {shownCampuses.map((c) => (
                    <TableRow key={c.code || 'none'} hover sx={{ cursor: 'pointer' }} onClick={() => { setCampus(c.code || 'none'); setPage(0); }}>
                      <TableCell>{c.code ? `${c.code} · ${c.name}` : <Typography variant="body2" color="warning.main">No campus</Typography>}</TableCell>
                      <TableCell>{c.costCenter || <Chip size="small" color="warning" label="None" />}</TableCell>
                      <TableCell align="right">{c.students.toLocaleString()} ({c.activeStudents.toLocaleString()})</TableCell>
                      <TableCell align="right">{formatPKR(c.vouchers.amount)}<Typography variant="caption" display="block" color="text.secondary">{c.vouchers.count} voucher(s)</Typography></TableCell>
                      <TableCell align="right">{formatPKR(c.payments.amount)}<Typography variant="caption" display="block" color="text.secondary">{c.payments.count} receipt(s)</Typography></TableCell>
                      <TableCell align="right">{formatPKR(c.refunds.amount)}<Typography variant="caption" display="block" color="text.secondary">{c.refunds.count} refund(s)</Typography></TableCell>
                      <TableCell align="right">{formatPKR(c.arrears.amount)}<Typography variant="caption" display="block" color="text.secondary">{c.arrears.count} student(s)</Typography></TableCell>
                      {!summary.month && <TableCell align="right">{formatPKR(c.openingBalance.balance)}<Typography variant="caption" display="block" color="text.secondary">{c.openingBalance.count} student(s)</Typography></TableCell>}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </AccordionDetails>
        </Accordion>
      )}

      <Paper variant="outlined">
        <Tabs value={tab} onChange={changeTab} variant="scrollable" scrollButtons="auto" sx={{ borderBottom: 1, borderColor: 'divider' }}>
          {TABS.map((t) => {
            const n = {
              vouchers: add((c) => c.records.vouchers), payments: add((c) => c.records.payments), suspense: totals.suspense.count, students: add((c) => c.students)
            }[t.value];
            return <Tab key={t.value} value={t.value} label={summary && n !== undefined ? `${t.label} (${n.toLocaleString()})` : t.label} />;
          })}
        </Tabs>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ p: 2 }}>
          <TextField
            size="small"
            placeholder="Search number, student, reference…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            sx={{ minWidth: 280 }}
            InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
          />
          {tabCfg.statuses.length > 0 && (
            <FormControl size="small" sx={{ minWidth: 150 }}>
              <InputLabel>Status</InputLabel>
              <Select label="Status" value={status} onChange={(e) => { setStatus(e.target.value); setPage(0); }}>
                <MenuItem value="">All</MenuItem>
                {tabCfg.statuses.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
              </Select>
            </FormControl>
          )}
          {tab === 'payments' && (
            <FormControl size="small" sx={{ minWidth: 200 }}>
              <InputLabel>Bank check</InputLabel>
              <Select label="Bank check" value={issue} onChange={(e) => { setIssue(e.target.value); setPage(0); }}>
                <MenuItem value="">All received</MenuItem>
                <MenuItem value="no-bank">No bank account</MenuItem>
                <MenuItem value="unknown-bank">Bank not linked in Tovus</MenuItem>
              </Select>
            </FormControl>
          )}
        </Stack>
        {tab === 'suspense' && summary && (
          <Alert severity={totals.suspense.count ? 'warning' : 'success'} sx={{ mx: 2, mb: 2 }}>
            {totals.suspense.count
              ? `${formatPKR(totals.suspense.amount)} in ${totals.suspense.count.toLocaleString()} receipt(s) is in the bank, but the school has not matched it to a student yet. It is not posted to the books until the school matches it.`
              : 'Nothing in suspense for this campus and month.'}
          </Alert>
        )}
        {month && !tabCfg.month && (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', px: 2, pb: 1 }}>
            This list is not monthly, so it shows all records.
          </Typography>
        )}
        {listError && <Alert severity="error" sx={{ mx: 2, mb: 2 }}>{listError}</Alert>}
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                {columns.map((c) => (
                  <TableCell key={c.label} align={c.align || 'left'}>
                    {c.label}
                    {c.hint && <Typography variant="caption" display="block" color="text.secondary">{c.hint}</Typography>}
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {loading && (
                <TableRow><TableCell colSpan={columns.length} align="center" sx={{ py: 4 }}><CircularProgress size={24} /></TableCell></TableRow>
              )}
              {!loading && rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={columns.length} align="center" sx={{ py: 4 }}>
                    <Typography variant="body2" color="text.secondary">
                      {tab === 'vouchers' && !search && !campus && !status && !month
                        ? 'The school system has not sent any fee vouchers yet.'
                        : 'No records.'}
                    </Typography>
                  </TableCell>
                </TableRow>
              )}
              {!loading && rows.map((r) => (
                <TableRow key={r._id} hover>
                  {columns.map((c) => (
                    <TableCell key={c.label} align={c.align || 'left'}>
                      {c.campus
                        ? <Tooltip title={r.campusCode || 'No campus'}><span>{campusLabel(campuses, r.campusCode)}</span></Tooltip>
                        : c.render(r)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
              {!loading && rows.length > 0 && listTotals && firstTotal > 0 && (
                <TableRow sx={{ '& td': { fontWeight: 700, borderTop: 2, borderTopColor: 'text.primary' } }}>
                  <TableCell colSpan={firstTotal} align="right">
                    Grand total ({listTotals.count.toLocaleString()} voucher(s), cancelled excluded)
                    {!month && <Typography variant="caption" display="block" color="text.secondary">Pick a month to total arrears and balance: the same arrears repeat on every later voucher.</Typography>}
                  </TableCell>
                  {columns.slice(firstTotal).map((c) => (
                    <TableCell key={c.label} align={c.align || 'left'}>
                      {c.total && (c.repeats && !month ? '—' : formatAmount(listTotals[c.total]))}
                    </TableCell>
                  ))}
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePagination
          component="div"
          count={total}
          page={page}
          onPageChange={(_, p) => setPage(p)}
          rowsPerPage={rowsPerPage}
          onRowsPerPageChange={(e) => { setRowsPerPage(parseInt(e.target.value, 10)); setPage(0); }}
          rowsPerPageOptions={[25, 50, 100, 200]}
        />
      </Paper>

      <SchoolPostingDialog
        open={postingOpen}
        onClose={() => setPostingOpen(false)}
        onPosted={() => { loadSummary(); loadRows(); }}
        onOpenMapping={() => { setPostingOpen(false); setMappingOpen(true); }}
      />
      <SchoolMappingDialog
        open={mappingOpen}
        onClose={() => setMappingOpen(false)}
        onSaved={() => { loadSummary(); loadRows(); }}
      />
    </Box>
  );
};

export default SchoolReceivables;

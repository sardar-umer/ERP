import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Accordion, AccordionDetails, AccordionSummary, Alert, Box, Button, Chip, CircularProgress, FormControl, Grid, InputAdornment,
  InputLabel, LinearProgress, MenuItem, Paper, Select, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead,
  TablePagination, TableRow, Tabs, TextField, Typography
} from '@mui/material';
import { AccountBalance as CollegeIcon, ExpandMore as ExpandIcon, Refresh as RefreshIcon, Search as SearchIcon } from '@mui/icons-material';
import api from '../../services/api';

/**
 * Finance → Colleges Receivable: the colleges' own fee recovery report, every figure shown as their system sends it.
 * Their API always sends the whole report, so campus, month and search are applied here. Nothing is posted to the books.
 */

const amount = (n) => (Number(n) || 0).toLocaleString('en-PK', { maximumFractionDigits: 0 });
const formatPKR = (n) => `PKR ${amount(n)}`;
const formatDate = (d) => {
  if (!d) return '—';
  const x = new Date(String(d).length === 10 ? `${d}T00:00:00` : d);
  return Number.isNaN(x.getTime()) ? '—' : x.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};
const formatDateTime = (d) => (d ? new Date(d).toLocaleString('en-GB', {
  day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
}) : '—');
const formatMonth = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
const monthOf = (d) => String(d || '').slice(0, 7);

const STATUS_COLOR = { paid: 'success', partial: 'warning', unpaid: 'default', cancelled: 'error' };
const FIGURES = [
  { key: 'voucher_amount', campusKey: 'voucher_amount', label: 'Vouchers' },
  { key: 'arrears_amount', campusKey: 'arrears', label: 'Arrears' },
  { key: 'receivable_amount', campusKey: 'receivable', label: 'Total receivable' },
  { key: 'paid_amount', campusKey: 'received', label: 'Received' },
  { key: 'balance_amount', campusKey: 'balance', label: 'Balance' }
];
const CHECKS = [
  { key: 'no-receipt', text: 'marked paid, but the college sends no receipt (no date, bank or reference)' },
  { key: 'receipts-differ', text: 'where the receipts do not add up to the paid amount (often the same receipt entered twice)' },
  { key: 'balance-differs', text: 'where the balance is not total receivable less received' }
];
const checkLabel = { 'no-receipt': 'No receipt', 'receipts-differ': 'Receipts differ', 'balance-differs': 'Balance differs' };

const sumOf = (rows, key) => rows.reduce((s, r) => s + (Number(r[key]) || 0), 0);
const rate = (received, receivable) => (receivable > 0 ? `${((received / receivable) * 100).toFixed(1)}%` : '—');

const Student = ({ row }) => (
  <>
    <Typography variant="body2" fontWeight={600}>{row.student_name || row.student_id}</Typography>
    <Typography variant="caption" color="text.secondary">{[row.admission_number, row.roll_number && `Roll: ${row.roll_number}`].filter(Boolean).join(' · ')}</Typography>
  </>
);

const VOUCHER_COLUMNS = [
  { label: 'Voucher #', render: (r) => r.voucher_number },
  { label: 'Student', render: (r) => <Student row={r} /> },
  { label: 'Campus', render: (r) => r.campus },
  { label: 'Due date', nowrap: true, render: (r) => formatDate(r.due_date) },
  ...FIGURES.map((f) => ({ label: f.key === 'voucher_amount' ? 'Voucher amount' : f.label, align: 'right', total: f.key, render: (r) => amount(r[f.key]) })),
  { label: 'Status', render: (r) => <Chip size="small" label={r.status || '—'} color={STATUS_COLOR[r.status] || 'default'} /> }
];

const RECEIPT_COLUMNS = [
  { label: 'Receipt #', nowrap: true, render: (r) => r.receipt_number },
  { label: 'Payment date', nowrap: true, render: (r) => formatDate(r.payment_date) },
  { label: 'Student', render: (r) => <Student row={r} /> },
  { label: 'Campus', render: (r) => r.campus },
  { label: 'Voucher #', render: (r) => r.voucher_number },
  { label: 'Method', render: (r) => r.payment_method || '—' },
  { label: 'Reference', render: (r) => <Box sx={{ wordBreak: 'break-word' }}>{r.transaction_id || '—'}</Box> },
  { label: 'Amount', align: 'right', total: 'amount', render: (r) => amount(r.amount) }
];

const CollegeReceivables = () => {
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState('vouchers');
  const [campus, setCampus] = useState('');
  const [month, setMonth] = useState('');
  const [status, setStatus] = useState('');
  const [check, setCheck] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(50);

  const load = useCallback(async (refresh = false) => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/finance/college-receivables/report', { params: refresh ? { refresh: 1 } : {}, timeout: 90000 });
      setReport(res.data.data);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load the colleges report');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setPage(0); }, [tab, campus, month, status, check, search]);

  const campuses = useMemo(() => report?.campuses || [], [report]);
  const vouchers = useMemo(() => campuses.flatMap((c) => (c.vouchers || []).map((v) => ({
    ...v, campusId: String(c.campus_id), campus: c.campus_name, id: `${c.campus_id}-${v.voucher_number}`
  }))), [campuses]);
  const receipts = useMemo(() => vouchers.flatMap((v) => (v.payments || []).map((p, i) => ({
    ...p, id: `${v.id}-${p.receipt_number}-${i}`, voucher_number: v.voucher_number, student_name: v.student_name, student_id: v.student_id,
    admission_number: v.admission_number, roll_number: v.roll_number, campusId: v.campusId, campus: v.campus
  }))).sort((a, b) => String(b.payment_date).localeCompare(String(a.payment_date))), [vouchers]);
  const months = useMemo(() => [...new Set([...vouchers.map((v) => monthOf(v.due_date)), ...receipts.map((r) => monthOf(r.payment_date))])]
    .filter((m) => /^\d{4}-\d{2}$/.test(m)).sort().reverse(), [vouchers, receipts]);

  // Campus and month apply to the whole page; status, check and search only to the list
  const scopedVouchers = vouchers.filter((v) => (!campus || v.campusId === campus) && (!month || monthOf(v.due_date) === month));
  const scopedReceipts = receipts.filter((r) => (!campus || r.campusId === campus) && (!month || monthOf(r.payment_date) === month));
  const campusRows = campuses.filter((c) => !campus || String(c.campus_id) === campus).map((c) => {
    if (!month) return { id: c.campus_id, name: c.campus_name, count: c.vouchers_count, values: FIGURES.map((f) => c[f.campusKey]) };
    const rows = scopedVouchers.filter((v) => v.campusId === String(c.campus_id));
    return { id: c.campus_id, name: c.campus_name, count: rows.length, values: FIGURES.map((f) => sumOf(rows, f.key)) };
  });
  const totals = FIGURES.map((_, i) => campusRows.reduce((s, c) => s + (Number(c.values[i]) || 0), 0));
  const totalCount = campusRows.reduce((s, c) => s + (Number(c.count) || 0), 0);

  const text = search.trim().toLowerCase();
  const matches = (...values) => !text || values.some((v) => String(v ?? '').toLowerCase().includes(text));
  const list = tab === 'vouchers'
    ? scopedVouchers.filter((v) => (!status || v.status === status) && (!check || v.checks.includes(check))
      && matches(v.voucher_number, v.student_name, v.admission_number, v.roll_number, ...(v.payments || []).flatMap((p) => [p.receipt_number, p.transaction_id])))
    : scopedReceipts.filter((r) => matches(r.receipt_number, r.transaction_id, r.voucher_number, r.student_name, r.admission_number, r.roll_number));
  const columns = tab === 'vouchers' ? VOUCHER_COLUMNS : RECEIPT_COLUMNS;
  const firstTotal = columns.findIndex((c) => c.total);
  const statuses = [...new Set(vouchers.map((v) => v.status).filter(Boolean))].sort();
  const problems = CHECKS.map((c) => {
    const rows = scopedVouchers.filter((v) => v.checks.includes(c.key));
    return { ...c, count: rows.length, paid: sumOf(rows, 'paid_amount') };
  }).filter((c) => c.count > 0);
  const showCheck = (key) => { setTab('vouchers'); setStatus(''); setSearch(''); setCheck(key); };

  return (
    <Box sx={{ p: { xs: 2, md: 3 } }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={2} mb={2}>
        <Box>
          <Stack direction="row" spacing={1} alignItems="center">
            <CollegeIcon color="primary" />
            <Typography variant="h5" fontWeight={700}>Colleges Receivable</Typography>
          </Stack>
          <Typography variant="body2" color="text.secondary">
            The colleges' own fee figures, shown as their system sends them. Nothing here is posted to the books.
          </Typography>
        </Box>
        <Stack direction="row" spacing={1} alignItems="center">
          <Typography variant="caption" color="text.secondary">Last read: {formatDateTime(report?.fetchedAt)}</Typography>
          <Button
            variant="contained"
            startIcon={loading ? <CircularProgress size={16} color="inherit" /> : <RefreshIcon />}
            disabled={loading}
            onClick={() => load(true)}
          >
            Refresh
          </Button>
        </Stack>
      </Stack>

      {loading && !report && <LinearProgress sx={{ mb: 2 }} />}
      {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
      {report?.stale && (
        <Alert severity="warning" sx={{ mb: 2 }}>The colleges system did not answer. These figures are from {formatDateTime(report.fetchedAt)}.</Alert>
      )}

      {report && (
        <>
          <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'center' }}>
              <FormControl size="small" sx={{ minWidth: 260 }}>
                <InputLabel>Campus</InputLabel>
                <Select label="Campus" value={campus} onChange={(e) => setCampus(e.target.value)}>
                  <MenuItem value="">All campuses</MenuItem>
                  {campuses.map((c) => <MenuItem key={c.campus_id} value={String(c.campus_id)}>{c.campus_name}</MenuItem>)}
                </Select>
              </FormControl>
              <FormControl size="small" sx={{ minWidth: 180 }}>
                <InputLabel>Month</InputLabel>
                <Select label="Month" value={month} onChange={(e) => setMonth(e.target.value)} MenuProps={{ PaperProps: { sx: { maxHeight: 360 } } }}>
                  <MenuItem value="">All months</MenuItem>
                  {months.map((m) => <MenuItem key={m} value={m}>{formatMonth(m)}</MenuItem>)}
                </Select>
              </FormControl>
              {(campus || month) && <Button size="small" onClick={() => { setCampus(''); setMonth(''); }}>Clear</Button>}
              <Typography variant="caption" color="text.secondary">Applies to the whole page. Vouchers go by due date, receipts by payment date.</Typography>
            </Stack>
          </Paper>

          <Grid container spacing={2} sx={{ mb: 2 }}>
            {FIGURES.map((f, i) => (
              <Grid item xs={6} md key={f.key}>
                <Paper variant="outlined" sx={{ p: 2, height: '100%' }}>
                  <Typography variant="subtitle2" color="text.secondary" gutterBottom>{f.label}</Typography>
                  <Typography variant="h6">{formatPKR(totals[i])}</Typography>
                  {f.key === 'voucher_amount' && <Typography variant="caption" color="text.secondary">{totalCount.toLocaleString()} voucher(s)</Typography>}
                  {f.key === 'paid_amount' && <Typography variant="caption" color="text.secondary">{rate(totals[3], totals[2])} recovered</Typography>}
                </Paper>
              </Grid>
            ))}
          </Grid>

          <TableContainer component={Paper} variant="outlined" sx={{ mb: 2 }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Campus</TableCell>
                  <TableCell align="right">No. of vouchers</TableCell>
                  {FIGURES.map((f) => <TableCell key={f.key} align="right">{f.label}</TableCell>)}
                  <TableCell align="right">Recovery</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {campusRows.map((c) => (
                  <TableRow key={c.id} hover sx={{ cursor: 'pointer' }} onClick={() => setCampus(String(c.id))}>
                    <TableCell>{c.name}</TableCell>
                    <TableCell align="right">{c.count}</TableCell>
                    {c.values.map((v, i) => <TableCell key={FIGURES[i].key} align="right">{amount(v)}</TableCell>)}
                    <TableCell align="right">{rate(c.values[3], c.values[2])}</TableCell>
                  </TableRow>
                ))}
                {campusRows.length > 1 && (
                  <TableRow sx={{ '& td': { fontWeight: 700 } }}>
                    <TableCell>Total</TableCell>
                    <TableCell align="right">{totalCount}</TableCell>
                    {totals.map((v, i) => <TableCell key={FIGURES[i].key} align="right">{amount(v)}</TableCell>)}
                    <TableCell align="right">{rate(totals[3], totals[2])}</TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>

          {problems.length > 0 && (
            <Accordion variant="outlined" disableGutters sx={{ mb: 2 }}>
              <AccordionSummary expandIcon={<ExpandIcon />}>
                <Box>
                  <Typography variant="subtitle1" fontWeight={700}>Tovus check</Typography>
                  <Typography variant="caption" color="text.secondary">Vouchers whose figures do not agree, to raise with the college. No figure is changed.</Typography>
                </Box>
              </AccordionSummary>
              <AccordionDetails>
                {problems.map((p) => (
                  <Typography key={p.key} variant="body2">
                    <b>{p.count}</b> voucher(s) {p.text}{p.key === 'no-receipt' && `: ${formatPKR(p.paid)}`}.{' '}
                    <Button size="small" onClick={() => showCheck(p.key)}>Show</Button>
                  </Typography>
                ))}
              </AccordionDetails>
            </Accordion>
          )}

          <Paper variant="outlined">
            <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ borderBottom: 1, borderColor: 'divider' }}>
              <Tab value="vouchers" label={`Fee vouchers (${scopedVouchers.length.toLocaleString()})`} />
              <Tab value="receipts" label={`Receipts (${scopedReceipts.length.toLocaleString()})`} />
            </Tabs>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ p: 2 }}>
              <TextField
                size="small"
                placeholder="Search number, student, reference…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                sx={{ minWidth: 280 }}
                InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
              />
              {tab === 'vouchers' && (
                <FormControl size="small" sx={{ minWidth: 150 }}>
                  <InputLabel>Status</InputLabel>
                  <Select label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
                    <MenuItem value="">All</MenuItem>
                    {statuses.map((s) => <MenuItem key={s} value={s}>{s}</MenuItem>)}
                  </Select>
                </FormControl>
              )}
              {tab === 'vouchers' && check && <Chip label={checkLabel[check]} color="warning" onDelete={() => setCheck('')} sx={{ alignSelf: 'center' }} />}
            </Stack>
            {tab === 'receipts' && !month && scopedVouchers.some((v) => v.checks.includes('no-receipt')) && (
              <Alert severity="info" sx={{ mx: 2, mb: 2 }}>
                The college sends no receipt for many paid vouchers, so this list is less than Received above.
              </Alert>
            )}
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>{columns.map((c) => <TableCell key={c.label} align={c.align || 'left'}>{c.label}</TableCell>)}</TableRow>
                </TableHead>
                <TableBody>
                  {!list.length && (
                    <TableRow><TableCell colSpan={columns.length} align="center" sx={{ py: 4 }}>No records.</TableCell></TableRow>
                  )}
                  {list.slice(page * rowsPerPage, (page + 1) * rowsPerPage).map((r) => (
                    <TableRow key={r.id} hover>
                      {columns.map((c) => <TableCell key={c.label} align={c.align || 'left'} sx={c.nowrap ? { whiteSpace: 'nowrap' } : undefined}>{c.render(r)}</TableCell>)}
                    </TableRow>
                  ))}
                  {list.length > 0 && (
                    <TableRow sx={{ '& td': { fontWeight: 700, borderTop: 2, borderTopColor: 'text.primary' } }}>
                      <TableCell colSpan={firstTotal} align="right">Grand total ({list.length.toLocaleString()} {tab === 'vouchers' ? 'voucher(s)' : 'receipt(s)'})</TableCell>
                      {columns.slice(firstTotal).map((c) => <TableCell key={c.label} align={c.align || 'left'}>{c.total && amount(sumOf(list, c.total))}</TableCell>)}
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
            <TablePagination
              component="div"
              count={list.length}
              page={page}
              onPageChange={(_, p) => setPage(p)}
              rowsPerPage={rowsPerPage}
              onRowsPerPageChange={(e) => { setRowsPerPage(parseInt(e.target.value, 10)); setPage(0); }}
              rowsPerPageOptions={[25, 50, 100, 200]}
            />
          </Paper>
        </>
      )}
    </Box>
  );
};

export default CollegeReceivables;

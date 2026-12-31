import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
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
  Paper,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableFooter,
  TableHead,
  TableRow,
  Typography,
  useMediaQuery
} from '@mui/material';
import { Visibility as VisibilityIcon, Refresh as RefreshIcon } from '@mui/icons-material';
import executiveApprovalsService from '../../services/executiveApprovalsService';
import useClientPagination from '../../hooks/useClientPagination';
import {
  PROJECT_SUMMARY_AMOUNT_COLUMNS,
  aggregatePayrollBreakdownFromRows,
  getNetPayableColumnLabel
} from '../../utils/payrollFinanceSummaryReport';

/**
 * CEO Dashboard → Payroll tab (view only).
 * Monthly payroll and manual salary payments once GM Finance has approved them — the same figures Finance sees,
 * with no action buttons.
 */

const fmt = (n) => `Rs. ${Math.round(Number(n) || 0).toLocaleString('en-PK')}`;
const fmtDate = (v) => {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};
const amountOf = (row, key) => {
  if (key === 'eobiEmployee') return Number(row.eobiEmployee ?? row.eobiDeduction ?? row.eobi ?? 0);
  if (key === 'advanceDeduction') return Number(row.advanceSalary ?? row.advanceDeduction ?? 0);
  if (key === 'oneTimeAllowance') return Number(row.oneTimeAllowance?.amount ?? row.oneTimeAllowance ?? 0);
  return Number(row[key] ?? 0);
};
const statusChip = (status) => (
  <Chip
    size="small"
    label={status || '—'}
    color={status === 'Paid' ? 'success' : status === 'GM Finance Approved' ? 'primary' : 'default'}
    variant={status === 'Paid' || status === 'GM Finance Approved' ? 'filled' : 'outlined'}
  />
);
const scopeOf = (p) => (p.projectName ? `${p.companyName} — ${p.projectName}` : p.companyName);
const totalRowSx = { fontWeight: 800, backgroundColor: 'grey.100', borderTop: 2, borderColor: 'divider' };

/** One salary payment as a card (phones and tablets) */
function PaymentCard({ p, onView }) {
  const facts = [
    ['Employees', p.employeeCount],
    ['Gross', p.grossAmount ? fmt(p.grossAmount) : '—'],
    ['BPV', p.voucherNumber || '—'],
    ['Approved by', `${p.approvedBy || '—'} · ${fmtDate(p.approvedAt)}`]
  ];
  return (
    <Paper variant="outlined" sx={{ p: 1.5, borderRadius: 2, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="body2" sx={{ fontWeight: 700, wordBreak: 'break-word' }}>{scopeOf(p)}</Typography>
          <Typography variant="caption" color="text.secondary" display="block">{p.periodLabel}</Typography>
          {p.payingCompanyName && p.payingCompanyName !== p.companyName ? (
            <Typography variant="caption" color="text.secondary" display="block">Paid by {p.payingCompanyName}</Typography>
          ) : null}
          {p.isAdvance || p.advanceBatchNumber ? <Chip label={p.isAdvance ? 'Advance salary' : 'Left employees'} size="small" color={p.isAdvance ? 'success' : 'secondary'} sx={{ mt: 0.5, height: 20, fontSize: '0.7rem' }} /> : null}
        </Box>
        <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
          <Typography variant="caption" color="text.secondary" display="block">Net Paid</Typography>
          <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>{fmt(p.netAmount)}</Typography>
        </Box>
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 1 }}>
        {facts.map(([label, value]) => (
          <Box key={label} sx={{ minWidth: 0 }}>
            <Typography variant="caption" color="text.secondary" display="block">{label}</Typography>
            <Typography variant="body2" sx={{ wordBreak: 'break-word' }}>{value}</Typography>
          </Box>
        ))}
      </Box>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 'auto' }}>
        <Box>
          {statusChip(p.status)}
          {p.paidAt ? <Typography variant="caption" color="text.secondary" display="block">{fmtDate(p.paidAt)}</Typography> : null}
        </Box>
        <Button startIcon={<VisibilityIcon />} onClick={() => onView(p)}>View</Button>
      </Stack>
    </Paper>
  );
}

function PaymentsTable({ title, rows, onView, emptyText }) {
  const isCompact = useMediaQuery((t) => t.breakpoints.down('lg'));
  const totals = rows.reduce((acc, r) => ({
    employees: acc.employees + (r.employeeCount || 0),
    gross: acc.gross + (r.grossAmount || 0),
    net: acc.net + (r.netAmount || 0)
  }), { employees: 0, gross: 0, net: 0 });

  if (isCompact) {
    return (
      <Box sx={{ mb: 2.5 }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>{title}</Typography>
        {rows.length > 1 ? (
          <Typography variant="body2" color="text.secondary">
            Total: {totals.employees} employees · Gross {fmt(totals.gross)} · Net <b>{fmt(totals.net)}</b>
          </Typography>
        ) : null}
        {rows.length === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>{emptyText}</Typography>
        ) : (
          <Box sx={{ mt: 1, display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 300px), 1fr))' }}>
            {rows.map((p) => <PaymentCard key={p._id} p={p} onView={onView} />)}
          </Box>
        )}
      </Box>
    );
  }

  return (
    <Paper variant="outlined" sx={{ mb: 2.5, borderRadius: 2 }}>
      <Typography variant="subtitle1" sx={{ fontWeight: 800, px: 2, pt: 1.5, pb: 1 }}>{title}</Typography>
      <TableContainer>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Company / Project</TableCell>
              <TableCell>Month</TableCell>
              <TableCell align="right">Employees</TableCell>
              <TableCell align="right">Gross</TableCell>
              <TableCell align="right">Net Paid</TableCell>
              <TableCell>BPV</TableCell>
              <TableCell>Approved by</TableCell>
              <TableCell>Approved on</TableCell>
              <TableCell>Status</TableCell>
              <TableCell align="right" />
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={10} align="center" sx={{ py: 3, color: 'text.secondary' }}>{emptyText}</TableCell>
              </TableRow>
            ) : rows.map((p) => (
              <TableRow key={p._id} hover>
                <TableCell sx={{ fontWeight: 600 }}>
                  {scopeOf(p)}
                  {p.payingCompanyName && p.payingCompanyName !== p.companyName ? (
                    <Typography variant="caption" color="text.secondary" display="block">Paid by {p.payingCompanyName}</Typography>
                  ) : null}
                </TableCell>
                <TableCell>
                  {p.periodLabel}
                  {p.isAdvance || p.advanceBatchNumber ? <Chip label={p.isAdvance ? 'Advance salary' : 'Left employees'} size="small" color={p.isAdvance ? 'success' : 'secondary'} sx={{ ml: 0.5, height: 20, fontSize: '0.7rem' }} /> : null}
                </TableCell>
                <TableCell align="right">{p.employeeCount}</TableCell>
                <TableCell align="right">{p.grossAmount ? fmt(p.grossAmount) : '—'}</TableCell>
                <TableCell align="right" sx={{ fontWeight: 700 }}>{fmt(p.netAmount)}</TableCell>
                <TableCell>{p.voucherNumber || '—'}</TableCell>
                <TableCell>{p.approvedBy || '—'}</TableCell>
                <TableCell>{fmtDate(p.approvedAt)}</TableCell>
                <TableCell>
                  {statusChip(p.status)}
                  {p.paidAt ? (
                    <Typography variant="caption" color="text.secondary" display="block">{fmtDate(p.paidAt)}</Typography>
                  ) : null}
                </TableCell>
                <TableCell align="right">
                  <Button size="small" startIcon={<VisibilityIcon />} onClick={() => onView(p)}>View</Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          {rows.length > 1 ? (
            <TableFooter>
              <TableRow>
                <TableCell colSpan={2} sx={totalRowSx}>Total</TableCell>
                <TableCell align="right" sx={totalRowSx}>{totals.employees}</TableCell>
                <TableCell align="right" sx={totalRowSx}>{fmt(totals.gross)}</TableCell>
                <TableCell align="right" sx={totalRowSx}>{fmt(totals.net)}</TableCell>
                <TableCell colSpan={5} sx={totalRowSx} />
              </TableRow>
            </TableFooter>
          ) : null}
        </Table>
      </TableContainer>
    </Paper>
  );
}

function PayrollEmployeesTable({ rows, periodLabel }) {
  const pg = useClientPagination(rows);
  const totals = useMemo(() => aggregatePayrollBreakdownFromRows(rows), [rows]);
  return (
    <TableContainer sx={{ maxHeight: 540, overflow: 'auto', border: 1, borderColor: 'divider', borderRadius: 1 }}>
      <Table size="small" stickyHeader sx={{ minWidth: 2200 }}>
        <TableHead>
          <TableRow>
            <TableCell>Sr</TableCell>
            <TableCell sx={{ minWidth: 88 }}>Employee ID</TableCell>
            <TableCell sx={{ minWidth: 150 }}>Name</TableCell>
            <TableCell sx={{ minWidth: 150 }}>Company</TableCell>
            <TableCell sx={{ minWidth: 140 }}>Project</TableCell>
            <TableCell sx={{ minWidth: 130 }}>Account No</TableCell>
            {PROJECT_SUMMARY_AMOUNT_COLUMNS.map((col) => (
              <TableCell key={col.key} align="right" sx={{ whiteSpace: 'nowrap', minWidth: 110 }}>{col.label}</TableCell>
            ))}
            <TableCell align="right" sx={{ whiteSpace: 'nowrap', minWidth: 120 }}>{getNetPayableColumnLabel(periodLabel)}</TableCell>
            <TableCell sx={{ minWidth: 130 }}>Status</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {pg.rows.map((row, i) => (
            <TableRow key={row._id} hover>
              <TableCell>{pg.offset + i + 1}</TableCell>
              <TableCell>{row.employee?.employeeId || '—'}</TableCell>
              <TableCell>
                {row.employee?.name || '—'}
                {row.isCashSalary ? <Chip label="Cash" size="small" color="warning" variant="outlined" sx={{ ml: 0.5, height: 18, fontSize: '0.65rem' }} /> : null}
                {row.isAdvancePayroll ? <Chip label="Advance" size="small" color="success" sx={{ ml: 0.5, height: 18, fontSize: '0.65rem' }} /> : null}
              </TableCell>
              <TableCell>{row.employee?.company || '—'}</TableCell>
              <TableCell>{row.employee?.project || '—'}</TableCell>
              <TableCell>{row.employee?.accountNumber || '—'}</TableCell>
              {PROJECT_SUMMARY_AMOUNT_COLUMNS.map((col) => (
                <TableCell key={col.key} align="right">{fmt(amountOf(row, col.key))}</TableCell>
              ))}
              <TableCell align="right" sx={{ fontWeight: 700 }}>{fmt(row.netPayable ?? row.netSalary)}</TableCell>
              <TableCell>{statusChip(row.status)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell colSpan={6} align="right" sx={totalRowSx}>Grand Total ({rows.length} employees)</TableCell>
            {PROJECT_SUMMARY_AMOUNT_COLUMNS.map((col) => (
              <TableCell key={col.key} align="right" sx={totalRowSx}>{fmt(totals[col.key])}</TableCell>
            ))}
            <TableCell align="right" sx={totalRowSx}>{fmt(totals.netPayable)}</TableCell>
            <TableCell sx={totalRowSx} />
          </TableRow>
        </TableFooter>
      </Table>
      {pg.bar}
    </TableContainer>
  );
}

function ManualEmployeesTable({ rows }) {
  const pg = useClientPagination(rows);
  const totals = rows.reduce((acc, r) => ({
    gross: acc.gross + (Number(r.grossSalary) || 0),
    tax: acc.tax + (Number(r.incomeTax) || 0),
    eobi: acc.eobi + (Number(r.eobi) || 0),
    net: acc.net + (Number(r.netPayable) || 0)
  }), { gross: 0, tax: 0, eobi: 0, net: 0 });
  return (
    <TableContainer sx={{ maxHeight: 540, overflow: 'auto', border: 1, borderColor: 'divider', borderRadius: 1 }}>
      <Table size="small" stickyHeader>
        <TableHead>
          <TableRow>
            <TableCell>Sr</TableCell>
            <TableCell>Emp ID</TableCell>
            <TableCell>Name</TableCell>
            <TableCell>Designation</TableCell>
            <TableCell>Company</TableCell>
            <TableCell>Project</TableCell>
            <TableCell align="right">Gross</TableCell>
            <TableCell align="right">Tax</TableCell>
            <TableCell align="right">EOBI</TableCell>
            <TableCell align="right">Net Payable</TableCell>
            <TableCell>Status</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {pg.rows.map((row, i) => (
            <TableRow key={row._id} hover>
              <TableCell>{pg.offset + i + 1}</TableCell>
              <TableCell>{row.empId || '—'}</TableCell>
              <TableCell>{row.name || '—'}</TableCell>
              <TableCell>{row.designation || '—'}</TableCell>
              <TableCell>{row.companyName || '—'}</TableCell>
              <TableCell>{row.project || '—'}</TableCell>
              <TableCell align="right">{fmt(row.grossSalary)}</TableCell>
              <TableCell align="right">{fmt(row.incomeTax)}</TableCell>
              <TableCell align="right">{fmt(row.eobi)}</TableCell>
              <TableCell align="right" sx={{ fontWeight: 700 }}>{fmt(row.netPayable)}</TableCell>
              <TableCell>{statusChip(row.workflowStatus)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell colSpan={6} align="right" sx={totalRowSx}>Total ({rows.length} employees)</TableCell>
            <TableCell align="right" sx={totalRowSx}>{fmt(totals.gross)}</TableCell>
            <TableCell align="right" sx={totalRowSx}>{fmt(totals.tax)}</TableCell>
            <TableCell align="right" sx={totalRowSx}>{fmt(totals.eobi)}</TableCell>
            <TableCell align="right" sx={totalRowSx}>{fmt(totals.net)}</TableCell>
            <TableCell sx={totalRowSx} />
          </TableRow>
        </TableFooter>
      </Table>
      {pg.bar}
    </TableContainer>
  );
}

export default function CeoSalaryPaymentsTab() {
  const isMobile = useMediaQuery((t) => t.breakpoints.down('sm'));
  const [months, setMonths] = useState([]);
  const [period, setPeriod] = useState(''); // "year-month", '' = latest month on first load
  const [data, setData] = useState({ payroll: [], manual: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [view, setView] = useState({ open: false, payment: null, detail: null, loading: false, error: '' });

  const load = useCallback(async (periodKey) => {
    try {
      setLoading(true);
      setError('');
      const [year, month] = periodKey && periodKey !== 'all' ? periodKey.split('-') : [];
      const res = await executiveApprovalsService.getSalaryPayments(periodKey === 'all' ? {} : { month, year });
      const payload = res.data?.data || {};
      setMonths(payload.months || []);
      // First load: open the latest month that has approved salaries
      if (!periodKey && payload.months?.length) {
        const latest = `${payload.months[0].year}-${payload.months[0].month}`;
        setPeriod(latest);
        return;
      }
      setData({ payroll: payload.payroll || [], manual: payload.manual || [] });
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load approved salaries');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(period); }, [load, period]);

  const openView = async (payment) => {
    setView({ open: true, payment, detail: null, loading: true, error: '' });
    try {
      const res = await executiveApprovalsService.getSalaryPaymentDetail(payment.kind, payment._id);
      setView((v) => ({ ...v, detail: res.data?.data || null, loading: false }));
    } catch (err) {
      setView((v) => ({ ...v, loading: false, error: err.response?.data?.message || 'Failed to load employees' }));
    }
  };

  const totalOf = (rows) => rows.reduce((acc, r) => ({
    net: acc.net + (r.netAmount || 0),
    employees: acc.employees + (r.employeeCount || 0),
    paid: acc.paid + (r.paidAt ? 1 : 0)
  }), { net: 0, employees: 0, paid: 0 });
  const payrollTotals = totalOf(data.payroll);
  const manualTotals = totalOf(data.manual);

  const summaryCards = [
    { label: 'Monthly Payroll', totals: payrollTotals, count: data.payroll.length, color: '#1565c0' },
    { label: 'Manual Salary', totals: manualTotals, count: data.manual.length, color: '#6a1b9a' },
    {
      label: 'Total Approved',
      totals: { net: payrollTotals.net + manualTotals.net, employees: payrollTotals.employees + manualTotals.employees, paid: payrollTotals.paid + manualTotals.paid },
      count: data.payroll.length + data.manual.length,
      color: '#2e7d32'
    }
  ];

  return (
    <Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} justifyContent="space-between" sx={{ mb: 2 }}>
        <Typography variant="body2" color="text.secondary">
          Salaries approved by GM Finance (voucher posted). Shown for your information — no action needed.
        </Typography>
        <Stack direction="row" spacing={1} alignItems="center">
          <FormControl size="small" sx={{ minWidth: { xs: 0, sm: 190 }, flex: { xs: 1, sm: 'none' } }}>
            <InputLabel>Month</InputLabel>
            <Select value={period} label="Month" onChange={(e) => setPeriod(e.target.value)}>
              {months.map((m) => (
                <MenuItem key={`${m.year}-${m.month}`} value={`${m.year}-${m.month}`}>{m.periodLabel}</MenuItem>
              ))}
              <MenuItem value="all">All months</MenuItem>
            </Select>
          </FormControl>
          <Button size="small" startIcon={<RefreshIcon />} onClick={() => load(period)} disabled={loading}>Refresh</Button>
        </Stack>
      </Stack>

      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}

      {loading ? (
        <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress size={32} /></Box>
      ) : !months.length ? (
        <Alert severity="info">No salary has been approved by GM Finance yet.</Alert>
      ) : (
        <>
          <Grid container spacing={1.5} sx={{ mb: 2.5 }}>
            {summaryCards.map((c) => (
              <Grid item xs={12} sm={4} key={c.label}>
                <Paper variant="outlined" sx={{ p: 1.75, borderRadius: 2, borderColor: `${c.color}33`, backgroundColor: `${c.color}0a` }}>
                  <Typography variant="caption" sx={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.5, color: 'text.secondary' }}>
                    {c.label}
                  </Typography>
                  <Typography variant="h6" sx={{ fontWeight: 800, color: c.color, lineHeight: 1.3 }}>{fmt(c.totals.net)}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {c.totals.employees} employees · {c.count} payment{c.count === 1 ? '' : 's'} · {c.totals.paid} paid
                  </Typography>
                </Paper>
              </Grid>
            ))}
          </Grid>

          <PaymentsTable
            title="Monthly Payroll"
            rows={data.payroll}
            onView={openView}
            emptyText="No monthly payroll approved by GM Finance for this month."
          />
          <PaymentsTable
            title="Manual Salary"
            rows={data.manual}
            onView={openView}
            emptyText="No manual salary approved by GM Finance for this month."
          />
        </>
      )}

      <Dialog
        open={view.open}
        onClose={() => setView({ open: false, payment: null, detail: null, loading: false, error: '' })}
        maxWidth={false}
        fullWidth
        fullScreen={isMobile}
        PaperProps={{ sx: isMobile ? {} : { width: 'min(96vw, 1400px)', maxWidth: '96vw' } }}
      >
        <DialogTitle sx={{ pb: 1 }}>
          {view.payment ? `${view.payment.kind === 'manual' ? 'Manual Salary' : view.payment.isAdvance ? 'Advance Salary' : view.payment.advanceBatchNumber ? 'Left Employees Payroll' : 'Payroll'} — ${scopeOf(view.payment)} — ${view.payment.periodLabel}` : ''}
        </DialogTitle>
        <DialogContent dividers>
          {view.payment ? (
            <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
              {[
                ['Employees', view.payment.employeeCount],
                ['Gross', view.payment.grossAmount ? fmt(view.payment.grossAmount) : '—'],
                ['Net Paid', fmt(view.payment.netAmount)],
                ['BPV', view.payment.voucherNumber || '—'],
                ['Cheque / Ref', view.payment.reference || '—'],
                ['Approved by', `${view.payment.approvedBy || '—'} · ${fmtDate(view.payment.approvedAt)}`],
                ['Status', view.payment.paidAt ? `Paid · ${fmtDate(view.payment.paidAt)}` : 'GM Finance Approved — not yet paid']
              ].map(([k, v]) => (
                <Box key={k}>
                  <Typography variant="caption" color="text.secondary" display="block">{k}</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>{v}</Typography>
                </Box>
              ))}
            </Stack>
          ) : null}
          {view.loading ? (
            <Box sx={{ py: 5, textAlign: 'center' }}><CircularProgress size={30} /></Box>
          ) : view.error ? (
            <Alert severity="error">{view.error}</Alert>
          ) : view.detail?.payrolls ? (
            <PayrollEmployeesTable rows={view.detail.payrolls} periodLabel={view.payment?.periodLabel} />
          ) : view.detail?.records ? (
            <ManualEmployeesTable rows={view.detail.records} />
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setView({ open: false, payment: null, detail: null, loading: false, error: '' })}>Close</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

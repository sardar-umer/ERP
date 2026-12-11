import React, { useCallback, useEffect, useMemo, useState } from 'react';
import CostCenterPicker from '../../components/CostCenter/CostCenterPicker';
import {
  Alert,
  Autocomplete,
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
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography
} from '@mui/material';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';
import api from '../../services/api';
import {
  fetchFinanceAuthorityCandidates,
  userOptionLabel,
  userOptionSecondary
} from '../../services/financeApprovalAuthorityService';
import { fetchPayFromAccounts, formatPayFromAccountLabel } from '../../utils/payFromAccounts';
import { resolveUploadFileHref } from '../../utils/uploadPaths';
import { useFinanceCompany } from '../../context/FinanceCompanyContext';
import { useAuth } from '../../contexts/AuthContext';
import { brandPrintHtml } from '../../utils/tovusPrintBrand';
import { printEobiEmployees, exportEobiEmployeesPdf } from '../../utils/eobiEmployeesExport';

const SR_MANAGER_ACCOUNTS_NAME = 'Muhammad Iftikhar Rashid';
const fmt = (n) => `Rs. ${Math.round(Number(n) || 0).toLocaleString('en-PK')}`;
const today = () => new Date().toISOString().split('T')[0];

const STATUS = {
  owed: { label: 'EOBI owed', color: 'error' },
  draft: { label: 'Draft BPV', color: 'default' },
  pending_approval: { label: 'Pending approval', color: 'warning' },
  awaiting_mark_paid: { label: 'BPV posted — mark as paid', color: 'warning' },
  paid: { label: 'Paid to EOBI', color: 'success' },
  salary_not_signed: { label: 'Salary voucher not signed yet', color: 'info' }
};
const PAYMENT_STATUS = {
  draft: { label: 'Draft', color: 'default' },
  pending_authority: { label: 'Pending approval', color: 'warning' },
  fully_approved: { label: 'Posted', color: 'success' }
};

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const downloadCsv = (name, lines) => {
  const url = URL.createObjectURL(new Blob([lines.map((l) => l.map(csvCell).join(',')).join('\n')], { type: 'text/csv;charset=utf-8;' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
};
const escapeHtml = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const emptyForm = () => ({
  payingCompanyId: '',
  paymentMethod: 'bank_transfer',
  bankAccountId: '',
  costCenterId: '',
  paymentDate: today(),
  reference: '',
  narration: ''
});

/**
 * Finance → EOBI Payments. Signed salary vouchers credit EOBI Payable (employee + employer share);
 * this page pays it with a BPV (DR EOBI Payable — Employee / Employer, CR Bank) that GM Finance approves.
 */
const EobiPayments = () => {
  const [searchParams] = useSearchParams();
  const { companies: financeCompanies = [] } = useFinanceCompany();
  const { user } = useAuth();
  const iAmSrManager = /iftikhar/i.test(`${user?.fullName || ''} ${user?.firstName || ''} ${user?.lastName || ''} ${user?.email || ''}`);
  const [year, setYear] = useState(() => Number(searchParams.get('year')) || new Date().getFullYear());
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const [employeesDialog, setEmployeesDialog] = useState(null); // { title, rows, loading }
  const [paymentRow, setPaymentRow] = useState(null); // the month × company being paid
  const [draft, setDraft] = useState(null); // the open draft / pending EOBI payment of that row
  const [form, setForm] = useState(emptyForm());
  const [gmFinance, setGmFinance] = useState(null);
  const [candidates, setCandidates] = useState([]);
  const [bankAccounts, setBankAccounts] = useState([]);
  const [costCenters, setCostCenters] = useState([]);
  const [saving, setSaving] = useState(false);
  const [dialogError, setDialogError] = useState('');
  const [markPaid, setMarkPaid] = useState(null); // { row, payment, challanNumber, challanDate, remarks, file, error, saving }

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/finance/eobi-payments/payables', { params: { year } });
      setRows(res.data?.data || []);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not load EOBI payables');
    } finally {
      setLoading(false);
    }
  }, [year]);

  useEffect(() => { load(); }, [load]);

  const totals = useMemo(() => rows.reduce((acc, r) => {
    const payments = r.eobiPayments || [];
    acc.booked += r.booked?.total || 0;
    acc.owed += r.owed?.total || 0;
    acc.pending += payments.filter((p) => p.workflowStatus !== 'fully_approved').reduce((s, p) => s + (p.amount || 0), 0);
    acc.posted += payments.filter((p) => p.workflowStatus === 'fully_approved' && !p.paidAt).reduce((s, p) => s + (p.amount || 0), 0);
    acc.paid += r.paidAmount || 0;
    acc.outstanding += r.outstanding || 0;
    return acc;
  }, { booked: 0, owed: 0, pending: 0, posted: 0, paid: 0, outstanding: 0 }), [rows]);

  // Paid / owed report: one line per month × company, plus each EOBI payment with its challan / PSID
  const reportLines = () => rows.map((r) => {
    const payments = (r.eobiPayments || []).filter((p) => p.workflowStatus === 'fully_approved');
    return {
      period: r.periodLabel,
      company: r.companyName,
      employees: r.booked?.employeeCount || 0,
      employeeShare: r.booked?.employeeShare || 0,
      employerShare: r.booked?.employerShare || 0,
      booked: r.booked?.total || 0,
      paid: r.paidAmount || 0,
      outstanding: r.outstanding || 0,
      status: (STATUS[r.status] || STATUS.owed).label,
      vouchers: payments.map((p) => p.voucherNumber).filter(Boolean).join(', '),
      challans: payments.filter((p) => p.paidAt).map((p) => `${p.challanNumber} (${fmtDate(p.challanDate)})`).join(', ')
    };
  });

  const exportReportCsv = () => {
    const lines = reportLines();
    downloadCsv(`EOBI-paid-owed-${year}.csv`, [
      ['Month', 'Company', 'Employees', 'Employee share', 'Employer share', 'EOBI booked', 'Paid to EOBI', 'Outstanding', 'Status', 'Vouchers', 'Challan / PSID (date)'],
      ...lines.map((l) => [l.period, l.company, l.employees, l.employeeShare, l.employerShare, l.booked, l.paid, l.outstanding, l.status, l.vouchers, l.challans]),
      ['Total', '', '', '', '', totals.booked, totals.paid, totals.outstanding, '', '', '']
    ]);
  };

  const printReport = () => {
    const lines = reportLines();
    const n = (v) => Math.round(v || 0).toLocaleString('en-PK');
    const body = `<h2 style="margin:0 0 4px">EOBI — paid / owed ${year}</h2>
<p style="margin:0 0 10px;font-size:11px">EOBI booked = employee share deducted from salary + employer share, from salary vouchers signed by GM Finance. Paid = EOBI payments marked paid with challan / PSID.</p>
<table style="width:100%;border-collapse:collapse;font-size:10px" border="1" cellpadding="4">
<thead><tr style="background:#f0f0f0"><th>Month</th><th>Company</th><th>Emp.</th><th>Employee share</th><th>Employer share</th><th>EOBI booked</th><th>Paid to EOBI</th><th>Outstanding</th><th>Challan / PSID (date)</th></tr></thead>
<tbody>${lines.map((l) => `<tr><td>${escapeHtml(l.period)}</td><td>${escapeHtml(l.company)}</td><td align="right">${l.employees}</td><td align="right">${n(l.employeeShare)}</td><td align="right">${n(l.employerShare)}</td><td align="right">${n(l.booked)}</td><td align="right">${n(l.paid)}</td><td align="right"><b>${n(l.outstanding)}</b></td><td>${escapeHtml(l.challans || '—')}</td></tr>`).join('')}
<tr style="font-weight:bold;background:#f7f7f7"><td colspan="5">Total</td><td align="right">${n(totals.booked)}</td><td align="right">${n(totals.paid)}</td><td align="right">${n(totals.outstanding)}</td><td></td></tr></tbody></table>`;
    const w = window.open('', '_blank');
    if (!w) { setError('Allow pop-ups to print the report'); return; }
    w.document.write(brandPrintHtml(`<!DOCTYPE html><html><head><title>EOBI paid / owed ${year}</title></head><body>${body}</body></html>`, { title: 'EOBI Paid / Owed', docRef: String(year) }));
    w.document.close();
    w.onload = () => { w.focus(); w.print(); };
  };

  const openMarkPaid = (row, payment) => setMarkPaid({
    row, payment, challanNumber: '', challanDate: today(), remarks: '', file: null, error: '', saving: false
  });

  const submitMarkPaid = async () => {
    if (!markPaid.challanNumber.trim()) { setMarkPaid((m) => ({ ...m, error: 'Enter the challan / PSID number' })); return; }
    if (!markPaid.challanDate) { setMarkPaid((m) => ({ ...m, error: 'Enter the payment date on the challan' })); return; }
    setMarkPaid((m) => ({ ...m, saving: true, error: '' }));
    try {
      const fd = new FormData();
      fd.append('challanNumber', markPaid.challanNumber.trim());
      fd.append('challanDate', markPaid.challanDate);
      fd.append('remarks', markPaid.remarks);
      if (markPaid.file) fd.append('receipt', markPaid.file);
      const res = await api.put(`/finance/eobi-payments/${markPaid.payment._id}/mark-paid`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setMessage(res.data?.message);
      setMarkPaid(null);
      await load();
    } catch (err) {
      setMarkPaid((m) => m && { ...m, saving: false, error: err.response?.data?.message || 'Could not mark the EOBI payment as paid' });
    }
  };

  const attachReceipt = async (payment, file) => {
    if (!file) return;
    try {
      const fd = new FormData();
      fd.append('receipt', file);
      const res = await api.post(`/finance/eobi-payments/${payment._id}/receipt`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setMessage(res.data?.message);
      await load();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not attach the receipt');
    }
  };

  const openEmployees = async (row, eobiPayment = null) => {
    setEmployeesDialog({
      title: `EOBI employees — ${row.companyName} — ${row.periodLabel}${eobiPayment ? ` (${eobiPayment.voucherNumber || 'payment'})` : ' (owed)'}`,
      info: { company: row.companyName, period: row.periodLabel, ref: eobiPayment ? (eobiPayment.voucherNumber || '') : '', owed: !eobiPayment },
      rows: [],
      loading: true
    });
    try {
      const res = await api.get('/finance/eobi-payments/employees', {
        params: eobiPayment
          ? { eobiPaymentId: eobiPayment._id }
          : { month: row.month, year: row.year, companyId: row.companyId }
      });
      setEmployeesDialog((d) => d && { ...d, rows: res.data?.data || [], loading: false });
    } catch (err) {
      setEmployeesDialog((d) => d && { ...d, loading: false, error: err.response?.data?.message || 'Could not load employees' });
    }
  };

  const exportEmployeesCsv = () => {
    if (!employeesDialog?.rows?.length) return;
    downloadCsv(`${employeesDialog.title.replace(/[^A-Za-z0-9]+/g, '-')}.csv`, [
      ['Employee ID', 'Name', 'CNIC', 'Employee share', 'Employer share', 'Total'],
      ...employeesDialog.rows.map((r) => [r.employeeId, r.name, r.cnic, r.employeeShare, r.employerShare, r.total])
    ]);
  };

  const printEmployees = () => {
    if (!employeesDialog?.rows?.length) return;
    if (!printEobiEmployees(employeesDialog.info || {}, employeesDialog.rows)) setError('Allow pop-ups to print the employees list');
  };

  const [employeesPdfBusy, setEmployeesPdfBusy] = useState(false);
  const exportEmployeesPdf = async () => {
    if (!employeesDialog?.rows?.length) return;
    setEmployeesPdfBusy(true);
    try {
      await exportEobiEmployeesPdf(employeesDialog.info || {}, employeesDialog.rows);
    } catch (err) {
      console.error('EOBI employees PDF failed:', err);
      setEmployeesDialog((d) => d && { ...d, error: 'Could not create the PDF' });
    } finally {
      setEmployeesPdfBusy(false);
    }
  };

  const openPayment = (row) => {
    const open = (row.eobiPayments || []).find((p) => p.workflowStatus === 'draft' || p.workflowStatus === 'pending_authority') || null;
    setPaymentRow(row);
    setDraft(open);
    setDialogError('');
    setGmFinance(null);
    const meta = open?.paymentMeta || {};
    setForm(open ? {
      payingCompanyId: open.payingCompanyId ? String(open.payingCompanyId) : '',
      paymentMethod: meta.paymentMethod || 'bank_transfer',
      bankAccountId: meta.bankAccountId ? String(meta.bankAccountId) : '',
      costCenterId: meta.costCenter ? String(meta.costCenter) : '',
      paymentDate: meta.paymentDate ? new Date(meta.paymentDate).toISOString().split('T')[0] : today(),
      reference: meta.reference || '',
      narration: meta.narration || ''
    } : emptyForm());
  };

  // Pay-from accounts belong to the paying company (the EOBI's own company unless another one pays)
  const payFromCompanyId = form.payingCompanyId || paymentRow?.companyId || '';
  useEffect(() => {
    if (!payFromCompanyId) return undefined;
    let cancelled = false;
    fetchPayFromAccounts(api, { companyId: payFromCompanyId })
      .then((list) => { if (!cancelled) setBankAccounts(list); })
      .catch(() => { if (!cancelled) setBankAccounts([]); });
    return () => { cancelled = true; };
  }, [payFromCompanyId]);

  // Cost centers (the EOBI company's) and GM Finance candidates
  useEffect(() => {
    if (!paymentRow) return undefined;
    let cancelled = false;
    api.get('/finance/cost-centers', { params: { companyId: paymentRow.companyId } })
      .then((res) => { if (!cancelled) setCostCenters((res.data?.data || []).filter((cc) => cc.isActive !== false)); })
      .catch(() => { if (!cancelled) setCostCenters([]); });
    fetchFinanceAuthorityCandidates()
      .then((list) => {
        if (cancelled) return;
        setCandidates(list);
        const faisal = list.find((u) => {
          const n = `${u.firstName || ''} ${u.lastName || ''}`.toLowerCase();
          return n.includes('faisal') && n.includes('farooq');
        });
        if (faisal) setGmFinance((prev) => prev || faisal);
      })
      .catch(() => { if (!cancelled) setCandidates([]); });
    return () => { cancelled = true; };
  }, [paymentRow]);

  const isPending = draft?.workflowStatus === 'pending_authority';
  const preview = draft && isPending
    ? { employeeShare: draft.employeeShare, employerShare: draft.employerShare, amount: draft.amount, employeeCount: draft.employeeCount }
    : {
      employeeShare: (paymentRow?.owed?.employeeShare || 0) + (draft?.employeeShare || 0),
      employerShare: (paymentRow?.owed?.employerShare || 0) + (draft?.employerShare || 0),
      amount: (paymentRow?.owed?.total || 0) + (draft?.amount || 0),
      employeeCount: (paymentRow?.owed?.employeeCount || 0) + (draft?.employeeCount || 0)
    };

  const payload = () => ({ ...form, payingCompanyId: form.payingCompanyId || null, companyId: paymentRow.companyId });
  const payingCompany = form.payingCompanyId && String(form.payingCompanyId) !== String(paymentRow?.companyId)
    ? (financeCompanies.find((c) => String(c._id) === String(form.payingCompanyId))?.name || draft?.payingCompanyName || 'Paying company')
    : '';

  const saveDraft = async () => {
    const res = await api.post(`/finance/eobi-payments/${paymentRow.month}/${paymentRow.year}/save-draft`, {
      ...payload(),
      draftId: draft?._id || undefined
    });
    return res.data;
  };

  const handleSaveDraft = async () => {
    if (!form.costCenterId) { setDialogError('Select a cost center'); return; }
    setSaving(true);
    setDialogError('');
    try {
      const data = await saveDraft();
      setMessage(data.message);
      setPaymentRow(null);
      await load();
    } catch (err) {
      setDialogError(err.response?.data?.message || 'Could not save the EOBI draft');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async () => {
    if (!form.costCenterId) { setDialogError('Select a cost center'); return; }
    if (!gmFinance) { setDialogError('Select GM Finance'); return; }
    setSaving(true);
    setDialogError('');
    try {
      const saved = await saveDraft();
      const res = await api.post(`/finance/eobi-payments/${saved.data._id}/submit`, {
        ...payload(),
        financeControllerUser: gmFinance._id || gmFinance.id
      });
      setMessage(res.data?.message);
      setPaymentRow(null);
      await load();
    } catch (err) {
      setDialogError(err.response?.data?.message || 'Could not submit the EOBI payment');
      await load();
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteDraft = async () => {
    if (!draft || !window.confirm('Delete this EOBI draft? Its draft BPV is cancelled; the EOBI stays owed.')) return;
    setSaving(true);
    try {
      const res = await api.delete(`/finance/eobi-payments/${draft._id}`);
      setMessage(res.data?.message);
      setPaymentRow(null);
      await load();
    } catch (err) {
      setDialogError(err.response?.data?.message || 'Could not delete the draft');
    } finally {
      setSaving(false);
    }
  };

  const years = [];
  for (let y = new Date().getFullYear() + 1; y >= 2024; y -= 1) years.push(y);

  return (
    <Box sx={{ p: 3 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 2, mb: 2 }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>EOBI Payments</Typography>
          <Typography variant="body2" color="text.secondary">
            The month's salary BPV, once GM Finance signs it, credits EOBI Payable (employee share deducted from salary + employer share).
            Pay it here: BPV DR EOBI Payable — Employee / Employer, CR Bank, approved by GM Finance.
          </Typography>
        </Box>
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
          <Button size="small" variant="outlined" onClick={exportReportCsv} disabled={!rows.length}>Paid / owed CSV</Button>
          <Button size="small" variant="outlined" onClick={printReport} disabled={!rows.length}>Print paid / owed</Button>
          <FormControl size="small" sx={{ minWidth: 120 }}>
            <InputLabel>Year</InputLabel>
            <Select value={year} label="Year" onChange={(e) => setYear(Number(e.target.value))}>
              {years.map((y) => <MenuItem key={y} value={y}>{y}</MenuItem>)}
            </Select>
          </FormControl>
        </Box>
      </Box>

      {error && <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>{error}</Alert>}
      {message && <Alert severity="success" sx={{ mb: 2 }} onClose={() => setMessage('')}>{message}</Alert>}

      <Grid container spacing={2} sx={{ mb: 2 }}>
        {[
          [`EOBI booked ${year}`, totals.booked, 'text.primary'],
          ['Not in a payment yet', totals.owed, 'error.main'],
          ['Draft / pending approval', totals.pending, 'warning.main'],
          ['BPV posted, not marked paid', totals.posted, 'warning.main'],
          ['Paid to EOBI (challan)', totals.paid, 'success.main'],
          ['Outstanding', totals.outstanding, totals.outstanding > 0 ? 'error.main' : 'success.main']
        ].map(([label, value, color]) => (
          <Grid item xs={6} sm={4} md={2} key={label}>
            <Paper variant="outlined" sx={{ p: 2 }}>
              <Typography variant="caption" color="text.secondary">{label}</Typography>
              <Typography variant="h6" sx={{ color, fontWeight: 700 }}>{fmt(value)}</Typography>
            </Paper>
          </Grid>
        ))}
      </Grid>

      <TableContainer component={Paper} variant="outlined">
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Month</TableCell>
              <TableCell>Company</TableCell>
              <TableCell align="right">Employees</TableCell>
              <TableCell align="right">Employee share</TableCell>
              <TableCell align="right">Employer share</TableCell>
              <TableCell align="right">EOBI owed</TableCell>
              <TableCell>Status</TableCell>
              <TableCell>EOBI payments</TableCell>
              <TableCell align="right">Actions</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {loading && (
              <TableRow><TableCell colSpan={9} align="center"><CircularProgress size={22} /></TableCell></TableRow>
            )}
            {!loading && rows.length === 0 && (
              <TableRow><TableCell colSpan={9} align="center">No EOBI for {year} yet — it appears once a salary BPV is signed by GM Finance.</TableCell></TableRow>
            )}
            {!loading && rows.map((row) => {
              const st = STATUS[row.status] || STATUS.owed;
              const open = (row.eobiPayments || []).find((p) => p.workflowStatus !== 'fully_approved');
              return (
                <TableRow key={row.key} hover>
                  <TableCell>{row.periodLabel}</TableCell>
                  <TableCell>{row.companyName}</TableCell>
                  <TableCell align="right">{row.owed.employeeCount || '—'}</TableCell>
                  <TableCell align="right">{row.owed.total ? fmt(row.owed.employeeShare) : '—'}</TableCell>
                  <TableCell align="right">{row.owed.total ? fmt(row.owed.employerShare) : '—'}</TableCell>
                  <TableCell align="right"><strong>{row.owed.total ? fmt(row.owed.total) : '—'}</strong></TableCell>
                  <TableCell>
                    <Chip size="small" label={st.label} color={st.color} />
                    {row.unsignedSalaryPayments > 0 && row.status !== 'salary_not_signed' && (
                      <Typography variant="caption" display="block" color="text.secondary">
                        + {row.unsignedSalaryPayments} salary BPV(s) not signed yet
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell>
                    {(row.eobiPayments || []).map((p) => (
                      <Box key={p._id} sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mb: 0.5, flexWrap: 'wrap' }}>
                        <Chip size="small" variant="outlined" label={p.waitingOn ? `Pending ${p.waitingOn}` : (PAYMENT_STATUS[p.workflowStatus]?.label || p.workflowStatus)} color={PAYMENT_STATUS[p.workflowStatus]?.color || 'default'} />
                        {p.voucherId ? (
                          <Button size="small" component={RouterLink} to={`/finance/vouchers/${p.voucherId}`}>{p.voucherNumber || 'Voucher'}</Button>
                        ) : null}
                        {p.payingVoucherId ? (
                          <Button size="small" component={RouterLink} to={`/finance/vouchers/${p.payingVoucherId}`}>{p.payingVoucherNumber || 'Paying voucher'}</Button>
                        ) : null}
                        <Typography variant="caption">{fmt(p.amount)}</Typography>
                        {p.payingCompanyName && (
                          <Chip size="small" variant="outlined" label={`Paid by ${p.payingCompanyName}`} />
                        )}
                        <Button size="small" onClick={() => openEmployees(row, p)}>Employees</Button>
                        {p.workflowStatus === 'fully_approved' && !p.paidAt && (
                          <Button size="small" color="success" variant="outlined" onClick={() => openMarkPaid(row, p)}>Mark as paid</Button>
                        )}
                        {p.paidAt && (
                          <Typography variant="caption" color="success.main" display="block" sx={{ width: '100%' }}>
                            Paid · Challan / PSID {p.challanNumber} · {fmtDate(p.challanDate)}
                            {p.receipt?.path ? (
                              <> · <a href={resolveUploadFileHref(p.receipt.path)} target="_blank" rel="noreferrer">Receipt</a></>
                            ) : (
                              <> · <Button size="small" component="label" sx={{ p: 0, minWidth: 0, fontSize: 12 }}>
                                Attach receipt
                                <input hidden type="file" accept="application/pdf,image/*" onChange={(e) => attachReceipt(p, e.target.files?.[0])} />
                              </Button></>
                            )}
                          </Typography>
                        )}
                        {p.rejectionObservation && p.workflowStatus === 'draft' && (
                          <Typography variant="caption" color="error.main" display="block">Returned: {p.rejectionObservation}</Typography>
                        )}
                      </Box>
                    ))}
                  </TableCell>
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {row.owed.total > 0 && (
                      <Button size="small" onClick={() => openEmployees(row)}>Employees</Button>
                    )}
                    {(row.owed.total > 0 || open) && (
                      <Button size="small" variant="contained" sx={{ ml: 1 }} onClick={() => openPayment(row)}>
                        {open ? (open.workflowStatus === 'draft' ? 'Open draft' : 'View') : 'Make EOBI payment'}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>

      {/* Employees of what is owed / of an EOBI payment */}
      <Dialog open={Boolean(employeesDialog)} onClose={() => setEmployeesDialog(null)} maxWidth="md" fullWidth>
        <DialogTitle>{employeesDialog?.title}</DialogTitle>
        <DialogContent dividers>
          {employeesDialog?.error && <Alert severity="error">{employeesDialog.error}</Alert>}
          {employeesDialog?.loading ? <CircularProgress size={22} /> : (
            <TableContainer sx={{ maxHeight: 460 }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow>
                    <TableCell>ID</TableCell>
                    <TableCell>Name</TableCell>
                    <TableCell>CNIC</TableCell>
                    <TableCell align="right">Employee share</TableCell>
                    <TableCell align="right">Employer share</TableCell>
                    <TableCell align="right">Total</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {(employeesDialog?.rows || []).map((r) => (
                    <TableRow key={r.payrollId}>
                      <TableCell>{r.employeeId}</TableCell>
                      <TableCell>{r.name}</TableCell>
                      <TableCell>{r.cnic || '—'}</TableCell>
                      <TableCell align="right">{fmt(r.employeeShare)}</TableCell>
                      <TableCell align="right">{fmt(r.employerShare)}</TableCell>
                      <TableCell align="right">{fmt(r.total)}</TableCell>
                    </TableRow>
                  ))}
                  {(employeesDialog?.rows || []).length > 0 && (
                    <TableRow>
                      <TableCell colSpan={3}><strong>Total ({employeesDialog.rows.length} employees)</strong></TableCell>
                      <TableCell align="right"><strong>{fmt(employeesDialog.rows.reduce((s, r) => s + r.employeeShare, 0))}</strong></TableCell>
                      <TableCell align="right"><strong>{fmt(employeesDialog.rows.reduce((s, r) => s + r.employerShare, 0))}</strong></TableCell>
                      <TableCell align="right"><strong>{fmt(employeesDialog.rows.reduce((s, r) => s + r.total, 0))}</strong></TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={printEmployees} disabled={!employeesDialog?.rows?.length}>Print</Button>
          <Button onClick={exportEmployeesPdf} disabled={!employeesDialog?.rows?.length || employeesPdfBusy}>
            {employeesPdfBusy ? 'Creating PDF…' : 'Export PDF'}
          </Button>
          <Button onClick={exportEmployeesCsv} disabled={!employeesDialog?.rows?.length}>Export CSV</Button>
          <Button variant="contained" onClick={() => setEmployeesDialog(null)}>Close</Button>
        </DialogActions>
      </Dialog>

      {/* Make / open an EOBI payment */}
      <Dialog open={Boolean(paymentRow)} onClose={saving ? undefined : () => setPaymentRow(null)} maxWidth="md" fullWidth>
        <DialogTitle>EOBI payment — {paymentRow?.companyName} — {paymentRow?.periodLabel}</DialogTitle>
        <DialogContent dividers>
          {isPending && (
            <Alert severity="info" sx={{ mb: 2 }}>
              Waiting for {draft?.waitingOn || 'approval'}. {draft?.waitingOn === 'Sr Manager Accounts' ? `${SR_MANAGER_ACCOUNTS_NAME} approves it first, then GM Finance` : 'GM Finance approves it'} from Finance → Approvals; the voucher posts on GM Finance's approval.
            </Alert>
          )}
          {draft?.rejectionObservation && draft.workflowStatus === 'draft' && (
            <Alert severity="warning" sx={{ mb: 2 }}>Returned by GM Finance: {draft.rejectionObservation}</Alert>
          )}
          <Typography variant="subtitle2" gutterBottom>
            {payingCompany ? `JV preview — ${paymentRow?.companyName}` : `${form.paymentMethod === 'cash' ? 'CPV' : 'BPV'} preview`}
          </Typography>
          <TableContainer component={Paper} variant="outlined" sx={{ mb: 2 }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Account</TableCell>
                  <TableCell align="right">Debit</TableCell>
                  <TableCell align="right">Credit</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                <TableRow>
                  <TableCell>2211-01 EOBI Payable — Employee Contribution ({preview.employeeCount} employee{preview.employeeCount === 1 ? '' : 's'})</TableCell>
                  <TableCell align="right">{fmt(preview.employeeShare)}</TableCell>
                  <TableCell />
                </TableRow>
                <TableRow>
                  <TableCell>2211-02 EOBI Payable — Employer Contribution</TableCell>
                  <TableCell align="right">{fmt(preview.employerShare)}</TableCell>
                  <TableCell />
                </TableRow>
                <TableRow>
                  <TableCell>
                    {payingCompany
                      ? `Payable to Related Parties — due to ${payingCompany}`
                      : `${form.paymentMethod === 'cash' ? 'Cash' : 'Bank'} — pay from account`}
                  </TableCell>
                  <TableCell />
                  <TableCell align="right">{fmt(preview.amount)}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </TableContainer>
          {payingCompany && (
            <>
              <Typography variant="subtitle2" gutterBottom>{form.paymentMethod === 'cash' ? 'CPV' : 'BPV'} preview — {payingCompany} (paying company)</Typography>
              <TableContainer component={Paper} variant="outlined" sx={{ mb: 1 }}>
                <Table size="small">
                  <TableBody>
                    <TableRow>
                      <TableCell>Payable to Related Parties — due from {paymentRow?.companyName}</TableCell>
                      <TableCell align="right">{fmt(preview.amount)}</TableCell>
                      <TableCell />
                    </TableRow>
                    <TableRow>
                      <TableCell>{form.paymentMethod === 'cash' ? 'Cash' : 'Bank'} — pay from account of {payingCompany}</TableCell>
                      <TableCell />
                      <TableCell align="right">{fmt(preview.amount)}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </TableContainer>
              <Alert severity="info" sx={{ mb: 2 }}>
                Both companies need a Payable to Related Parties account for each other in Chart of Accounts. GM Finance's approval posts both vouchers.
              </Alert>
            </>
          )}

          <Grid container spacing={2}>
            <Grid item xs={12}>
              <FormControl fullWidth size="small" disabled={isPending}>
                <InputLabel>Paying company</InputLabel>
                <Select
                  value={form.payingCompanyId}
                  label="Paying company"
                  onChange={(e) => {
                    const v = String(e.target.value || '') === String(paymentRow?.companyId) ? '' : e.target.value;
                    // Bank accounts belong to the paying company: a pick from the old list no longer applies
                    setForm((f) => ({ ...f, payingCompanyId: v, bankAccountId: '' }));
                  }}
                >
                  <MenuItem value=""><em>{paymentRow?.companyName} (its own bank)</em></MenuItem>
                  {financeCompanies.filter((c) => String(c._id) !== String(paymentRow?.companyId)).map((c) => (
                    <MenuItem key={c._id} value={c._id}>{c.name}</MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12} sm={6}>
              <FormControl fullWidth size="small" disabled={isPending}>
                <InputLabel>Payment method</InputLabel>
                <Select value={form.paymentMethod} label="Payment method" onChange={(e) => setForm((f) => ({ ...f, paymentMethod: e.target.value }))}>
                  <MenuItem value="bank_transfer">Bank transfer</MenuItem>
                  <MenuItem value="check">Cheque</MenuItem>
                  <MenuItem value="cash">Cash</MenuItem>
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth size="small" type="date" label="Payment date" InputLabelProps={{ shrink: true }}
                value={form.paymentDate} disabled={isPending}
                onChange={(e) => setForm((f) => ({ ...f, paymentDate: e.target.value }))}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <FormControl fullWidth size="small" disabled={isPending}>
                <InputLabel>{payingCompany ? `Pay From Account (${payingCompany})` : 'Pay From Account'}</InputLabel>
                <Select value={form.bankAccountId} label={payingCompany ? `Pay From Account (${payingCompany})` : 'Pay From Account'} onChange={(e) => setForm((f) => ({ ...f, bankAccountId: e.target.value }))}>
                  <MenuItem value="">— Auto (default bank) —</MenuItem>
                  {bankAccounts.map((item) => {
                    const account = item?.account || item;
                    return <MenuItem key={account._id} value={account._id}>{formatPayFromAccountLabel(account, item?.depth || 0)}</MenuItem>;
                  })}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12} sm={6}>
              <CostCenterPicker
                label="Cost center"
                options={costCenters}
                value={form.costCenterId}
                required
                disabled={isPending}
                onChange={(id) => setForm((f) => ({ ...f, costCenterId: id }))}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth size="small" label="Reference / cheque no." value={form.reference} disabled={isPending}
                placeholder="Auto: EOBI-month-year-company"
                onChange={(e) => setForm((f) => ({ ...f, reference: e.target.value }))}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth size="small" label="Narration" value={form.narration} disabled={isPending}
                onChange={(e) => setForm((f) => ({ ...f, narration: e.target.value }))}
                inputProps={{ maxLength: 200 }}
              />
            </Grid>
            {!isPending && (
              <Grid item xs={12}>
                <Paper variant="outlined" sx={{ p: 2 }}>
                  <Typography variant="subtitle2">Finance approval authorities</Typography>
                  <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
                    Sr Manager Accounts: <strong>{SR_MANAGER_ACCOUNTS_NAME}</strong> — {iAmSrManager
                      ? 'your submission is your approval; it then goes to GM Finance.'
                      : 'approves it first in Finance → Approvals, then it goes to GM Finance.'}
                  </Typography>
                  <Autocomplete
                    options={candidates}
                    value={gmFinance}
                    onChange={(_, v) => setGmFinance(v)}
                    getOptionLabel={userOptionLabel}
                    isOptionEqualToValue={(a, b) => String(a?._id || a?.id) === String(b?._id || b?.id)}
                    renderOption={(props, option) => (
                      <li {...props} key={option._id || option.id}>
                        <Typography variant="body2">{userOptionLabel(option)}</Typography>
                        {userOptionSecondary(option) ? (
                          <Typography variant="caption" color="text.secondary" display="block">{userOptionSecondary(option)}</Typography>
                        ) : null}
                      </li>
                    )}
                    renderInput={(params) => <TextField {...params} label="GM Finance *" size="small" />}
                  />
                </Paper>
              </Grid>
            )}
          </Grid>
          {dialogError && <Alert severity="error" sx={{ mt: 2 }}>{dialogError}</Alert>}
        </DialogContent>
        <DialogActions>
          {draft?.workflowStatus === 'draft' && (
            <Button color="error" onClick={handleDeleteDraft} disabled={saving} sx={{ mr: 'auto' }}>Delete draft</Button>
          )}
          <Button onClick={() => setPaymentRow(null)} disabled={saving}>{isPending ? 'Close' : 'Cancel'}</Button>
          {!isPending && (
            <>
              <Button variant="outlined" onClick={handleSaveDraft} disabled={saving}>Save draft</Button>
              <Button
                variant="contained" onClick={handleSubmit} disabled={saving}
                startIcon={saving ? <CircularProgress size={16} /> : null}
              >
                {iAmSrManager ? 'Approve & submit to GM Finance' : 'Submit to Sr Manager Accounts'}
              </Button>
            </>
          )}
        </DialogActions>
      </Dialog>
      {/* Mark an approved EOBI payment as paid: challan / PSID, date, receipt */}
      <Dialog open={Boolean(markPaid)} onClose={markPaid?.saving ? undefined : () => setMarkPaid(null)} maxWidth="sm" fullWidth>
        <DialogTitle>Mark EOBI as paid — {markPaid?.row?.companyName} — {markPaid?.row?.periodLabel}</DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2" sx={{ mb: 2 }}>
            {markPaid?.payment?.voucherNumber} · {fmt(markPaid?.payment?.amount)} · {markPaid?.payment?.employeeCount} employee{markPaid?.payment?.employeeCount === 1 ? '' : 's'}.
            Enter the details from the EOBI challan once the bank has paid it.
          </Typography>
          <Grid container spacing={2}>
            <Grid item xs={12} sm={7}>
              <TextField
                fullWidth size="small" required label="Challan / PSID number" autoFocus
                value={markPaid?.challanNumber || ''}
                onChange={(e) => setMarkPaid((m) => ({ ...m, challanNumber: e.target.value }))}
              />
            </Grid>
            <Grid item xs={12} sm={5}>
              <TextField
                fullWidth size="small" required type="date" label="Paid on (challan date)" InputLabelProps={{ shrink: true }}
                value={markPaid?.challanDate || ''}
                onChange={(e) => setMarkPaid((m) => ({ ...m, challanDate: e.target.value }))}
              />
            </Grid>
            <Grid item xs={12}>
              <TextField
                fullWidth size="small" label="Remarks" multiline minRows={2}
                value={markPaid?.remarks || ''}
                onChange={(e) => setMarkPaid((m) => ({ ...m, remarks: e.target.value }))}
              />
            </Grid>
            <Grid item xs={12}>
              <Button component="label" variant="outlined" size="small">
                {markPaid?.file ? 'Change receipt' : 'Attach bank receipt (PDF / image)'}
                <input hidden type="file" accept="application/pdf,image/*" onChange={(e) => { const f = e.target.files?.[0]; setMarkPaid((m) => ({ ...m, file: f || null })); }} />
              </Button>
              <Typography variant="caption" sx={{ ml: 1 }}>
                {markPaid?.file ? markPaid.file.name : 'Optional — can be attached later. Also attached to the EOBI voucher.'}
              </Typography>
            </Grid>
          </Grid>
          {markPaid?.error && <Alert severity="error" sx={{ mt: 2 }}>{markPaid.error}</Alert>}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setMarkPaid(null)} disabled={markPaid?.saving}>Cancel</Button>
          <Button variant="contained" color="success" onClick={submitMarkPaid} disabled={markPaid?.saving}
            startIcon={markPaid?.saving ? <CircularProgress size={16} /> : null}>
            Mark as paid
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

export default EobiPayments;

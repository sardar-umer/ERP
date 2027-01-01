import React, { useCallback, useEffect, useMemo, useState } from 'react';
import CostCenterPicker from '../../components/CostCenter/CostCenterPicker';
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
  Snackbar,
  Stack,
  Tab,
  Tabs,
  Table,
  Autocomplete,
  TableBody,
  TableCell,
  TableContainer,
  TableFooter,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
  ToggleButton,
  ToggleButtonGroup,
} from '@mui/material';
import {
  Print as PrintIcon,
  Refresh as RefreshIcon,
  Payments as PaymentsIcon,
  Visibility as VisibilityIcon,
  Download as DownloadIcon,
  Assessment as AssessmentIcon,
  Description as DescriptionIcon,
  Delete as DeleteIcon,
  Add as AddIcon
} from '@mui/icons-material';
import { useSearchParams, Link as RouterLink } from 'react-router-dom';
import api from '../../services/api';
import { advanceBalanceLabel, advancePartsOf } from '../../utils/advanceSalarySplit';
import {
  fetchFinanceAuthorityCandidates,
  userOptionLabel,
  userOptionSecondary
} from '../../services/financeApprovalAuthorityService';
import { fetchPayFromAccounts, formatPayFromAccountLabel } from '../../utils/payFromAccounts';
import { useFinanceCompany } from '../../context/FinanceCompanyContext';
import PayrollMonthlyComparisonDialog from '../../components/HR/PayrollMonthlyComparisonDialog';
import SalaryHoldDialog from '../../components/Finance/SalaryHoldDialog';
import PayrollBpvDeductionSummary from '../../components/Finance/PayrollBpvDeductionSummary';
import PayrollPaymentsList from '../../components/Finance/PayrollPaymentsList';
import PrintDraftBpvButton from '../../components/Finance/PrintDraftBpvButton';
import ManualSalaryFinanceTab from '../../components/Finance/ManualSalaryFinanceTab';
import {
  downloadPayrollBankLetterExcel,
  openPayrollBankLetterPrint
} from '../../utils/payrollBankLetterPrint';
import {
  buildPayrollCompanySummary,
  buildPayrollBpvPreviewLines,
  downloadPayrollCompanySummaryExcel,
  getNetPayableColumnLabel,
  openPayrollCompanySummaryPrint,
  ADVANCE_INCLUDED_LABEL,
  PROJECT_SUMMARY_AMOUNT_COLUMNS,
  aggregatePayrollBreakdownFromRows
} from '../../utils/payrollFinanceSummaryReport';
import GivenInAdvanceBadge from '../../components/HR/GivenInAdvanceBadge';
import useClientPagination from '../../hooks/useClientPagination';

const SR_MANAGER_ACCOUNTS_NAME = 'Muhammad Iftikhar Rashid';

const fmt = (n) => `Rs. ${Math.round(Number(n) || 0).toLocaleString('en-PK')}`;

const getPayrollColumnAmount = (row, key) => {
  if (key === 'eobiEmployee') {
    return Number(row.eobiEmployee ?? row.eobiDeduction ?? row.eobi ?? 0);
  }
  if (key === 'oneTimeAllowance') return Number(row.oneTimeAllowance?.amount ?? row.oneTimeAllowance ?? 0);
  return Number(row[key] ?? 0);
};

// Employee Salary Detail shows one Basic Salary, as the HR payroll pages do. Reports and vouchers keep their own columns
const EXTRA_COLUMNS = {
  houseAllowance: { key: 'extraHouseAllowance', badgeKey: 'houseAllowance', label: 'House Allowance', onlyWhenUsed: true },
  medicalAllowance: { key: 'extraMedicalAllowance', badgeKey: 'medicalAllowance', label: 'Medical Allowance', onlyWhenUsed: true }
};
const EMPLOYEE_DETAIL_COLUMNS = [
  { key: 'shownBasicSalary', label: 'Basic Salary' },
  ...PROJECT_SUMMARY_AMOUNT_COLUMNS.filter((col) => !['standardGrossSalary', 'basic'].includes(col.key)).map((col) => EXTRA_COLUMNS[col.key] || col)
];
const withShownSalary = (totals, rows) => ['shownBasicSalary', 'extraHouseAllowance', 'extraMedicalAllowance'].reduce(
  (acc, key) => ({ ...acc, [key]: rows.reduce((sum, row) => sum + (Number(row[key]) || 0), 0) }), totals
);

const fmtDateTime = (value) => {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'short' });
};

const userDisplayName = (user) => {
  if (!user) return '—';
  const name = [user.firstName, user.lastName].filter(Boolean).join(' ').trim();
  return name || user.email || '—';
};

const grandTotalRowSx = {
  fontWeight: 800,
  fontSize: '0.9rem',
  color: 'text.primary',
  backgroundColor: 'grey.100',
  borderTop: 2,
  borderColor: 'divider'
};

const pageTotalRowSx = {
  fontWeight: 700,
  fontSize: '0.85rem',
  color: 'primary.dark',
  backgroundColor: 'rgba(25, 118, 210, 0.06)',
  borderTop: 2,
  borderColor: 'divider'
};

const statusChip = (status) => {
  if (status === 'paid') return <Chip size="small" color="success" label="Paid" />;
  if (status === 'finance_approved') return <Chip size="small" color="primary" label="GM Finance Approved" />;
  if (status === 'payment_pending') return <Chip size="small" color="info" label="Payment Pending Approval" />;
  if (status === 'draft_payment') return <Chip size="small" color="default" label="Draft BPV" />;
  if (status === 'pending_payment') return <Chip size="small" color="warning" label="Pending Payment" />;
  return <Chip size="small" label={status || '—'} />;
};

const PAYROLL_FINANCE_APPROVED = 'GM Finance Approved';

/**
 * What the bank pays for a row in this payment: an advance salary payment pays the advance (95% of net − fuel);
 * the regular payment pays an advance salary's held balance (fuel + 5%); everything else its net salary.
 */
const payAmountOfRow = (row, isAdvanceMode) => {
  if (row.advanceBalancePending) return Math.round(Number(row.advanceSplit?.heldAmount) || 0);
  if (isAdvanceMode && row.isAdvancePayroll && row.advanceSplit) return Math.round(Number(row.advanceSplit.advanceAmount) || 0);
  return Math.round(Number(row.netSalary) || 0);
};
// Advance marked Paid: the payroll itself stays GM Finance Approved until the regular payment pays its balance (fuel + 5%)
const shownStatus = (row, isAdvanceMode) => {
  if (!row.isAdvancePayroll || !row.advancePaidAt || row.status !== PAYROLL_FINANCE_APPROVED) return row.status;
  return isAdvanceMode ? 'Paid' : 'Advance Paid';
};

// Advance salary: what the advance gives, and what this view still pays the employee (regular payroll: the balance; others: full net)
const advanceGivenOf = (row) => (row.isAdvancePayroll ? Math.round(Number(row.advanceSplit?.advanceAmount) || 0) : 0);
const leftToPayOf = (row) => {
  if (row.salaryHold?.isHeld) return 0;
  return row.isAdvancePayroll
    ? Math.round(Number(row.advanceSplit?.heldAmount) || 0)
    : Math.round(Number(row.netPayable ?? row.netSalary) || 0);
};
const partLines = (lines) => (
  <>{lines.map((l) => <div key={l.label}>{l.label}: {fmt(l.amount)}</div>)}</>
);

const payrollEmployeeStatusChip = (status, salaryHold = null) => {
  if (salaryHold?.isHeld) {
    return (
      <Chip
        size="small"
        color="warning"
        label="On Hold"
        title={`Salary on hold${salaryHold.decidedBy ? ` — ${salaryHold.decidedBy}` : ''}${salaryHold.reason ? `: ${salaryHold.reason}` : ''}`}
      />
    );
  }
  const label = status || '—';
  const isPaid = ['paid', 'advance paid'].includes(String(status || '').trim().toLowerCase());
  const financeApproved = status === PAYROLL_FINANCE_APPROVED;
  return (
    <Chip
      size="small"
      label={label}
      color={isPaid ? 'success' : financeApproved ? 'primary' : 'default'}
      variant={isPaid || financeApproved ? 'filled' : 'outlined'}
    />
  );
};

export default function FinancePayroll() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab') === 'manual' ? 1 : 0;
  const [mainTab, setMainTab] = useState(initialTab);
  const [queue, setQueue] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [comparisonOpen, setComparisonOpen] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [companyFilter, setCompanyFilter] = useState('');
  const [projectFilter, setProjectFilter] = useState('');
  // Advance salary payrolls (made early for selected employees) are paid in their own payment, apart from the month's
  // regular payroll: the kind picked scopes the employee list, payments and bank letters below
  // 'regular' | 'adv:<batchId>' — each advance salary batch (ADV-YYYY-MM-NN) is paid on its own; 'adv:none' = advances
  // made before batches existed; 'left:<batchId>' = employees left out of the month's run (LEFT-…, full salary)
  const [paymentKind, setPaymentKind] = useState('regular');
  const isAdvanceMode = paymentKind.startsWith('adv:');
  const isLeftMode = paymentKind.startsWith('left:');
  const advanceBatchKey = paymentKind.split(':')[1] || '';
  const advanceBatchId = advanceBatchKey && advanceBatchKey !== 'none' ? advanceBatchKey : null;
  const [snackbar, setSnackbar] = useState({ open: false, message: '', severity: 'success' });
  const { selectedCompanyId, companies: financeCompanies } = useFinanceCompany();
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);
  const [processingPayment, setProcessingPayment] = useState(false);
  const [markingPaidId, setMarkingPaidId] = useState('');
  const [holdPayment, setHoldPayment] = useState(null);
  const [activeDraftId, setActiveDraftId] = useState(null);
  const [financeAuthorityCandidates, setFinanceAuthorityCandidates] = useState([]);
  const [bankAccounts, setBankAccounts] = useState([]);
  const [costCenters, setCostCenters] = useState([]);
  const emptyNewCostCenter = { open: false, name: '', description: '', saving: false, error: '' };
  const [newCostCenter, setNewCostCenter] = useState(emptyNewCostCenter);
  const [paymentFinAuth, setPaymentFinAuth] = useState({
    financeControllerUser: null
  });
  const [paymentData, setPaymentData] = useState({
    amount: 0,
    grossAmount: 0,
    paymentMethod: 'bank_transfer',
    reference: '',
    narration: '',
    paymentDate: new Date().toISOString().split('T')[0],
    bankAccountId: '',
    costCenterId: ''
  });

  const loadQueue = useCallback(async () => {
    try {
      setLoading(true);
      setError('');
      const res = await api.get('/finance/payroll-queue');
      setQueue(res.data?.data || []);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load finance payroll queue');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadDetail = useCallback(async (month, year) => {
    try {
      setDetailLoading(true);
      const res = await api.get(`/finance/payroll-queue/${month}/${year}`);
      setDetail(res.data?.data || null);
      setSelected({ month, year, periodLabel: res.data?.data?.periodLabel });
    } catch (err) {
      setSnackbar({
        open: true,
        severity: 'error',
        message: err.response?.data?.message || 'Failed to load payroll period detail'
      });
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  useEffect(() => {
    const month = Number(searchParams.get('month'));
    const year = Number(searchParams.get('year'));
    if (month && year) {
      loadDetail(month, year);
    }
  }, [searchParams, loadDetail]);

  useEffect(() => {
    setCompanyFilter('');
    setProjectFilter('');
    setPaymentKind('regular');
  }, [selected?.month, selected?.year]);

  // The month's advance salary batches, each paid on its own
  const advanceBatchOptions = useMemo(() => {
    const map = new Map();
    const add = (id, number, advance) => {
      const key = id ? String(id) : 'none';
      if (!map.has(key)) map.set(key, { key, kind: advance ? 'adv' : 'left', label: number || (id ? 'Batch' : 'Earlier advances') });
    };
    (detail?.payrolls || []).filter((row) => row.isAdvancePayroll || row.advanceBatch)
      .forEach((row) => add(row.advanceBatch, row.advanceBatchNumber, row.isAdvancePayroll));
    (detail?.companyPayments || []).filter((row) => row.isAdvance || row.advanceBatch)
      .forEach((row) => add(row.advanceBatch, row.advanceBatchNumber, row.isAdvance));
    return [...map.values()].sort((a, b) => (a.key === 'none' ? -1 : b.key === 'none' ? 1 : a.label.localeCompare(b.label)));
  }, [detail]);
  const periodHasAdvance = advanceBatchOptions.length > 0;
  const advanceBatchLabel = advanceBatchOptions.find((o) => o.key === advanceBatchKey)?.label || '';
  // Regular view also lists advance salaries whose held balance (fuel + 5%) it pays, or paid
  const isKindRow = useCallback((row) => (advanceBatchKey
    ? Boolean(row.isAdvancePayroll) === isAdvanceMode && (row.advanceBatch || 'none') === advanceBatchKey
    : (row.isAdvancePayroll ? row.advanceBalancePending || Boolean(row.balancePaidAt) : !row.advanceBatch)), [isAdvanceMode, advanceBatchKey]);
  // A payment (or bank letter's payment) of the kind shown: regular, or this advance batch only
  const isKindPayment = useCallback((app) => Boolean(app?.isAdvance) === isAdvanceMode
    && (app?.advanceBatch ? String(app.advanceBatch) : 'none') === (advanceBatchKey || 'none'), [isAdvanceMode, advanceBatchKey]);

  const payFromCompanyId = useMemo(() => {
    if (!companyFilter) return selectedCompanyId;
    const match = financeCompanies.find((row) => row.name === companyFilter);
    return match?._id || selectedCompanyId;
  }, [companyFilter, financeCompanies, selectedCompanyId]);

  const [payingCompanyId, setPayingCompanyId] = useState('');

  const effectivePayingCompanyId = useMemo(() => {
    return payingCompanyId || payFromCompanyId;
  }, [payingCompanyId, payFromCompanyId]);

  useEffect(() => {
    if (!paymentDialogOpen) return;
    let cancelled = false;
    fetchFinanceAuthorityCandidates()
      .then((list) => {
        if (!cancelled) {
          setFinanceAuthorityCandidates(list);
          // Pre-select Faisal Farooq by default if available in candidates list
          const faisalMatch = list.find((user) => {
            const fullName = `${user.firstName || ''} ${user.lastName || ''}`.trim().toLowerCase();
            return fullName.includes('faisal') && fullName.includes('farooq');
          });
          if (faisalMatch) {
            setPaymentFinAuth((prev) => ({
              ...prev,
              financeControllerUser: faisalMatch
            }));
          }
        }
      })
      .catch(() => {
        if (!cancelled) setFinanceAuthorityCandidates([]);
      });
    fetchPayFromAccounts(api, { companyId: effectivePayingCompanyId })
      .then((list) => {
        if (!cancelled) setBankAccounts(list);
      })
      .catch(() => {
        if (!cancelled) setBankAccounts([]);
      });
    return () => { cancelled = true; };
  }, [paymentDialogOpen, effectivePayingCompanyId]);

  // Cost centers belong to the company whose payroll this BPV is (the voucher's company), not the paying company
  useEffect(() => {
    if (!paymentDialogOpen || !payFromCompanyId) return;
    let cancelled = false;
    api.get('/finance/cost-centers', { params: { companyId: payFromCompanyId } })
      .then((res) => {
        if (!cancelled) setCostCenters((res.data?.data || []).filter((cc) => cc.isActive !== false));
      })
      .catch(() => {
        if (!cancelled) setCostCenters([]);
      });
    return () => { cancelled = true; };
  }, [paymentDialogOpen, payFromCompanyId]);

  // Project-wise payment: the project picked under the company ('' = the company's remaining employees)
  const scopeProjectId = companyFilter ? projectFilter : '';
  const scopeProjectName = useMemo(() => {
    if (!scopeProjectId) return '';
    const row = (detail?.payrolls || []).find((r) => r.employee?.projectId === scopeProjectId);
    return row?.employee?.project || '';
  }, [detail, scopeProjectId]);
  const scopeLabel = scopeProjectName ? `${companyFilter} — ${scopeProjectName}` : companyFilter;

  const selectedCompanyPaymentMeta = useMemo(() => {
    if (!companyFilter || !detail?.companyPayments?.length) return null;
    return detail.companyPayments.find(
      (row) => row.companyName === companyFilter && String(row.projectId || '') === String(scopeProjectId || '')
        && isKindPayment(row)
    ) || null;
  }, [detail, companyFilter, scopeProjectId, isKindPayment]);

  // Pending payrolls of this company / project that are not already in another open payment
  const ownOpenPaymentIds = useMemo(() => new Set([
    selectedCompanyPaymentMeta?.draftPayment?._id,
    selectedCompanyPaymentMeta?.pendingPayment?._id
  ].filter(Boolean).map(String)), [selectedCompanyPaymentMeta]);
  const scopePayrolls = useMemo(() => {
    if (!companyFilter) return [];
    return (detail?.payrolls || []).filter((row) => (row.advanceBalancePending
      || (row.status !== 'Paid' && row.status !== PAYROLL_FINANCE_APPROVED))
      && !row.salaryHold?.isHeld
      && isKindRow(row)
      && row.employee?.company === companyFilter
      && (!scopeProjectId || row.employee?.projectId === scopeProjectId));
  }, [detail, companyFilter, scopeProjectId, isKindRow]);
  const companyPendingPayrolls = useMemo(
    () => scopePayrolls.filter((row) => !row.openPayment || ownOpenPaymentIds.has(String(row.openPayment._id))),
    [scopePayrolls, ownOpenPaymentIds]
  );
  // Employees of this scope sitting in another open payment (e.g. their project's own BPV)
  const elsewhereCount = scopePayrolls.length - companyPendingPayrolls.length;
  // Regular payment: advances not marked Paid yet would be left out of it, with their balance (fuel + 5%)
  const unpaidAdvanceWarning = useMemo(() => {
    if (isAdvanceMode || isLeftMode) return '';
    const rows = (detail?.unpaidAdvances || []).filter((row) => (!companyFilter || row.company === companyFilter)
      && (!scopeProjectId || row.projectId === scopeProjectId));
    if (!rows.length) return '';
    const batches = [...new Set(rows.map((row) => row.advanceBatchNumber).filter(Boolean))].sort().join(', ');
    const left = rows.reduce((sum, row) => sum + row.heldAmount, 0);
    return `${rows.length} employee(s)${companyFilter ? ` of ${scopeLabel}` : ''} got an advance${batches ? ` (${batches})` : ''} that is not marked Paid yet. `
      + `Rs ${left.toLocaleString('en-PK')} left to pay them will NOT be in this payment. Mark the advance as Paid first, then make this payment.`;
  }, [detail, isAdvanceMode, isLeftMode, companyFilter, scopeProjectId, scopeLabel]);
  const elsewhereLabels = useMemo(() => [...new Set(scopePayrolls
    .filter((row) => row.openPayment && !ownOpenPaymentIds.has(String(row.openPayment._id)))
    .map((row) => (row.openPayment.projectName ? `${row.openPayment.projectName} BPV` : 'company BPV')))], [scopePayrolls, ownOpenPaymentIds]);

  const approvedCompanyPayment = selectedCompanyPaymentMeta?.latestApproval || null;
  // The scope's current payment (draft, pending signatures, or signed and not yet paid) — salaries can be held on it
  const holdablePayment = selectedCompanyPaymentMeta?.pendingPayment
    || selectedCompanyPaymentMeta?.draftPayment
    || (approvedCompanyPayment && !approvedCompanyPayment.paidAt ? approvedCompanyPayment : null);
  const paymentWithHolds = [
    selectedCompanyPaymentMeta?.pendingPayment,
    selectedCompanyPaymentMeta?.draftPayment,
    approvedCompanyPayment
  ].find((app) => app && ((app.heldPayrollIds || []).length || (app.heldAdvanceBalancePayrollIds || []).length)) || null;

  // This company's payments that were made per project (e.g. Royal Crete Services → "Royal Creat Services")
  const companyProjectPayments = useMemo(() => {
    if (!companyFilter) return [];
    return (detail?.companyPayments || []).filter((row) => row.companyName === companyFilter && row.projectId
      && isKindPayment(row));
  }, [detail, companyFilter, isKindPayment]);
  const companyHasCompanyLevelPayment = useMemo(
    () => Boolean(companyFilter) && (detail?.companyPayments || []).some((row) => row.companyName === companyFilter && !row.projectId
      && isKindPayment(row)),
    [detail, companyFilter, isKindPayment]
  );
  // A company paid through exactly one project payment: open that project, so its bank letter / Excel work
  useEffect(() => {
    if (!companyFilter || projectFilter || companyHasCompanyLevelPayment) return;
    if (companyProjectPayments.length === 1) setProjectFilter(companyProjectPayments[0].projectId);
  }, [companyFilter, projectFilter, companyHasCompanyLevelPayment, companyProjectPayments]);
  const needsProjectForBankLetter = Boolean(companyFilter) && !scopeProjectId
    && !companyHasCompanyLevelPayment && companyProjectPayments.length > 1;
  const companyDraftPayment = selectedCompanyPaymentMeta?.draftPayment || null;

  const canGenerateBankLetter = Boolean(companyFilter && approvedCompanyPayment);

  const companyBankLetters = useMemo(() => {
    const letters = (detail?.bankLetters || []).filter((row) => isKindPayment(row.paymentApplicationId));
    if (!companyFilter) return letters;
    return letters.filter((row) => row.companyName === companyFilter
      && (!scopeProjectId || String(row.projectId || '') === String(scopeProjectId)));
  }, [detail, companyFilter, scopeProjectId, isKindPayment]);

  const companyHasPendingPayment = Boolean(selectedCompanyPaymentMeta?.pendingPayment);
  const companyHasDraftPayment = Boolean(companyDraftPayment);

  const bpvPreview = useMemo(() => {
    if (!companyFilter || !companyPendingPayrolls.length) return null;
    const salaryRows = companyPendingPayrolls.filter((row) => !row.advanceBalancePending);
    const balanceRows = companyPendingPayrolls.filter((row) => row.advanceBalancePending);
    const preview = salaryRows.length
      ? buildPayrollBpvPreviewLines(salaryRows, {
        periodLabel: detail?.periodLabel || selected?.periodLabel || '',
        companyName: scopeLabel
      })
      : { lines: [], totals: null, periodLabel: detail?.periodLabel || selected?.periodLabel || '', companyName: scopeLabel };
    let lines = [...preview.lines];
    // Advance salary: the bank pays the 95%; fuel + 5% goes to Salaries Payable until the monthly payroll
    const advanceHeld = isAdvanceMode
      ? salaryRows.reduce((sum, row) => sum + Math.round(Number(row.advanceSplit?.heldAmount) || 0), 0)
      : 0;
    if (advanceHeld > 0) {
      lines = lines.map((line) => (line.label === 'Bank Payment (Net Salary)' ? { ...line, amount: line.amount - advanceHeld } : line));
      lines.push({ side: 'Credit', label: 'Salaries Payable — advance balance held (fuel + 5%)', amount: advanceHeld });
    }
    const balanceAmount = balanceRows.reduce((sum, row) => sum + payAmountOfRow(row, false), 0);
    if (balanceAmount > 0) {
      // Fuel updated after the advance: the difference goes to salary expense (and income tax), as in the voucher
      const booking = balanceRows.reduce((acc, row) => ({
        booked: acc.booked + (row.advanceBalanceBooking?.booked ?? payAmountOfRow(row, false)),
        tax: acc.tax + (row.advanceBalanceBooking?.tax || 0),
        earnings: acc.earnings + (row.advanceBalanceBooking?.earnings || 0)
      }), { booked: 0, tax: 0, earnings: 0 });
      lines.push({ side: 'Debit', label: `Salaries Payable — advance salary balance (${balanceRows.length})`, amount: booking.booked });
      if (booking.earnings) {
        lines.push({ side: booking.earnings > 0 ? 'Debit' : 'Credit', label: 'Salaries Expense — fuel or allowance updated after advance', amount: Math.abs(booking.earnings) });
      }
      if (booking.tax) {
        lines.push({ side: booking.tax > 0 ? 'Credit' : 'Debit', label: 'Income Tax (WHT) — fuel or allowance updated after advance', amount: Math.abs(booking.tax) });
      }
      lines.push({ side: 'Credit', label: 'Bank Payment — advance salary balance (fuel + 5%)', amount: balanceAmount });
    }
    const totalDebit = lines.filter((l) => l.side === 'Debit').reduce((sum, l) => sum + l.amount, 0);
    const totalCredit = lines.filter((l) => l.side === 'Credit').reduce((sum, l) => sum + l.amount, 0);
    const advanceBalances = balanceRows.map((row) => ({
      id: row._id,
      name: `${row.employee?.name || '—'} (${row.employee?.employeeId || '—'})`,
      given: advanceGivenOf(row),
      amount: payAmountOfRow(row, false)
    }));
    return { ...preview, lines, advanceBalances, advanceHeld, totalDebit, totalCredit, balanced: Math.abs(totalDebit - totalCredit) <= 1 };
  }, [companyFilter, scopeLabel, companyPendingPayrolls, detail?.periodLabel, selected?.periodLabel, isAdvanceMode]);

  const applyDraftToPaymentForm = (draft) => {
    const meta = draft?.paymentMeta || {};
    const paymentDate = meta.paymentDate
      ? new Date(meta.paymentDate).toISOString().split('T')[0]
      : new Date().toISOString().split('T')[0];
    setPaymentFinAuth({ financeControllerUser: null });
    setPaymentData({
      amount: Math.round(Number(draft?.amount) || 0),
      grossAmount: Math.round(Number(meta.grossSalary) || 0),
      paymentMethod: meta.paymentMethod || 'bank_transfer',
      reference: meta.reference || '',
      narration: meta.narration || '',
      paymentDate,
      bankAccountId: meta.bankAccountId ? String(meta.bankAccountId) : '',
      costCenterId: meta.costCenter ? String(meta.costCenter?._id || meta.costCenter) : ''
    });
    setPayingCompanyId(draft?.payingCompanyId ? String(draft.payingCompanyId?._id || draft.payingCompanyId) : '');
    setActiveDraftId(draft?._id || null);
  };

  const openPaymentDialog = (draft = companyDraftPayment) => {
    if (!detail?.summary || !companyFilter) return;
    if (draft) {
      applyDraftToPaymentForm(draft);
      setPaymentDialogOpen(true);
      return;
    }
    const pendingAmount = companyPendingPayrolls.reduce(
      (sum, row) => sum + payAmountOfRow(row, isAdvanceMode),
      0
    );
    const pendingGross = companyPendingPayrolls.filter((row) => !row.advanceBalancePending).reduce(
      (sum, row) => sum + Math.round(Number(row.grossSalary) || 0),
      0
    );
    setPaymentFinAuth({ financeControllerUser: null });
    setPaymentData({
      amount: pendingAmount,
      grossAmount: pendingGross,
      paymentMethod: 'bank_transfer',
      reference: selected?.periodLabel ? `${isAdvanceMode || isLeftMode ? `${advanceBatchLabel && advanceBatchKey !== 'none' ? advanceBatchLabel : 'ADV'}-` : ''}PAYROLL-${selected.month}-${selected.year}-${scopeLabel.replace(/[\s—]+/g, '-').replace(/-+/g, '-').toUpperCase()}` : '',
      narration: '',
      paymentDate: new Date().toISOString().split('T')[0],
      bankAccountId: '',
      costCenterId: ''
    });
    setPayingCompanyId('');
    setActiveDraftId(null);
    setPaymentDialogOpen(true);
  };

  /**
   * Store → Cost Center is the master list: create it there for this payroll's company (and project, when the BPV is
   * project-wise). Store makes the company's Finance copy with the same code, which is what the BPV uses.
   */
  const handleCreateCostCenter = async () => {
    const name = newCostCenter.name.trim();
    if (!name || !payFromCompanyId) return;
    try {
      setNewCostCenter((prev) => ({ ...prev, saving: true, error: '' }));
      const codeRes = await api.get('/procurement/cost-centers/next-code');
      const code = codeRes.data?.data?.code || codeRes.data?.code;
      if (!code) throw new Error('Could not generate a cost center code');
      await api.post('/procurement/cost-centers', {
        code,
        name,
        description: newCostCenter.description.trim(),
        company: String(payFromCompanyId),
        companies: [String(payFromCompanyId)],
        project: scopeProjectId ? String(scopeProjectId) : ''
      });
      const listRes = await api.get('/finance/cost-centers', { params: { companyId: payFromCompanyId } });
      const list = (listRes.data?.data || []).filter((cc) => cc.isActive !== false);
      setCostCenters(list);
      const created = list.find((cc) => String(cc.code || '').toUpperCase() === String(code).toUpperCase())
        || list.find((cc) => String(cc.name || '').trim().toLowerCase() === name.toLowerCase());
      if (created) setPaymentData((prev) => ({ ...prev, costCenterId: String(created._id) }));
      setNewCostCenter(emptyNewCostCenter);
      setSnackbar({ open: true, severity: 'success', message: `Cost center "${name}" (${code}) created and selected` });
    } catch (err) {
      setNewCostCenter((prev) => ({
        ...prev,
        saving: false,
        error: err.response?.data?.message || err.response?.data?.errors?.[0]?.msg || err.message || 'Failed to create cost center'
      }));
    }
  };

  const buildPaymentPayload = () => ({
    companyName: companyFilter,
    projectId: scopeProjectId || null,
    paymentMethod: paymentData.paymentMethod,
    reference: paymentData.reference,
    narration: paymentData.narration,
    paymentDate: paymentData.paymentDate,
    bankAccountId: paymentData.bankAccountId || null,
    costCenterId: paymentData.costCenterId || null,
    payingCompanyId: payingCompanyId || null,
    advance: isAdvanceMode,
    advanceBatchId,
    draftId: activeDraftId || null
  });

  const handleSaveDraft = async () => {
    if (!selected || !companyFilter) return;
    if (!paymentData.costCenterId) {
      setSnackbar({ open: true, severity: 'warning', message: 'Select a cost center for the BPV.' });
      return;
    }

    try {
      setProcessingPayment(true);
      const res = await api.post(
        `/finance/payroll-queue/${selected.month}/${selected.year}/save-draft`,
        buildPaymentPayload()
      );
      const draftId = res.data?.data?.application?._id;
      if (draftId) setActiveDraftId(draftId);
      setSnackbar({
        open: true,
        severity: 'success',
        message: res.data?.message || 'Payroll payment draft saved'
      });
      await Promise.all([loadQueue(), loadDetail(selected.month, selected.year)]);
    } catch (err) {
      setSnackbar({
        open: true,
        severity: 'error',
        message: err.response?.data?.message || 'Failed to save payroll payment draft'
      });
    } finally {
      setProcessingPayment(false);
    }
  };

  const handleMakePayment = async () => {
    if (!selected || !companyFilter) return;

    if (!activeDraftId) {
      setSnackbar({ open: true, severity: 'warning', message: 'Save a draft first, then submit for GM Finance approval.' });
      return;
    }

    if (!paymentData.costCenterId) {
      setSnackbar({ open: true, severity: 'warning', message: 'Select a cost center for the BPV.' });
      return;
    }

    if (!paymentFinAuth.financeControllerUser) {
      setSnackbar({ open: true, severity: 'warning', message: 'Select GM Finance before submitting.' });
      return;
    }

    const financeControllerUser =
      paymentFinAuth.financeControllerUser?._id || paymentFinAuth.financeControllerUser;

    try {
      setProcessingPayment(true);
      await api.post(
        `/finance/payroll-queue/${selected.month}/${selected.year}/save-draft`,
        buildPaymentPayload()
      );
      const res = await api.post(`/finance/payroll-period-payments/${activeDraftId}/submit`, {
        ...buildPaymentPayload(),
        financeControllerUser
      });
      setPaymentDialogOpen(false);
      setActiveDraftId(null);
      setSnackbar({
        open: true,
        severity: 'success',
        message: res.data?.message || 'Payroll payment submitted for GM Finance approval'
      });
      await Promise.all([loadQueue(), loadDetail(selected.month, selected.year)]);
    } catch (err) {
      setSnackbar({
        open: true,
        severity: 'error',
        message: err.response?.data?.message || 'Failed to submit payroll payment'
      });
    } finally {
      setProcessingPayment(false);
    }
  };

  const handleDeleteDraft = async () => {
    const draftId = activeDraftId || companyDraftPayment?._id;
    if (!draftId) return;
    if (!window.confirm('Delete this draft payroll payment and its BPV draft? This cannot be undone.')) return;

    try {
      setProcessingPayment(true);
      await api.delete(`/finance/payroll-period-payments/${draftId}`);
      setPaymentDialogOpen(false);
      setActiveDraftId(null);
      setSnackbar({
        open: true,
        severity: 'success',
        message: 'Draft payroll payment deleted'
      });
      if (selected) {
        await Promise.all([loadQueue(), loadDetail(selected.month, selected.year)]);
      }
    } catch (err) {
      setSnackbar({
        open: true,
        severity: 'error',
        message: err.response?.data?.message || 'Failed to delete draft payroll payment'
      });
    } finally {
      setProcessingPayment(false);
    }
  };

  const companyOptions = useMemo(() => {
    if (!detail?.payrolls?.length) return [];
    return [...new Set(detail.payrolls.filter(isKindRow).map((row) => row.employee?.company).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));
  }, [detail, isKindRow]);

  // Switching Regular / Advance: drop a company that has no payrolls of that kind
  useEffect(() => {
    if (companyFilter && detail && !companyOptions.includes(companyFilter)) {
      setCompanyFilter('');
      setProjectFilter('');
    }
  }, [companyFilter, companyOptions, detail]);

  // Projects of the chosen company (all projects when no company is chosen)
  const projectOptions = useMemo(() => {
    if (!detail?.payrolls?.length) return [];
    const byId = new Map();
    detail.payrolls.forEach((row) => {
      if (companyFilter && row.employee?.company !== companyFilter) return;
      if (row.employee?.projectId) byId.set(row.employee.projectId, row.employee.project || 'Project');
    });
    return [...byId].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [detail, companyFilter]);

  const filteredPayrolls = useMemo(() => {
    if (!detail?.payrolls?.length) return [];
    let rows = detail.payrolls.filter(isKindRow);
    if (companyFilter) rows = rows.filter((row) => row.employee?.company === companyFilter);
    if (projectFilter) rows = rows.filter((row) => row.employee?.projectId === projectFilter);
    return rows;
  }, [detail, companyFilter, projectFilter, isKindRow]);

  const projectName = projectOptions.find((p) => p.id === projectFilter)?.name
    || (detail?.payrolls || []).find((r) => r.employee?.projectId === projectFilter)?.employee?.project || '';

  const filteredSummary = useMemo(() => {
    const totalNetSalary = filteredPayrolls.reduce(
      (sum, row) => sum + Math.round(Number(row.netSalary) || 0),
      0
    );
    const totalGrossSalary = filteredPayrolls.reduce(
      (sum, row) => sum + Math.round(Number(row.grossSalary) || 0),
      0
    );
    return {
      employeeCount: filteredPayrolls.length,
      totalNetSalary,
      totalGrossSalary
    };
  }, [filteredPayrolls]);

  const companySummary = useMemo(
    () => buildPayrollCompanySummary(detail?.payrolls || []),
    [detail]
  );

  const employeeDetailTotals = useMemo(
    () => withShownSalary(aggregatePayrollBreakdownFromRows(filteredPayrolls), filteredPayrolls),
    [filteredPayrolls]
  );
  const detailColumns = EMPLOYEE_DETAIL_COLUMNS.filter((col) => !col.onlyWhenUsed || employeeDetailTotals[col.key]);

  const netPayableColumnLabel = getNetPayableColumnLabel(detail?.periodLabel || selected?.periodLabel);

  const handleMarkPaid = async (payment, label) => {
    if (!window.confirm(`Mark the salaries of ${label} (${fmt(payment.amount)}) as paid? Do this once the money has been sent. Loan installments and salary advances are then recovered.`)) return;
    try {
      setMarkingPaidId(payment._id);
      const res = await api.put(`/finance/payroll-period-payments/${payment._id}/mark-paid`);
      setSnackbar({ open: true, severity: (res.data?.data?.failed || res.data?.data?.loanWarnings?.length) ? 'warning' : 'success', message: res.data?.message || 'Marked as paid' });
      if (selected) await Promise.all([loadQueue(), loadDetail(selected.month, selected.year)]);
    } catch (err) {
      setSnackbar({ open: true, severity: 'error', message: err.response?.data?.message || 'Could not mark as paid' });
    } finally {
      setMarkingPaidId('');
    }
  };

  // Payments list: a click on the company shows that payment's employees, bank letter and vouchers below
  const handleSelectPayment = (line) => {
    setPaymentKind(line.isAdvance ? `adv:${line.advanceBatch || 'none'}` : line.advanceBatch ? `left:${line.advanceBatch}` : 'regular');
    setCompanyFilter(line.companyName);
    setProjectFilter(line.projectId || '');
  };

  const handleSelectPeriod = (row) => {
    setSearchParams({ month: String(row.month), year: String(row.year) });
  };

  const fetchCompanyProfile = async () => {
    const companyRes = await api.get('/finance/company-profile').catch(() => ({ data: { data: {} } }));
    return companyRes.data?.data || {};
  };

  const generateBankLetterBundle = useCallback(async (format) => {
    if (!selected?.month || !selected?.year || !companyFilter) {
      throw new Error('Select a company with an approved payment first.');
    }
    const res = await api.post(
      `/finance/payroll-queue/${selected.month}/${selected.year}/bank-letter/generate`,
      { companyName: companyFilter, projectId: scopeProjectId || null, advance: isAdvanceMode, advanceBatchId, format }
    );
    return res.data?.data || {};
  }, [selected, companyFilter, scopeProjectId, isAdvanceMode, advanceBatchId]);

  const previewBankLetterFromPayment = useCallback(async (paymentApplicationId) => {
    const res = await api.get(`/finance/payroll-period-payments/${paymentApplicationId}/bank-letter/preview`);
    return res.data?.data || {};
  }, []);

  const handlePrintSummaryReport = async () => {
    if (!detail?.payrolls?.length) return;
    try {
      setProcessing(true);
      const company = await fetchCompanyProfile();
      const result = openPayrollCompanySummaryPrint({
        periodLabel: detail.periodLabel,
        company,
        summary: companySummary
      });
      if (result?.ok === false) {
        setSnackbar({ open: true, severity: 'warning', message: result.message });
      }
    } catch (err) {
      setSnackbar({
        open: true,
        severity: 'error',
        message: err.response?.data?.message || 'Failed to print summary report'
      });
    } finally {
      setProcessing(false);
    }
  };

  const handleExportSummaryReport = async () => {
    if (!detail?.payrolls?.length) return;
    try {
      setProcessing(true);
      const result = await downloadPayrollCompanySummaryExcel({
        periodLabel: detail.periodLabel,
        summary: companySummary
      });
      if (result?.ok === false) {
        setSnackbar({ open: true, severity: 'warning', message: result.message });
      }
    } catch (err) {
      setSnackbar({
        open: true,
        severity: 'error',
        message: err.response?.data?.message || 'Failed to export summary report'
      });
    } finally {
      setProcessing(false);
    }
  };

  const handlePrintBankLetter = async () => {
    if (!selected || !canGenerateBankLetter) return;
    try {
      setProcessing(true);
      const { letter, company } = await generateBankLetterBundle('print');
      const result = openPayrollBankLetterPrint({ letter, company });
      if (result?.ok === false) {
        setSnackbar({ open: true, severity: 'warning', message: result.message });
      } else {
        await loadDetail(selected.month, selected.year);
      }
    } catch (err) {
      setSnackbar({
        open: true,
        severity: 'error',
        message: err.response?.data?.message || 'Failed to generate bank letter'
      });
    } finally {
      setProcessing(false);
    }
  };

  const handleExportBankLetter = async () => {
    if (!selected || !canGenerateBankLetter) return;
    try {
      setProcessing(true);
      const { letter, company } = await generateBankLetterBundle('excel');
      const result = await downloadPayrollBankLetterExcel({ letter, company });
      if (result?.ok === false) {
        setSnackbar({ open: true, severity: 'warning', message: result.message });
      } else {
        await loadDetail(selected.month, selected.year);
      }
    } catch (err) {
      setSnackbar({
        open: true,
        severity: 'error',
        message: err.response?.data?.message || 'Failed to export bank letter'
      });
    } finally {
      setProcessing(false);
    }
  };

  const handleReprintBankLetter = async (paymentApplicationId) => {
    if (!paymentApplicationId) return;
    try {
      setProcessing(true);
      const { letter, company } = await previewBankLetterFromPayment(paymentApplicationId);
      const result = openPayrollBankLetterPrint({ letter, company });
      if (result?.ok === false) {
        setSnackbar({ open: true, severity: 'warning', message: result.message });
      }
    } catch (err) {
      setSnackbar({
        open: true,
        severity: 'error',
        message: err.response?.data?.message || 'Failed to reprint bank letter'
      });
    } finally {
      setProcessing(false);
    }
  };

  const handleMainTabChange = (_e, value) => {
    setMainTab(value);
    const next = new URLSearchParams(searchParams);
    if (value === 1) next.set('tab', 'manual');
    else next.delete('tab');
    setSearchParams(next, { replace: true });
  };

  const pg = useClientPagination(filteredPayrolls);
  // Totals of just the rows on the current page (shown above the full total when there is more than one page)
  const pageDetailTotals = useMemo(() => withShownSalary(aggregatePayrollBreakdownFromRows(pg.rows), pg.rows), [pg.rows]);
  const showPageTotals = pg.total > pg.rowsPerPage;
  return (
    <Box sx={{ p: 3 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
        <Box>
          <Typography variant="h4">Payroll — Finance</Typography>
          <Typography variant="body2" color="text.secondary">
            Monthly payroll and CEO-approved Manual Salary payment processing.
          </Typography>
        </Box>
        {mainTab === 0 ? (
          <Button startIcon={<RefreshIcon />} onClick={loadQueue} disabled={loading}>
            Refresh
          </Button>
        ) : null}
      </Stack>

      <Tabs value={mainTab} onChange={handleMainTabChange} sx={{ mb: 2 }}>
        <Tab label="Monthly Payroll" />
        <Tab label="Manual Salary" />
      </Tabs>

      {mainTab === 1 ? (
        <ManualSalaryFinanceTab
          onSnackbar={(payload) => setSnackbar(payload)}
        />
      ) : (
      <>
      {error ? <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert> : null}

      <Paper sx={{ mb: 3 }}>
        {loading ? (
          <Box sx={{ p: 4, textAlign: 'center' }}><CircularProgress /></Box>
        ) : (
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Period</TableCell>
                  <TableCell align="right">Employees</TableCell>
                  <TableCell align="right">Total Net Salary</TableCell>
                  <TableCell>Comparison</TableCell>
                  <TableCell>Finance Status</TableCell>
                  <TableCell align="right">Pending</TableCell>
                  <TableCell align="right">Paid</TableCell>
                  <TableCell align="right">Actions</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {queue.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} align="center">No GM HR-approved payroll periods in finance queue.</TableCell>
                  </TableRow>
                ) : queue.map((row) => (
                  <TableRow
                    key={`${row.month}-${row.year}`}
                    hover
                    selected={selected?.month === row.month && selected?.year === row.year}
                  >
                    <TableCell>{row.periodLabel}</TableCell>
                    <TableCell align="right">{row.employeeCount}</TableCell>
                    <TableCell align="right">{fmt(row.totalNetSalary)}</TableCell>
                    <TableCell><Chip size="small" label={row.comparisonStatus || '—'} /></TableCell>
                    <TableCell>
                      {statusChip(row.financeStatus)}
                      {row.heldCount ? (
                        <Chip size="small" color="warning" label={`${row.heldCount} on hold`} sx={{ ml: 0.5 }} />
                      ) : null}
                      {row.advanceCount ? (
                        <Chip size="small" color="success" label={`${row.advanceCount} advance`} sx={{ ml: 0.5 }} />
                      ) : null}
                    </TableCell>
                    <TableCell align="right">{row.pendingCount}</TableCell>
                    <TableCell align="right">{row.paidCount}</TableCell>
                    <TableCell align="right">
                      <Button size="small" onClick={() => handleSelectPeriod(row)}>Open</Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Paper>

      {selected ? (
        <Paper sx={{ p: 2 }}>
          {detailLoading ? (
            <Box sx={{ py: 4, textAlign: 'center' }}><CircularProgress /></Box>
          ) : detail ? (
            <>
              <PayrollPaymentsList
                companyPayments={detail.companyPayments}
                markingPaidId={markingPaidId}
                onMarkPaid={handleMarkPaid}
                onSelect={handleSelectPayment}
              />

              <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" spacing={2} sx={{ mb: 2 }}>
                <Box>
                  <Typography variant="h6">{detail.periodLabel}</Typography>
                  <Typography variant="body2" color="text.secondary">
                    {filteredSummary.employeeCount} employees
                    {companyFilter || projectFilter ? ` in ${[companyFilter, projectName].filter(Boolean).join(' / ')}` : ''}
                    {' · '}Net {fmt(filteredSummary.totalNetSalary)}
                    {' · '}Gross {fmt(filteredSummary.totalGrossSalary)}
                    {companyFilter || projectFilter ? ` (filtered from ${detail.summary.employeeCount})` : ''}
                  </Typography>
                </Box>
                <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                  <Button
                    variant="outlined"
                    startIcon={<AssessmentIcon />}
                    onClick={() => setSummaryOpen(true)}
                    disabled={!detail?.payrolls?.length}
                  >
                    Summary Report
                  </Button>
                  <Button
                    variant="outlined"
                    startIcon={<VisibilityIcon />}
                    onClick={() => setComparisonOpen(true)}
                    disabled={!detail?.comparisonReport}
                  >
                    Comparison Report
                  </Button>
                  <Button
                    variant="outlined"
                    startIcon={<DownloadIcon />}
                    onClick={handleExportBankLetter}
                    disabled={processing || !canGenerateBankLetter}
                  >
                    Export Excel
                  </Button>
                  <Button
                    variant="outlined"
                    startIcon={<PrintIcon />}
                    onClick={handlePrintBankLetter}
                    disabled={processing || !canGenerateBankLetter}
                  >
                    Print Bank Letter
                  </Button>
                  <Button
                    variant="contained"
                    color={companyHasDraftPayment ? 'warning' : 'success'}
                    startIcon={<PaymentsIcon />}
                    onClick={() => openPaymentDialog(companyHasDraftPayment ? companyDraftPayment : null)}
                    disabled={
                      processing
                      || !companyFilter
                      || companyPendingPayrolls.length === 0
                      || companyHasPendingPayment
                    }
                  >
                    {companyHasDraftPayment ? 'Open Draft BPV' : 'Make Payment'}
                  </Button>
                  {holdablePayment ? (
                    <Button
                      variant="outlined"
                      color="warning"
                      onClick={() => setHoldPayment(holdablePayment)}
                      disabled={processing}
                    >
                      Hold Salaries
                    </Button>
                  ) : null}
                </Stack>
              </Stack>

              {!companyFilter ? (
                <Alert severity="info" sx={{ mb: 2 }}>
                  Select a company to prepare a draft BPV, submit for GM Finance approval, or generate a bank letter after approval.
                </Alert>
              ) : (
                <Alert severity="info" sx={{ mb: 2 }}>
                  {scopeProjectId
                    ? `Project-wise payment: the BPV covers only ${scopeProjectName || 'this project'}'s employees of ${companyFilter}.`
                    : `Company payment: the BPV covers ${companyFilter}'s employees not already in a project payment. Pick a project to pay one project on its own.`}
                  {elsewhereCount > 0 ? ` ${elsewhereCount} employee(s) here are already in ${elsewhereLabels.join(', ')} and are left out.` : ''}
                </Alert>
              )}

              {unpaidAdvanceWarning ? <Alert severity="warning" sx={{ mb: 2 }}>{unpaidAdvanceWarning}</Alert> : null}

              {companyFilter && companyHasDraftPayment ? (
                <Alert severity={companyDraftPayment.returnedAt ? 'error' : 'warning'} sx={{ mb: 2 }}>
                  {companyDraftPayment.returnedAt ? (
                    <>
                      <strong>Returned by GM Finance</strong> on {fmtDateTime(companyDraftPayment.returnedAt)}
                      {companyDraftPayment.journalEntryId?.entryNumber ? ` (${companyDraftPayment.journalEntryId.entryNumber})` : ''}:
                      {' '}&ldquo;{companyDraftPayment.rejectionObservation || 'No observation'}&rdquo;.
                      {' '}Sr Manager Accounts: open the draft, correct it and submit again — or delete it and make a new payment.
                    </>
                  ) : (
                    <>
                      {scopeLabel} has a draft BPV for {fmt(companyDraftPayment.amount)}.
                      {' '}Review it before submitting to GM Finance.
                    </>
                  )}
                  {companyDraftPayment.journalEntryId?._id ? (
                    <>
                      {' '}
                      <Button
                        component={RouterLink}
                        to={`/finance/vouchers/${companyDraftPayment.journalEntryId._id}`}
                        size="small"
                      >
                        View draft BPV
                      </Button>
                      {' '}
                      <PrintDraftBpvButton payment={companyDraftPayment} size="small">Print draft BPV</PrintDraftBpvButton>
                      {' '}
                      <Button size="small" onClick={() => openPaymentDialog(companyDraftPayment)}>
                        Open draft
                      </Button>
                      {' '}
                      <Button size="small" color="error" startIcon={<DeleteIcon />} onClick={handleDeleteDraft}>
                        Delete draft
                      </Button>
                    </>
                  ) : null}
                </Alert>
              ) : null}

              {companyFilter && !canGenerateBankLetter ? (
                <Alert severity="warning" sx={{ mb: 2 }}>
                  {needsProjectForBankLetter
                    ? `${companyFilter} is paid per project — select the project (${companyProjectPayments.map((row) => row.projectName).filter(Boolean).join(', ')}) to print or export its bank letter.`
                    : `Bank letter for ${scopeLabel} will be available after its payment is fully approved on the BPV.`}
                </Alert>
              ) : null}

              {companyFilter && approvedCompanyPayment ? (
                <Alert
                  severity={approvedCompanyPayment.paidAt ? 'success' : 'info'}
                  sx={{ mb: 2, alignItems: 'center' }}
                  action={!approvedCompanyPayment.paidAt ? (
                    <Button
                      variant="contained"
                      color="success"
                      size="small"
                      disabled={Boolean(markingPaidId)}
                      onClick={() => handleMarkPaid(approvedCompanyPayment, scopeLabel)}
                    >
                      {markingPaidId === approvedCompanyPayment._id ? 'Marking…' : 'Mark as Paid'}
                    </Button>
                  ) : null}
                >
                  <strong>{approvedCompanyPayment.paidAt
                    ? `Paid on ${new Date(approvedCompanyPayment.paidAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}`
                    : 'GM Finance Approved — not yet marked as paid'}</strong>
                  {' · '}Approved payment for {scopeLabel}: {fmt(approvedCompanyPayment.amount)}
                  {' · '}Cheque/Ref: {approvedCompanyPayment.paymentMeta?.reference || '—'}
                  {approvedCompanyPayment.journalEntryId?.entryNumber ? (
                    <>
                      {' · '}BPV: {approvedCompanyPayment.journalEntryId.entryNumber}
                      {approvedCompanyPayment.journalEntryId?._id ? (
                        <>
                          {' '}
                          <Button
                            component={RouterLink}
                            to={`/finance/vouchers/${approvedCompanyPayment.journalEntryId._id}`}
                            size="small"
                          >
                            View voucher
                          </Button>
                        </>
                      ) : null}
                    </>
                  ) : null}
                </Alert>
              ) : null}

              {selectedCompanyPaymentMeta?.pendingPayment ? (
                <Alert severity="info" sx={{ mb: 2 }}>
                  {scopeLabel} payment of {fmt(selectedCompanyPaymentMeta.pendingPayment.amount)} is pending GM Finance approval on the BPV.
                  {selectedCompanyPaymentMeta.pendingPayment.journalEntryId?._id ? (
                    <>
                      {' '}Open the{' '}
                      <Button
                        component={RouterLink}
                        to={`/finance/vouchers/${selectedCompanyPaymentMeta.pendingPayment.journalEntryId._id}`}
                        size="small"
                      >
                        payment voucher
                      </Button>
                      {' '}for approval.
                    </>
                  ) : null}
                </Alert>
              ) : null}

              {companyFilter && paymentWithHolds ? (
                <Alert severity="warning" sx={{ mb: 2 }}>
                  {(paymentWithHolds.heldPayrollIds || []).length > 0 && (
                    <>
                      <strong>{paymentWithHolds.heldPayrollIds.length} salary(ies) on hold</strong> in {scopeLabel}
                      {' '}({fmt(paymentWithHolds.heldAmount)}): left out of the bank payment, bank letter and Mark as Paid; owed in Salaries Payable.
                    </>
                  )}
                  {(paymentWithHolds.heldAdvanceBalancePayrollIds || []).length > 0 && (
                    <div>
                      <strong>{paymentWithHolds.heldAdvanceBalancePayrollIds.length} advance salary balance(s) on hold</strong>
                      {' '}(fuel + 5%, {fmt(paymentWithHolds.heldAdvanceBalanceAmount)}): not paid by this payment; still owed in Salaries Payable.
                    </div>
                  )}
                  {(paymentWithHolds.holdHistory || []).slice(-3).map((h, i) => (
                    <div key={i}>
                      {fmtDateTime(h.at)} — {(h.payrollIds || []).length} held by decision of {h.decidedBy || '—'}: {h.reason || '—'}
                      {h.stage === 'fully_approved' ? ' (after GM Finance signed)' : ''}
                    </div>
                  ))}
                  {(paymentWithHolds.replacedVouchers || []).map((v, i) => (
                    <div key={`r${i}`}>
                      Replaced voucher {v.journalEntryId?.entryNumber || '—'} ({fmt(v.amount)}) reversed by {v.reversalEntryId?.entryNumber || '—'}.
                    </div>
                  ))}
                </Alert>
              ) : null}

              {selectedCompanyPaymentMeta?.latestRejection?.rejectionObservation ? (
                <Alert severity="warning" sx={{ mb: 2 }}>
                  Last payment for {scopeLabel} was rejected: {selectedCompanyPaymentMeta.latestRejection.rejectionObservation}
                  {' '}Correct and submit a new payment when ready.
                </Alert>
              ) : null}

              {!companyFilter && (detail.pendingPayments || []).length ? (
                <Alert severity="info" sx={{ mb: 2 }}>
                  {(detail.pendingPayments || []).length} company payment(s) pending GM Finance approval.
                </Alert>
              ) : null}

              {periodHasAdvance ? (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
                  <ToggleButtonGroup
                    size="small"
                    exclusive
                    color={isAdvanceMode ? 'success' : isLeftMode ? 'secondary' : 'primary'}
                    value={paymentKind}
                    onChange={(e, value) => { if (value) { setPaymentKind(value); setProjectFilter(''); } }}
                  >
                    <ToggleButton value="regular">Regular payroll</ToggleButton>
                    {advanceBatchOptions.map((o) => (
                      <ToggleButton key={o.key} value={`${o.kind}:${o.key}`}>{o.kind === 'adv' ? 'Advance' : 'Left employees'} {o.label}</ToggleButton>
                    ))}
                  </ToggleButtonGroup>
                  <Typography variant="body2" color="text.secondary">
                    {isAdvanceMode
                      ? `Advance salary ${advanceBatchLabel}: paid in its own BPV, GM Finance approval and bank letter, apart from other advance batches and the month's regular payroll.`
                      : isLeftMode
                        ? `Left employees ${advanceBatchLabel}: full salary, paid in its own BPV, GM Finance approval and bank letter, apart from the month's regular payroll.`
                        : 'Regular payroll of the month, plus the held balance (fuel + 5%) of every advance batch. Each batch above is paid separately — pick it there.'}
                  </Typography>
                </Stack>
              ) : null}

              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2 }}>
                <FormControl size="small" sx={{ minWidth: { xs: '100%', sm: 220 } }}>
                  <InputLabel>Company</InputLabel>
                  <Select
                    value={companyFilter}
                    label="Company"
                    onChange={(e) => { setCompanyFilter(e.target.value); setProjectFilter(''); }}
                  >
                    <MenuItem value="">All Companies</MenuItem>
                    {companyOptions.map((company) => (
                      <MenuItem key={company} value={company}>
                        {company}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>

                <FormControl size="small" sx={{ minWidth: { xs: '100%', sm: 220 } }}>
                  <InputLabel>Project</InputLabel>
                  <Select
                    value={projectFilter}
                    label="Project"
                    onChange={(e) => setProjectFilter(e.target.value)}
                  >
                    <MenuItem value="">{companyFilter ? 'All projects (whole company)' : 'All Projects'}</MenuItem>
                    {projectOptions.map((project) => (
                      <MenuItem key={project.id} value={project.id}>
                        {project.name}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>

                {companyFilter || projectFilter ? (
                  <Button size="small" onClick={() => { setCompanyFilter(''); setProjectFilter(''); }} sx={{ alignSelf: { sm: 'center' } }}>
                    Clear filters
                  </Button>
                ) : null}
              </Stack>

              {(detail.bankLetters || []).length ? (
                <Paper variant="outlined" sx={{ p: 2, mb: 2 }}>
                  <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
                    <DescriptionIcon fontSize="small" color="action" />
                    <Typography variant="subtitle1">Generated Bank Letters</Typography>
                    {companyFilter ? (
                      <Chip size="small" label={scopeLabel} />
                    ) : (
                      <Chip size="small" label={`${(detail.bankLetters || []).length} total`} />
                    )}
                  </Stack>
                  <TableContainer>
                    <Table size="small">
                      <TableHead>
                        <TableRow>
                          <TableCell>Generated</TableCell>
                          <TableCell>Company</TableCell>
                          <TableCell>BPV</TableCell>
                          <TableCell>Cheque / Ref</TableCell>
                          <TableCell>Company A/C</TableCell>
                          <TableCell align="right">Employees</TableCell>
                          <TableCell align="right">Amount</TableCell>
                          <TableCell>Format</TableCell>
                          <TableCell>By</TableCell>
                          <TableCell align="right">Actions</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {companyBankLetters.length === 0 ? (
                          <TableRow>
                            <TableCell colSpan={10} align="center">
                              No bank letters for the selected company.
                            </TableCell>
                          </TableRow>
                        ) : companyBankLetters.map((row) => (
                          <TableRow key={row._id}>
                            <TableCell>{fmtDateTime(row.generatedAt)}</TableCell>
                            <TableCell>{row.companyName}{row.projectName ? ` — ${row.projectName}` : ''}</TableCell>
                            <TableCell>
                              {row.voucherNumber || row.journalEntryId?.entryNumber || '—'}
                            </TableCell>
                            <TableCell>{row.chequeNumber || '—'}</TableCell>
                            <TableCell>{row.companyAccountNumber || '—'}</TableCell>
                            <TableCell align="right">{row.employeeCount}</TableCell>
                            <TableCell align="right">{fmt(row.totalNetSalary)}</TableCell>
                            <TableCell>
                              <Stack direction="row" spacing={0.5}>
                                <Chip size="small" label={row.format === 'excel' ? 'Excel' : 'Print'} />
                                {row.supersededAt ? (
                                  <Chip size="small" color="error" label="Cancelled — do not send" title={row.supersededReason || ''} />
                                ) : null}
                              </Stack>
                            </TableCell>
                            <TableCell>{userDisplayName(row.generatedBy)}</TableCell>
                            <TableCell align="right">
                              <Stack direction="row" spacing={0.5} justifyContent="flex-end">
                                <Button
                                  size="small"
                                  startIcon={<PrintIcon />}
                                  onClick={() => handleReprintBankLetter(row.paymentApplicationId?._id || row.paymentApplicationId)}
                                  disabled={processing}
                                >
                                  Reprint
                                </Button>
                                {row.journalEntryId?._id ? (
                                  <Button
                                    component={RouterLink}
                                    to={`/finance/vouchers/${row.journalEntryId._id}`}
                                    size="small"
                                  >
                                    Voucher
                                  </Button>
                                ) : null}
                              </Stack>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </TableContainer>
                </Paper>
              ) : null}

              <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 1 }}>
                Employee Salary Detail
                {companyFilter || projectFilter ? ` — ${[companyFilter, projectName].filter(Boolean).join(' / ')}` : ''}
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
                Full salary breakdown per employee. Basic Salary includes house rent and medical, as in HR Payroll.
                Scroll horizontally to view all earnings and deductions.
              </Typography>
              <TableContainer sx={{ maxHeight: 560, overflow: 'auto', border: 1, borderColor: 'divider', borderRadius: 1 }}>
                <Table size="small" stickyHeader sx={{ minWidth: 2200 }}>
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ minWidth: 44 }}>Sr</TableCell>
                      <TableCell sx={{ minWidth: 88 }}>Employee ID</TableCell>
                      <TableCell sx={{ minWidth: 140 }}>Name</TableCell>
                      <TableCell sx={{ minWidth: 160 }}>Company</TableCell>
                      <TableCell sx={{ minWidth: 130 }}>CNIC</TableCell>
                      <TableCell sx={{ minWidth: 72 }}>Branch</TableCell>
                      <TableCell sx={{ minWidth: 130 }}>Account No</TableCell>
                      {detailColumns.map((col) => (
                        <TableCell key={col.key} align="right" sx={{ whiteSpace: 'nowrap', minWidth: 110 }}>
                          {col.label}
                        </TableCell>
                      ))}
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap', minWidth: 120 }}>
                        {netPayableColumnLabel}
                      </TableCell>
                      {periodHasAdvance && (
                        <>
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap', minWidth: 130 }}>Given in Advance</TableCell>
                          <TableCell align="right" sx={{ whiteSpace: 'nowrap', minWidth: 130 }}>{isAdvanceMode ? 'Left to Pay Later' : 'To Pay Now'}</TableCell>
                        </>
                      )}
                      <TableCell sx={{ minWidth: 120 }}>Status</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {filteredPayrolls.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={detailColumns.length + (periodHasAdvance ? 11 : 9)} align="center">
                          No employees match the selected company filter.
                        </TableCell>
                      </TableRow>
                    ) : pg.rows.map((row, index) => (
                      <TableRow key={row._id} hover>
                        <TableCell>{pg.offset + index + 1}</TableCell>
                        <TableCell>{row.employee?.employeeId || '—'}</TableCell>
                        <TableCell>
                          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                            {row.employee?.name || '—'}
                            {row.isCashSalary && (
                              <Chip label="Cash" size="small" color="warning" variant="outlined" sx={{ height: 18, fontSize: '0.65rem' }} />
                            )}
                            {row.isAdvancePayroll && (
                              <Chip
                                label={row.advanceBalancePending
                                  ? `Advance paid ${fmt(row.advanceSplit?.advanceAmount)} · left to pay ${fmt(row.advanceSplit?.heldAmount)}`
                                  : row.balancePaidAt
                                    ? 'Advance · balance paid'
                                    : row.advanceSplit
                                      ? `Advance ${fmt(row.advanceSplit.advanceAmount)} (95%${row.advanceSplit.oneTimeAllowance > 0 ? ' + festival' : ''}${row.advanceSplit.arrears > 0 ? ' + arrears' : ''}) · held ${fmt(row.advanceSplit.heldAmount)}`
                                      : 'Advance'}
                                title={row.advanceSplit
                                  ? (() => {
                                    const sp = row.advanceSplit;
                                    const fest = Number(sp.oneTimeAllowance) || 0;
                                    const arr = Number(sp.arrears) || 0;
                                    const minus = `${fest > 0 ? ` − festival ${fmt(fest)}` : ''}${arr > 0 ? ` − arrears ${fmt(arr)}` : ''}`;
                                    const later = sp.laterAllowances || [];
                                    const plus = `${fest > 0 ? ` + festival ${fmt(fest)}` : ''}${arr > 0 ? ` + arrears ${fmt(arr)}` : ''}`;
                                    return `Net ${fmt(sp.netSalary)} − fuel ${fmt(sp.fuelHeld)}${later.map((a) => ` − ${a.label.toLowerCase()} ${fmt(a.amount)}`).join('')}${minus} = ${fmt(sp.baseAmount)}; advance = 95% of that${plus ? `${plus} in full` : ''} = ${fmt(sp.advanceAmount)}; held (${advanceBalanceLabel(sp)}) = ${fmt(sp.heldAmount)}, paid with the monthly payroll`;
                                  })()
                                  : undefined}
                                size="small"
                                color={row.advanceBalancePending ? 'warning' : 'success'}
                                sx={{ height: 18, fontSize: '0.65rem' }}
                              />
                            )}
                            {getPayrollColumnAmount(row, 'oneTimeAllowance') > 0 && (
                              <Chip
                                label={`Festival ${fmt(getPayrollColumnAmount(row, 'oneTimeAllowance'))}`}
                                title={`Festival allowance${row.oneTimeAllowanceReason ? ` — ${row.oneTimeAllowanceReason}` : ''}: tax free, this month only${row.isAdvancePayroll ? ', paid in full with the advance' : ''}`}
                                size="small"
                                color="secondary"
                                variant="outlined"
                                sx={{ height: 18, fontSize: '0.65rem' }}
                              />
                            )}
                          </Box>
                        </TableCell>
                        <TableCell>{row.employee?.company || '—'}</TableCell>
                        <TableCell>{row.employee?.idCard || '—'}</TableCell>
                        <TableCell>{row.employee?.branchCode || '—'}</TableCell>
                        <TableCell>{row.employee?.accountNumber || '—'}</TableCell>
                        {detailColumns.map((col) => (
                          <TableCell key={col.key} align="right">
                            {fmt(getPayrollColumnAmount(row, col.key))}
                            {/* Regular payroll: allowances the employee's advance already covers */}
                            {!isAdvanceMode && row.isAdvancePayroll && (
                              <GivenInAdvanceBadge payroll={row} itemKey={col.badgeKey || col.key} sx={{ display: 'flex', width: 'fit-content', ml: 'auto', mt: 0.25 }} />
                            )}
                          </TableCell>
                        ))}
                        <TableCell align="right">{fmt(row.netPayable ?? row.netSalary)}</TableCell>
                        {periodHasAdvance && (() => {
                          const parts = advancePartsOf(row);
                          return (
                            <>
                              <TableCell align="right">
                                {parts ? (
                                  <Tooltip title={partLines(parts.given)}><strong>{fmt(advanceGivenOf(row))}</strong></Tooltip>
                                ) : '—'}
                              </TableCell>
                              <TableCell align="right">
                                {parts ? (
                                  <Tooltip title={partLines(parts.left)}><Box component="strong" sx={{ color: 'warning.main' }}>{fmt(leftToPayOf(row))}</Box></Tooltip>
                                ) : fmt(leftToPayOf(row))}
                              </TableCell>
                            </>
                          );
                        })()}
                        <TableCell>{payrollEmployeeStatusChip(shownStatus(row, isAdvanceMode), row.salaryHold)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                  <TableFooter>
                    {showPageTotals && pg.rows.length > 0 ? (
                      <TableRow>
                        <TableCell colSpan={7} align="right" sx={pageTotalRowSx}>
                          <strong>Page Total</strong>
                          {' '}
                          (rows {pg.offset + 1}–{pg.offset + pg.rows.length} of {pg.total})
                        </TableCell>
                        {detailColumns.map((col) => (
                          <TableCell key={col.key} align="right" sx={pageTotalRowSx}>
                            <strong>{fmt(pageDetailTotals[col.key])}</strong>
                          </TableCell>
                        ))}
                        <TableCell align="right" sx={pageTotalRowSx}>
                          <strong>{fmt(pageDetailTotals.netPayable)}</strong>
                        </TableCell>
                        {periodHasAdvance && [advanceGivenOf, leftToPayOf].map((amountOf, i) => (
                          <TableCell key={i} align="right" sx={pageTotalRowSx}>
                            <strong>{fmt(pg.rows.reduce((sum, row) => sum + amountOf(row), 0))}</strong>
                          </TableCell>
                        ))}
                        <TableCell sx={pageTotalRowSx} />
                      </TableRow>
                    ) : null}
                    <TableRow>
                      <TableCell colSpan={7} align="right" sx={grandTotalRowSx}>
                        <strong>
                          {companyFilter || projectFilter ? `Total — ${[companyFilter, projectFilter].filter(Boolean).join(' / ')}` : 'Grand Total'}
                        </strong>
                        {' '}
                        ({filteredSummary.employeeCount} employees)
                      </TableCell>
                      {detailColumns.map((col) => (
                        <TableCell key={col.key} align="right" sx={grandTotalRowSx}>
                          <strong>{fmt(employeeDetailTotals[col.key])}</strong>
                        </TableCell>
                      ))}
                      <TableCell align="right" sx={grandTotalRowSx}>
                        <strong>{fmt(employeeDetailTotals.netPayable)}</strong>
                      </TableCell>
                      {periodHasAdvance && [advanceGivenOf, leftToPayOf].map((amountOf, i) => (
                        <TableCell key={i} align="right" sx={grandTotalRowSx}>
                          <strong>{fmt(filteredPayrolls.reduce((sum, row) => sum + amountOf(row), 0))}</strong>
                        </TableCell>
                      ))}
                      <TableCell sx={grandTotalRowSx} />
                    </TableRow>
                  </TableFooter>
                </Table>{pg.bar}
              </TableContainer>
            </>
          ) : null}
        </Paper>
      ) : null}

      <SalaryHoldDialog
        open={Boolean(holdPayment)}
        payment={holdPayment}
        payrolls={detail?.payrolls || []}
        scopeLabel={scopeLabel}
        onClose={() => setHoldPayment(null)}
        onDone={async (message) => {
          setHoldPayment(null);
          setSnackbar({ open: true, severity: 'success', message });
          if (selected) await Promise.all([loadQueue(), loadDetail(selected.month, selected.year)]);
        }}
      />

      <Dialog
        open={summaryOpen}
        onClose={() => setSummaryOpen(false)}
        maxWidth={false}
        fullWidth
        PaperProps={{ sx: { width: 'min(96vw, 1400px)', maxWidth: '96vw' } }}
      >
        <DialogTitle>
          Company-Wise Summary of Salary — {detail?.periodLabel || selected?.periodLabel}
        </DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Company-wise salary breakdown for the full payroll period, with grand total for all companies.
          </Typography>
          <TableContainer sx={{ maxHeight: 520 }}>
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow>
                  <TableCell>Sr No</TableCell>
                  <TableCell sx={{ minWidth: 160 }}>Company Name</TableCell>
                  <TableCell align="right">No of Employees</TableCell>
                  {PROJECT_SUMMARY_AMOUNT_COLUMNS.map((col) => (
                    <TableCell key={col.key} align="right" sx={{ whiteSpace: 'nowrap' }}>
                      {col.label}
                    </TableCell>
                  ))}
                  <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                    {netPayableColumnLabel}
                  </TableCell>
                  {companySummary.hasHeld ? (
                    <>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>On Hold (not paid)</TableCell>
                      <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>Net to Pay</TableCell>
                    </>
                  ) : null}
                  {companySummary.hasAdvance ? (
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>Advance Salary (paid early)</TableCell>
                  ) : null}
                </TableRow>
              </TableHead>
              <TableBody>
                {companySummary.rows.map((row, index) => (
                  <TableRow
                    key={row.company}
                    selected={companyFilter === row.company}
                    hover
                  >
                    <TableCell>{index + 1}</TableCell>
                    <TableCell>{row.company}</TableCell>
                    <TableCell align="right">{row.employeeCount}</TableCell>
                    {PROJECT_SUMMARY_AMOUNT_COLUMNS.map((col) => (
                      <TableCell key={col.key} align="right">
                        {fmt(row[col.key])}
                      </TableCell>
                    ))}
                    <TableCell align="right">{fmt(row.netPayable)}</TableCell>
                    {companySummary.hasHeld ? (
                      <>
                        <TableCell align="right">{row.heldCount ? `${fmt(row.heldAmount)} (${row.heldCount})` : '—'}</TableCell>
                        <TableCell align="right">{fmt(row.netToPay)}</TableCell>
                      </>
                    ) : null}
                    {companySummary.hasAdvance ? (
                      <TableCell align="right">{row.advanceCount ? `${fmt(row.advanceAmount)} (${row.advanceCount})` : '—'}</TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                {companySummary.hasAdvance ? (
                  <TableRow>
                    <TableCell colSpan={2} align="right">{ADVANCE_INCLUDED_LABEL}</TableCell>
                    <TableCell align="right">{companySummary.totals.advanceCount}</TableCell>
                    {PROJECT_SUMMARY_AMOUNT_COLUMNS.map((col) => (
                      <TableCell key={col.key} align="right">
                        {companySummary.totals.advanceByColumn[col.key] ? fmt(companySummary.totals.advanceByColumn[col.key]) : ''}
                      </TableCell>
                    ))}
                    <TableCell colSpan={companySummary.hasHeld ? 4 : 2} />
                  </TableRow>
                ) : null}
                <TableRow>
                  <TableCell colSpan={2} align="right" sx={grandTotalRowSx}>
                    <strong>Grand Total (All Companies)</strong>
                  </TableCell>
                  <TableCell align="right" sx={grandTotalRowSx}>
                    <strong>{companySummary.totals.employeeCount}</strong>
                  </TableCell>
                  {PROJECT_SUMMARY_AMOUNT_COLUMNS.map((col) => (
                    <TableCell key={col.key} align="right" sx={grandTotalRowSx}>
                      <strong>{fmt(companySummary.totals[col.key])}</strong>
                    </TableCell>
                  ))}
                  <TableCell align="right" sx={grandTotalRowSx}>
                    <strong>{fmt(companySummary.totals.netPayable)}</strong>
                  </TableCell>
                  {companySummary.hasHeld ? (
                    <>
                      <TableCell align="right" sx={grandTotalRowSx}>
                        <strong>{fmt(companySummary.totals.heldAmount)} ({companySummary.totals.heldCount})</strong>
                      </TableCell>
                      <TableCell align="right" sx={grandTotalRowSx}>
                        <strong>{fmt(companySummary.totals.netToPay)}</strong>
                      </TableCell>
                    </>
                  ) : null}
                  {companySummary.hasAdvance ? (
                    <TableCell align="right" sx={grandTotalRowSx}>
                      <strong>{fmt(companySummary.totals.advanceAmount)} ({companySummary.totals.advanceCount})</strong>
                    </TableCell>
                  ) : null}
                </TableRow>
              </TableFooter>
            </Table>
          </TableContainer>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setSummaryOpen(false)}>Close</Button>
          <Button
            startIcon={<DownloadIcon />}
            onClick={handleExportSummaryReport}
            disabled={processing}
          >
            Export Excel
          </Button>
          <Button
            variant="contained"
            startIcon={<PrintIcon />}
            onClick={handlePrintSummaryReport}
            disabled={processing}
          >
            Print
          </Button>
        </DialogActions>
      </Dialog>

      <PayrollMonthlyComparisonDialog
        open={comparisonOpen}
        onClose={() => setComparisonOpen(false)}
        report={detail?.comparisonReport}
        generatedAt={detail?.comparisonMeta?.generatedAt}
        reportStatus={detail?.comparisonMeta?.status || 'Approved by GM HR'}
        month={selected?.month}
        year={selected?.year}
        periodLabel={selected?.periodLabel}
        draftCount={0}
        approvalDoc={detail?.approval}
        approvalLoading={false}
        onRefreshApproval={() => selected && loadDetail(selected.month, selected.year)}
      />

      <Dialog
        open={paymentDialogOpen}
        onClose={() => setPaymentDialogOpen(false)}
        maxWidth="md"
        fullWidth
      >
        <DialogTitle>
          {activeDraftId ? 'Draft Payroll Payment' : 'New Payroll Payment'} — {companyFilter || 'Company'}
          <Typography variant="body2" color="text.secondary">
            Step 1: Save draft BPV · Step 2: Submit for GM Finance approval
            {' · '}Gross: {fmt(paymentData.grossAmount || 0)} · Net bank: {fmt(paymentData.amount || 0)}
          </Typography>
        </DialogTitle>
        <DialogContent dividers>
          {activeDraftId && companyDraftPayment?.returnedAt && String(companyDraftPayment._id) === String(activeDraftId) ? (
            <Alert severity="error" sx={{ mb: 2 }}>
              <strong>Returned by GM Finance:</strong> {companyDraftPayment.rejectionObservation || 'No observation'}
              {' '}— correct the payment below, save, and submit again.
            </Alert>
          ) : null}
          {unpaidAdvanceWarning ? <Alert severity="warning" sx={{ mb: 2 }}>{unpaidAdvanceWarning}</Alert> : null}
          <Grid container spacing={2} sx={{ mt: 0.5 }}>
            <Grid item xs={12}>
              <Paper variant="outlined" sx={{ p: 1.5, bgcolor: 'grey.50' }}>
                <Typography variant="subtitle2" sx={{ mb: 0.5 }}>Company payment</Typography>
                <Typography fontWeight={700}>{scopeLabel}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {detail?.periodLabel || selected?.periodLabel}
                  {' · '}{companyPendingPayrolls.length} employees pending payment
                </Typography>
              </Paper>
            </Grid>
            <Grid item xs={12}>
              <Paper variant="outlined" sx={{ p: 1.5, bgcolor: 'grey.50' }}>
                <Typography variant="subtitle2" sx={{ mb: 0.5 }}>
                  Finance approval authorities
                </Typography>
                <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
                  Sr Manager Accounts: <strong>{SR_MANAGER_ACCOUNTS_NAME}</strong> — auto-approved when you submit the draft.
                  {' '}GM Finance approves on the BPV voucher after submission.
                </Typography>
                <Autocomplete
                  disabled={processingPayment}
                  options={financeAuthorityCandidates}
                  value={paymentFinAuth.financeControllerUser || null}
                  onChange={(_, value) => setPaymentFinAuth({ financeControllerUser: value })}
                  getOptionLabel={userOptionLabel}
                  isOptionEqualToValue={(a, b) => String(a?._id || a?.id) === String(b?._id || b?.id)}
                  renderOption={(props, option) => (
                    <li {...props} key={option._id || option.id}>
                      <Typography variant="body2">{userOptionLabel(option)}</Typography>
                      {userOptionSecondary(option) ? (
                        <Typography variant="caption" color="text.secondary" display="block">
                          {userOptionSecondary(option)}
                        </Typography>
                      ) : null}
                    </li>
                  )}
                  renderInput={(params) => (
                    <TextField {...params} label="GM Finance *" size="small" required />
                  )}
                />
              </Paper>
            </Grid>
            <Grid item xs={12}>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>Payment details</Typography>
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                size="small"
                label="Gross Salary (BPV debit)"
                type="number"
                value={paymentData.grossAmount}
                InputProps={{ readOnly: true }}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                size="small"
                label="Net Bank Payment (PKR)"
                type="number"
                value={paymentData.amount}
                InputProps={{ readOnly: true }}
              />
            </Grid>
            <Grid item xs={12} sm={4}>
              <FormControl fullWidth size="small">
                <InputLabel>Paying Company</InputLabel>
                <Select
                  value={payingCompanyId}
                  label="Paying Company"
                  onChange={(e) => {
                    setPayingCompanyId(e.target.value);
                    // Bank accounts belong to the paying company, so a pick from the old list no longer applies
                    setPaymentData((prev) => ({ ...prev, bankAccountId: '' }));
                  }}
                >
                  <MenuItem value=""><em>-- Target Company ({companyFilter || 'Same'}) --</em></MenuItem>
                  {financeCompanies.map((c) => (
                    <MenuItem key={c._id} value={c._id}>
                      {c.name}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12} sm={4}>
              <FormControl fullWidth size="small">
                <InputLabel>Payment Method</InputLabel>
                <Select
                  value={paymentData.paymentMethod}
                  label="Payment Method"
                  onChange={(e) => setPaymentData((prev) => ({ ...prev, paymentMethod: e.target.value }))}
                >
                  <MenuItem value="bank_transfer">Bank Transfer</MenuItem>
                  <MenuItem value="check">Check / Cheque</MenuItem>
                  <MenuItem value="cash">Cash</MenuItem>
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12} sm={4}>
              <FormControl fullWidth size="small">
                <InputLabel>Pay From Account</InputLabel>
                <Select
                  value={paymentData.bankAccountId || ''}
                  label="Pay From Account"
                  onChange={(e) => setPaymentData((prev) => ({ ...prev, bankAccountId: e.target.value }))}
                >
                  <MenuItem value="">— Auto (default bank) —</MenuItem>
                  {bankAccounts.map((item) => {
                    const account = item?.account || item;
                    const depth = item?.depth || 0;
                    return (
                      <MenuItem key={account._id} value={account._id}>
                        {formatPayFromAccountLabel(account, depth)}
                      </MenuItem>
                    );
                  })}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                size="small"
                label="Payment Date"
                type="date"
                value={paymentData.paymentDate}
                onChange={(e) => setPaymentData((prev) => ({ ...prev, paymentDate: e.target.value }))}
                InputLabelProps={{ shrink: true }}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <CostCenterPicker
                options={costCenters}
                value={paymentData.costCenterId || ''}
                required
                error={!paymentData.costCenterId}
                onChange={(id) => setPaymentData((prev) => ({ ...prev, costCenterId: id }))}
                onCreateNew={() => setNewCostCenter({ ...emptyNewCostCenter, open: true, name: scopeProjectName || '' })}
                createLabel="Create new cost center"
              />
              <Dialog
                open={newCostCenter.open}
                onClose={() => !newCostCenter.saving && setNewCostCenter(emptyNewCostCenter)}
                maxWidth="xs"
                fullWidth
              >
                <DialogTitle>New Cost Center</DialogTitle>
                <DialogContent>
                  <Stack spacing={2} sx={{ mt: 1 }}>
                    {newCostCenter.error ? <Alert severity="error">{newCostCenter.error}</Alert> : null}
                    <TextField
                      autoFocus
                      fullWidth
                      size="small"
                      label="Name"
                      required
                      value={newCostCenter.name}
                      onChange={(e) => setNewCostCenter((prev) => ({ ...prev, name: e.target.value }))}
                      inputProps={{ maxLength: 100 }}
                    />
                    <TextField
                      fullWidth
                      size="small"
                      label="Description"
                      value={newCostCenter.description}
                      onChange={(e) => setNewCostCenter((prev) => ({ ...prev, description: e.target.value }))}
                      multiline
                      minRows={2}
                      inputProps={{ maxLength: 500 }}
                    />
                    <Typography variant="caption" color="text.secondary">
                      Created in Store → Cost Center for {companyFilter || 'this company'}
                      {scopeProjectName ? `, linked to project ${scopeProjectName}` : ''}. The code is assigned automatically.
                    </Typography>
                  </Stack>
                </DialogContent>
                <DialogActions>
                  <Button onClick={() => setNewCostCenter(emptyNewCostCenter)} disabled={newCostCenter.saving}>
                    Cancel
                  </Button>
                  <Button
                    variant="contained"
                    onClick={handleCreateCostCenter}
                    startIcon={newCostCenter.saving ? <CircularProgress size={16} color="inherit" /> : <AddIcon />}
                    disabled={newCostCenter.saving || !newCostCenter.name.trim()}
                  >
                    Create
                  </Button>
                </DialogActions>
              </Dialog>
            </Grid>
            <Grid item xs={12}>
              <TextField
                fullWidth
                size="small"
                label="Reference / Cheque # / TT #"
                value={paymentData.reference}
                onChange={(e) => setPaymentData((prev) => ({ ...prev, reference: e.target.value }))}
              />
            </Grid>
            <Grid item xs={12}>
              <TextField
                fullWidth
                size="small"
                label="Narration"
                value={paymentData.narration}
                onChange={(e) => setPaymentData((prev) => ({ ...prev, narration: e.target.value }))}
                placeholder="Shown on every line of the BPV voucher"
                multiline
                minRows={2}
                inputProps={{ maxLength: 200 }}
                helperText="Optional. When filled, this replaces the line narrations below on the printed BPV."
              />
            </Grid>
            {bpvPreview?.totals ? (
              <Grid item xs={12}>
                <PayrollBpvDeductionSummary
                  compact
                  breakdown={bpvPreview.totals}
                  periodLabel={bpvPreview.periodLabel || detail?.periodLabel || ''}
                  companyName={bpvPreview.companyName || companyFilter}
                  employeeCount={companyPendingPayrolls.length}
                  advanceBalances={bpvPreview.advanceBalances}
                  advanceHeld={bpvPreview.advanceHeld}
                />
              </Grid>
            ) : null}
            {bpvPreview?.lines?.length ? (
              <Grid item xs={12}>
                <Paper variant="outlined" sx={{ p: 1.5 }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                    <Typography variant="subtitle2">Accounting entries preview</Typography>
                    <Chip
                      size="small"
                      color={bpvPreview.balanced ? 'success' : 'error'}
                      label={bpvPreview.balanced ? 'Balanced' : 'Not balanced'}
                    />
                  </Stack>
                  <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
                    Each deduction (EOBI employee/employer sub-accounts, loans, staff advance, tax, PF) and bank net payment post on this BPV.
                  </Typography>
                  <TableContainer>
                    <Table size="small">
                      <TableHead>
                        <TableRow>
                          <TableCell>Side</TableCell>
                          <TableCell>Account / Description</TableCell>
                          <TableCell align="right">Amount (PKR)</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {bpvPreview.lines.map((line) => (
                          <TableRow key={`${line.side}-${line.label}`}>
                            <TableCell>
                              <Chip
                                size="small"
                                variant="outlined"
                                color={line.side === 'Debit' ? 'primary' : 'secondary'}
                                label={line.side}
                              />
                            </TableCell>
                            <TableCell>{line.label}</TableCell>
                            <TableCell align="right">{fmt(line.amount)}</TableCell>
                          </TableRow>
                        ))}
                        <TableRow>
                          <TableCell colSpan={2} align="right" sx={{ fontWeight: 700 }}>
                            Total Debits / Credits
                          </TableCell>
                          <TableCell align="right" sx={{ fontWeight: 700 }}>
                            {fmt(bpvPreview.totalDebit)} / {fmt(bpvPreview.totalCredit)}
                          </TableCell>
                        </TableRow>
                      </TableBody>
                    </Table>
                  </TableContainer>
                </Paper>
              </Grid>
            ) : null}
          </Grid>
        </DialogContent>
        <DialogActions sx={{ justifyContent: 'space-between', px: 3, pb: 2 }}>
          <Box sx={{ display: 'flex', gap: 1 }}>
            {activeDraftId ? (
              <Button
                color="error"
                startIcon={<DeleteIcon />}
                onClick={handleDeleteDraft}
                disabled={processingPayment}
              >
                Delete Draft
              </Button>
            ) : null}
            {activeDraftId && String(companyDraftPayment?._id || '') === String(activeDraftId) ? (
              <PrintDraftBpvButton payment={companyDraftPayment} disabled={processingPayment} />
            ) : null}
            {activeDraftId ? (
              <Button
                color="info"
                startIcon={<PrintIcon />}
                onClick={() => handleReprintBankLetter(activeDraftId)}
                disabled={processingPayment}
              >
                Preview Bank Letter
              </Button>
            ) : null}
          </Box>
          <Stack direction="row" spacing={1}>
            <Button onClick={() => setPaymentDialogOpen(false)}>Cancel</Button>
            <Button
              variant="outlined"
              onClick={handleSaveDraft}
              disabled={processingPayment}
            >
              {processingPayment ? 'Saving…' : activeDraftId ? 'Update Draft' : 'Save Draft BPV'}
            </Button>
            <Button
              variant="contained"
              color="success"
              onClick={handleMakePayment}
              disabled={
                processingPayment
                || !activeDraftId
              }
            >
              {processingPayment ? 'Processing…' : 'Create BPV & Submit'}
            </Button>
          </Stack>
        </DialogActions>
      </Dialog>
      </>
      )}

      <Snackbar
        open={snackbar.open}
        autoHideDuration={5000}
        onClose={() => setSnackbar((s) => ({ ...s, open: false }))}
        message={snackbar.message}
      />
    </Box>
  );
}

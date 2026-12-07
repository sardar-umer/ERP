import React, { useState, useEffect } from 'react';
import {
  Box,
  Typography,
  Paper,
  Grid,
  Card,
  CardContent,
  Button,
  Chip,
  Divider,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Alert,
  CircularProgress,
  LinearProgress,
  IconButton,
  Tooltip,
  List,
  ListItem,
  ListItemText,
  ListItemIcon,
  Accordion,
  AccordionSummary,
  AccordionDetails,
  Stack
} from '@mui/material';
import {
  ArrowBack as BackIcon,
  CheckCircle as ApproveIcon,
  Cancel as RejectIcon,
  AccountBalance as DisburseIcon,
  Edit as EditIcon,
  Delete as DeleteIcon,
  Schedule as ScheduleIcon,
  Person as PersonIcon,
  Description as DescriptionIcon,
  ExpandMore as ExpandMoreIcon,
  Add as AddIcon,
  Comment as CommentIcon,
  Pause as PauseIcon,
  PlayArrow as ResumeIcon,
  EditNote as AdjustIcon,
  PictureAsPdf as PdfIcon,
  Payments as PaymentIcon
} from '@mui/icons-material';
import { useNavigate, useParams } from 'react-router-dom';
import { loanService } from '../../services/loanService';
import { formatPKR } from '../../utils/currency';
import { downloadLoanDetailPDF } from '../../utils/loanDetailPDF';
import { useAuth } from '../../contexts/AuthContext';
import LoanAttachments from '../../components/HR/LoanAttachments';
import LoanLumpSumDialog from '../../components/HR/LoanLumpSumDialog';
import {
  ForwardLoanDialog,
  ActivateDirectLoanDialog,
  canActivateDirectLoan,
  LoanApprovalDialog,
  LOAN_WORKFLOW_COLORS,
  LOAN_IN_APPROVAL,
  loanWorkflowLabel,
  canForwardLoan
} from '../../components/HR/LoanWorkflow';

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

/** Loans that can have payroll deductions paused or adjusted */
const DEDUCTION_MANAGE_STATUSES = ['Approved', 'Active', 'Disbursed'];

/** "YYYY-MM" for <input type="month"> */
const toMonthInput = (month, year) =>
  month && year ? `${year}-${String(month).padStart(2, '0')}` : '';
/** Start month can change only until something has been recovered on the loan */
const loanDeductionHasStarted = (loan) =>
  (Number(loan?.totalPaid) || 0) > 0.009 ||
  (loan?.appliedPayrolls || []).length > 0 ||
  (loan?.loanSchedule || []).some((i) => ['Paid', 'Partial'].includes(i.status) || (Number(i.paidAmount) || 0) > 0);

const buildConsecutivePauseMonths = (startMonth, startYear, monthCount) => {
  const result = [];
  let m = Number(startMonth);
  let y = Number(startYear);
  const count = Math.min(Math.max(1, Number(monthCount) || 1), 36);

  for (let i = 0; i < count; i++) {
    result.push({ month: m, year: y });
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return result;
};

const LoanDetail = () => {
  const navigate = useNavigate();
  const { id } = useParams();
  const { user } = useAuth();
  const isDeveloper =
    user?.role === 'developer' ||
    (Array.isArray(user?.roles) && user.roles.includes('developer'));
  
  const [loan, setLoan] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  
  // Dialog states
  const [approvalDialog, setApprovalDialog] = useState(false);
  const [rejectionDialog, setRejectionDialog] = useState(false);
  const [sendingToFinance, setSendingToFinance] = useState(false);
  const [noteDialog, setNoteDialog] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [pauseDialog, setPauseDialog] = useState(false);
  const [adjustDialog, setAdjustDialog] = useState(false);
  const [lumpSumDialog, setLumpSumDialog] = useState(false);
  const [lumpSumRequests, setLumpSumRequests] = useState([]);
  const [resubmitRequest, setResubmitRequest] = useState(null);
  const [forwardOpen, setForwardOpen] = useState(false);
  const [activateOpen, setActivateOpen] = useState(false);
  const [approvalsOpen, setApprovalsOpen] = useState(false);
  const [workflowMe, setWorkflowMe] = useState({ isAdmin: false });
  useEffect(() => {
    loanService.getWorkflowMe().then((r) => setWorkflowMe(r.data || {})).catch(() => {});
  }, []);
  const workflowDone = (message) => {
    setForwardOpen(false);
    setActivateOpen(false);
    setApprovalsOpen(false);
    setSuccess(message);
    fetchLoan();
  };

  // Form states
  const [rejectionReason, setRejectionReason] = useState('');
  const [noteContent, setNoteContent] = useState('');

  const now = new Date();
  const [pauseData, setPauseData] = useState({
    month: now.getMonth() + 1,
    year: now.getFullYear(),
    monthCount: 1,
    reason: ''
  });
  const [pauseSubmitting, setPauseSubmitting] = useState(false);
  const [adjustData, setAdjustData] = useState({ newAmount: '', reason: '' });
  const [adjustSubmitting, setAdjustSubmitting] = useState(false);
  const [startDialog, setStartDialog] = useState(false);
  const [startData, setStartData] = useState({ month: '', reason: '' });
  const [startSubmitting, setStartSubmitting] = useState(false);

  useEffect(() => {
    fetchLoan();
  }, [id]);

  const fetchLoan = async () => {
    try {
      setLoading(true);
      const data = await loanService.getLoanById(id);
      setLoan(data);
      loanService.getLumpSumRequests(id)
        .then((r) => setLumpSumRequests(r.requests || []))
        .catch(() => setLumpSumRequests([]));
    } catch (error) {
      setError(error.message || 'Failed to fetch loan details');
    } finally {
      setLoading(false);
    }
  };

  const handleApprove = async () => {
    try {
      await loanService.approveLoan(id);
      setSuccess('Loan approved successfully');
      setApprovalDialog(false);
      fetchLoan();
    } catch (error) {
      setError(error.message || 'Failed to approve loan');
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await loanService.deleteLoan(id);
      setDeleteDialog(false);
      navigate('/hr/loans');
    } catch (error) {
      setError(error.response?.data?.message || error.message || 'Failed to delete loan');
      setDeleteDialog(false);
    } finally {
      setDeleting(false);
    }
  };

  const handleReject = async () => {
    try {
      await loanService.rejectLoan(id, rejectionReason);
      setSuccess('Loan rejected successfully');
      setRejectionDialog(false);
      setRejectionReason('');
      fetchLoan();
    } catch (error) {
      setError(error.message || 'Failed to reject loan');
    }
  };

  // Finance pays the loan from Payables; this raises the bill (older Approved loans, or a failed / voided bill)
  const handleSendToFinance = async () => {
    try {
      setSendingToFinance(true);
      const res = await loanService.sendLoanToFinance(id);
      setSuccess(res.message || 'Sent to Finance');
      fetchLoan();
    } catch (error) {
      setError(error.message || 'Failed to send the loan to Finance');
    } finally {
      setSendingToFinance(false);
    }
  };

  const handleAddNote = async () => {
    try {
      await loanService.addNote(id, noteContent);
      setSuccess('Note added successfully');
      setNoteDialog(false);
      setNoteContent('');
      fetchLoan();
    } catch (error) {
      setError(error.message || 'Failed to add note');
    }
  };

  const openPauseDialog = () => {
    const current = new Date();
    setPauseData({
      month: current.getMonth() + 1,
      year: current.getFullYear(),
      monthCount: 1,
      reason: ''
    });
    setPauseDialog(true);
  };

  const handlePauseMonth = async () => {
    try {
      setPauseSubmitting(true);
      setError('');
      const result = await loanService.pauseMonths(id, {
        startMonth: pauseData.month,
        startYear: pauseData.year,
        monthCount: pauseData.monthCount,
        reason: pauseData.reason
      });

      const addedCount = result.added?.length || pauseData.monthCount;
      const skippedCount = result.skipped?.length || 0;
      let message = result.message || `Loan paused for ${addedCount} month(s). Schedule extended.`;
      if (skippedCount > 0 && !result.message) {
        message += ` ${skippedCount} month(s) could not be paused.`;
      }
      setSuccess(message);
      setPauseDialog(false);
      fetchLoan();
    } catch (error) {
      setError(error.message || 'Failed to pause loan');
    } finally {
      setPauseSubmitting(false);
    }
  };

  const handleResumeMonth = async (month, year) => {
    try {
      const result = await loanService.resumeMonth(id, month, year);
      setSuccess(result.message || `Loan deduction resumed for ${MONTH_NAMES[month - 1]} ${year}`);
      fetchLoan();
    } catch (error) {
      setError(error.message || 'Failed to resume loan');
    }
  };

  const handleChangeDeductionStart = async () => {
    try {
      setStartSubmitting(true);
      setError('');
      const result = await loanService.setDeductionStart(id, startData.month, startData.reason);
      setSuccess(result.message || 'Deduction start month updated');
      setStartDialog(false);
      fetchLoan();
    } catch (error) {
      setError(error.message || 'Failed to change deduction start month');
    } finally {
      setStartSubmitting(false);
    }
  };

  const handleAdjustInstallment = async () => {
    try {
      setAdjustSubmitting(true);
      setError('');
      const result = await loanService.adjustInstallment(id, adjustData.newAmount, adjustData.reason);
      setSuccess(result.message || `EMI updated to Rs ${Number(adjustData.newAmount).toLocaleString()}`);
      setAdjustDialog(false);
      setAdjustData({ newAmount: '', reason: '' });
      fetchLoan();
    } catch (error) {
      setError(error.message || 'Failed to adjust installment');
    } finally {
      setAdjustSubmitting(false);
    }
  };

  const handleLumpSumDone = (res) => {
    setLumpSumDialog(false);
    setResubmitRequest(null);
    setSuccess(res?.message || 'Sent to Finance');
    fetchLoan();
  };

  const handleCancelLumpSum = async (request) => {
    if (!window.confirm(`Cancel ${request.requestNumber}? Finance will no longer see it.`)) return;
    try {
      const res = await loanService.cancelLumpSumRequest(request._id);
      setSuccess(res.message || 'Request cancelled');
      fetchLoan();
    } catch (err) {
      setError(err?.message || 'Failed to cancel request');
    }
  };

  const getStatusColor = (status) => {
    const colors = {
      'Pending': 'warning',
      'Approved': 'info',
      'Pending Finance': 'warning',
      'Rejected': 'error',
      'Disbursed': 'success',
      'Active': 'secondary',
      'Completed': 'success',
      'Defaulted': 'error'
    };
    return colors[status] || 'default';
  };

  const formatDate = (dateString) => {
    return new Date(dateString).toLocaleDateString('en-PK', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    });
  };

  const handleDownloadPDF = () => {
    try {
      downloadLoanDetailPDF(loan);
      setSuccess('Loan PDF downloaded successfully');
    } catch (err) {
      setError(err.message || 'Failed to download PDF');
    }
  };

  const renderLoanSummary = () => (
    <Card sx={{ mb: 3 }}>
      <CardContent>
        <Grid container spacing={3}>
          <Grid item xs={12} md={6}>
            <Typography variant="h6" gutterBottom>
              Loan Information
            </Typography>
            <Box sx={{ mb: 2 }}>
              <Typography variant="body2" color="text.secondary">
                Employee
              </Typography>
              <Typography variant="body1">
                {loan.employee?.firstName} {loan.employee?.lastName} ({loan.employee?.employeeId})
              </Typography>
            </Box>
            <Box sx={{ mb: 2 }}>
              <Typography variant="body2" color="text.secondary">
                Loan Type
              </Typography>
              <Typography variant="body1">{loan.loanType}</Typography>
            </Box>
            <Box sx={{ mb: 2 }}>
              <Typography variant="body2" color="text.secondary">
                Company
              </Typography>
              <Typography variant="body1">{loan.companyName || '—'}</Typography>
            </Box>
            <Box sx={{ mb: 2 }}>
              <Typography variant="body2" color="text.secondary">
                Cost Center
              </Typography>
              <Typography variant="body1">
                {loan.costCenter?.code ? `${loan.costCenter.code} — ${loan.costCenter.path || loan.costCenter.name}` : '—'}
              </Typography>
            </Box>
            <Box sx={{ mb: 2 }}>
              <Typography variant="body2" color="text.secondary">
                Purpose
              </Typography>
              <Typography variant="body1">{loan.purpose}</Typography>
            </Box>
            <Box sx={{ mb: 2 }}>
              <Typography variant="body2" color="text.secondary">
                Status
              </Typography>
              <Stack direction="row" gap={0.75} flexWrap="wrap" useFlexGap sx={{ mt: 0.5 }}>
                <Chip
                  label={loan.status}
                  color={getStatusColor(loan.status)}
                  size="small"
                />
                {loan.isOngoingLoan && (
                  <Chip label="Already Ongoing" color="warning" size="small" variant="outlined" />
                )}
              </Stack>
            </Box>
            {loan.isOngoingLoan && (
              <Box sx={{ mb: 2 }}>
                <Typography variant="body2" color="text.secondary">Loan Start Date</Typography>
                <Typography variant="body1">
                  {loan.loanStartDate ? formatDate(loan.loanStartDate) : '—'}
                </Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>EMIs already paid</Typography>
                <Typography variant="body1">
                  {loan.installmentsAlreadyPaid ?? 0}
                  {' · '}
                  {formatPKR(loan.amountAlreadyPaid || loan.totalPaid || 0)}
                </Typography>
              </Box>
            )}
          </Grid>
          
          <Grid item xs={12} md={6}>
            <Typography variant="h6" gutterBottom>
              Financial Details
            </Typography>
            <Box sx={{ mb: 2 }}>
              <Typography variant="body2" color="text.secondary">
                Loan Amount
              </Typography>
              <Typography variant="h6" color="primary">
                {formatPKR(loan.loanAmount)}
              </Typography>
            </Box>
            <Box sx={{ mb: 2 }}>
              <Typography variant="body2" color="text.secondary">
                Monthly EMI
              </Typography>
              <Typography variant="h6" color="secondary">
                {formatPKR(loan.monthlyInstallment)}
              </Typography>
            </Box>
            <Box sx={{ mb: 2 }}>
              <Typography variant="body2" color="text.secondary">
                Deduction Starts
              </Typography>
              <Typography variant="h6">
                {loan.deductionStartMonth && loan.deductionStartYear
                  ? `${MONTH_NAMES[loan.deductionStartMonth - 1]} ${loan.deductionStartYear}`
                  : '—'}
              </Typography>
            </Box>
            <Box sx={{ mb: 2 }}>
              <Typography variant="body2" color="text.secondary">
                Remaining Installments
              </Typography>
              <Typography variant="h6">
                {loan.remainingInstallments ?? loan.loanSchedule?.filter((i) => ['Pending', 'Overdue', 'Partial'].includes(i.status)).length ?? '—'}
              </Typography>
            </Box>
            <Box sx={{ mb: 2 }}>
              <Typography variant="body2" color="text.secondary">
                Total Payable
              </Typography>
              <Typography variant="h6" color="error">
                {formatPKR(loan.totalPayable)}
              </Typography>
            </Box>
            <Box sx={{ mb: 2 }}>
              <Typography variant="body2" color="text.secondary">
                Outstanding Balance
              </Typography>
              <Typography variant="h6" color="warning.main">
                {formatPKR(loan.outstandingBalance)}
              </Typography>
            </Box>
          </Grid>
        </Grid>

        <Divider sx={{ my: 2 }} />
        
        <Box sx={{ mb: 2 }}>
          <Typography variant="body2" color="text.secondary" gutterBottom>
            Progress
          </Typography>
          <Box sx={{ display: 'flex', alignItems: 'center' }}>
            <Box sx={{ width: '100%', mr: 1 }}>
              <LinearProgress
                variant="determinate"
                value={loan.progressPercentage || 0}
                sx={{ height: 10, borderRadius: 5 }}
              />
            </Box>
            <Typography variant="body2" color="text.secondary">
              {loan.progressPercentage || 0}%
            </Typography>
          </Box>
        </Box>
      </CardContent>
    </Card>
  );

  const renderLoanSchedule = () => (
    <Card sx={{ mb: 3 }}>
      <CardContent>
        <Typography variant="h6" gutterBottom>
          <ScheduleIcon sx={{ mr: 1, verticalAlign: 'middle' }} />
          Loan Schedule
        </Typography>
        
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Installment</TableCell>
                <TableCell>Due Date</TableCell>
                <TableCell>Amount</TableCell>
                <TableCell>Principal</TableCell>
                <TableCell>Interest</TableCell>
                <TableCell>Balance</TableCell>
                <TableCell>Status</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {loan.loanSchedule?.map((installment) => (
                <TableRow
                  key={installment.installmentNumber}
                  sx={installment.isLumpSum ? { bgcolor: 'action.hover' } : undefined}
                >
                  <TableCell>{installment.installmentNumber}</TableCell>
                  <TableCell>{formatDate(installment.dueDate)}</TableCell>
                                      <TableCell>{formatPKR(installment.amount)}</TableCell>
                    <TableCell>{formatPKR(installment.principal)}</TableCell>
                    <TableCell>{formatPKR(installment.interest)}</TableCell>
                    <TableCell>{formatPKR(installment.balance)}</TableCell>
                  <TableCell>
                    {installment.isLumpSum && (
                      <Chip label="Lump sum" size="small" color="info" variant="outlined" sx={{ mr: 0.5 }} />
                    )}
                    <Chip
                      label={installment.status}
                      size="small"
                      color={
                        installment.status === 'Paid' ? 'success' :
                        installment.status === 'Paused' ? 'warning' :
                        installment.status === 'Overdue' ? 'error' :
                        installment.status === 'Partial' ? 'warning' : 'default'
                      }
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </CardContent>
    </Card>
  );

  const openLumpSum = lumpSumRequests.find((r) => ['Pending Finance', 'Posting'].includes(r.status));

  const renderDeductionManagement = () => {
    const canManageDeductions = DEDUCTION_MANAGE_STATUSES.includes(loan.status);
    const paused = loan.pausedMonths || [];

    if (!canManageDeductions && paused.length === 0) {
      return (
        <Card sx={{ mb: 3, borderLeft: 4, borderColor: 'grey.400' }}>
          <CardContent>
            <Typography variant="h6" gutterBottom>
              Salary Deduction Management
            </Typography>
            <Alert severity="info">
              Pause months or adjust EMI after the loan is <strong>Approved</strong> or <strong>Disbursed</strong>.
              Current status: <strong>{loan.status}</strong>
            </Alert>
          </CardContent>
        </Card>
      );
    }

    return (
      <Card sx={{ mb: 3, borderLeft: 4, borderColor: 'primary.main' }}>
        <CardContent>
          <Box display="flex" justifyContent="space-between" alignItems="flex-start" flexWrap="wrap" gap={2} mb={2}>
            <Box>
              <Typography variant="h6" gutterBottom>
                Salary Deduction Management
              </Typography>
              <Typography variant="body2" color="text.secondary">
                <strong>Adjust EMI</strong> — permanently change monthly deduction; remaining installments recalculate automatically.
                <br />
                <strong>Change Start Month</strong> — first payroll month the EMI is deducted; allowed until the first deduction.
                <br />
                <strong>Pause Months</strong> — no payroll deduction that month; loan schedule extends with extra installment(s) at the end.
                <br />
                <strong>Send Payment to Finance</strong> — employee pays an amount directly; once Finance posts the voucher the balance drops and remaining installments are rebuilt.
              </Typography>
              <Alert severity="success" sx={{ mt: 1.5 }}>
                Payroll deducts the current EMI each month from the deduction start month (except paused months). When payroll is marked <strong>Paid</strong>, the loan schedule updates automatically.
              </Alert>
              <Typography variant="body2" sx={{ mt: 1 }}>
                Current EMI: <strong>{formatPKR(loan.monthlyInstallment)}</strong>
                {' · '}
                Remaining installments: <strong>{loan.remainingInstallments ?? '—'}</strong>
              </Typography>
            </Box>
            {canManageDeductions && (
              <Box display="flex" flexWrap="wrap" gap={1}>
                <Tooltip title={openLumpSum ? `${openLumpSum.requestNumber} is already pending with Finance` : ''}>
                  <span>
                    <Button
                      size="small"
                      variant="contained"
                      color="success"
                      startIcon={<PaymentIcon />}
                      disabled={Boolean(openLumpSum)}
                      onClick={() => { setResubmitRequest(null); setLumpSumDialog(true); }}
                    >
                      Send Payment to Finance
                    </Button>
                  </span>
                </Tooltip>
                <Tooltip title={loanDeductionHasStarted(loan) ? 'Deduction has already started — use Pause Months to skip a month' : ''}>
                  <span>
                    <Button
                      size="small"
                      variant="outlined"
                      disabled={loanDeductionHasStarted(loan)}
                      onClick={() => {
                        setStartData({ month: toMonthInput(loan.deductionStartMonth, loan.deductionStartYear), reason: '' });
                        setStartDialog(true);
                      }}
                    >
                      Change Start Month
                    </Button>
                  </span>
                </Tooltip>
                <Button size="small" variant="contained" color="warning" startIcon={<PauseIcon />} onClick={openPauseDialog}>
                  Pause Months
                </Button>
                <Button
                  size="small"
                  variant="contained"
                  color="info"
                  startIcon={<AdjustIcon />}
                  onClick={() => {
                    setAdjustData({ newAmount: loan.monthlyInstallment || '', reason: '' });
                    setAdjustDialog(true);
                  }}
                >
                  Adjust EMI
                </Button>
              </Box>
            )}
          </Box>

          <Divider sx={{ my: 2 }} />

          <Typography variant="subtitle1" fontWeight={600} gutterBottom>
            <PauseIcon sx={{ mr: 0.5, verticalAlign: 'middle', fontSize: 20, color: 'warning.main' }} />
            Paused Deduction Months
          </Typography>
          {paused.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              No months paused — full EMI is deducted each payroll month.
            </Typography>
          ) : (
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Month / Year</TableCell>
                    <TableCell>Reason</TableCell>
                    <TableCell>Paused At</TableCell>
                    {canManageDeductions && <TableCell align="right">Action</TableCell>}
                  </TableRow>
                </TableHead>
                <TableBody>
                  {paused.map((p, i) => (
                    <TableRow key={i}>
                      <TableCell>
                        <Chip label={`${MONTH_NAMES[p.month - 1]} ${p.year}`} color="warning" size="small" />
                      </TableCell>
                      <TableCell>{p.reason || '—'}</TableCell>
                      <TableCell>{p.pausedAt ? new Date(p.pausedAt).toLocaleDateString() : '—'}</TableCell>
                      {canManageDeductions && (
                        <TableCell align="right">
                          <Tooltip title="Resume deductions for this month">
                            <Button size="small" color="success" startIcon={<ResumeIcon />} onClick={() => handleResumeMonth(p.month, p.year)}>
                              Resume
                            </Button>
                          </Tooltip>
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
        </CardContent>
      </Card>
    );
  };

  const LUMP_STATUS_COLORS = {
    'Pending Finance': 'warning',
    Posting: 'warning',
    Posted: 'success',
    Returned: 'error',
    Rejected: 'error',
    Cancelled: 'default',
    Reversed: 'default'
  };

  const renderLumpSumRequests = () => {
    if (!lumpSumRequests.length) return null;
    return (
      <Card sx={{ mb: 3, borderLeft: 4, borderColor: openLumpSum ? 'warning.main' : 'grey.400' }}>
        <CardContent>
          <Typography variant="h6" gutterBottom>
            <PaymentIcon sx={{ mr: 1, verticalAlign: 'middle' }} />
            Lump-Sum Requests to Finance
          </Typography>
          {openLumpSum && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              <strong>{openLumpSum.requestNumber}</strong> ({formatPKR(openLumpSum.amount)}) is pending with Finance.
              The schedule below will change once Finance posts the voucher.
            </Alert>
          )}
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Request</TableCell>
                  <TableCell>Paid on</TableCell>
                  <TableCell align="right">Amount</TableCell>
                  <TableCell>Method / Ref</TableCell>
                  <TableCell>Option</TableCell>
                  <TableCell>Status</TableCell>
                  <TableCell>Voucher</TableCell>
                  <TableCell>Finance comments</TableCell>
                  <TableCell align="right">Action</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {lumpSumRequests.map((r) => (
                  <TableRow key={r._id}>
                    <TableCell>{r.requestNumber}</TableCell>
                    <TableCell>{formatDate(r.paymentDate)}</TableCell>
                    <TableCell align="right"><strong>{formatPKR(r.amount)}</strong></TableCell>
                    <TableCell>{r.paymentMethod}{r.reference ? ` · ${r.reference}` : ''}</TableCell>
                    <TableCell>{r.mode === 'reduce_installment' ? 'Lower installment' : 'Fewer months'}</TableCell>
                    <TableCell>
                      <Chip size="small" label={r.status === 'Posting' ? 'Pending Finance' : r.status} color={LUMP_STATUS_COLORS[r.status] || 'default'} />
                    </TableCell>
                    <TableCell>{r.voucherNumber || '—'}</TableCell>
                    <TableCell>{r.financeComments || '—'}</TableCell>
                    <TableCell align="right">
                      {r.status === 'Returned' && (
                        <Button size="small" onClick={() => { setResubmitRequest(r); setLumpSumDialog(true); }} disabled={Boolean(openLumpSum)}>
                          Edit &amp; Resubmit
                        </Button>
                      )}
                      {['Pending Finance', 'Returned'].includes(r.status) && (
                        <Button size="small" color="error" onClick={() => handleCancelLumpSum(r)}>
                          Cancel
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </CardContent>
      </Card>
    );
  };

  const renderPaymentHistory = () => {
    const payments = [...(loan.payments || [])].sort(
      (a, b) => new Date(b.paymentDate) - new Date(a.paymentDate)
    );
    if (payments.length === 0) return null;
    const modeLabel = (p) =>
      p.paymentType === 'Full Settlement'
        ? 'Loan closed'
        : p.rescheduleMode === 'reduce_installment'
          ? 'Kept months, lowered installment'
          : 'Kept installment, fewer months';
    return (
      <Card sx={{ mb: 3, borderLeft: 4, borderColor: 'success.main' }}>
        <CardContent>
          <Typography variant="h6" gutterBottom>
            <PaymentIcon sx={{ mr: 1, verticalAlign: 'middle' }} />
            Direct Payments (outside payroll)
          </Typography>
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Date</TableCell>
                  <TableCell>Type</TableCell>
                  <TableCell align="right">Amount</TableCell>
                  <TableCell>Method / Ref</TableCell>
                  <TableCell>Voucher</TableCell>
                  <TableCell align="right">Balance</TableCell>
                  <TableCell align="right">Installment</TableCell>
                  <TableCell align="right">Months left</TableCell>
                  <TableCell>Rescheduled as</TableCell>
                  <TableCell>Remarks</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {payments.map((p) => (
                  <TableRow key={p._id || p.recordedAt}>
                    <TableCell>{formatDate(p.paymentDate)}</TableCell>
                    <TableCell>
                      <Chip
                        size="small"
                        label={p.paymentType}
                        color={p.paymentType === 'Full Settlement' ? 'success' : 'info'}
                      />
                    </TableCell>
                    <TableCell align="right"><strong>{formatPKR(p.amount)}</strong></TableCell>
                    <TableCell>{p.paymentMethod}{p.reference ? ` · ${p.reference}` : ''}</TableCell>
                    <TableCell>{p.voucherNumber || '—'}</TableCell>
                    <TableCell align="right">
                      {formatPKR(p.principalBefore)} → {formatPKR(p.principalAfter)}
                    </TableCell>
                    <TableCell align="right">
                      {p.paymentType === 'Full Settlement'
                        ? '—'
                        : `${formatPKR(p.installmentBefore)} → ${formatPKR(p.installmentAfter)}`}
                    </TableCell>
                    <TableCell align="right">
                      {p.remainingInstallmentsBefore} → {p.remainingInstallmentsAfter}
                    </TableCell>
                    <TableCell>{modeLabel(p)}</TableCell>
                    <TableCell>{p.remarks || '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </CardContent>
      </Card>
    );
  };

  const renderGuarantorInfo = () => (
    <Card sx={{ mb: 3 }}>
      <CardContent>
        <Typography variant="h6" gutterBottom>
          <PersonIcon sx={{ mr: 1, verticalAlign: 'middle' }} />
          Guarantor Information
        </Typography>
        
        <Grid container spacing={2}>
          <Grid item xs={12} sm={6}>
            <Typography variant="body2" color="text.secondary">
              Name
            </Typography>
            <Typography variant="body1">
              {loan.guarantor?.name || 'Not provided'}
            </Typography>
          </Grid>
          <Grid item xs={12} sm={6}>
            <Typography variant="body2" color="text.secondary">
              Relationship
            </Typography>
            <Typography variant="body1">
              {loan.guarantor?.relationship || 'Not provided'}
            </Typography>
          </Grid>
          <Grid item xs={12} sm={6}>
            <Typography variant="body2" color="text.secondary">
              Phone
            </Typography>
            <Typography variant="body1">
              {loan.guarantor?.phone || 'Not provided'}
            </Typography>
          </Grid>
          <Grid item xs={12} sm={6}>
            <Typography variant="body2" color="text.secondary">
              ID Card
            </Typography>
            <Typography variant="body1">
              {loan.guarantor?.idCard || 'Not provided'}
            </Typography>
          </Grid>
        </Grid>
      </CardContent>
    </Card>
  );

  // HR can add papers while the loan is with them; admins any time
  const attachmentsEditable = Boolean(loan) && (workflowMe.isAdmin || !LOAN_IN_APPROVAL.includes(loan.workflowStatus));
  const attachmentsRemovable = Boolean(loan) && (workflowMe.isAdmin
    || (loan.status === 'Pending' && !LOAN_IN_APPROVAL.includes(loan.workflowStatus)));
  const renderAttachments = () => (
    <Card sx={{ mb: 3 }}>
      <CardContent>
        <Typography variant="h6" gutterBottom>Attachments</Typography>
        <LoanAttachments
          loanId={loan._id}
          documents={loan.documents || []}
          canUpload={attachmentsEditable}
          canDelete={attachmentsRemovable}
          onChange={(documents) => { setLoan((prev) => ({ ...prev, documents })); setSuccess('Attachments updated'); }}
          onError={(msg) => setError(msg)}
        />
      </CardContent>
    </Card>
  );

  const renderNotes = () => (
    <Card sx={{ mb: 3 }}>
      <CardContent>
        <Box display="flex" justifyContent="space-between" alignItems="center" mb={2}>
          <Typography variant="h6">
            <CommentIcon sx={{ mr: 1, verticalAlign: 'middle' }} />
            Notes & Comments
          </Typography>
          <Button
            startIcon={<AddIcon />}
            onClick={() => setNoteDialog(true)}
            size="small"
          >
            Add Note
          </Button>
        </Box>
        
        {loan.notes?.length > 0 ? (
          <List>
            {loan.notes.map((note, index) => (
              <ListItem key={index} alignItems="flex-start">
                <ListItemIcon>
                  <CommentIcon />
                </ListItemIcon>
                <ListItemText
                  primary={note.content}
                  secondary={`${note.addedBy?.firstName} ${note.addedBy?.lastName} - ${formatDate(note.addedAt)}`}
                />
              </ListItem>
            ))}
          </List>
        ) : (
          <Typography variant="body2" color="text.secondary">
            No notes added yet.
          </Typography>
        )}
      </CardContent>
    </Card>
  );

  const renderActionButtons = () => {
    const buttons = [];

    // Approval chain: HR forwards → GM HR → CEO (final)
    if (loan.status === 'Pending' && !loan.isOngoingLoan) {
      buttons.push(
        <Chip key="wf" label={loanWorkflowLabel(loan)} color={LOAN_WORKFLOW_COLORS[loan.workflowStatus || 'Draft']} sx={{ mr: 1 }} />
      );
      if (workflowMe.canDirectApprove && canActivateDirectLoan(loan)) {
        buttons.push(
          <Button key="activate" variant="contained" color="success" startIcon={<ApproveIcon />} onClick={() => setActivateOpen(true)} sx={{ mr: 1 }}>
            Approve &amp; Send to Finance
          </Button>
        );
      }
      if (canForwardLoan(loan)) {
        buttons.push(
          <Button key="forward" variant="contained" startIcon={<ApproveIcon />} onClick={() => setForwardOpen(true)} sx={{ mr: 1 }}>
            Forward for Approval
          </Button>
        );
      }
    }
    if (!loan.isOngoingLoan && (loan.workflowStatus || loan.status === 'Pending')) {
      buttons.push(
        <Button
          key="approvals"
          variant={loan.myWorkflowRole ? 'contained' : 'outlined'}
          color={loan.myWorkflowRole ? 'success' : 'primary'}
          onClick={() => setApprovalsOpen(true)}
          sx={{ mr: 1 }}
        >
          {loan.myWorkflowRole ? 'Approve / Return' : 'Approvals'}
        </Button>
      );
    }

    // Direct approve / reject is an admin override only
    if (loan.status === 'Pending' && workflowMe.isAdmin && !LOAN_IN_APPROVAL.includes(loan.workflowStatus)) {
      buttons.push(
        <Button
          key="approve"
          variant="contained"
          color="success"
          startIcon={<ApproveIcon />}
          onClick={() => setApprovalDialog(true)}
          sx={{ mr: 1 }}
        >
          Approve (admin)
        </Button>,
        <Button
          key="reject"
          variant="contained"
          color="error"
          startIcon={<RejectIcon />}
          onClick={() => setRejectionDialog(true)}
          sx={{ mr: 1 }}
        >
          Reject (admin)
        </Button>
      );
    }

    if (loan.status === 'Approved' || (loan.status === 'Pending Finance' && !loan.financeApBillId)) {
      buttons.push(
        <Button
          key="send-to-finance"
          variant="contained"
          color="primary"
          startIcon={sendingToFinance ? <CircularProgress size={16} color="inherit" /> : <DisburseIcon />}
          disabled={sendingToFinance}
          onClick={handleSendToFinance}
          sx={{ mr: 1 }}
        >
          Send to Finance
        </Button>
      );
    }

    if (loan.status === 'Pending' && !LOAN_IN_APPROVAL.includes(loan.workflowStatus)) {
      buttons.push(
        <Button
          key="edit"
          variant="outlined"
          startIcon={<EditIcon />}
          onClick={() => navigate(`/hr/loans/${id}/edit`)}
          sx={{ mr: 1 }}
        >
          Edit
        </Button>
      );
    }

    if (loan.status === 'Pending' || isDeveloper) {
      buttons.push(
        <Button
          key="delete"
          variant="outlined"
          color="error"
          startIcon={<DeleteIcon />}
          onClick={() => setDeleteDialog(true)}
        >
          {loan.status === 'Pending' ? 'Delete' : 'Delete (Developer)'}
        </Button>
      );
    }

    return buttons;
  };

  if (loading) {
    return (
      <Box display="flex" justifyContent="center" alignItems="center" minHeight="400px">
        <CircularProgress />
      </Box>
    );
  }

  if (!loan) {
    return (
      <Box sx={{ p: 3 }}>
        <Alert severity="error">Loan not found</Alert>
      </Box>
    );
  }

  return (
    <Box sx={{ p: 3 }}>
      {loan.isOngoingLoan && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          <strong>Already Ongoing Loan</strong> — started{' '}
          {loan.loanStartDate ? formatDate(loan.loanStartDate) : '—'}, with{' '}
          <strong>{loan.installmentsAlreadyPaid ?? 0} EMI(s)</strong> already paid
          ({formatPKR(loan.amountAlreadyPaid || loan.totalPaid || 0)}).
          Remaining balance: {formatPKR(loan.outstandingBalance)}.
        </Alert>
      )}
      <Box display="flex" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={2} mb={3}>
        <Box display="flex" alignItems="center">
          <Button
            startIcon={<BackIcon />}
            onClick={() => navigate('/hr/loans')}
            sx={{ mr: 2 }}
          >
            Back
          </Button>
          <Typography variant="h4" component="h1">
            Loan Details
          </Typography>
        </Box>
        <Button
          variant="outlined"
          color="primary"
          startIcon={<PdfIcon />}
          onClick={handleDownloadPDF}
        >
          Download PDF
        </Button>
      </Box>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {error}
        </Alert>
      )}

      {success && (
        <Alert severity="success" sx={{ mb: 2 }}>
          {success}
        </Alert>
      )}

      <Box sx={{ mb: 3 }}>
        {renderActionButtons()}
      </Box>

      {loan.status === 'Pending Finance' && (
        <Alert severity={loan.financeApBillId ? 'warning' : 'error'} sx={{ mb: 2 }}>
          {loan.financeApBillId
            ? <>With Finance for payment — bill <strong>{loan.financeApBillNumber}</strong>. Payroll deducts nothing until Finance pays it; then the loan is Disbursed and installments start from the next payroll.</>
            : <>Approved, but no Finance bill: {loan.financePostError || 'the bill was not raised'}. Fix it and use <strong>Send to Finance</strong>.</>}
        </Alert>
      )}
      {loan.status === 'Approved' && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Approved before loans were paid through Finance. Use <strong>Send to Finance</strong> so Finance pays it from Payables.
        </Alert>
      )}
      {loan.financePaidAt && (
        <Alert severity="success" sx={{ mb: 2 }}>
          Paid by Finance on {new Date(loan.financePaidAt).toLocaleDateString('en-GB')}{loan.financeApBillNumber ? ` (bill ${loan.financeApBillNumber})` : ''}.
        </Alert>
      )}

      {renderLoanSummary()}
      {renderDeductionManagement()}
      {renderLumpSumRequests()}
      {renderPaymentHistory()}
      {renderLoanSchedule()}
      {renderGuarantorInfo()}
      {renderAttachments()}
      {renderNotes()}

      {/* Approval Dialog */}
      <Dialog open={approvalDialog} onClose={() => setApprovalDialog(false)}>
        <DialogTitle>Approve Loan</DialogTitle>
        <DialogContent>
          <Typography>
            Are you sure you want to approve this loan application?
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setApprovalDialog(false)}>Cancel</Button>
          <Button onClick={handleApprove} color="success" variant="contained">
            Approve
          </Button>
        </DialogActions>
      </Dialog>

      {/* Delete Dialog (Pending for all; any status for developer) */}
      <Dialog open={deleteDialog} onClose={() => !deleting && setDeleteDialog(false)}>
        <DialogTitle>Confirm Delete</DialogTitle>
        <DialogContent>
          <Typography>
            Are you sure you want to delete this loan application? This action cannot be undone.
          </Typography>
          {loan?.status && loan.status !== 'Pending' && (
            <Alert severity="warning" sx={{ mt: 2 }}>
              Developer override: this loan is currently <strong>{loan.status}</strong>.
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteDialog(false)} disabled={deleting}>Cancel</Button>
          <Button onClick={handleDelete} color="error" variant="contained" disabled={deleting}>
            {deleting ? 'Deleting…' : 'Delete'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Rejection Dialog */}
      <Dialog open={rejectionDialog} onClose={() => setRejectionDialog(false)}>
        <DialogTitle>Reject Loan</DialogTitle>
        <DialogContent>
          <TextField
            fullWidth
            multiline
            rows={4}
            label="Rejection Reason"
            value={rejectionReason}
            onChange={(e) => setRejectionReason(e.target.value)}
            sx={{ mt: 1 }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRejectionDialog(false)}>Cancel</Button>
          <Button 
            onClick={handleReject} 
            color="error" 
            variant="contained"
            disabled={!rejectionReason.trim()}
          >
            Reject
          </Button>
        </DialogActions>
      </Dialog>


      {/* Note Dialog */}
      <Dialog open={noteDialog} onClose={() => setNoteDialog(false)}>
        <DialogTitle>Add Note</DialogTitle>
        <DialogContent>
          <TextField
            fullWidth
            multiline
            rows={4}
            label="Note Content"
            value={noteContent}
            onChange={(e) => setNoteContent(e.target.value)}
            sx={{ mt: 1 }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setNoteDialog(false)}>Cancel</Button>
          <Button
            onClick={handleAddNote}
            color="primary"
            variant="contained"
            disabled={!noteContent.trim()}
          >
            Add Note
          </Button>
        </DialogActions>
      </Dialog>

      {/* Pause Months Dialog */}
      <Dialog open={pauseDialog} onClose={() => setPauseDialog(false)} maxWidth="sm" fullWidth>
        <DialogTitle>
          <PauseIcon sx={{ mr: 1, verticalAlign: 'middle', color: 'warning.main' }} />
          Pause Loan Deduction
        </DialogTitle>
        <DialogContent>
          <Alert severity="info" sx={{ mb: 2 }}>
            No payroll deduction for the selected month(s). Matching schedule month(s) are marked <strong>Paused</strong> and the same repayment is added at the end of the loan.
          </Alert>
          <Grid container spacing={2} sx={{ mt: 0.5 }}>
            <Grid item xs={12} sm={6}>
              <FormControl fullWidth>
                <InputLabel>Start Month</InputLabel>
                <Select
                  value={pauseData.month}
                  label="Start Month"
                  onChange={(e) => setPauseData((p) => ({ ...p, month: Number(e.target.value) }))}
                >
                  {MONTH_NAMES.map((name, idx) => (
                    <MenuItem key={idx + 1} value={idx + 1}>{name}</MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                type="number"
                label="Start Year"
                value={pauseData.year}
                onChange={(e) => setPauseData((p) => ({ ...p, year: Number(e.target.value) }))}
                inputProps={{ min: 2020, max: 2099 }}
              />
            </Grid>
            <Grid item xs={12}>
              <TextField
                fullWidth
                type="number"
                label="Number of Months to Pause"
                value={pauseData.monthCount}
                onChange={(e) => setPauseData((p) => ({
                  ...p,
                  monthCount: Math.min(36, Math.max(1, Number(e.target.value) || 1))
                }))}
                inputProps={{ min: 1, max: 36 }}
                helperText="Consecutive months from the start date (max 36)"
              />
            </Grid>
            <Grid item xs={12}>
              <Typography variant="body2" color="text.secondary" gutterBottom>
                Months that will be paused:
              </Typography>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                {buildConsecutivePauseMonths(pauseData.month, pauseData.year, pauseData.monthCount).map((p) => (
                  <Chip
                    key={`${p.month}-${p.year}`}
                    label={`${MONTH_NAMES[p.month - 1]} ${p.year}`}
                    size="small"
                    color="warning"
                    variant="outlined"
                  />
                ))}
              </Box>
            </Grid>
            <Grid item xs={12}>
              <TextField
                fullWidth
                label="Reason (optional)"
                value={pauseData.reason}
                onChange={(e) => setPauseData((p) => ({ ...p, reason: e.target.value }))}
                multiline
                rows={2}
              />
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPauseDialog(false)} disabled={pauseSubmitting}>Cancel</Button>
          <Button
            onClick={handlePauseMonth}
            color="warning"
            variant="contained"
            disabled={pauseSubmitting || !pauseData.monthCount}
          >
            {pauseSubmitting
              ? 'Pausing...'
              : `Pause ${pauseData.monthCount} Month${pauseData.monthCount > 1 ? 's' : ''}`}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Deduction Start Month Dialog */}
      <Dialog open={startDialog} onClose={() => setStartDialog(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Change Deduction Start Month</DialogTitle>
        <DialogContent>
          <Alert severity="info" sx={{ mb: 2 }}>
            Payroll will not deduct this loan before the chosen month. The installment schedule is rebuilt to start in that month.
          </Alert>
          <TextField
            fullWidth
            type="month"
            label="Deduction Start Month"
            value={startData.month}
            onChange={(e) => setStartData((p) => ({ ...p, month: e.target.value }))}
            InputLabelProps={{ shrink: true }}
            sx={{ mb: 2 }}
          />
          <TextField
            fullWidth
            multiline
            minRows={2}
            label="Reason (optional)"
            value={startData.reason}
            onChange={(e) => setStartData((p) => ({ ...p, reason: e.target.value }))}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setStartDialog(false)}>Cancel</Button>
          <Button
            variant="contained"
            onClick={handleChangeDeductionStart}
            disabled={startSubmitting || !/^\d{4}-\d{2}$/.test(startData.month)}
          >
            {startSubmitting ? 'Saving…' : 'Save'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Adjust EMI Dialog */}
      <Dialog open={adjustDialog} onClose={() => setAdjustDialog(false)} maxWidth="sm" fullWidth>
        <DialogTitle>
          <AdjustIcon sx={{ mr: 1, verticalAlign: 'middle', color: 'info.main' }} />
          Adjust Monthly EMI
        </DialogTitle>
        <DialogContent>
          <Alert severity="info" sx={{ mb: 2 }}>
            Lower EMI → more remaining months. Higher EMI → fewer remaining months.
            The loan schedule and payroll deduction update automatically.
            Current EMI: <strong>{formatPKR(loan?.monthlyInstallment)}</strong>
            {' · '}
            Outstanding: <strong>{formatPKR(loan?.outstandingBalance)}</strong>
          </Alert>
          <Grid container spacing={2} sx={{ mt: 0.5 }}>
            <Grid item xs={12}>
              <TextField
                fullWidth
                type="number"
                label="New Monthly Installment (Rs)"
                value={adjustData.newAmount}
                onChange={(e) => setAdjustData((d) => ({ ...d, newAmount: e.target.value }))}
                inputProps={{ min: 0 }}
              />
            </Grid>
            <Grid item xs={12}>
              <TextField
                fullWidth
                label="Reason"
                value={adjustData.reason}
                onChange={(e) => setAdjustData((d) => ({ ...d, reason: e.target.value }))}
                multiline
                rows={2}
                placeholder="e.g., Hardship reduction, agreed restructuring..."
              />
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAdjustDialog(false)} disabled={adjustSubmitting}>Cancel</Button>
          <Button
            onClick={handleAdjustInstallment}
            color="info"
            variant="contained"
            disabled={adjustSubmitting || !adjustData.newAmount || Number(adjustData.newAmount) <= 0}
          >
            {adjustSubmitting ? 'Updating...' : 'Update EMI & Schedule'}
          </Button>
        </DialogActions>
      </Dialog>
      <LoanLumpSumDialog
        open={lumpSumDialog}
        loan={loan}
        onClose={() => { setLumpSumDialog(false); setResubmitRequest(null); }}
        onDone={handleLumpSumDone}
        resubmitRequest={resubmitRequest}
      />
      <ActivateDirectLoanDialog loan={activateOpen ? loan : null} onClose={() => setActivateOpen(false)} onDone={workflowDone} />
      <ForwardLoanDialog loan={forwardOpen ? loan : null} onClose={() => setForwardOpen(false)} onDone={workflowDone} />
      {approvalsOpen && (
        <LoanApprovalDialog loan={loan} onClose={() => setApprovalsOpen(false)} onDone={workflowDone} />
      )}
    </Box>
  );
};

export default LoanDetail;

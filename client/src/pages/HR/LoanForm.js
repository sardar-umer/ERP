import React, { useState, useEffect } from 'react';
import {
  Box,
  Typography,
  Paper,
  TextField,
  Button,
  Grid,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  FormControlLabel,
  Switch,
  Divider,
  Card,
  CardContent,
  Alert,
  CircularProgress,
  Stepper,
  Step,
  StepLabel,
  FormHelperText,
  InputAdornment,
  Chip,
  Stack
} from '@mui/material';
import {
  Save as SaveIcon,
  Calculate as CalculateIcon,
  ArrowBack as BackIcon,
  AccountBalance as BankIcon,
  Person as PersonIcon,
  Description as DescriptionIcon
} from '@mui/icons-material';
import { useNavigate, useParams } from 'react-router-dom';
import CostCenterSelect, { isCostCenterRequiredNow, loadCostCenterPolicy } from '../../components/CostCenter/CostCenterSelect';
import { loanService } from '../../services/loanService';
import { formatPKR } from '../../utils/currency';
import api from '../../services/api';
import LoanAttachments, { LOAN_ATTACHMENT_ACCEPT, splitLoanFiles } from '../../components/HR/LoanAttachments';

const steps = ['Basic Information', 'Loan Details', 'Guarantor & Documents'];

/** "YYYY-MM" for an <input type="month"> */
const toMonthInput = (month, year) =>
  month && year ? `${year}-${String(month).padStart(2, '0')}` : '';
/** New loans start deducting from next month unless HR picks another month */
const defaultDeductionStartMonth = () => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() + 1);
  return toMonthInput(d.getMonth() + 1, d.getFullYear());
};

const LoanForm = () => {
  const navigate = useNavigate();
  const { id } = useParams();
  const isEdit = Boolean(id);

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  // Files chosen on the form; uploaded right after the loan is saved
  const [pendingFiles, setPendingFiles] = useState([]);
  const [existingDocs, setExistingDocs] = useState([]);
  const [existingWorkflow, setExistingWorkflow] = useState('');
  const [canDirectApprove, setCanDirectApprove] = useState(false);
  useEffect(() => {
    loanService.getWorkflowMe()
      .then((res) => setCanDirectApprove(Boolean(res?.data?.canDirectApprove)))
      .catch(() => setCanDirectApprove(false));
  }, []);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [activeStep, setActiveStep] = useState(0);
  const [employees, setEmployees] = useState([]);
  const [employeesLoading, setEmployeesLoading] = useState(true);
  // Cost center go-live (Procurement → Store → Cost Center): new loans after it must carry one
  const [costCenterRequired, setCostCenterRequired] = useState(false);
  const [companies, setCompanies] = useState([]);
  useEffect(() => {
    loadCostCenterPolicy().then((p) => setCostCenterRequired(isCostCenterRequiredNow(p))).catch(() => {});
    api.get('/indents/companies').then((r) => setCompanies(r.data?.data || [])).catch(() => setCompanies([]));
  }, []);

  const [formData, setFormData] = useState({
    deductionStartMonth: defaultDeductionStartMonth(),
    employee: '',
    companyId: '',
    costCenter: '',
    loanType: '',
    loanAmount: '',
    donationAmount: '',
    interestRate: '',
    loanTerm: '',
    purpose: '',
    collateral: '',
    collateralValue: '',
    isOngoingLoan: false,
    directApproval: false,
    loanStartDate: '',
    installmentsAlreadyPaid: '',
    guarantor: {
      name: '',
      relationship: '',
      phone: '',
      idCard: ''
    },
    salaryDeduction: {
      enabled: true,
      deductionType: 'Fixed Amount',
      percentage: '',
      fixedAmount: ''
    }
  });

  const [calculatedValues, setCalculatedValues] = useState({
    monthlyInstallment: 0,
    totalPayable: 0,
    totalInterest: 0,
    lastInstallment: 0,
    suggestedEmi: 0,
    paidInstallments: 0,
    paidSoFar: 0,
    remainingBalance: 0
  });
  const [emiManual, setEmiManual] = useState(false);
  const [emiInput, setEmiInput] = useState('');
  const [emiPlanError, setEmiPlanError] = useState('');

  const [errors, setErrors] = useState({});

  useEffect(() => {
    fetchEmployees();
    if (isEdit) {
      fetchLoan();
    }
  }, [isEdit, id]);

  useEffect(() => {
    recalculatePlan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    formData.loanAmount,
    formData.interestRate,
    formData.loanTerm,
    formData.isOngoingLoan,
    formData.installmentsAlreadyPaid,
    emiManual,
    emiInput
  ]);

  const fetchEmployees = async () => {
    try {
      setEmployeesLoading(true);
      const response = await api.get('/hr/employees?limit=1000');
      setEmployees(response.data.data || []);
    } catch (error) {
      console.error('Failed to fetch employees:', error);
      setError('Failed to fetch employees');
    } finally {
      setEmployeesLoading(false);
    }
  };

  const fetchLoan = async () => {
    try {
      setLoading(true);
      const loan = await loanService.getLoanById(id);
      setExistingDocs(loan.documents || []);
      setExistingWorkflow(loan.workflowStatus || '');
      setFormData({
        employee: loan.employee._id,
        companyId: loan.companyId ? String(loan.companyId._id || loan.companyId)
          : String(loan.employee?.placementCompany?._id || loan.employee?.placementCompany || ''),
        costCenter: loan.costCenter ? String(loan.costCenter._id || loan.costCenter) : '',
        loanType: loan.loanType,
        loanAmount: loan.loanAmount,
        donationAmount: loan.donationAmount || '',
        interestRate: loan.interestRate,
        loanTerm: loan.loanTerm,
        purpose: loan.purpose,
        collateral: loan.collateral || '',
        collateralValue: loan.collateralValue || '',
        directApproval: Boolean(loan.directApproval),
        deductionStartMonth: toMonthInput(loan.deductionStartMonth, loan.deductionStartYear),
        guarantor: {
          name: loan.guarantor?.name || '',
          relationship: loan.guarantor?.relationship || '',
          phone: loan.guarantor?.phone || '',
          idCard: loan.guarantor?.idCard || ''
        },
        salaryDeduction: {
          enabled: loan.salaryDeduction?.enabled ?? true,
          deductionType: loan.salaryDeduction?.deductionType || 'Fixed Amount',
          percentage: loan.salaryDeduction?.percentage || '',
          fixedAmount: loan.salaryDeduction?.fixedAmount || ''
        }
      });
      if (loan.emiManuallyAdjusted && loan.monthlyInstallment) {
        setEmiManual(true);
        setEmiInput(String(Math.round(Number(loan.monthlyInstallment) * 100) / 100));
      }
    } catch (error) {
      setError(error.message || 'Failed to fetch loan details');
    } finally {
      setLoading(false);
    }
  };

  const recalculatePlan = () => {
    const principal = parseFloat(formData.loanAmount);
    const rate = formData.interestRate === '' || formData.interestRate == null
      ? NaN
      : parseFloat(formData.interestRate);
    const time = parseInt(formData.loanTerm, 10);

    if (!principal || principal <= 0 || !time || time <= 0 || Number.isNaN(rate) || rate < 0) {
      setCalculatedValues({
        monthlyInstallment: 0,
        totalPayable: 0,
        totalInterest: 0,
        lastInstallment: 0,
        suggestedEmi: 0,
        paidInstallments: 0,
        paidSoFar: 0,
        remainingBalance: 0
      });
      setEmiPlanError('');
      return;
    }

    const suggested = Math.round(loanService.calculateEMI(principal, rate, time) * 100) / 100;
    const emiToUse = emiManual
      ? Math.max(0, parseFloat(emiInput) || 0)
      : suggested;

    if (!emiManual) {
      setEmiInput(String(suggested || ''));
    }

    const plan = loanService.previewInstallmentPlan(principal, rate, time, emiToUse);
    setEmiPlanError(plan.valid ? '' : (plan.error || ''));

    const paidCount = formData.isOngoingLoan
      ? Math.min(Math.max(0, parseInt(formData.installmentsAlreadyPaid, 10) || 0), time)
      : 0;

    // Derive paid amount from EMI count (last installment may differ)
    let paidSoFar = 0;
    if (paidCount > 0 && plan.valid) {
      const regularMonths = Math.max(0, time - 1);
      const fullRegular = Math.min(paidCount, regularMonths);
      paidSoFar += fullRegular * emiToUse;
      if (paidCount > regularMonths) {
        paidSoFar += Number(plan.lastInstallment) || 0;
      }
      paidSoFar = Math.round(paidSoFar * 100) / 100;
    }

    setCalculatedValues({
      monthlyInstallment: emiToUse,
      totalPayable: plan.totalPayable,
      totalInterest: plan.totalInterest,
      lastInstallment: plan.lastInstallment,
      suggestedEmi: suggested,
      paidInstallments: paidCount,
      paidSoFar,
      remainingBalance: Math.max(0, (plan.totalPayable || 0) - paidSoFar)
    });
  };

  const handleEmiChange = (value) => {
    setEmiManual(true);
    setEmiInput(value);
  };

  const handleUseSuggestedEmi = () => {
    setEmiManual(false);
    setEmiInput(String(calculatedValues.suggestedEmi || ''));
  };

  const handleInputChange = (field, value) => {
    setFormData(prev => {
      const next = { ...prev, [field]: value };
      // Picking the employee fills in their company (HR may change it)
      if (field === 'employee') {
        const emp = (employees || []).find((e) => String(e._id) === String(value));
        const empCompany = String(emp?.placementCompany?._id || emp?.placementCompany || '');
        if (empCompany) next.companyId = empCompany;
      }
      return next;
    });

    // Clear field-specific errors
    if (errors[field]) {
      setErrors(prev => ({
        ...prev,
        [field]: ''
      }));
    }
  };

  const handleGuarantorChange = (field, value) => {
    setFormData(prev => ({
      ...prev,
      guarantor: {
        ...prev.guarantor,
        [field]: value
      }
    }));
  };

  const handleSalaryDeductionChange = (field, value) => {
    setFormData(prev => ({
      ...prev,
      salaryDeduction: {
        ...prev.salaryDeduction,
        [field]: value
      }
    }));
  };

  const validateStep = (step) => {
    const newErrors = {};

    switch (step) {
      case 0: // Basic Information
        if (!formData.employee) newErrors.employee = 'Employee is required';
        if (!formData.isOngoingLoan && !formData.companyId) newErrors.companyId = 'Company is required';
        if (!formData.loanType) newErrors.loanType = 'Loan type is required';
        if (!formData.purpose || formData.purpose.trim() === '') {
          newErrors.purpose = 'Loan purpose is required';
        }
        break;

      case 1: // Loan Details
        if (!formData.loanAmount || formData.loanAmount < 1000) {
          newErrors.loanAmount = 'Loan amount must be at least 1,000 PKR';
        }
        if (!formData.isOngoingLoan && (Number(formData.donationAmount) < 0 || Number(formData.donationAmount) > 10000000)) {
          newErrors.donationAmount = 'Donation must be between 0 and 10,000,000 PKR';
        }
        if (formData.interestRate === '' || formData.interestRate == null || Number(formData.interestRate) < 0) {
          newErrors.interestRate = 'Interest rate must be 0 or greater';
        }
        if (!formData.loanTerm || formData.loanTerm < 1 || formData.loanTerm > 120) {
          newErrors.loanTerm = 'Loan term must be between 1 and 120 months';
        }
        if (!calculatedValues.monthlyInstallment || calculatedValues.monthlyInstallment <= 0) {
          newErrors.monthlyInstallment = 'Monthly EMI must be greater than zero';
        }
        if (emiPlanError) {
          newErrors.monthlyInstallment = emiPlanError;
        }
        if (!formData.isOngoingLoan && !/^\d{4}-\d{2}$/.test(formData.deductionStartMonth || '')) {
          newErrors.deductionStartMonth = 'Choose the month payroll deduction starts';
        }
        if (formData.isOngoingLoan) {
          if (!formData.loanStartDate) {
            newErrors.loanStartDate = 'Start date is required for ongoing loans';
          }
          const paidCount = parseInt(formData.installmentsAlreadyPaid, 10);
          const term = parseInt(formData.loanTerm, 10) || 0;
          if (
            formData.installmentsAlreadyPaid === '' ||
            Number.isNaN(paidCount) ||
            paidCount < 0
          ) {
            newErrors.installmentsAlreadyPaid = 'Enter how many EMIs are already paid (0 if none)';
          } else if (term > 0 && paidCount > term) {
            newErrors.installmentsAlreadyPaid = `Cannot exceed loan term (${term} months)`;
          }
        }
        break;

      case 2: // Guarantor & Documents
        if (!formData.guarantor.name) newErrors['guarantor.name'] = 'Guarantor name is required';
        if (!formData.guarantor.relationship) {
          newErrors['guarantor.relationship'] = 'Relationship is required';
        }
        if (!formData.guarantor.phone) {
          newErrors['guarantor.phone'] = 'Guarantor phone is required';
        }
        break;

      default:
        break;
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleNext = () => {
    if (validateStep(activeStep)) {
      setActiveStep(prev => prev + 1);
    }
  };

  const handleBack = () => {
    setActiveStep(prev => prev - 1);
  };

  const handleSubmit = async () => {
    if (!validateStep(activeStep)) {
      return;
    }
    // Checked here, not on step 1: whether the loan is ongoing (no cost center needed) is chosen on step 2
    if (costCenterRequired && !formData.isOngoingLoan && !formData.costCenter) {
      setErrors((prev) => ({ ...prev, costCenter: 'Cost center is required' }));
      setError('Select the cost center this loan is charged to (Basic Information).');
      setActiveStep(0);
      return;
    }

    try {
      setSaving(true);
      setError('');
      setSuccess('');

      const loanData = {
        ...formData,
        donationAmount: formData.isOngoingLoan ? 0 : (Number(formData.donationAmount) || 0),
        monthlyInstallment: calculatedValues.monthlyInstallment,
        totalPayable: calculatedValues.totalPayable,
        emiManuallyAdjusted: emiManual,
        isOngoingLoan: Boolean(formData.isOngoingLoan),
        directApproval: !formData.isOngoingLoan && Boolean(formData.directApproval),
        loanStartDate: formData.isOngoingLoan ? formData.loanStartDate : undefined,
        deductionStartMonth: formData.deductionStartMonth || undefined,
        installmentsAlreadyPaid: formData.isOngoingLoan
          ? (parseInt(formData.installmentsAlreadyPaid, 10) || 0)
          : 0
      };

      let savedId = id;
      if (isEdit) {
        await loanService.updateLoan(id, loanData);
        setSuccess('Loan application updated successfully');
      } else {
        const created = await loanService.createLoan(loanData);
        savedId = created?.loan?._id;
        setSuccess(
          formData.isOngoingLoan
            ? 'Ongoing loan imported successfully'
            : formData.directApproval
              ? 'Direct Approval loan saved in Draft — open it and click Send to GM HR'
              : 'Loan application submitted successfully'
        );
      }

      if (pendingFiles.length && savedId) {
        try {
          await loanService.uploadDocuments(savedId, pendingFiles);
          setPendingFiles([]);
        } catch (uploadErr) {
          // Loan is saved; tell HR the files did not go so they can add them from the loan page
          setError(`Loan saved, but attachments were not uploaded: ${uploadErr.message || uploadErr}. Add them from the loan's page.`);
        }
      }

      setTimeout(() => {
        navigate('/hr/loans');
      }, 2000);
    } catch (error) {
      setError(error.message || 'Failed to save loan application');
    } finally {
      setSaving(false);
    }
  };

  const renderStepContent = (step) => {
    switch (step) {
      case 0:
        return (
          <Grid container spacing={3}>
            <Grid item xs={12} md={6}>
              <FormControl fullWidth error={!!errors.employee}>
                <InputLabel>Employee</InputLabel>
                <Select
                  value={formData.employee}
                  label="Employee"
                  onChange={(e) => handleInputChange('employee', e.target.value)}
                  disabled={employeesLoading}
                >
                  {employeesLoading ? (
                    <MenuItem disabled>Loading employees...</MenuItem>
                  ) : (employees || []).length === 0 ? (
                    <MenuItem disabled>No employees found</MenuItem>
                  ) : (
                    (employees || []).map((employee) => (
                      <MenuItem key={employee._id} value={employee._id}>
                        {employee.employeeId} - {employee.firstName} {employee.lastName}
                      </MenuItem>
                    ))
                  )}
                </Select>
                {errors.employee && <FormHelperText>{errors.employee}</FormHelperText>}
              </FormControl>
            </Grid>

            <Grid item xs={12} md={6}>
              <FormControl fullWidth error={!!errors.loanType}>
                <InputLabel>Loan Type</InputLabel>
                <Select
                  value={formData.loanType}
                  label="Loan Type"
                  onChange={(e) => handleInputChange('loanType', e.target.value)}
                >
                  {loanService.getLoanTypeOptions().map(option => (
                    <MenuItem key={option.value} value={option.value}>
                      {option.label}
                    </MenuItem>
                  ))}
                </Select>
                {errors.loanType && <FormHelperText>{errors.loanType}</FormHelperText>}
              </FormControl>
            </Grid>

            <Grid item xs={12} md={6}>
              <FormControl fullWidth required error={!!errors.companyId}>
                <InputLabel>Company (pays it)</InputLabel>
                <Select
                  value={formData.companyId}
                  label="Company (pays it)"
                  onChange={(e) => handleInputChange('companyId', e.target.value)}
                >
                  {companies.length === 0 && <MenuItem disabled value="">Loading companies…</MenuItem>}
                  {companies.map((c) => <MenuItem key={c._id} value={String(c._id)}>{c.name}</MenuItem>)}
                </Select>
                <FormHelperText>{errors.companyId || "Filled from the employee's company — Finance pays the loan from it"}</FormHelperText>
              </FormControl>
            </Grid>

            <Grid item xs={12} md={6}>
              <CostCenterSelect
                value={formData.costCenter}
                onChange={(ccId) => handleInputChange('costCenter', ccId || '')}
                companyId={formData.companyId || undefined}
                disabled={!formData.companyId}
                required={formData.isOngoingLoan ? false : undefined}
                error={!!errors.costCenter}
                helperText={errors.costCenter || (!formData.companyId
                  ? 'Pick the company first'
                  : formData.isOngoingLoan ? 'Optional for an ongoing loan (it is not paid by Finance)' : undefined)}
              />
            </Grid>

            <Grid item xs={12}>
              <TextField
                fullWidth
                multiline
                rows={4}
                label="Loan Purpose"
                value={formData.purpose}
                onChange={(e) => handleInputChange('purpose', e.target.value)}
                error={!!errors.purpose}
                helperText={errors.purpose}
                placeholder="Please describe the purpose of this loan..."
              />
            </Grid>
          </Grid>
        );

      case 1:
        return (
          <Grid container spacing={3}>
            <Grid item xs={12} md={4}>
              <TextField
                fullWidth
                type="number"
                label="Loan Amount (PKR)"
                value={formData.loanAmount}
                onChange={(e) => handleInputChange('loanAmount', e.target.value)}
                error={!!errors.loanAmount}
                helperText={errors.loanAmount}
                InputProps={{
                  startAdornment: <InputAdornment position="start">₨</InputAdornment>,
                }}
              />
            </Grid>

            {!formData.isOngoingLoan && (
              <Grid item xs={12} md={4}>
                <TextField
                  fullWidth
                  type="number"
                  label="Donation (PKR, optional)"
                  value={formData.donationAmount}
                  onChange={(e) => handleInputChange('donationAmount', e.target.value)}
                  error={!!errors.donationAmount}
                  helperText={errors.donationAmount
                    || (Number(formData.donationAmount) > 0
                      ? `Not recovered. Employee receives ${formatPKR((Number(formData.loanAmount) || 0) + Number(formData.donationAmount))} in total`
                      : 'Given by the company with the loan — never deducted from salary')}
                  inputProps={{ min: 0 }}
                  InputProps={{
                    startAdornment: <InputAdornment position="start">₨</InputAdornment>,
                  }}
                />
              </Grid>
            )}

            <Grid item xs={12} md={4}>
              <TextField
                fullWidth
                type="number"
                label="Interest Rate (%)"
                value={formData.interestRate}
                onChange={(e) => handleInputChange('interestRate', e.target.value)}
                error={!!errors.interestRate}
                helperText={errors.interestRate}
                InputProps={{
                  endAdornment: <InputAdornment position="end">%</InputAdornment>,
                }}
              />
            </Grid>

            <Grid item xs={12} md={4}>
              <TextField
                fullWidth
                type="number"
                label="Loan Term (Months)"
                value={formData.loanTerm}
                onChange={(e) => handleInputChange('loanTerm', e.target.value)}
                error={!!errors.loanTerm}
                helperText={errors.loanTerm}
                InputProps={{
                  endAdornment: <InputAdornment position="end">months</InputAdornment>,
                }}
              />
            </Grid>

            <Grid item xs={12} md={4}>
              <TextField
                fullWidth
                type="month"
                label="Deduction Start Month"
                value={formData.deductionStartMonth || ''}
                onChange={(e) => handleInputChange('deductionStartMonth', e.target.value)}
                error={!!errors.deductionStartMonth}
                helperText={
                  errors.deductionStartMonth ||
                  (formData.isOngoingLoan
                    ? 'First payroll month for the installment — leave blank to use the Loan Start Date month'
                    : 'First payroll month the installment is deducted — no deduction before this month')
                }
                InputLabelProps={{ shrink: true }}
              />
            </Grid>

            <Grid item xs={12}>
              <Card sx={{ bgcolor: 'grey.50' }}>
                <CardContent>
                  <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1} sx={{ mb: 2 }}>
                    <Typography variant="h6">
                      <CalculateIcon sx={{ mr: 1, verticalAlign: 'middle' }} />
                      Loan Calculation Summary
                    </Typography>
                    {emiManual && (
                      <Chip size="small" color="warning" label="Custom EMI" />
                    )}
                  </Stack>

                  <Grid container spacing={2}>
                    <Grid item xs={12} sm={6} md={3}>
                      <TextField
                        fullWidth
                        type="number"
                        label="Monthly EMI"
                        value={emiInput}
                        onChange={(e) => handleEmiChange(e.target.value)}
                        error={!!errors.monthlyInstallment || !!emiPlanError}
                        helperText={
                          errors.monthlyInstallment ||
                          emiPlanError ||
                          (emiManual
                            ? 'Editable — last installment will auto-balance'
                            : `Suggested ${formatPKR(calculatedValues.suggestedEmi)} — edit to customize`)
                        }
                        InputProps={{
                          startAdornment: <InputAdornment position="start">₨</InputAdornment>,
                        }}
                      />
                      {emiManual && calculatedValues.suggestedEmi > 0 && (
                        <Button size="small" sx={{ mt: 0.5 }} onClick={handleUseSuggestedEmi}>
                          Use calculated EMI ({formatPKR(calculatedValues.suggestedEmi)})
                        </Button>
                      )}
                    </Grid>
                    <Grid item xs={12} sm={6} md={3}>
                      <Typography variant="body2" color="text.secondary">
                        Last Installment
                      </Typography>
                      <Typography variant="h6" color={
                        Math.abs((calculatedValues.lastInstallment || 0) - (calculatedValues.monthlyInstallment || 0)) > 0.5
                          ? 'warning.main'
                          : 'text.primary'
                      }>
                        {formatPKR(calculatedValues.lastInstallment)}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        Auto-adjusted to fit loan amount
                      </Typography>
                    </Grid>
                    <Grid item xs={12} sm={6} md={3}>
                      <Typography variant="body2" color="text.secondary">
                        Total Payable
                      </Typography>
                      <Typography variant="h6" color="secondary">
                        {formatPKR(calculatedValues.totalPayable)}
                      </Typography>
                    </Grid>
                    <Grid item xs={12} sm={6} md={3}>
                      <Typography variant="body2" color="text.secondary">
                        Total Interest
                      </Typography>
                      <Typography variant="h6" color="error">
                        {formatPKR(calculatedValues.totalInterest)}
                      </Typography>
                    </Grid>
                  </Grid>

                  {formData.loanTerm > 1 && calculatedValues.monthlyInstallment > 0 && (
                    <Alert severity="info" sx={{ mt: 2 }}>
                      Months 1–{Math.max(1, Number(formData.loanTerm) - 1)}: <strong>{formatPKR(calculatedValues.monthlyInstallment)}</strong>
                      {' · '}
                      Month {formData.loanTerm}: <strong>{formatPKR(calculatedValues.lastInstallment)}</strong>
                      {' '}(balances remaining principal)
                    </Alert>
                  )}
                </CardContent>
              </Card>
            </Grid>

            <Grid item xs={12}>
              <Card
                variant="outlined"
                sx={{
                  borderColor: formData.isOngoingLoan ? 'warning.main' : 'divider',
                  bgcolor: formData.isOngoingLoan ? 'warning.50' : 'background.paper'
                }}
              >
                <CardContent>
                  <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1}>
                    <Box>
                      <Typography variant="h6" fontWeight={700}>
                        Already Ongoing Loan
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        Turn on if this loan is already running outside the system — import history and continue from here.
                      </Typography>
                    </Box>
                    <FormControlLabel
                      control={
                        <Switch
                          checked={Boolean(formData.isOngoingLoan)}
                          onChange={(e) => {
                            const on = e.target.checked;
                            handleInputChange('isOngoingLoan', on);
                            // Ongoing imports take their start month from Loan Start Date unless HR sets one
                            handleInputChange('deductionStartMonth', on ? '' : defaultDeductionStartMonth());
                            if (on && !formData.purpose) {
                              handleInputChange('purpose', 'Existing ongoing loan imported into system');
                            }
                          }}
                          color="warning"
                        />
                      }
                      label={formData.isOngoingLoan ? 'Ongoing' : 'New application'}
                    />
                  </Stack>

                  {formData.isOngoingLoan && (
                    <Box sx={{ mt: 2 }}>
                      <Alert severity="warning" sx={{ mb: 2 }}>
                        This will create the loan as <strong>Active / Already going on</strong>.
                        The first N EMIs will be marked Paid; paid amount is calculated automatically.
                      </Alert>
                      <Grid container spacing={2}>
                        <Grid item xs={12} sm={6}>
                          <TextField
                            fullWidth
                            type="date"
                            label="Loan Start Date"
                            value={formData.loanStartDate}
                            onChange={(e) => handleInputChange('loanStartDate', e.target.value)}
                            error={!!errors.loanStartDate}
                            helperText={errors.loanStartDate || 'When EMI deductions originally started'}
                            InputLabelProps={{ shrink: true }}
                          />
                        </Grid>
                        <Grid item xs={12} sm={6}>
                          <TextField
                            fullWidth
                            type="number"
                            label="EMIs Already Paid"
                            value={formData.installmentsAlreadyPaid}
                            onChange={(e) => handleInputChange('installmentsAlreadyPaid', e.target.value)}
                            error={!!errors.installmentsAlreadyPaid}
                            helperText={
                              errors.installmentsAlreadyPaid ||
                              `How many monthly EMIs paid so far (0–${formData.loanTerm || 'term'})`
                            }
                            inputProps={{ min: 0, max: Number(formData.loanTerm) || 120, step: 1 }}
                          />
                        </Grid>
                        <Grid item xs={12} sm={4}>
                          <Typography variant="caption" color="text.secondary">EMIs paid</Typography>
                          <Typography variant="subtitle1" fontWeight={700}>
                            {calculatedValues.paidInstallments} / {formData.loanTerm || 0}
                          </Typography>
                        </Grid>
                        <Grid item xs={12} sm={4}>
                          <Typography variant="caption" color="text.secondary">Paid so far (auto)</Typography>
                          <Typography variant="subtitle1" fontWeight={700}>
                            {formatPKR(calculatedValues.paidSoFar)}
                          </Typography>
                        </Grid>
                        <Grid item xs={12} sm={4}>
                          <Typography variant="caption" color="text.secondary">Remaining balance</Typography>
                          <Typography variant="subtitle1" fontWeight={700} color="warning.dark">
                            {formatPKR(calculatedValues.remainingBalance)}
                          </Typography>
                        </Grid>
                      </Grid>
                    </Box>
                  )}
                </CardContent>
              </Card>
            </Grid>

            {canDirectApprove && !formData.isOngoingLoan
              && (!isEdit || ['', 'Draft', 'Returned'].includes(existingWorkflow)) && (
              <Grid item xs={12}>
                <Card
                  variant="outlined"
                  sx={{
                    borderColor: formData.directApproval ? 'success.main' : 'divider',
                    bgcolor: formData.directApproval ? 'success.50' : 'background.paper'
                  }}
                >
                  <CardContent>
                    <Stack direction="row" justifyContent="space-between" alignItems="center" flexWrap="wrap" gap={1}>
                      <Box>
                        <Typography variant="h6" fontWeight={700}>
                          Loan – Direct Approval
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                          Only GM HR approves (no CEO). The loan is saved in Draft and you send it to GM HR from there.
                        </Typography>
                      </Box>
                      <FormControlLabel
                        control={
                          <Switch
                            checked={Boolean(formData.directApproval)}
                            onChange={(e) => handleInputChange('directApproval', e.target.checked)}
                            color="success"
                          />
                        }
                        label={formData.directApproval ? 'Direct Approval' : 'Normal approval'}
                      />
                    </Stack>
                    {formData.directApproval && (
                      <Alert severity="success" sx={{ mt: 2 }}>
                        After saving, open the loan and click <strong>Send to GM HR</strong>. When GM HR approves, it goes to
                        Finance for payment, and installments are deducted from payroll after Finance pays.
                      </Alert>
                    )}
                  </CardContent>
                </Card>
              </Grid>
            )}

            <Grid item xs={12} md={6}>
              <TextField
                fullWidth
                label="Collateral Description"
                value={formData.collateral}
                onChange={(e) => handleInputChange('collateral', e.target.value)}
                placeholder="Optional: Describe any collateral provided"
              />
            </Grid>

            <Grid item xs={12} md={6}>
              <TextField
                fullWidth
                type="number"
                label="Collateral Value (PKR)"
                value={formData.collateralValue}
                onChange={(e) => handleInputChange('collateralValue', e.target.value)}
                InputProps={{
                  startAdornment: <InputAdornment position="start">₨</InputAdornment>,
                }}
              />
            </Grid>

            <Grid item xs={12}>
              <Divider sx={{ my: 2 }} />
              <Typography variant="h6" gutterBottom>
                <BankIcon sx={{ mr: 1, verticalAlign: 'middle' }} />
                Salary Deduction Settings
              </Typography>

              <FormControlLabel
                control={
                  <Switch
                    checked={formData.salaryDeduction.enabled}
                    onChange={(e) => handleSalaryDeductionChange('enabled', e.target.checked)}
                  />
                }
                label="Enable salary deduction for loan repayment"
              />

              {formData.salaryDeduction.enabled && (
                <Grid container spacing={2} sx={{ mt: 1 }}>
                  <Grid item xs={12} md={4}>
                    <FormControl fullWidth>
                      <InputLabel>Deduction Type</InputLabel>
                      <Select
                        value={formData.salaryDeduction.deductionType}
                        label="Deduction Type"
                        onChange={(e) => handleSalaryDeductionChange('deductionType', e.target.value)}
                      >
                        <MenuItem value="Fixed Amount">Fixed Amount</MenuItem>
                        <MenuItem value="Percentage">Percentage</MenuItem>
                      </Select>
                    </FormControl>
                  </Grid>
                  <Grid item xs={12} md={4}>
                    <TextField
                      fullWidth
                      type="number"
                      label={formData.salaryDeduction.deductionType === 'Percentage' ? 'Percentage (%)' : 'Fixed Amount (PKR)'}
                      value={formData.salaryDeduction.deductionType === 'Percentage' ? formData.salaryDeduction.percentage : formData.salaryDeduction.fixedAmount}
                      onChange={(e) => {
                        const field = formData.salaryDeduction.deductionType === 'Percentage' ? 'percentage' : 'fixedAmount';
                        handleSalaryDeductionChange(field, e.target.value);
                      }}
                      InputProps={{
                        startAdornment: formData.salaryDeduction.deductionType === 'Percentage' ?
                          <InputAdornment position="start">%</InputAdornment> :
                          <InputAdornment position="start">₨</InputAdornment>,
                      }}
                    />
                  </Grid>
                </Grid>
              )}
            </Grid>
          </Grid>
        );

      case 2:
        return (
          <Grid container spacing={3}>
            <Grid item xs={12}>
              <Typography variant="h6" gutterBottom>
                <PersonIcon sx={{ mr: 1, verticalAlign: 'middle' }} />
                Guarantor Information
              </Typography>
            </Grid>

            <Grid item xs={12} md={6}>
              <TextField
                fullWidth
                label="Guarantor Name"
                value={formData.guarantor.name}
                onChange={(e) => handleGuarantorChange('name', e.target.value)}
                error={!!errors['guarantor.name']}
                helperText={errors['guarantor.name']}
              />
            </Grid>

            <Grid item xs={12} md={6}>
              <TextField
                fullWidth
                label="Relationship"
                value={formData.guarantor.relationship}
                onChange={(e) => handleGuarantorChange('relationship', e.target.value)}
                error={!!errors['guarantor.relationship']}
                helperText={errors['guarantor.relationship']}
                placeholder="e.g., Father, Brother, Friend"
              />
            </Grid>

            <Grid item xs={12} md={6}>
              <TextField
                fullWidth
                label="Phone Number"
                value={formData.guarantor.phone}
                onChange={(e) => handleGuarantorChange('phone', e.target.value)}
                error={!!errors['guarantor.phone']}
                helperText={errors['guarantor.phone']}
              />
            </Grid>

            <Grid item xs={12} md={6}>
              <TextField
                fullWidth
                label="ID Card Number"
                value={formData.guarantor.idCard}
                onChange={(e) => handleGuarantorChange('idCard', e.target.value)}
              />
            </Grid>

            <Grid item xs={12}>
              <Divider sx={{ my: 2 }} />
              <Typography variant="h6" gutterBottom>
                <DescriptionIcon sx={{ mr: 1, verticalAlign: 'middle' }} />
                Required Documents
              </Typography>
              <Box sx={{ p: 2, bgcolor: 'grey.50', borderRadius: 1 }}>
                <Typography variant="body2" color="text.secondary">
                  The following documents will be required for loan processing:
                </Typography>
                <Box sx={{ mt: 1 }}>
                  <Chip label="Employee ID Card" size="small" sx={{ mr: 1, mb: 1 }} />
                  <Chip label="Salary Slip (Last 3 months)" size="small" sx={{ mr: 1, mb: 1 }} />
                  <Chip label="Bank Statement" size="small" sx={{ mr: 1, mb: 1 }} />
                  <Chip label="Guarantor ID Card" size="small" sx={{ mr: 1, mb: 1 }} />
                  <Chip label="Purpose Documentation" size="small" sx={{ mr: 1, mb: 1 }} />
                </Box>
              </Box>
            </Grid>

            <Grid item xs={12}>
              <Typography variant="subtitle1" gutterBottom>Attachments</Typography>
              {isEdit && (
                <Box sx={{ mb: 1.5 }}>
                  <LoanAttachments
                    loanId={id}
                    documents={existingDocs}
                    canDelete={!['Pending HOD HR', 'Pending AVP', 'Forwarded to CEO'].includes(existingWorkflow)}
                    onChange={setExistingDocs}
                    onError={setError}
                  />
                </Box>
              )}
              <Button variant="outlined" component="label" startIcon={<DescriptionIcon />}>
                Choose files
                <input
                  type="file"
                  hidden
                  multiple
                  accept={LOAN_ATTACHMENT_ACCEPT}
                  onChange={(e) => {
                    const { ok, tooBig } = splitLoanFiles(e.target.files);
                    if (tooBig.length) setError(`Over 10 MB, not added: ${tooBig.map((f) => f.name).join(', ')}`);
                    setPendingFiles((prev) => [...prev, ...ok].slice(0, 10));
                    e.target.value = '';
                  }}
                />
              </Button>
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                PDF, image, Word or Excel — up to 10 MB each. Uploaded when you save the loan.
              </Typography>
              {pendingFiles.length > 0 && (
                <Box sx={{ mt: 1 }}>
                  {pendingFiles.map((f, i) => (
                    <Chip
                      key={`${f.name}-${i}`}
                      label={`${f.name} (${Math.max(1, Math.round(f.size / 1024))} KB)`}
                      size="small"
                      onDelete={() => setPendingFiles((prev) => prev.filter((_, j) => j !== i))}
                      sx={{ mr: 1, mb: 1 }}
                    />
                  ))}
                </Box>
              )}
            </Grid>
          </Grid>
        );

      default:
        return null;
    }
  };

  if (loading) {
    return (
      <Box display="flex" justifyContent="center" alignItems="center" minHeight="400px">
        <CircularProgress />
      </Box>
    );
  }

  return (
    <Box sx={{ p: 3 }}>
      <Box display="flex" alignItems="center" mb={3}>
        <Button
          startIcon={<BackIcon />}
          onClick={() => navigate('/hr/loans')}
          sx={{ mr: 2 }}
        >
          Back
        </Button>
        <Typography variant="h4" component="h1">
          {isEdit ? 'Edit Loan Application' : 'New Loan Application'}
        </Typography>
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

      <Paper sx={{ p: 3 }}>
        <Stepper activeStep={activeStep} sx={{ mb: 4 }}>
          {steps.map((label) => (
            <Step key={label}>
              <StepLabel>{label}</StepLabel>
            </Step>
          ))}
        </Stepper>

        {renderStepContent(activeStep)}

        <Box sx={{ display: 'flex', justifyContent: 'space-between', mt: 4 }}>
          <Button
            disabled={activeStep === 0}
            onClick={handleBack}
          >
            Back
          </Button>

          <Box>
            {activeStep === steps.length - 1 ? (
              <Button
                variant="contained"
                onClick={handleSubmit}
                disabled={saving}
                startIcon={saving ? <CircularProgress size={20} /> : <SaveIcon />}
              >
                {saving ? 'Saving...' : (isEdit ? 'Update Application' : 'Submit Application')}
              </Button>
            ) : (
              <Button
                variant="contained"
                onClick={handleNext}
              >
                Next
              </Button>
            )}
          </Box>
        </Box>
      </Paper>
    </Box>
  );
};

export default LoanForm; 
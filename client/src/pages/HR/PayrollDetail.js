import { advanceSplitOf, advanceBalanceLabel } from '../../utils/advanceSalarySplit';
import GivenInAdvanceBadge from '../../components/HR/GivenInAdvanceBadge';
import AdvanceGivenBox from '../../components/HR/AdvanceGivenBox';
import React, { useState, useEffect } from 'react';
import {
  Box,
  Typography,
  Card,
  CardContent,
  Grid,
  Chip,
  Button,
  CircularProgress,
  Alert,
  Divider,
  Avatar,
  Paper,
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
  IconButton,
  TablePagination,
  Snackbar
} from '@mui/material';
import {
  ArrowBack as ArrowBackIcon,
  Edit as EditIcon,
  Payment as PaymentIcon,
  Cancel as CancelIcon,
  Download as DownloadIcon,
  Print as PrintIcon,
  Receipt as ReceiptIcon,
  Close as CloseIcon,
  CheckCircle
} from '@mui/icons-material';
import { useParams, useNavigate } from 'react-router-dom';
import { format } from 'date-fns';
import { formatPKR } from '../../utils/currency';
import { vehicleAllowanceAmount, fuelAllowanceAmount } from '../../utils/allowanceHelpers';
import api from '../../services/api';
import PayrollProrationBadge from '../../components/HR/PayrollProrationBadge';
import PayrollApprovalAuthorityTable from '../../components/HR/PayrollApprovalAuthorityTable';
import {
  getPayrollStatusColor,
  getPayrollStatusLabel,
  isPayrollHeld,
  payrollHoldTooltip,
  isPayrollFinalApprovedStatus,
  PAYROLL_FINANCE_APPROVED_STATUS
} from '../../utils/payrollStatusHelpers';
import { displayBasicSalary } from '../../utils/payrollDisplay';
import { payslipFileName } from '../../utils/payslipPreviewUtils';

const PayrollDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const [payroll, setPayroll] = useState(null);
  const [employee, setEmployee] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [downloadLoading, setDownloadLoading] = useState(false);
  const [downloadSuccess, setDownloadSuccess] = useState(false);
  const [monthlyApproval, setMonthlyApproval] = useState(null);
  
  // Modal states for attendance history
  const [attendanceModalOpen, setAttendanceModalOpen] = useState(false);
  const [attendanceHistory, setAttendanceHistory] = useState([]);
  const [attendanceLoading, setAttendanceLoading] = useState(false);
  const [attendanceError, setAttendanceError] = useState(null);
  const [attendancePage, setAttendancePage] = useState(0);
  const [attendanceRowsPerPage, setAttendanceRowsPerPage] = useState(20);

  // Modal states for leave data
  const [leaveModalOpen, setLeaveModalOpen] = useState(false);
  const [leaveData, setLeaveData] = useState([]);
  const [leaveLoading, setLeaveLoading] = useState(false);
  const [leaveError, setLeaveError] = useState(null);
  const [leavePage, setLeavePage] = useState(0);
  const [leaveRowsPerPage, setLeaveRowsPerPage] = useState(20);

  useEffect(() => {
    fetchPayrollDetail();
  }, [id]);

  const fetchPayrollDetail = async () => {
    try {
      setLoading(true);
      const response = await api.get(`/payroll/${id}`);
      const payrollData = response.data.data;
      setPayroll(payrollData);

      if (payrollData?.month && payrollData?.year) {
        try {
          const approvalResponse = await api.get(
            `/payroll/monthly-approval/${payrollData.month}/${payrollData.year}`
          );
          setMonthlyApproval(approvalResponse.data?.data || null);
        } catch (approvalError) {
          console.error('Error fetching monthly payroll approval:', approvalError);
          setMonthlyApproval(null);
        }
      }
      
      // Also fetch employee details
      if (payrollData.employee) {
        try {
          const employeeResponse = await api.get(`/hr/employees/${payrollData.employee._id || payrollData.employee}`);
          setEmployee(employeeResponse.data.data);
        } catch (employeeError) {
          console.error('Error fetching employee details:', employeeError);
        }
      }
    } catch (error) {
      console.error('Error fetching payroll details:', error);
      setError('Failed to fetch payroll details');
    } finally {
      setLoading(false);
    }
  };

  const handleEdit = () => {
    navigate(`/hr/payroll/${id}/edit`);
  };

  const handleMarkAsPaid = async () => {
    try {
      setActionLoading(true);
      const res = await api.patch(`/payroll/${id}/mark-paid`);
      // Loan installment not recorded: the salary was deducted but the loan was not reduced — say so
      if (res.data?.loanWarnings?.length) window.alert(res.data.message);
      await fetchPayrollDetail();
    } catch (error) {
      console.error('Error marking payroll as paid:', error);
    } finally {
      setActionLoading(false);
    }
  };

  const handleMarkAsUnpaid = async () => {
    try {
      setActionLoading(true);
      await api.patch(`/payroll/${id}/mark-unpaid`);
      await fetchPayrollDetail();
    } catch (error) {
      console.error('Error marking payroll as unpaid:', error);
    } finally {
      setActionLoading(false);
    }
  };

  const handleGeneratePayslip = async () => {
    try {
      setDownloadLoading(true);
      setDownloadSuccess(false);
      
      // Make request to generate payslip and get PDF
      const response = await api.post(`/payroll/${id}/generate-payslip`, {}, {
        responseType: 'blob' // Important for PDF download
      });
      
      // Create blob URL for the PDF
      const blob = new Blob([response.data], { type: 'application/pdf' });
      const url = window.URL.createObjectURL(blob);
      
      // Create download link
      const link = document.createElement('a');
      link.href = url;
      
      // Extract filename from response headers or use default
      const contentDisposition = response.headers['content-disposition'];
      // Employee ID name from this payroll (does not depend on the server header)
      let filename = payroll?.employee?.employeeId
        ? payslipFileName({ employeeId: payroll.employee.employeeId })
        : 'payslip.pdf';
      if (contentDisposition) {
        const filenameMatch = contentDisposition.match(/filename="(.+)"/);
        if (filenameMatch) {
          filename = filenameMatch[1];
        }
      }
      
      link.download = filename;
      
      // Trigger download
      document.body.appendChild(link);
      link.click();
      
      // Cleanup
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
      
      // Show success feedback
      setDownloadSuccess(true);
      setTimeout(() => setDownloadSuccess(false), 3000);
      
    } catch (error) {
      console.error('Error generating payslip:', error);
      
      // Show error message
      const errorMessage = error.response?.data?.message || 'Failed to download payslip PDF';
      setError(errorMessage);
      
    } finally {
      setDownloadLoading(false);
    }
  };

  const formatEmployeeId = (employeeId) => {
    if (!employeeId) return 'N/A';
    return employeeId.toString().padStart(6, '0');
  };

  // Function to fetch attendance history
  const fetchAttendanceHistory = async (employeeId) => {
    try {
      setAttendanceLoading(true);
      setAttendanceError(null);
      
      console.log('🔍 Fetching attendance for employee:', employeeId);
      console.log('🔧 API Base URL:', api.defaults.baseURL);
      
      const response = await api.get(`/zkbio/zkbio/employees/${employeeId}/attendance`);
      
      if (response.data.success) {
        console.log('🔍 API Response:', response.data.data);
        setAttendanceHistory(response.data.data.attendance || []);
      } else {
        setAttendanceError(response.data.message || 'Failed to fetch attendance history');
      }
    } catch (error) {
      console.error('Error fetching attendance history:', error);
      
      // Provide more specific error messages based on error type
      if (error.response?.status === 404) {
        setAttendanceError('Employee not found in attendance system');
      } else if (error.response?.status === 500) {
        setAttendanceError('Attendance system server error');
      } else if (error.code === 'NETWORK_ERROR' || error.message.includes('Network Error')) {
        setAttendanceError('Network error - please check your connection');
      } else if (error.message.includes('Failed to connect to attendance system')) {
        setAttendanceError('Failed to connect to attendance system');
      } else {
        setAttendanceError(`Failed to connect to attendance system: ${error.message}`);
      }
    } finally {
      setAttendanceLoading(false);
    }
  };

  // Function to handle hyperlink clicks
  const handleAttendanceClick = async (type) => {
    if (!payroll?.employee) return;
    
    setAttendanceModalOpen(true);
    
    // Use employeeId (like "000001") instead of MongoDB _id
    const employeeId = payroll.employee.employeeId || payroll.employee._id;
    
    console.log('🔍 Payroll employee data:', payroll.employee);
    console.log('🔍 Using employeeId:', employeeId);
    
    await fetchAttendanceHistory(employeeId);
  };

  // Function to close modal
  const handleCloseModal = () => {
    setAttendanceModalOpen(false);
    setAttendanceHistory([]);
    setAttendanceError(null);
  };

  // Function to handle pagination
  const handleAttendancePageChange = (event, newPage) => {
    setAttendancePage(newPage);
  };

  const handleAttendanceRowsPerPageChange = (event) => {
    setAttendanceRowsPerPage(parseInt(event.target.value, 10));
    setAttendancePage(0);
  };

  // Function to fetch leave data
  const fetchLeaveData = async (employeeId) => {
    try {
      setLeaveLoading(true);
      setLeaveError(null);
      
      console.log('🔍 Fetching leave data for employee:', employeeId);
      
      // For now, we'll create mock leave data based on payroll data
      // In a real implementation, you would fetch from a leave API
      const mockLeaveData = [
        {
          id: 1,
          leaveType: 'Sick Leave',
          startDate: '2025-08-01',
          endDate: '2025-08-02',
          days: payroll.leaveDeductions?.sickLeave || 0,
          reason: 'Medical appointment',
          status: 'Approved'
        },
        {
          id: 2,
          leaveType: 'Casual Leave',
          startDate: '2025-08-15',
          endDate: '2025-08-16',
          days: payroll.leaveDeductions?.casualLeave || 0,
          reason: 'Personal work',
          status: 'Approved'
        },
        {
          id: 3,
          leaveType: 'Annual Leave',
          startDate: '2025-08-20',
          endDate: '2025-08-22',
          days: payroll.leaveDeductions?.annualLeave || 0,
          reason: 'Vacation',
          status: 'Approved'
        },
        {
          id: 4,
          leaveType: 'Unpaid Leave',
          startDate: '2025-08-25',
          endDate: '2025-08-26',
          days: payroll.leaveDeductions?.unpaidLeave || 0,
          reason: 'Emergency',
          status: 'Approved'
        }
      ].filter(leave => leave.days > 0); // Only show leaves with days > 0
      
      setLeaveData(mockLeaveData);
    } catch (error) {
      console.error('Error fetching leave data:', error);
      setLeaveError('Failed to fetch leave data');
    } finally {
      setLeaveLoading(false);
    }
  };

  // Function to handle leave hyperlink clicks
  const handleLeaveClick = async (type) => {
    if (!payroll?.employee) return;
    
    setLeaveModalOpen(true);
    
    // Use employeeId (like "000001") instead of MongoDB _id
    const employeeId = payroll.employee.employeeId || payroll.employee._id;
    
    console.log('🔍 Payroll employee data:', payroll.employee);
    console.log('🔍 Using employeeId for leave:', employeeId);
    
    await fetchLeaveData(employeeId);
  };

  // Function to close leave modal
  const handleCloseLeaveModal = () => {
    setLeaveModalOpen(false);
    setLeaveData([]);
    setLeaveError(null);
  };

  // Function to handle leave pagination
  const handleLeavePageChange = (event, newPage) => {
    setLeavePage(newPage);
  };

  const handleLeaveRowsPerPageChange = (event) => {
    setLeaveRowsPerPage(parseInt(event.target.value, 10));
    setLeavePage(0);
  };

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '400px' }}>
        <CircularProgress />
      </Box>
    );
  }

  if (error) {
    return (
      <Box sx={{ p: 3 }}>
        <Alert severity="error">{error}</Alert>
      </Box>
    );
  }

  if (!payroll) {
    return (
      <Box sx={{ p: 3 }}>
        <Alert severity="warning">Payroll not found</Alert>
      </Box>
    );
  }

  const payrollIsFinalApproved = isPayrollFinalApprovedStatus(payroll.status);
  const payrollIsPaid = String(payroll.status || '').toLowerCase() === 'paid';
  // Salary voucher approved by GM Finance; Finance marks it Paid (Finance → Payroll) once the salary is sent
  const payrollIsFinanceApproved = payroll.status === PAYROLL_FINANCE_APPROVED_STATUS;

  return (
    <Box sx={{ p: 3 }}>
      {/* Header */}
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 3 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <Button
            variant="outlined"
            startIcon={<ArrowBackIcon />}
            onClick={() => navigate('/hr/payroll')}
          >
            Back to Payrolls
          </Button>
          <Typography variant="h4">
            Payroll Details
          </Typography>
          <Chip
            label={getPayrollStatusLabel(payroll.status)}
            color={getPayrollStatusColor(payroll.status)}
            size="small"
          />
          {isPayrollHeld(payroll) && (
            <Chip label="On Hold" size="small" color="warning" title={payrollHoldTooltip(payroll)} />
          )}
          <PayrollProrationBadge payroll={payroll} />
          {payroll.isCashSalary && (
            <Chip label="Cash Salary" size="small" color="warning" variant="filled" />
          )}
          {!payroll.isAdvancePayroll && payroll.advanceBatchNumber && (
            <Chip label={`Left employees ${payroll.advanceBatchNumber}`} size="small" color="secondary" />
          )}
          {payroll.isAdvancePayroll && (
            <Chip
              label={`Advance salary${payroll.advancePayrollDate ? ` · made ${new Date(payroll.advancePayrollDate).toLocaleDateString('en-GB')}` : ''}${payroll.advancePayrollReason ? ` · ${payroll.advancePayrollReason}` : ''}${(payroll.advancePayment?.advancePaidAt && !payroll.advancePayment?.balancePaidAt && payroll.status !== 'Paid') ? ' · advance paid, balance pending' : ''}`}
              size="small"
              color={(payroll.advancePayment?.advancePaidAt && !payroll.advancePayment?.balancePaidAt && payroll.status !== 'Paid') ? 'warning' : 'success'}
            />
          )}
        </Box>
        <Box sx={{ display: 'flex', gap: 1 }}>
          <Button
            variant="outlined"
            startIcon={<EditIcon />}
            onClick={handleEdit}
          >
            Edit
          </Button>
          <Button
            variant="contained"
            color={downloadSuccess ? "success" : "secondary"}
            startIcon={downloadSuccess ? <CheckCircle /> : <ReceiptIcon />}
            onClick={handleGeneratePayslip}
            disabled={downloadLoading || actionLoading}
            sx={{
              transition: 'all 0.3s ease',
              transform: downloadSuccess ? 'scale(1.05)' : 'scale(1)',
              ...(downloadSuccess && {
                animation: 'pulse 0.6s ease-in-out',
                '@keyframes pulse': {
                  '0%': { transform: 'scale(1)' },
                  '50%': { transform: 'scale(1.05)' },
                  '100%': { transform: 'scale(1)' }
                }
              })
            }}
          >
            {downloadLoading ? 'Downloading...' : downloadSuccess ? 'Downloaded!' : 'Download Payslip PDF'}
          </Button>
          {payrollIsFinanceApproved && (
            <Chip
              size="small"
              variant="outlined"
              color="primary"
              label="Salary voucher approved by GM Finance — Finance marks it paid"
              sx={{ display: { xs: 'none', md: 'inline-flex' } }}
            />
          )}
          {!payrollIsFinalApproved && !payrollIsPaid && !payrollIsFinanceApproved && (
            <Chip
              size="small"
              variant="outlined"
              color="warning"
              label="Awaiting approval authority sign-offs on the monthly payroll"
              sx={{ display: { xs: 'none', md: 'inline-flex' } }}
            />
          )}
          {payrollIsFinalApproved && !payrollIsPaid && (
            <Button
              variant="contained"
              color="primary"
              startIcon={<PaymentIcon />}
              onClick={handleMarkAsPaid}
              disabled={actionLoading}
            >
              Mark as Paid
            </Button>
          )}
          {payrollIsPaid && (
            <Button
              variant="contained"
              color="error"
              startIcon={<CancelIcon />}
              onClick={handleMarkAsUnpaid}
              disabled={actionLoading}
            >
              Mark as Unpaid
            </Button>
          )}
        </Box>
      </Box>

      {/* Employee Information */}
      <Card sx={{ mb: 3 }}>
        <CardContent>
          <Typography variant="h6" gutterBottom>
            Employee Information
          </Typography>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 2 }}>
            <Avatar sx={{ width: 56, height: 56, bgcolor: 'primary.main' }}>
              {payroll.employee?.firstName?.charAt(0)}{payroll.employee?.lastName?.charAt(0)}
            </Avatar>
            <Box>
              <Typography variant="h5" gutterBottom>
                {payroll.employee?.firstName} {payroll.employee?.lastName}
              </Typography>
              <Typography variant="body1" color="textSecondary">
                ID: {formatEmployeeId(payroll.employee?.employeeId)}
              </Typography>
            </Box>
          </Box>
          <Typography variant="body2" color="textSecondary">
            <strong>Pay Period:</strong> {payroll.month}/{payroll.year}
          </Typography>
          <Typography variant="body2" color="textSecondary">
            <strong>Created:</strong> {format(new Date(payroll.createdAt), 'MMM dd, yyyy')}
          </Typography>
          {payroll.approvedAt && (
            <Typography variant="body2" color="textSecondary">
              <strong>Approved:</strong> {format(new Date(payroll.approvedAt), 'MMM dd, yyyy')}
            </Typography>
          )}
          {payroll.paymentDate && (
            <Typography variant="body2" color="textSecondary">
              <strong>Paid:</strong> {format(new Date(payroll.paymentDate), 'MMM dd, yyyy')}
            </Typography>
          )}
        </CardContent>
      </Card>

      <AdvanceGivenBox payroll={payroll} />

      {/* Database Payroll Data - Earnings */}
      <Grid container spacing={3} sx={{ mb: 3 }}>
        <Grid item xs={12} md={6}>
          <Card>
            <CardContent>
              <Typography variant="h6" gutterBottom>
                Earnings (Database Values)
              </Typography>
              <TableContainer>
                <Table size="small">
                  <TableBody>
                    <TableRow>
                      <TableCell>Basic Salary</TableCell>
                      <TableCell align="right">{formatPKR(displayBasicSalary(payroll))}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Conveyance Allowance <GivenInAdvanceBadge payroll={payroll} itemKey="conveyanceAllowance" withBalance /></TableCell>
                      <TableCell align="right">{formatPKR(payroll.allowances.conveyance.amount || 0)}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Food Allowance <GivenInAdvanceBadge payroll={payroll} itemKey="foodAllowance" withBalance /></TableCell>
                      <TableCell align="right">{formatPKR(payroll.allowances.food.amount || 0)}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Mobile Allowance <GivenInAdvanceBadge payroll={payroll} itemKey="mobileAllowance" withBalance /></TableCell>
                      <TableCell align="right">{formatPKR(payroll.allowances?.mobile?.amount || 0)}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Vehicle Allowance <GivenInAdvanceBadge payroll={payroll} itemKey="vehicleAllowance" withBalance /></TableCell>
                      <TableCell align="right">{formatPKR(vehicleAllowanceAmount(payroll.allowances))}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Fuel Allowance <GivenInAdvanceBadge payroll={payroll} itemKey="fuelAllowance" withBalance /></TableCell>
                      <TableCell align="right">{formatPKR(fuelAllowanceAmount(payroll.allowances))}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Special Allowance <GivenInAdvanceBadge payroll={payroll} itemKey="specialAllowance" withBalance /></TableCell>
                      <TableCell align="right">{formatPKR(payroll.allowances.special.amount || 0)}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Other Allowance <GivenInAdvanceBadge payroll={payroll} itemKey="otherAllowance" withBalance /></TableCell>
                      <TableCell align="right">{formatPKR(payroll.allowances.other.amount || 0)}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Medical Allowance (from allowances) <GivenInAdvanceBadge payroll={payroll} itemKey="medicalAllowance" withBalance /></TableCell>
                      <TableCell align="right">{formatPKR(payroll.allowances?.medical?.amount || 0)}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>House Rent Allowance (from allowances) <GivenInAdvanceBadge payroll={payroll} itemKey="houseAllowance" withBalance /></TableCell>
                      <TableCell align="right">{formatPKR(payroll.allowances?.houseRent?.amount || 0)}</TableCell>
                    </TableRow>
                    
                    <TableRow>
                      <TableCell>Gross Salary</TableCell>
                      <TableCell align="right">{formatPKR(payroll.grossSalary || 0)}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Overtime Amount</TableCell>
                      <TableCell align="right">{formatPKR(payroll.overtimeAmount || 0)}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Performance Bonus</TableCell>
                      <TableCell align="right">{formatPKR(payroll.performanceBonus || 0)}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Other Bonus</TableCell>
                      <TableCell align="right">{formatPKR(payroll.otherBonus || 0)}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Arrears <GivenInAdvanceBadge payroll={payroll} itemKey="arrears" withBalance /></TableCell>
                      <TableCell align="right" sx={{ color: 'warning.main', fontWeight: 600 }}>
                        {formatPKR(payroll.arrears || 0)}
                      </TableCell>
                    </TableRow>
                    {payroll.oneTimeAllowance?.amount > 0 && (
                      <TableRow>
                        <TableCell>
                          Festival Allowance{payroll.oneTimeAllowance.reason ? ` — ${payroll.oneTimeAllowance.reason}` : ''} <GivenInAdvanceBadge payroll={payroll} itemKey="oneTimeAllowance" withBalance />
                          <Typography variant="caption" display="block" color="text.secondary">Tax free, this month only</Typography>
                        </TableCell>
                        <TableCell align="right" sx={{ color: 'success.main', fontWeight: 600 }}>
                          {formatPKR(payroll.oneTimeAllowance.amount)}
                        </TableCell>
                      </TableRow>
                    )}
                    <TableRow>
                      <TableCell>Total Earnings</TableCell>
                      <TableCell align="right">{formatPKR(payroll.totalEarnings || 0)}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </TableContainer>
            </CardContent>
          </Card>
        </Grid>

        {/* Database Payroll Data - Deductions */}
        <Grid item xs={12} md={6}>
          <Card>
            <CardContent>
              <Typography variant="h6" gutterBottom>
                Deductions (Database Values)
              </Typography>
              <TableContainer>
                <Table size="small">
                  <TableBody>
                    <TableRow>
                      <TableCell>Income Tax</TableCell>
                      <TableCell align="right">{formatPKR(payroll.incomeTax || payroll.taxCalculation?.totalTax || 0)}</TableCell>
                    </TableRow>
                    {(payroll.taxCalculation?.arrearsTaxableIncome > 0 || payroll.arrears > 0) && (
                      <TableRow>
                        <TableCell sx={{ pl: 4, color: 'text.secondary' }}>
                          Arrears in annual taxable (once, not × months)
                        </TableCell>
                        <TableCell align="right" sx={{ color: 'text.secondary' }}>
                          {formatPKR(payroll.taxCalculation?.arrearsTaxableIncome || payroll.arrears || 0)}
                        </TableCell>
                      </TableRow>
                    )}
                    {payroll.taxCalculation?.annualTaxableIncome > 0 && (
                      <TableRow>
                        <TableCell sx={{ pl: 4, color: 'text.secondary' }}>
                          Annual taxable ({payroll.taxCalculation?.fyMonths || 12} FY mo.)
                        </TableCell>
                        <TableCell align="right" sx={{ color: 'text.secondary' }}>
                          {formatPKR(payroll.taxCalculation.annualTaxableIncome)}
                        </TableCell>
                      </TableRow>
                    )}
                    <TableRow>
                      <TableCell><strong>Total Income Tax</strong></TableCell>
                      <TableCell align="right"><strong>{formatPKR(payroll.incomeTax || payroll.taxCalculation?.totalTax || 0)}</strong></TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>EOBI</TableCell>
                      <TableCell align="right">{formatPKR(payroll.eobi || 0)}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Health Insurance</TableCell>
                      <TableCell align="right">{formatPKR(payroll.healthInsurance || 0)}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Attendance Deduction</TableCell>
                      <TableCell align="right">{formatPKR(payroll.attendanceDeduction || 0)}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Leave Deduction</TableCell>
                      <TableCell align="right">{formatPKR(payroll.leaveDeduction || 0)}</TableCell>
                    </TableRow>
                    
                    {/* Advance Leave Breakdown */}
                    {payroll.advanceLeaveDetails && payroll.advanceLeaveDetails.totalAdvanceLeaves > 0 && (
                      <>
                        <TableRow>
                          <TableCell colSpan={2} sx={{ bgcolor: 'warning.light', py: 0.5 }}>
                            <Typography variant="body2" fontWeight="bold" color="warning.dark">
                              Advance Leave Breakdown:
                            </Typography>
                          </TableCell>
                        </TableRow>
                        
                        {payroll.advanceLeaveDetails.annualAdvance > 0 && (
                          <TableRow>
                            <TableCell sx={{ pl: 4 }}>
                              <Typography variant="body2">
                                Annual Advance ({payroll.advanceLeaveDetails.annualAdvance} days × {formatPKR(payroll.advanceLeaveDetails.dailyRate)})
                              </Typography>
                            </TableCell>
                            <TableCell align="right">
                              <Typography variant="body2" color="error">
                                {formatPKR(payroll.advanceLeaveDetails.annualAdvance * payroll.advanceLeaveDetails.dailyRate)}
                              </Typography>
                            </TableCell>
                          </TableRow>
                        )}
                        
                        {payroll.advanceLeaveDetails.sickAdvance > 0 && (
                          <TableRow>
                            <TableCell sx={{ pl: 4 }}>
                              <Typography variant="body2">
                                Sick Advance ({payroll.advanceLeaveDetails.sickAdvance} days × {formatPKR(payroll.advanceLeaveDetails.dailyRate)})
                              </Typography>
                            </TableCell>
                            <TableCell align="right">
                              <Typography variant="body2" color="error">
                                {formatPKR(payroll.advanceLeaveDetails.sickAdvance * payroll.advanceLeaveDetails.dailyRate)}
                              </Typography>
                            </TableCell>
                          </TableRow>
                        )}
                        
                        {payroll.advanceLeaveDetails.casualAdvance > 0 && (
                          <TableRow>
                            <TableCell sx={{ pl: 4 }}>
                              <Typography variant="body2">
                                Casual Advance ({payroll.advanceLeaveDetails.casualAdvance} days × {formatPKR(payroll.advanceLeaveDetails.dailyRate)})
                              </Typography>
                            </TableCell>
                            <TableCell align="right">
                              <Typography variant="body2" color="error">
                                {formatPKR(payroll.advanceLeaveDetails.casualAdvance * payroll.advanceLeaveDetails.dailyRate)}
                              </Typography>
                            </TableCell>
                          </TableRow>
                        )}
                        
                        <TableRow>
                          <TableCell sx={{ pl: 4 }}>
                            <Typography variant="body2" fontWeight="bold">
                              Total Advance Deduction ({payroll.advanceLeaveDetails.totalAdvanceLeaves} days)
                            </Typography>
                          </TableCell>
                          <TableCell align="right">
                            <Typography variant="body2" fontWeight="bold" color="error">
                              {formatPKR(payroll.advanceLeaveDetails.advanceDeduction)}
                            </Typography>
                          </TableCell>
                        </TableRow>
                        
                        {payroll.advanceLeaveDetails.unpaidDeduction > 0 && (
                          <TableRow>
                            <TableCell sx={{ pl: 4 }}>
                              <Typography variant="body2">
                                Unpaid Leave Deduction
                              </Typography>
                            </TableCell>
                            <TableCell align="right">
                              <Typography variant="body2" color="error">
                                {formatPKR(payroll.advanceLeaveDetails.unpaidDeduction)}
                              </Typography>
                            </TableCell>
                          </TableRow>
                        )}
                        
                        <TableRow>
                          <TableCell colSpan={2} sx={{ py: 0.5 }}>
                            <Alert severity="info" sx={{ py: 0.5, fontSize: '0.75rem' }}>
                              Daily Rate: {formatPKR(payroll.advanceLeaveDetails.dailyRate)} (Basic Salary / 26 working days)
                            </Alert>
                          </TableCell>
                        </TableRow>
                      </>
                    )}
                    
                    <TableRow>
                      <TableCell>Provident Fund</TableCell>
                      <TableCell align="right">{formatPKR(payroll.providentFund || 0)}</TableCell>
                    </TableRow>
                    {payroll.employeeSecurity > 0 && (
                      <TableRow>
                        <TableCell>Employee Security</TableCell>
                        <TableCell align="right">{formatPKR(payroll.employeeSecurity || 0)}</TableCell>
                      </TableRow>
                    )}
                    <TableRow>
                      <TableCell>Loan Deductions</TableCell>
                      <TableCell align="right">{formatPKR(payroll.loanDeductions || 0)}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Advance Salary Deduction ({payroll.month ? format(new Date(payroll.year, payroll.month - 1), 'MMMM yyyy') : ''})</TableCell>
                      <TableCell align="right">{formatPKR(payroll.advanceSalary || 0)}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Other Deductions</TableCell>
                      <TableCell align="right">{formatPKR(payroll.otherDeductions || 0)}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell><strong>Total Deductions</strong></TableCell>
                      <TableCell align="right"><strong>{formatPKR(payroll.totalDeductions || 0)}</strong></TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </TableContainer>
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      {/* Database Payroll Data - Attendance & Leave Details */}
      <Grid container spacing={3} sx={{ mb: 3 }}>
        <Grid item xs={12} md={6}>
          <Card>
            <CardContent>
              <Typography variant="h6" gutterBottom>
                <Typography
                  component="span"
                  sx={{
                    cursor: 'pointer',
                    '&:hover': {
                      opacity: 0.8
                    }
                  }}
                  onClick={() => handleAttendanceClick('attendance')}
                >
                  Attendance Details (Database Values)
                </Typography>
              </Typography>
              <TableContainer>
                <Table size="small">
                  <TableBody>
                    <TableRow>
                      <TableCell>Total Working Days</TableCell>
                      <TableCell align="right">{payroll.totalWorkingDays || 0}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>
                        <Typography
                          component="span"
                          sx={{
                            cursor: 'pointer',
                            '&:hover': {
                              opacity: 0.8
                            }
                          }}
                          onClick={() => handleAttendanceClick('present')}
                        >
                          Present Days
                        </Typography>
                      </TableCell>
                      <TableCell align="right">{payroll.presentDays || 0}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>
                        <Typography
                          component="span"
                          sx={{
                            cursor: 'pointer',
                            '&:hover': {
                              opacity: 0.8
                            }
                          }}
                          onClick={() => handleAttendanceClick('absent')}
                        >
                          Absent Days
                        </Typography>
                      </TableCell>
                      <TableCell align="right">{payroll.absentDays || 0}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Leave Days</TableCell>
                      <TableCell align="right">{payroll.leaveDays || 0}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Daily Rate</TableCell>
                      <TableCell align="right">{formatPKR(payroll.dailyRate || 0)}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </TableContainer>
            </CardContent>
          </Card>
        </Grid>

        {false && (
        <Grid item xs={12} md={6}>
          <Card>
            <CardContent>
              <Typography variant="h6" gutterBottom>
                <Typography
                  component="span"
                  sx={{
                    cursor: 'pointer',
                    '&:hover': {
                      opacity: 0.8
                    }
                  }}
                  onClick={() => handleLeaveClick('leave')}
                >
                  Leave Deductions (Database Values)
                </Typography>
              </Typography>
              <TableContainer>
                <Table size="small">
                  <TableBody>
                    <TableRow>
                      <TableCell>Unpaid Leave</TableCell>
                      <TableCell align="right">{payroll.leaveDeductions?.unpaidLeave || 0}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Sick Leave</TableCell>
                      <TableCell align="right">{payroll.leaveDeductions?.sickLeave || 0}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Casual Leave</TableCell>
                      <TableCell align="right">{payroll.leaveDeductions?.casualLeave || 0}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Annual Leave</TableCell>
                      <TableCell align="right">{payroll.leaveDeductions?.annualLeave || 0}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Other Leave</TableCell>
                      <TableCell align="right">{payroll.leaveDeductions?.otherLeave || 0}</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell>Total Leave Days</TableCell>
                      <TableCell align="right">{payroll.leaveDeductions?.totalLeaveDays || 0}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </TableContainer>
            </CardContent>
          </Card>
        </Grid>
        )}
      </Grid>

      {/* Database Payroll Data - Summary */}
      <Card>
        <CardContent>
          <Typography variant="h6" gutterBottom>
            Summary (Database Values)
          </Typography>
          <Grid container spacing={3}>
            <Grid item xs={12} md={4}>
              <Paper sx={{ p: 2, textAlign: 'center', backgroundColor: 'primary.light', color: 'white' }}>
                <Typography variant="h4">{formatPKR(payroll.totalEarnings || 0)}</Typography>
                <Typography variant="body2">Total Earnings</Typography>
              </Paper>
            </Grid>
            <Grid item xs={12} md={4}>
              <Paper sx={{ p: 2, textAlign: 'center', backgroundColor: 'error.light', color: 'white' }}>
                <Typography variant="h4">{formatPKR(payroll.totalDeductions || 0)}</Typography>
                <Typography variant="body2">Total Deductions</Typography>
              </Paper>
            </Grid>
            <Grid item xs={12} md={4}>
              <Paper sx={{ p: 2, textAlign: 'center', backgroundColor: 'success.light', color: 'white' }}>
                <Typography variant="h4">{formatPKR(payroll.netSalary || 0)}</Typography>
                <Typography variant="body2">Net Salary</Typography>
              </Paper>
            </Grid>
          </Grid>
          {payroll.isAdvancePayroll && (() => {
            // Advance split: 95% of (net − fuel) paid early; fuel + 5% held for the regular monthly payroll
            const net = Math.max(0, Math.round(payroll.netSalary || 0));
            // A one-time special allowance (tax free) is paid in full with the advance
            const oneTime = Math.min(net, Math.max(0, Math.round(payroll.oneTimeAllowance?.amount || 0)));
            const sp = advanceSplitOf(payroll);
            // Arrears picked for the advance are paid in full with it, outside the 95%
            const arrears = Math.max(0, Math.round(Number(sp.arrears) || 0));
            const held = net - (sp.advanceAmount || 0);
            const inFull = [oneTime > 0 ? 'festival' : '', arrears > 0 ? 'arrears' : ''].filter(Boolean);
            const rows = [
              ['Net salary', net],
              ...(oneTime > 0 ? [['Less: festival allowance (paid in full)', -oneTime]] : []),
              ...(arrears > 0 ? [['Less: arrears (paid in full)', -arrears]] : []),
              ['Less: fuel allowance (held)', -(sp.fuelHeld || 0)],
              ...(sp.laterAllowances || []).map((a) => [`Less: ${a.label.toLowerCase()} allowance, given after the advance (held)`, -a.amount]),
              ['Base for advance', sp.baseAmount || 0],
              ...(inFull.length ? [['95% of base', Math.floor(((sp.baseAmount || 0) * 95) / 100)]] : []),
              ...(oneTime > 0 ? [['Add: festival allowance', oneTime]] : []),
              ...(arrears > 0 ? [['Add: arrears', arrears]] : []),
              [`Advance (${inFull.length ? `95% + ${inFull.join(' + ')} in full` : '95%'})${payroll.advancePayment?.advancePaidAt ? ` — paid ${new Date(payroll.advancePayment.advancePaidAt).toLocaleDateString('en-GB')}` : ' — not paid yet'}`, sp.advanceAmount || 0, true],
              [`Balance held (${advanceBalanceLabel(sp)}) — ${payroll.advancePayment?.balancePaidAt
                ? `paid ${new Date(payroll.advancePayment.balancePaidAt).toLocaleDateString('en-GB')}`
                : payroll.advancePayment?.advancePaidAt ? 'pending, paid with the regular monthly payroll' : 'paid with the regular monthly payroll'}`, held, true]
            ];
            return (
              <Box sx={{ mt: 3 }}>
                <Typography variant="subtitle1" gutterBottom>Advance salary — payment split</Typography>
                {payroll.fuelAdjustment?.adjustedAt && (
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                    Updated on {new Date(payroll.fuelAdjustment.adjustedAt).toLocaleDateString('en-GB')}: {[
                      Math.round(payroll.fuelAdjustment.fuel || 0) !== (sp.fuelHeld || 0)
                        ? `fuel ${formatPKR(payroll.fuelAdjustment.fuel || 0)} → ${formatPKR(sp.fuelHeld || 0)}` : '',
                      ...(sp.laterAllowances || []).map((a) => `${a.label.toLowerCase()} ${formatPKR(a.amount)} added`)
                    ].filter(Boolean).join(', ')}.
                    {' '}Held part changed from {formatPKR(payroll.fuelAdjustment.heldAmount || 0)} to {formatPKR(held)}; the advance stayed the same.
                  </Typography>
                )}
                <TableContainer component={Paper} variant="outlined" sx={{ maxWidth: 640 }}>
                  <Table size="small">
                    <TableBody>
                      {rows.map(([label, amount, bold]) => (
                        <TableRow key={label}>
                          <TableCell sx={bold ? { fontWeight: 700 } : undefined}>{label}</TableCell>
                          <TableCell align="right" sx={bold ? { fontWeight: 700 } : undefined}>
                            {amount < 0 ? `(${formatPKR(-amount)})` : formatPKR(amount)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Box>
            );
          })()}
        </CardContent>
      </Card>

      <PayrollApprovalAuthorityTable monthlyApproval={monthlyApproval} />

      {/* Attendance History Modal */}
      <Dialog
        open={attendanceModalOpen}
        onClose={handleCloseModal}
        maxWidth="lg"
        fullWidth
        PaperProps={{
          sx: { 
            minHeight: '80vh',
            borderRadius: 3,
            boxShadow: '0 20px 40px rgba(0,0,0,0.1)'
          }
        }}
      >
        <DialogTitle sx={{ 
          display: 'flex', 
          justifyContent: 'space-between', 
          alignItems: 'center',
          background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
          color: 'white',
          borderRadius: '12px 12px 0 0',
          py: 3,
          px: 4
        }}>
          <Box>
            <Typography variant="h5" sx={{ fontWeight: 600, mb: 1 }}>
              📅 Attendance History
            </Typography>
            <Typography variant="subtitle1" sx={{ opacity: 0.9 }}>
              {payroll?.employee?.firstName} {payroll?.employee?.lastName}
            </Typography>
          </Box>
          <IconButton 
            onClick={handleCloseModal} 
            size="small"
            sx={{ 
              color: 'white',
              '&:hover': { 
                backgroundColor: 'rgba(255,255,255,0.1)' 
              }
            }}
          >
            <CloseIcon />
          </IconButton>
        </DialogTitle>
        
        <DialogContent sx={{ p: 0 }}>
          {attendanceLoading ? (
            <Box sx={{ 
              display: 'flex', 
              flexDirection: 'column',
              justifyContent: 'center', 
              alignItems: 'center',
              p: 6,
              gap: 2
            }}>
              <CircularProgress size={60} sx={{ color: '#667eea' }} />
              <Typography variant="h6" color="text.secondary">
                Loading attendance history...
              </Typography>
            </Box>
          ) : attendanceError ? (
            <Box sx={{ p: 4 }}>
              <Alert 
                severity="error" 
                sx={{ 
                  borderRadius: 2,
                  '& .MuiAlert-message': {
                    fontSize: '1.1rem'
                  }
                }}
              >
                {attendanceError}
              </Alert>
            </Box>
          ) : (
            <Box sx={{ p: 3 }}>
              <TableContainer 
                sx={{ 
                  borderRadius: 2,
                  border: (t) => `1px solid ${t.palette.divider}`,
                  boxShadow: '0 2px 8px rgba(0,0,0,0.05)'
                }}
              >
                <Table>
                  <TableHead>
                    <TableRow sx={{ backgroundColor: 'grey.50' }}>
                      <TableCell sx={{ 
                        fontWeight: 600, 
                        fontSize: '1rem',
                        color: 'text.secondary',
                        borderBottom: (t) => `2px solid ${t.palette.divider}`
                      }}>
                        📅 Date
                      </TableCell>
                      <TableCell sx={{ 
                        fontWeight: 600, 
                        fontSize: '1rem',
                        color: 'text.secondary',
                        borderBottom: (t) => `2px solid ${t.palette.divider}`
                      }}>
                        🕐 Check In
                      </TableCell>
                      <TableCell sx={{ 
                        fontWeight: 600, 
                        fontSize: '1rem',
                        color: 'text.secondary',
                        borderBottom: (t) => `2px solid ${t.palette.divider}`
                      }}>
                        🕕 Check Out
                      </TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {attendanceHistory
                      .slice(attendancePage * attendanceRowsPerPage, attendancePage * attendanceRowsPerPage + attendanceRowsPerPage)
                      .map((record, index) => (
                        <TableRow 
                          key={index}
                          sx={{ 
                            '&:hover': { 
                              backgroundColor: 'grey.50' 
                            },
                            '&:nth-of-type(even)': {
                              backgroundColor: 'grey.50'
                            }
                          }}
                        >
                          <TableCell sx={{ 
                            fontSize: '1rem',
                            fontWeight: 500,
                            color: 'text.secondary'
                          }}>
                            {record.date ? format(new Date(record.date), 'MMM dd, yyyy') : 'N/A'}
                          </TableCell>
                          <TableCell sx={{ 
                            fontSize: '1rem',
                            color: '#28a745',
                            fontWeight: 500
                          }}>
                            {record.checkIn ? format(new Date(record.checkIn), 'HH:mm') : 'N/A'}
                          </TableCell>
                          <TableCell sx={{ 
                            fontSize: '1rem',
                            color: '#dc3545',
                            fontWeight: 500
                          }}>
                            {record.checkOut ? format(new Date(record.checkOut), 'HH:mm') : 'N/A'}
                          </TableCell>
                        </TableRow>
                      ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Box>
          )}
        </DialogContent>
        
        <DialogActions sx={{ 
          p: 3, 
          backgroundColor: 'grey.50',
          borderRadius: '0 0 12px 12px',
          flexDirection: 'column',
          gap: 2
        }}>
          {/* Floating Pagination */}
          <Box sx={{ 
            width: '100%',
            display: 'flex', 
            justifyContent: 'center',
            backgroundColor: 'background.paper',
            borderRadius: 2,
            p: 2,
            boxShadow: '0 2px 8px rgba(0,0,0,0.1)'
          }}>
            <TablePagination
              component="div"
              count={attendanceHistory.length}
              page={attendancePage}
              onPageChange={handleAttendancePageChange}
              rowsPerPage={attendanceRowsPerPage}
              onRowsPerPageChange={handleAttendanceRowsPerPageChange}
              rowsPerPageOptions={[10, 20, 50]}
              sx={{
                '& .MuiTablePagination-toolbar': {
                  paddingLeft: 0
                }
              }}
            />
          </Box>
          
          <Button 
            onClick={handleCloseModal} 
            variant="contained"
            sx={{
              background: 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)',
              borderRadius: 2,
              px: 4,
              py: 1.5,
              fontSize: '1rem',
              fontWeight: 600,
              textTransform: 'none',
              '&:hover': {
                background: 'linear-gradient(135deg, #5a6fd8 0%, #6a4190 100%)',
                transform: 'translateY(-1px)',
                boxShadow: '0 4px 12px rgba(102, 126, 234, 0.4)'
              }
            }}
          >
            ✨ Close
          </Button>
        </DialogActions>
      </Dialog>

      {/* Leave Data Modal */}
      <Dialog
        open={leaveModalOpen}
        onClose={handleCloseLeaveModal}
        maxWidth="lg"
        fullWidth
        PaperProps={{
          sx: { 
            minHeight: '80vh',
            borderRadius: 3,
            boxShadow: '0 20px 40px rgba(0,0,0,0.1)'
          }
        }}
      >
        <DialogTitle sx={{ 
          display: 'flex', 
          justifyContent: 'space-between', 
          alignItems: 'center',
          background: 'linear-gradient(135deg, #ff6b6b 0%, #ee5a24 100%)',
          color: 'white',
          borderRadius: '12px 12px 0 0',
          py: 3,
          px: 4
        }}>
          <Box>
            <Typography variant="h5" sx={{ fontWeight: 600, mb: 1 }}>
              🏖️ Leave Records
            </Typography>
            <Typography variant="subtitle1" sx={{ opacity: 0.9 }}>
              {payroll?.employee?.firstName} {payroll?.employee?.lastName}
            </Typography>
          </Box>
          <IconButton 
            onClick={handleCloseLeaveModal} 
            size="small"
            sx={{ 
              color: 'white',
              '&:hover': { 
                backgroundColor: 'rgba(255,255,255,0.1)' 
              }
            }}
          >
            <CloseIcon />
          </IconButton>
        </DialogTitle>
        
        <DialogContent sx={{ p: 0 }}>
          {leaveLoading ? (
            <Box sx={{ 
              display: 'flex', 
              flexDirection: 'column',
              justifyContent: 'center', 
              alignItems: 'center',
              p: 6,
              gap: 2
            }}>
              <CircularProgress size={60} sx={{ color: '#ff6b6b' }} />
              <Typography variant="h6" color="text.secondary">
                Loading leave records...
              </Typography>
            </Box>
          ) : leaveError ? (
            <Box sx={{ p: 4 }}>
              <Alert 
                severity="error" 
                sx={{ 
                  borderRadius: 2,
                  '& .MuiAlert-message': {
                    fontSize: '1.1rem'
                  }
                }}
              >
                {leaveError}
              </Alert>
            </Box>
          ) : leaveData.length === 0 ? (
            <Box sx={{ 
              display: 'flex', 
              flexDirection: 'column',
              justifyContent: 'center', 
              alignItems: 'center',
              p: 6,
              gap: 2
            }}>
              <Typography variant="h4" sx={{ color: 'text.secondary', mb: 2 }}>
                📋
              </Typography>
              <Typography variant="h6" color="text.secondary">
                No leave records found for this period
              </Typography>
              <Typography variant="body2" color="text.secondary">
                This employee has not taken any leaves during this payroll period
              </Typography>
            </Box>
          ) : (
            <Box sx={{ p: 3 }}>
              <TableContainer 
                sx={{ 
                  borderRadius: 2,
                  border: (t) => `1px solid ${t.palette.divider}`,
                  boxShadow: '0 2px 8px rgba(0,0,0,0.05)'
                }}
              >
                <Table>
                  <TableHead>
                    <TableRow sx={{ backgroundColor: 'grey.50' }}>
                      <TableCell sx={{ 
                        fontWeight: 600, 
                        fontSize: '1rem',
                        color: 'text.secondary',
                        borderBottom: (t) => `2px solid ${t.palette.divider}`
                      }}>
                        🏷️ Leave Type
                      </TableCell>
                      <TableCell sx={{ 
                        fontWeight: 600, 
                        fontSize: '1rem',
                        color: 'text.secondary',
                        borderBottom: (t) => `2px solid ${t.palette.divider}`
                      }}>
                        📅 Start Date
                      </TableCell>
                      <TableCell sx={{ 
                        fontWeight: 600, 
                        fontSize: '1rem',
                        color: 'text.secondary',
                        borderBottom: (t) => `2px solid ${t.palette.divider}`
                      }}>
                        📅 End Date
                      </TableCell>
                      <TableCell sx={{ 
                        fontWeight: 600, 
                        fontSize: '1rem',
                        color: 'text.secondary',
                        borderBottom: (t) => `2px solid ${t.palette.divider}`
                      }}>
                        📊 Days
                      </TableCell>
                      <TableCell sx={{ 
                        fontWeight: 600, 
                        fontSize: '1rem',
                        color: 'text.secondary',
                        borderBottom: (t) => `2px solid ${t.palette.divider}`
                      }}>
                        📝 Reason
                      </TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {leaveData
                      .slice(leavePage * leaveRowsPerPage, leavePage * leaveRowsPerPage + leaveRowsPerPage)
                      .map((leave, index) => (
                        <TableRow 
                          key={leave.id}
                          sx={{ 
                            '&:hover': { 
                              backgroundColor: 'grey.50' 
                            },
                            '&:nth-of-type(even)': {
                              backgroundColor: 'grey.50'
                            }
                          }}
                        >
                          <TableCell sx={{ 
                            fontSize: '1rem',
                            fontWeight: 500,
                            color: 'text.secondary'
                          }}>
                            {leave.leaveType}
                          </TableCell>
                          <TableCell sx={{ 
                            fontSize: '1rem',
                            color: '#28a745',
                            fontWeight: 500
                          }}>
                            {leave.startDate ? format(new Date(leave.startDate), 'MMM dd, yyyy') : 'N/A'}
                          </TableCell>
                          <TableCell sx={{ 
                            fontSize: '1rem',
                            color: '#dc3545',
                            fontWeight: 500
                          }}>
                            {leave.endDate ? format(new Date(leave.endDate), 'MMM dd, yyyy') : 'N/A'}
                          </TableCell>
                          <TableCell sx={{ 
                            fontSize: '1rem',
                            fontWeight: 600,
                            color: '#ff6b6b'
                          }}>
                            {leave.days} day{leave.days > 1 ? 's' : ''}
                          </TableCell>
                          <TableCell sx={{ 
                            fontSize: '1rem',
                            color: 'text.secondary',
                            fontStyle: 'italic'
                          }}>
                            {leave.reason}
                          </TableCell>
                        </TableRow>
                      ))}
                  </TableBody>
                </Table>
              </TableContainer>
              
              <Box sx={{ mt: 3, display: 'flex', justifyContent: 'center' }}>
                <TablePagination
                  component="div"
                  count={leaveData.length}
                  page={leavePage}
                  onPageChange={handleLeavePageChange}
                  rowsPerPage={leaveRowsPerPage}
                  onRowsPerPageChange={handleLeaveRowsPerPageChange}
                  rowsPerPageOptions={[10, 20, 50]}
                  sx={{
                    '& .MuiTablePagination-toolbar': {
                      paddingLeft: 0
                    }
                  }}
                />
              </Box>
            </Box>
          )}
        </DialogContent>
        
        <DialogActions sx={{ 
          p: 3, 
          backgroundColor: 'grey.50',
          borderRadius: '0 0 12px 12px'
        }}>
          <Button 
            onClick={handleCloseLeaveModal} 
            variant="contained"
            sx={{
              background: 'linear-gradient(135deg, #ff6b6b 0%, #ee5a24 100%)',
              borderRadius: 2,
              px: 4,
              py: 1.5,
              fontSize: '1rem',
              fontWeight: 600,
              textTransform: 'none',
              '&:hover': {
                background: 'linear-gradient(135deg, #ff5252 0%, #d63031 100%)',
                transform: 'translateY(-1px)',
                boxShadow: '0 4px 12px rgba(255, 107, 107, 0.4)'
              }
            }}
          >
            ✨ Close
          </Button>
        </DialogActions>
      </Dialog>

      {/* Success/Error Snackbar */}
      <Snackbar
        open={downloadSuccess}
        autoHideDuration={3000}
        onClose={() => setDownloadSuccess(false)}
        message="Payslip PDF downloaded successfully!"
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        sx={{
          '& .MuiSnackbarContent-root': {
            backgroundColor: '#4caf50',
            color: 'white',
            fontWeight: 'bold'
          }
        }}
      />
    </Box>
  );
};

export default PayrollDetail; 
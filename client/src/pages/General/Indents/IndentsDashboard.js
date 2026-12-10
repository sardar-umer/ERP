import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Box,
  Typography,
  Grid,
  Card,
  CardContent,
  Stack,
  Avatar,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Chip,
  CircularProgress,
  Alert,
  IconButton,
  Tooltip,
  Button,
  Paper,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  Divider,
  Tabs,
  Tab,
  alpha,
  useTheme
} from '@mui/material';
import {
  Assignment,
  CheckCircle,
  Schedule,
  Error,
  Visibility,
  Add,
  PendingActions,
  PriorityHigh,
  Recommend,
  ArrowForward,
  Warning as WarningIcon,
  Cancel as CancelIcon,
  Close as CloseIcon,
  History as HistoryIcon,
  Print as PrintIcon,
  Error as ErrorIcon
} from '@mui/icons-material';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../contexts/AuthContext';
import indentService from '../../../services/indentService';
import paymentSettlementService from '../../../services/paymentSettlementService';
import api from '../../../services/api';
import dayjs from 'dayjs';
import toast from 'react-hot-toast';
import { formatPKR } from '../../../utils/currency';
import WorkflowHistoryDialog from '../../../components/WorkflowHistoryDialog';
import { DigitalSignatureImage } from '../../../components/common/DigitalSignatureImage';
import CashApprovalDetailTabsView from '../../../components/Procurement/CashApprovalDetailTabsView';
import CashApprovalGeneralDetailShell from '../../../components/CashApprovals/CashApprovalGeneralDetailShell';
import { isGeneralModuleCashApproval } from '../../../components/CashApprovals/cashApprovalGeneralDocumentUtils';
import ComparativeStatementView from '../../../components/Procurement/ComparativeStatementView';
import QuotationDetailView from '../../../components/Procurement/QuotationDetailView';
import { scopeComparativeToDocumentLot } from '../../../utils/comparativeQuoteItemMatch';
import { PurchaseOrderAttachmentsPanel, attachmentHref } from '../../../components/Procurement/PurchaseOrderAttachments';
import { printTovusDocumentsIn } from '../../../utils/tovusPrintBrand';

import LightDocument from '../../../theme/LightDocument';
import PurchaseRequestDocument from '../../../components/Procurement/PurchaseRequestDocument';
import PODocumentView from '../../Procurement/Store/PODocumentView';
import GrnCopyView from '../../../components/Procurement/GrnCopyView';
// Stat Card Component
const StatCard = ({ title, value, subtitle, icon, color, onClick }) => (
  <Card 
    sx={{ 
      height: '100%', 
      cursor: onClick ? 'pointer' : 'default',
      transition: 'transform 0.2s, box-shadow 0.2s',
      '&:hover': onClick ? {
        transform: 'translateY(-4px)',
        boxShadow: 4
      } : {}
    }}
    onClick={onClick}
  >
    <CardContent>
      <Stack direction="row" alignItems="center" spacing={2}>
        <Avatar sx={{ bgcolor: color, color: 'white', width: 56, height: 56 }}>
          {icon}
        </Avatar>
        <Box sx={{ flex: 1 }}>
          <Typography variant="subtitle2" color="text.secondary">
            {title}
          </Typography>
          <Typography variant="h4" sx={{ fontWeight: 700, mt: 0.5 }}>
            {value}
          </Typography>
          {subtitle && (
            <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5, display: 'block' }}>
              {subtitle}
            </Typography>
          )}
        </Box>
      </Stack>
    </CardContent>
  </Card>
);

const IndentsDashboard = () => {
  const navigate = useNavigate();
  const { user: currentUser } = useAuth();
  const getAutoDigitalSignature = () =>
    currentUser?.digitalSignature ||
    (currentUser?.firstName ? `${currentUser.firstName} ${currentUser.lastName || ''}`.trim() : '') ||
    currentUser?.email ||
    'CEO';
  const [stats, setStats] = useState(null);
  const [recentIndents, setRecentIndents] = useState([]);
  const [myIndents, setMyIndents] = useState([]);
  const [recentPayments, setRecentPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  
  // CEO action dialogs for payments
  const [approvePaymentDialog, setApprovePaymentDialog] = useState({ open: false, payment: null });
  const [rejectPaymentDialog, setRejectPaymentDialog] = useState({ open: false, payment: null });
  const [returnPaymentDialog, setReturnPaymentDialog] = useState({ open: false, payment: null });
  const [paymentActionLoading, setPaymentActionLoading] = useState(false);
  const [approvalComments, setApprovalComments] = useState('');
  const [rejectionComments, setRejectionComments] = useState('');
  const [returnComments, setReturnComments] = useState('');
  
  // View detail dialog
  const [viewDialog, setViewDialog] = useState({ open: false, settlement: null, isPurchaseOrder: false, isCashApproval: false, quotations: [], caLinkedDocs: [], poQuotations: [], poGrns: [], poLinkedDocs: [], poAuditTab: 0 });
  const [imageViewer, setImageViewer] = useState({ open: false, imageUrl: '', imageName: '', isBlob: false });
  const [workflowHistoryDialog, setWorkflowHistoryDialog] = useState({ open: false, settlement: null });

  // Load dashboard data
  const loadDashboardData = useCallback(async () => {
    try {
      setLoading(true);
      setError('');

      const [indentsResponse, paymentsResponse, poResponse, caResponse] = await Promise.allSettled([
        indentService.getDashboardStats(),
        paymentSettlementService.getPaymentSettlements({ page: 1, limit: 50 }),
        api.get('/procurement/purchase-orders/ceo-secretariat').catch(() => ({ data: { data: [] } })),
        api.get('/cash-approvals/ceo-secretariat').catch(() => ({ data: { data: [] } }))
      ]);

      if (indentsResponse.status === 'fulfilled') {
        const data = indentsResponse.value.data;
        setStats(data.stats);
        setRecentIndents(data.recentIndents || []);
        setMyIndents(data.myIndents || []);
      }

      if (paymentsResponse.status === 'fulfilled' || poResponse.status === 'fulfilled' || caResponse.status === 'fulfilled') {
        let payments = paymentsResponse.status === 'fulfilled' ? (paymentsResponse.value.data?.settlements || []) : [];
        const poList = (poResponse.status === 'fulfilled' && poResponse.value?.data?.data) ? poResponse.value.data.data : [];
        const poFormatted = poList.filter(p => p.status === 'Forwarded to CEO').map(po => ({
          _id: po._id,
          workflowStatus: 'Forwarded to CEO',
          isPurchaseOrder: true,
          referenceNumber: po.orderNumber,
          forWhat: po.notes,
          toWhomPaid: po.vendor?.name,
          grandTotal: po.totalAmount,
          amount: po.totalAmount,
          fromDepartment: 'Procurement',
          ...po
        }));
        const caList = (caResponse.status === 'fulfilled' && caResponse.value?.data?.data) ? caResponse.value.data.data : [];
        const caFormatted = caList.filter((c) => c.status === 'Forwarded to CEO').map((ca) => ({
          _id: ca._id,
          workflowStatus: 'Forwarded to CEO',
          isCashApproval: true,
          referenceNumber: ca.caNumber,
          forWhat: ca.notes || 'Cash Approval',
          toWhomPaid: ca.vendor?.name,
          grandTotal: ca.totalAmount,
          amount: ca.totalAmount,
          fromDepartment: 'Procurement',
          ...ca
        }));
        payments = [...payments, ...poFormatted, ...caFormatted];
        const forwardedPayments = payments.filter(p => p.workflowStatus === 'Forwarded to CEO');
        setRecentPayments(forwardedPayments.slice(0, 10));
      }

    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load dashboard data');
      console.error('Error loading dashboard:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboardData();
  }, [loadDashboardData]);

  // Get status color
  const getStatusColor = (status) => {
    if (!status) return 'default';
    const statusStr = String(status).toLowerCase();
    const colors = {
      'draft': 'default',
      'submitted': 'info',
      'under review': 'warning',
      'approved': 'success',
      'rejected': 'error',
      'rejected in procurement': 'error',
      'partially fulfilled': 'info',
      'fulfilled': 'success',
      'cancelled': 'default',
      'send to ceo office': 'warning',
      'returned from ceo office': 'warning',
      'paid': 'success'
    };
    // Check if status contains any of the keys
    for (const [key, color] of Object.entries(colors)) {
      if (statusStr.includes(key)) {
        return color;
      }
    }
    return 'default';
  };

  // Get priority color
  const getPriorityColor = (priority) => {
    const colors = {
      'Low': 'default',
      'Medium': 'info',
      'High': 'warning',
      'Urgent': 'error'
    };
    return colors[priority] || 'default';
  };

  // Format currency
  const formatCurrency = (value) =>
    new Intl.NumberFormat('en-PK', {
      style: 'currency',
      currency: 'PKR',
      maximumFractionDigits: 0
    }).format(value || 0);

  // Format date
  const formatDate = (date) => {
    if (!date) return '—';
    return dayjs(date).format('DD-MMM-YYYY');
  };

  // Format date for document display
  const formatDateForDocument = (dateString) => {
    if (!dateString) return 'N/A';
    try {
      const date = new Date(dateString);
      const day = date.getDate();
      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const month = monthNames[date.getMonth()];
      const year = date.getFullYear();
      return `${day}-${month}-${year}`;
    } catch (error) {
      return 'N/A';
    }
  };

  // Get workflow status color
  const getWorkflowStatusColor = (workflowStatus) => {
    if (!workflowStatus) return 'default';
    if (workflowStatus.includes('Approved')) return 'success';
    if (workflowStatus.includes('Rejected')) return 'error';
    if (workflowStatus.includes('Returned')) return 'warning';
    if (workflowStatus.includes('Send to')) return 'info';
    if (workflowStatus.includes('Forwarded')) return 'primary';
    return 'default';
  };

  // Handle print
  const handlePrint = () => {
    if (!viewDialog.settlement) return;
    // Tovus-branded print of the open document
    const target = document.querySelector('.MuiDialog-root .print-content')
      || document.querySelector('.MuiDialog-root .MuiDialogContent-root');
    // each document the open tab shows (indent, PO, comparative, quotations, GRNs) on its own branded page
    printTovusDocumentsIn(target, {
      fallbackTitle: viewDialog.isPurchaseOrder ? 'Purchase Order' : viewDialog.isCashApproval ? 'Cash Approval' : 'Payment Settlement',
      fallbackRef: viewDialog.settlement?.orderNumber || viewDialog.settlement?.referenceNumber || undefined
    });
  };

  // Number to words converter for Purchase Orders
  const numberToWords = (num) => {
    if (!num || num === 0) return 'Zero Rupees Only';
    
    const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
    const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
    const teens = ['Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
    
    const convert = (n) => {
      if (n === 0) return '';
      if (n < 10) return ones[n];
      if (n < 20) return teens[n - 10];
      if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 ? ' ' + ones[n % 10] : '');
      if (n < 1000) return ones[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' + convert(n % 100) : '');
      if (n < 100000) return convert(Math.floor(n / 1000)) + ' Thousand' + (n % 1000 ? ' ' + convert(n % 1000) : '');
      if (n < 10000000) return convert(Math.floor(n / 100000)) + ' Lakh' + (n % 100000 ? ' ' + convert(n % 100000) : '');
      return convert(Math.floor(n / 10000000)) + ' Crore' + (n % 10000000 ? ' ' + convert(n % 10000000) : '');
    };
    
    const amount = Math.floor(num);
    const paise = Math.round((num - amount) * 100);
    
    let result = convert(amount) + ' Rupees';
    if (paise > 0) {
      result += ' and ' + convert(paise) + ' Paise';
    }
    result += ' Only';
    
    return result;
  };

  const formatDateForPrint = (date) => {
    if (!date) return '';
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const d = new Date(date);
    return `${d.getDate()}-${months[d.getMonth()]}-${d.getFullYear()}`;
  };

  const formatNumber = (num) => {
    if (num === null || num === undefined) return '0.00';
    return parseFloat(num).toFixed(2);
  };

  const theme = useTheme();
  // Purchase Order View Component
  // The shared Purchase Order document (same on every screen)
  const PurchaseOrderView = ({ poData }) => <PODocumentView data={poData} />;

  // CEO Actions for Payments
  const handleApprovePayment = async () => {
    if (approvePaymentDialog.payment?.isPurchaseOrder) {
      try {
        setPaymentActionLoading(true);
        const response = await api.put(`/procurement/purchase-orders/${approvePaymentDialog.payment._id}/ceo-approve`, {
          approvalComments,
          digitalSignature: getAutoDigitalSignature()
        });
        let successMessage = 'Purchase order approved successfully';
        if (response.data?.sentToFinance) successMessage = 'Purchase order approved by CEO and sent to Finance (advance/partial advance terms)';
        else if (response.data?.accountsPayableCreated) successMessage += ' and added to Accounts Payable';
        toast.success(successMessage);
        setApprovePaymentDialog({ open: false, payment: null });
        setApprovalComments('');
        loadDashboardData();
      } catch (error) {
        toast.error(error.response?.data?.message || 'Failed to approve purchase order');
      } finally {
        setPaymentActionLoading(false);
      }
      return;
    }

    if (approvePaymentDialog.payment?.isCashApproval) {
      try {
        setPaymentActionLoading(true);
        await api.put(`/cash-approvals/${approvePaymentDialog.payment._id}/ceo-approve`, {
          comments: approvalComments,
          approvalComments,
          digitalSignature: getAutoDigitalSignature()
        });
        toast.success('Cash approval approved by CEO and sent to Finance');
        setApprovePaymentDialog({ open: false, payment: null });
        setApprovalComments('');
        loadDashboardData();
      } catch (error) {
        toast.error(error.response?.data?.message || 'Failed to approve cash approval');
      } finally {
        setPaymentActionLoading(false);
      }
      return;
    }

    try {
      setPaymentActionLoading(true);
      const response = await paymentSettlementService.approvePayment(approvePaymentDialog.payment._id, {
        comments: approvalComments || 'Document approved',
        digitalSignature: getAutoDigitalSignature()
      });
      
      let successMessage = 'Payment approved successfully';
      if (response.data?.accountsPayableCreated) {
        successMessage += ' and added to Accounts Payable';
      }
      
      toast.success(successMessage);
      setApprovePaymentDialog({ open: false, payment: null });
      setApprovalComments('');
      loadDashboardData();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to approve payment');
    } finally {
      setPaymentActionLoading(false);
    }
  };

  const handleRejectPayment = async () => {
    if (!rejectionComments.trim()) {
      toast.error('Please provide comments');
      return;
    }
    const effectiveSignature = getAutoDigitalSignature();
    if (!effectiveSignature) {
      toast.error('No digital signature on your profile. Please add one in Profile settings.');
      return;
    }

    if (rejectPaymentDialog.payment?.isPurchaseOrder) {
      try {
        setPaymentActionLoading(true);
        await api.put(`/procurement/purchase-orders/${rejectPaymentDialog.payment._id}/ceo-reject`, {
          rejectionComments,
          digitalSignature: effectiveSignature
        });
        toast.success('Purchase order rejected successfully');
        setRejectPaymentDialog({ open: false, payment: null });
        setRejectionComments('');
                loadDashboardData();
      } catch (error) {
        toast.error(error.response?.data?.message || 'Failed to reject purchase order');
      } finally {
        setPaymentActionLoading(false);
      }
      return;
    }

    if (rejectPaymentDialog.payment?.isCashApproval) {
      try {
        setPaymentActionLoading(true);
        await api.put(`/cash-approvals/${rejectPaymentDialog.payment._id}/ceo-reject`, {
          rejectionComments,
          comments: rejectionComments,
          digitalSignature: effectiveSignature
        });
        toast.success('Cash approval rejected successfully');
        setRejectPaymentDialog({ open: false, payment: null });
        setRejectionComments('');
                loadDashboardData();
      } catch (error) {
        toast.error(error.response?.data?.message || 'Failed to reject cash approval');
      } finally {
        setPaymentActionLoading(false);
      }
      return;
    }

    try {
      setPaymentActionLoading(true);
      await paymentSettlementService.rejectPayment(rejectPaymentDialog.payment._id, {
        comments: rejectionComments,
        digitalSignature: effectiveSignature
      });
      toast.success('Payment rejected successfully');
      setRejectPaymentDialog({ open: false, payment: null });
      setRejectionComments('');
            loadDashboardData();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to reject payment');
    } finally {
      setPaymentActionLoading(false);
    }
  };

  const handleReturnPayment = async () => {
    if (!returnComments.trim()) {
      toast.error('Please provide objection comments');
      return;
    }
    const effectiveSignature = getAutoDigitalSignature();
    if (!effectiveSignature) {
      toast.error('No digital signature on your profile. Please add one in Profile settings.');
      return;
    }

    if (returnPaymentDialog.payment?.isPurchaseOrder) {
      try {
        setPaymentActionLoading(true);
        await api.put(`/procurement/purchase-orders/${returnPaymentDialog.payment._id}/ceo-return`, {
          returnComments,
          digitalSignature: effectiveSignature
        });
        toast.success('Purchase order returned successfully');
        setReturnPaymentDialog({ open: false, payment: null });
        setReturnComments('');
                loadDashboardData();
      } catch (error) {
        toast.error(error.response?.data?.message || 'Failed to return purchase order');
      } finally {
        setPaymentActionLoading(false);
      }
      return;
    }

    if (returnPaymentDialog.payment?.isCashApproval) {
      try {
        setPaymentActionLoading(true);
        await api.put(`/cash-approvals/${returnPaymentDialog.payment._id}/ceo-return`, {
          returnComments,
          comments: returnComments
        });
        toast.success('Cash approval returned successfully');
        setReturnPaymentDialog({ open: false, payment: null });
        setReturnComments('');
                loadDashboardData();
      } catch (error) {
        toast.error(error.response?.data?.message || 'Failed to return cash approval');
      } finally {
        setPaymentActionLoading(false);
      }
      return;
    }

    try {
      setPaymentActionLoading(true);
      await paymentSettlementService.updateWorkflowStatus(returnPaymentDialog.payment._id, {
        workflowStatus: 'Returned from CEO Office',
        comments: `Returned with objection: ${returnComments}`,
        digitalSignature: effectiveSignature
      });
      toast.success('Payment returned with objection successfully');
      setReturnPaymentDialog({ open: false, payment: null });
      setReturnComments('');
            loadDashboardData();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Failed to return payment');
    } finally {
      setPaymentActionLoading(false);
    }
  };

  if (loading) {
    return (
      <Box sx={{ p: 3, display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '400px' }}>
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

  return (
    <Box sx={{ p: 3 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 3 }}>
        <Box>
          <Typography variant="h4" fontWeight={700}>
            Indents Dashboard
          </Typography>
          <Typography color="text.secondary">
            Overview of indent management and tracking
          </Typography>
        </Box>
        <Stack direction="row" spacing={2}>
          <Tooltip title="View All Indents">
            <IconButton 
              color="primary" 
              onClick={() => navigate('/general/indents')}
              sx={{ bgcolor: 'primary.50', '&:hover': { bgcolor: 'primary.100' } }}
            >
              <Visibility />
            </IconButton>
          </Tooltip>
          <Button
            variant="contained"
            startIcon={<Add />}
            onClick={() => navigate('/general/indents/create')}
          >
            Create Indent
          </Button>
        </Stack>
      </Stack>

      {/* Urgent Documents Section - Recommended by Coordinator */}
      {recentPayments.length > 0 && (
        <Card sx={{ mb: 3, borderLeft: '4px solid', borderLeftColor: 'warning.main' }}>
          <CardContent>
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
              <Box>
                <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 0.5 }}>
                  <Typography variant="h6" fontWeight={600}>
                    Urgent Documents
                  </Typography>
                  <Chip 
                    icon={<Recommend />}
                    label="Recommended by Coordinator"
                    size="small"
                    color="warning"
                    variant="outlined"
                  />
                </Stack>
                <Typography variant="body2" color="text.secondary">
                  {recentPayments.length} payment{recentPayments.length !== 1 ? 's' : ''} forwarded for your review
                </Typography>
              </Box>
              <Button size="small" onClick={() => navigate('/general/indents')}>
                View All
              </Button>
            </Stack>
            
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell><strong>Reference #</strong></TableCell>
                    <TableCell><strong>Description</strong></TableCell>
                    <TableCell><strong>Department</strong></TableCell>
                    <TableCell><strong>Amount</strong></TableCell>
                    <TableCell align="center"><strong>Actions</strong></TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {recentPayments.slice(0, 5).map((payment) => (
                    <TableRow key={payment._id} hover>
                      <TableCell>
                        <Typography variant="body2" fontWeight={600}>
                          {payment.referenceNumber || payment._id}
                        </Typography>
                      </TableCell>
                      <TableCell>
                        <Typography variant="body2" noWrap sx={{ maxWidth: 250 }}>
                          {payment.forWhat || payment.toWhomPaid || '—'}
                        </Typography>
                      </TableCell>
                      <TableCell>{payment.fromDepartment || '—'}</TableCell>
                      <TableCell>
                        <Typography variant="body2" fontWeight={600} color="primary">
                          {formatCurrency(payment.grandTotal || payment.amount || 0)}
                        </Typography>
                      </TableCell>
                      <TableCell align="center">
                        <Stack direction="row" spacing={1} justifyContent="center">
                          <Tooltip title="View Details">
                            <IconButton
                              size="small"
                              color="primary"
                              onClick={async () => {
                                if (payment.isPurchaseOrder) {
                                  try {
                                    const r = await api.get(`/procurement/purchase-orders/${payment._id}`);
                                    const d = r.data.data;
                                    let poQuotations = [];
                                    let poGrns = [];
                                    const linkedDocuments = [];
                                    const pushDocs = (items = [], source = 'Attachment') => {
                                      items.forEach((item, idx) => {
                                        const url = item?.url || item?.path || '';
                                        const name = item?.originalName || item?.filename || `Document ${idx + 1}`;
                                        if (!name && !url) return;
                                        linkedDocuments.push({
                                          id: item?._id || `${source}-${idx}`,
                                          source,
                                          name,
                                          url,
                                          uploadedAt: item?.uploadedAt || null,
                                          mimeType: item?.mimeType || ''
                                        });
                                      });
                                    };
                                    if (d?.indent?._id) {
                                      try {
                                        const qRes = await api.get(`/procurement/quotations/by-indent/${d.indent._id}`);
                                        if (qRes.data?.success && Array.isArray(qRes.data.data)) {
                                          poQuotations = qRes.data.data;
                                        }
                                      } catch (_) { /* ignore */ }
                                      try {
                                        const grnRes = await api.get(`/procurement/goods-receive?purchaseOrder=${d._id}`);
                                        if (grnRes.data?.success && Array.isArray(grnRes.data.data)) {
                                          poGrns = grnRes.data.data;
                                        }
                                      } catch (_) { /* ignore */ }
                                    }
                                    pushDocs(d?.attachments, 'Purchase Order');
                                    pushDocs(d?.indent?.attachments, 'Indent');
                                    poQuotations.forEach((q, qIdx) => pushDocs(q?.attachments, `Quotation ${q?.quotationNumber || q?.quoteNumber || qIdx + 1}`));
                                    setViewDialog({
                                      open: true,
                                      settlement: d,
                                      isPurchaseOrder: true,
                                      isCashApproval: false,
                                      poQuotations,
                                      poGrns,
                                      poLinkedDocs: linkedDocuments,
                                      poAuditTab: 0
                                    });
                                  } catch (e) {
                                    console.error('Error fetching purchase order details:', e);
                                    toast.error('Failed to load purchase order details');
                                  }
                                } else if (payment.isCashApproval) {
                                  try {
                                    const r = await api.get(`/cash-approvals/${payment._id}`);
                                    const d = r.data.data;
                                    let quotations = [];
                                    const linkedDocuments = [];
                                    const pushDocs = (items = [], source = 'Attachment') => {
                                      items.forEach((item, idx) => {
                                        const url = item?.url || item?.path || '';
                                        const name = item?.originalName || item?.filename || `Document ${idx + 1}`;
                                        if (!name && !url) return;
                                        linkedDocuments.push({
                                          id: item?._id || `${source}-${idx}`,
                                          source,
                                          name,
                                          url,
                                          uploadedAt: item?.uploadedAt || null,
                                          mimeType: item?.mimeType || ''
                                        });
                                      });
                                    };
                                    if (d?.indent?._id) {
                                      try {
                                        const qRes = await api.get(`/procurement/quotations/by-indent/${d.indent._id}`);
                                        if (qRes.data?.success && Array.isArray(qRes.data.data)) {
                                          quotations = qRes.data.data;
                                        }
                                      } catch (_) { /* ignore */ }
                                    }
                                    pushDocs(d?.attachments, 'General Attachment');
                                    pushDocs(d?.purchaseReceipts, 'Purchase Receipt');
                                    pushDocs(d?.receiptAttachments, 'Settlement Receipt');
                                    setViewDialog({ open: true, settlement: d, isPurchaseOrder: false, isCashApproval: true, quotations, caLinkedDocs: linkedDocuments, poAuditTab: 0 });
                                  } catch (e) {
                                    console.error('Error fetching cash approval details:', e);
                                    toast.error('Failed to load cash approval details');
                                  }
                                } else {
                                  try {
                                    const response = await paymentSettlementService.getPaymentSettlement(payment._id);
                                    const settlementData = response.data.data || response.data;
                                    // Check if payment settlement is related to a PO
                                    if (settlementData.isPurchaseOrder || (settlementData.referenceNumber && settlementData.referenceNumber.startsWith('P'))) {
                                      try {
                                        let poResponse;
                                        if (settlementData.isPurchaseOrder && payment._id) {
                                          poResponse = await api.get(`/procurement/purchase-orders/${payment._id}`);
                                        } else if (settlementData.referenceNumber) {
                                          const searchResponse = await api.get(`/procurement/purchase-orders?search=${settlementData.referenceNumber}`);
                                          if (searchResponse.data?.data?.length > 0) {
                                            poResponse = await api.get(`/procurement/purchase-orders/${searchResponse.data.data[0]._id}`);
                                          }
                                        }
                                        if (poResponse?.data?.success) {
                                          setViewDialog({ open: true, settlement: poResponse.data.data, isPurchaseOrder: true, isCashApproval: false, poQuotations: [], poGrns: [], poLinkedDocs: [], poAuditTab: 0 });
                                        } else {
                                          setViewDialog({ open: true, settlement: settlementData, isPurchaseOrder: false, isCashApproval: false });
                                        }
                                      } catch (poError) {
                                        setViewDialog({ open: true, settlement: settlementData, isPurchaseOrder: false, isCashApproval: false });
                                      }
                                    } else {
                                      setViewDialog({ open: true, settlement: settlementData, isPurchaseOrder: false, isCashApproval: false });
                                    }
                                  } catch (error) {
                                    console.error('Error fetching settlement details:', error);
                                    toast.error('Failed to load payment details');
                                  }
                                }
                              }}
                            >
                              <Visibility fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          <Tooltip title="Approve">
                            <IconButton
                              size="small"
                              color="success"
                              onClick={() => setApprovePaymentDialog({ open: true, payment })}
                            >
                              <CheckCircle fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          <Tooltip title="Reject">
                            <IconButton
                              size="small"
                              color="error"
                              onClick={() => setRejectPaymentDialog({ open: true, payment })}
                            >
                              <CancelIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                          <Tooltip title="Return with Objection">
                            <IconButton
                              size="small"
                              color="warning"
                              onClick={() => setReturnPaymentDialog({ open: true, payment })}
                            >
                              <WarningIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        </Stack>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            {recentPayments.length > 5 && (
              <Box sx={{ mt: 2, textAlign: 'center' }}>
                <Button
                  size="small"
                  onClick={() => navigate('/general/indents')}
                >
                  View {recentPayments.length - 5} more document{recentPayments.length - 5 !== 1 ? 's' : ''}
                </Button>
              </Box>
            )}
          </CardContent>
        </Card>
      )}

      {/* Statistics Cards */}
      <Grid container spacing={3} sx={{ mb: 3 }}>
        <Grid item xs={12} sm={6} md={3}>
          <StatCard
            title="Total Indents"
            value={stats?.total || 0}
            subtitle={`${stats?.myIndents || 0} my indents`}
            icon={<Assignment />}
            color="primary.main"
            onClick={() => navigate('/general/indents')}
          />
        </Grid>
        <Grid item xs={12} sm={6} md={3}>
          <StatCard
            title="Pending Approval"
            value={stats?.pendingApproval || 0}
            subtitle="Awaiting review"
            icon={<PendingActions />}
            color="warning.main"
            onClick={() => navigate('/general/indents?status=Submitted')}
          />
        </Grid>
        <Grid item xs={12} sm={6} md={3}>
          <StatCard
            title="Approved"
            value={stats?.byStatus?.Approved || 0}
            subtitle={`${stats?.byStatus?.['Partially Fulfilled'] || 0} partially fulfilled`}
            icon={<CheckCircle />}
            color="success.main"
            onClick={() => navigate('/general/indents?status=Approved')}
          />
        </Grid>
        <Grid item xs={12} sm={6} md={3}>
          <StatCard
            title="Total Estimated Cost"
            value={formatCurrency(stats?.totalEstimatedCost || 0)}
            subtitle="All indents"
            icon={<Schedule />}
            color="info.main"
          />
        </Grid>
      </Grid>

      <Grid container spacing={3}>
        {/* Recent Indents */}
        <Grid item xs={12} md={6}>
          <Card>
            <CardContent>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
                <Typography variant="h6" fontWeight={600}>
                  Recent Indents
                </Typography>
                <Button size="small" onClick={() => navigate('/general/indents')}>
                  View All
                </Button>
              </Stack>
              {recentIndents.length === 0 ? (
                <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 3 }}>
                  No indents found
                </Typography>
              ) : (
                <TableContainer>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell><strong>Indent #</strong></TableCell>
                        <TableCell><strong>Title</strong></TableCell>
                        <TableCell><strong>Department</strong></TableCell>
                        <TableCell><strong>Status</strong></TableCell>
                        <TableCell><strong>Date</strong></TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {recentIndents.map((indent) => (
                        <TableRow 
                          key={indent._id}
                          hover
                          sx={{ cursor: 'pointer' }}
                          onClick={() => navigate(`/general/indents/${indent._id}`)}
                        >
                          <TableCell>{indent.indentNumber}</TableCell>
                          <TableCell>
                            <Typography variant="body2" noWrap sx={{ maxWidth: 200 }}>
                              {indent.title}
                            </Typography>
                          </TableCell>
                          <TableCell>{indent.department?.name || '—'}</TableCell>
                          <TableCell>
                            <Chip 
                              label={indent.status} 
                              size="small" 
                              color={getStatusColor(indent.status)}
                            />
                          </TableCell>
                          <TableCell>{formatDate(indent.requestedDate)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </CardContent>
          </Card>
        </Grid>

        {/* All Forwarded Payments */}
        <Grid item xs={12} md={6}>
          <Card>
            <CardContent>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
                <Box>
                  <Stack direction="row" alignItems="center" spacing={1}>
                    <Typography variant="h6" fontWeight={600}>
                      All Forwarded Payments
                    </Typography>
                    <Chip 
                      icon={<Recommend />}
                      label="From Coordinator"
                      size="small"
                      color="primary"
                      variant="outlined"
                    />
                  </Stack>
                  <Typography variant="caption" color="text.secondary">
                    Documents forwarded by coordinator for your review
                  </Typography>
                </Box>
                <Button size="small" onClick={() => navigate('/general/indents')}>
                  View All
                </Button>
              </Stack>
              {recentPayments.length === 0 ? (
                <Box sx={{ textAlign: 'center', py: 4 }}>
                  <CheckCircle sx={{ fontSize: 48, color: 'text.secondary', mb: 1 }} />
                  <Typography variant="body2" color="text.secondary">
                    No payments forwarded for review
                  </Typography>
                </Box>
              ) : (
                <TableContainer>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell><strong>Reference #</strong></TableCell>
                        <TableCell><strong>Description</strong></TableCell>
                        <TableCell><strong>Department</strong></TableCell>
                        <TableCell><strong>Amount</strong></TableCell>
                        <TableCell><strong>Actions</strong></TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {recentPayments.map((payment) => (
                        <TableRow 
                          key={payment._id}
                          hover
                          sx={{ cursor: 'pointer' }}
                        >
                          <TableCell>
                            <Typography variant="body2" fontWeight={600}>
                              {payment.referenceNumber || payment._id}
                            </Typography>
                          </TableCell>
                          <TableCell>
                            <Typography variant="body2" noWrap sx={{ maxWidth: 200 }}>
                              {payment.forWhat || payment.toWhomPaid || '—'}
                            </Typography>
                          </TableCell>
                          <TableCell>{payment.fromDepartment || '—'}</TableCell>
                          <TableCell>
                            <Typography variant="body2" fontWeight={600} color="primary">
                              {formatCurrency(payment.grandTotal || payment.amount || 0)}
                            </Typography>
                          </TableCell>
                          <TableCell>
                            <IconButton
                              size="small"
                              color="primary"
                              onClick={() => navigate(`/general/ceo-secretariat/payments?settlementId=${payment._id}`)}
                            >
                              <Visibility fontSize="small" />
                            </IconButton>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </CardContent>
          </Card>
        </Grid>

        {/* My Indents */}
        <Grid item xs={12} md={6}>
          <Card>
            <CardContent>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
                <Typography variant="h6" fontWeight={600}>
                  My Indents
                </Typography>
                <Button size="small" onClick={() => navigate('/general/indents?myIndents=true')}>
                  View All
                </Button>
              </Stack>
              {myIndents.length === 0 ? (
                <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 3 }}>
                  No indents found
                </Typography>
              ) : (
                <TableContainer>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell><strong>Indent #</strong></TableCell>
                        <TableCell><strong>Title</strong></TableCell>
                        <TableCell><strong>Status</strong></TableCell>
                        <TableCell><strong>Priority</strong></TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {myIndents.map((indent) => (
                        <TableRow 
                          key={indent._id}
                          hover
                          sx={{ cursor: 'pointer' }}
                          onClick={() => navigate(`/general/indents/${indent._id}`)}
                        >
                          <TableCell>{indent.indentNumber}</TableCell>
                          <TableCell>
                            <Typography variant="body2" noWrap sx={{ maxWidth: 200 }}>
                              {indent.title}
                            </Typography>
                          </TableCell>
                          <TableCell>
                            <Chip 
                              label={indent.status} 
                              size="small" 
                              color={getStatusColor(indent.status)}
                            />
                          </TableCell>
                          <TableCell>
                            <Chip 
                              label={indent.priority} 
                              size="small" 
                              color={getPriorityColor(indent.priority)}
                              variant="outlined"
                            />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      {/* Status Distribution */}
      {stats && (
        <Grid container spacing={3} sx={{ mt: 2 }}>
          <Grid item xs={12} md={6}>
            <Card>
              <CardContent>
                <Typography variant="h6" fontWeight={600} sx={{ mb: 2 }}>
                  Status Distribution
                </Typography>
                <Stack spacing={1}>
                  {Object.entries(stats.byStatus || {}).map(([status, count]) => (
                    count > 0 && (
                      <Stack key={status} direction="row" justifyContent="space-between" alignItems="center">
                        <Chip label={status} size="small" color={getStatusColor(status)} />
                        <Typography variant="body2" fontWeight={600}>
                          {count}
                        </Typography>
                      </Stack>
                    )
                  ))}
                </Stack>
              </CardContent>
            </Card>
          </Grid>
          <Grid item xs={12} md={6}>
            <Card>
              <CardContent>
                <Typography variant="h6" fontWeight={600} sx={{ mb: 2 }}>
                  Priority Distribution
                </Typography>
                <Stack spacing={1}>
                  {Object.entries(stats.byPriority || {}).map(([priority, count]) => (
                    count > 0 && (
                      <Stack key={priority} direction="row" justifyContent="space-between" alignItems="center">
                        <Chip 
                          label={priority} 
                          size="small" 
                          color={getPriorityColor(priority)}
                          variant="outlined"
                        />
                        <Typography variant="body2" fontWeight={600}>
                          {count}
                        </Typography>
                      </Stack>
                    )
                  ))}
                </Stack>
              </CardContent>
            </Card>
          </Grid>
        </Grid>
      )}

      {/* CEO Payment Action Dialogs */}
      {/* Approve Payment Dialog */}
      <Dialog open={approvePaymentDialog.open} onClose={() => setApprovePaymentDialog({ open: false, payment: null })}>
        <DialogTitle>Approve Payment</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Approve payment settlement: <strong>{approvePaymentDialog.payment?.referenceNumber}</strong>
          </Typography>
          <TextField
            fullWidth
            multiline
            rows={3}
            label="Comments (Optional)"
            value={approvalComments}
            onChange={(e) => setApprovalComments(e.target.value)}
            sx={{ mb: 1 }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setApprovePaymentDialog({ open: false, payment: null })}>Cancel</Button>
          <Button
            onClick={handleApprovePayment}
            variant="contained"
            color="success"
            disabled={paymentActionLoading}
            startIcon={<CheckCircle />}
          >
            {paymentActionLoading ? <CircularProgress size={20} /> : 'Approve'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Reject Payment Dialog */}
      <Dialog open={rejectPaymentDialog.open} onClose={() => setRejectPaymentDialog({ open: false, payment: null })}>
        <DialogTitle>Reject Payment</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Reject payment settlement: <strong>{rejectPaymentDialog.payment?.referenceNumber}</strong>
          </Typography>
          <TextField
            fullWidth
            multiline
            rows={3}
            label="Rejection Comments"
            value={rejectionComments}
            onChange={(e) => setRejectionComments(e.target.value)}
            required
            sx={{ mb: 2 }}
          />
          {currentUser?.digitalSignature && (
            <Box sx={{ mt: 1, p: 1.5, bgcolor: 'grey.50', borderRadius: 1, border: '1px solid', borderColor: 'divider' }}>
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.5 }}>
                Your profile signature will be applied automatically
              </Typography>
              <DigitalSignatureImage userOrPath={currentUser} alt="Your signature" />
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRejectPaymentDialog({ open: false, payment: null })}>Cancel</Button>
          <Button
            onClick={handleRejectPayment}
            variant="contained"
            color="error"
            disabled={paymentActionLoading || !rejectionComments.trim()}
            startIcon={<CancelIcon />}
          >
            {paymentActionLoading ? <CircularProgress size={20} /> : 'Reject'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Return Payment with Objection Dialog */}
      <Dialog open={returnPaymentDialog.open} onClose={() => setReturnPaymentDialog({ open: false, payment: null })}>
        <DialogTitle>Return Payment with Objection</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Return payment settlement with objection: <strong>{returnPaymentDialog.payment?.referenceNumber}</strong>
          </Typography>
          <TextField
            fullWidth
            multiline
            rows={4}
            label="Objection Comments"
            value={returnComments}
            onChange={(e) => setReturnComments(e.target.value)}
            placeholder="Specify the objection or issue with this payment..."
            required
            sx={{ mb: 2 }}
          />
          {currentUser?.digitalSignature && (
            <Box sx={{ mt: 1, p: 1.5, bgcolor: 'grey.50', borderRadius: 1, border: '1px solid', borderColor: 'divider' }}>
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.5 }}>
                Your profile signature will be applied automatically
              </Typography>
              <DigitalSignatureImage userOrPath={currentUser} alt="Your signature" />
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setReturnPaymentDialog({ open: false, payment: null })}>Cancel</Button>
          <Button
            onClick={handleReturnPayment}
            variant="contained"
            color="warning"
            disabled={paymentActionLoading || !returnComments.trim()}
            startIcon={<WarningIcon />}
          >
            {paymentActionLoading ? <CircularProgress size={20} /> : 'Return with Objection'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* View Payment Detail Dialog */}
      <Dialog
        open={viewDialog.open}
        onClose={() => setViewDialog({ open: false, settlement: null, isPurchaseOrder: false, isCashApproval: false, quotations: [], caLinkedDocs: [], poQuotations: [], poGrns: [], poLinkedDocs: [], poAuditTab: 0 })}
        maxWidth={(viewDialog.isPurchaseOrder || viewDialog.isCashApproval) ? false : "md"}
        fullWidth
        PaperProps={{
          sx: {
            borderRadius: 0,
            boxShadow: '0 4px 20px rgba(0,0,0,0.15)',
            bgcolor: 'background.paper',
            ...((viewDialog.isPurchaseOrder || viewDialog.isCashApproval) && {
              width: '90%',
              maxWidth: '210mm',
              maxHeight: '95vh',
              '@media print': {
                boxShadow: 'none',
                maxWidth: '100%',
                margin: 0,
                height: '100%',
                width: '100%',
                maxHeight: '100%'
              }
            })
          }
        }}
      >
        <DialogTitle sx={{ p: 0, m: 0, '@media print': { display: (viewDialog.isPurchaseOrder || viewDialog.isCashApproval) ? 'none' : 'block' } }}>
          <Box sx={{ 
            display: 'flex', 
            justifyContent: 'space-between', 
            alignItems: 'center',
            p: 2,
            borderBottom: (t) => `1px solid ${t.palette.divider}`
          }}>
            <Typography variant="h6" sx={{ fontWeight: 600, color: 'text.primary' }}>
              {viewDialog.isPurchaseOrder ? 'Purchase Order Details' : viewDialog.isCashApproval ? 'Cash Approval Details' : 'PAYMENT SETTLEMENT'}
            </Typography>
            <Box sx={{ display: 'flex', gap: 1 }}>
              {viewDialog.isPurchaseOrder && (
                <Button
                  variant="contained"
                  startIcon={<PrintIcon />}
                  onClick={handlePrint}
                  size="small"
                  sx={{ '@media print': { display: 'none' } }}
                >
                  Print
                </Button>
              )}
              <IconButton 
                size="small" 
                onClick={() => setViewDialog({ open: false, settlement: null, isPurchaseOrder: false, isCashApproval: false, quotations: [], caLinkedDocs: [], poQuotations: [], poGrns: [], poLinkedDocs: [], poAuditTab: 0 })}
                sx={{ color: 'text.secondary', '@media print': { display: 'none' } }}
              >
                <CloseIcon />
              </IconButton>
            </Box>
          </Box>
        </DialogTitle>
        <DialogContent sx={{ p: 0, bgcolor: 'background.paper', overflow: 'auto', '@media print': { p: 0, overflow: 'visible' } }}>
          {viewDialog.settlement && (
            <Box sx={{ 
              p: (viewDialog.isPurchaseOrder || viewDialog.isCashApproval) ? 0 : 4, 
              bgcolor: 'background.paper',
              fontFamily: (viewDialog.isPurchaseOrder || viewDialog.isCashApproval) ? 'Arial, sans-serif' : '"Times New Roman", serif'
            }} className={(viewDialog.isPurchaseOrder || viewDialog.isCashApproval) ? "print-content" : ""}>
              {/* Show Purchase Order view if it's a PO */}
              {viewDialog.isPurchaseOrder ? (
                <>
                  <Tabs
                    value={viewDialog.poAuditTab ?? 0}
                    onChange={(_, v) => setViewDialog((prev) => ({ ...prev, poAuditTab: v }))}
                    sx={{ px: 2, pt: 1, borderBottom: 1, borderColor: 'divider', '@media print': { display: 'none' } }}
                    variant="scrollable"
                    scrollButtons="auto"
                  >
                    <Tab label="Indent" />
                    <Tab label="Purchase Order" />
                    <Tab label="Comparative Statement" />
                    <Tab label={`Quotations (${viewDialog.poQuotations?.length || 0})`} />
                    <Tab label={viewDialog.poGrns?.length > 0 ? `GRN(s) (${viewDialog.poGrns.length})` : 'GRN(s)'} />
                    <Tab label={`Attached Documents (${viewDialog.poLinkedDocs?.length || 0})`} />
                  </Tabs>

                  {viewDialog.poAuditTab === 0 && (
                    <Box sx={{ p: 2, overflowX: 'auto' }}>
                      {!viewDialog.settlement?.indent ? (
                        <Typography color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
                          No indent linked with this PO.
                        </Typography>
                      ) : (
                        <>
                        <LightDocument><PurchaseOrderAttachmentsPanel attachments={viewDialog.settlement.indent.attachments} title="Indent Attachments" sx={{ maxWidth: '210mm', mx: 'auto' }} /></LightDocument>
                        <PurchaseRequestDocument indent={viewDialog.settlement.indent} approvals="approved" />
                        </>
                      )}
                    </Box>
                  )}

                  {viewDialog.poAuditTab === 1 && (
                    <PurchaseOrderView poData={viewDialog.settlement} />
                  )}

                  {viewDialog.poAuditTab === 2 && (
                    <Box sx={{ p: 2, overflowX: 'auto' }}>
                      <ComparativeStatementView
                        requisition={viewDialog.settlement?.indent}
                        {...scopeComparativeToDocumentLot(viewDialog.settlement, viewDialog.poQuotations)}
                        approvalAuthority={viewDialog.settlement?.indent?.comparativeStatementApprovals || {}}
                        note={viewDialog.settlement?.indent?.notes ?? ''}
                        readOnly
                        formatNumber={formatNumber}
                        loadingQuotations={false}
                        showPrintButton={false}
                      />
                    </Box>
                  )}

                  {viewDialog.poAuditTab === 3 && (
                    <Box sx={{ p: 2 }}>
                      {(!viewDialog.poQuotations || viewDialog.poQuotations.length === 0) ? (
                        <Typography color="text.secondary">No quotations for this requisition.</Typography>
                      ) : (
                        <Stack spacing={4}>
                          {viewDialog.poQuotations.map((q) => (
                            <QuotationDetailView
                              key={q._id}
                              quotation={q}
                              formatNumber={formatNumber}
                              formatDateForPrint={formatDateForPrint}
                            />
                          ))}
                        </Stack>
                      )}
                    </Box>
                  )}

                  {viewDialog.poAuditTab === 4 && (
                    <Box sx={{ p: 2 }}>
                      {(!viewDialog.poGrns || viewDialog.poGrns.length === 0) ? (
                        <Typography color="text.secondary">No GRN attached to this PO.</Typography>
                      ) : (
                        <Box>
                          {viewDialog.poGrns.map((grn) => (
                            <GrnCopyView key={grn._id} grn={grn} poNumber={viewDialog.settlement?.orderNumber} companyName={viewDialog.settlement?.companyId?.name || viewDialog.settlement?.indent?.companyId?.name} />
                          ))}
                        </Box>
                      )}
                    </Box>
                  )}

                  {viewDialog.poAuditTab === 5 && (
                    <Box sx={{ p: 2 }}>
                      {(!viewDialog.poLinkedDocs || viewDialog.poLinkedDocs.length === 0) ? (
                        <Typography color="text.secondary">No attached documents found.</Typography>
                      ) : (
                        <TableContainer component={Paper} variant="outlined">
                          <Table size="small">
                            <TableHead>
                              <TableRow>
                                <TableCell>#</TableCell>
                                <TableCell>Source</TableCell>
                                <TableCell>Document</TableCell>
                                <TableCell>Date</TableCell>
                                <TableCell align="right">Action</TableCell>
                              </TableRow>
                            </TableHead>
                            <TableBody>
                              {viewDialog.poLinkedDocs.map((doc, idx) => (
                                <TableRow key={doc.id || idx}>
                                  <TableCell>{idx + 1}</TableCell>
                                  <TableCell>{doc.source || 'Attachment'}</TableCell>
                                  <TableCell>{doc.name || 'Document'}</TableCell>
                                  <TableCell>{doc.uploadedAt ? formatDateForDocument(doc.uploadedAt) : '—'}</TableCell>
                                  <TableCell align="right">
                                    {doc.url ? (
                                      <Button size="small" variant="outlined" onClick={() => window.open(attachmentHref(doc), '_blank', 'noopener,noreferrer')}>
                                        Open
                                      </Button>
                                    ) : '—'}
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </TableContainer>
                      )}
                    </Box>
                  )}
                </>
              ) : viewDialog.isCashApproval && isGeneralModuleCashApproval(viewDialog.settlement) ? (
                <CashApprovalGeneralDetailShell embedded hideBack ca={viewDialog.settlement} />
              ) : viewDialog.isCashApproval ? (
                <CashApprovalDetailTabsView
                  cashApproval={viewDialog.settlement}
                  tabValue={viewDialog.poAuditTab ?? 0}
                  onTabChange={(v) => setViewDialog((prev) => ({ ...prev, poAuditTab: v }))}
                  quotations={viewDialog.quotations || []}
                  linkedDocs={viewDialog.caLinkedDocs || []}
                />
              ) : (
                <>
              {/* Document Header */}
              <Box sx={{ 
                mb: 3, 
                borderBottom: '2px solid #000',
                pb: 2
              }}>
                <Typography variant="h5" sx={{ 
                  fontWeight: 700, 
                  textAlign: 'center',
                  mb: 3,
                  fontSize: '24px',
                  letterSpacing: '1px'
                }}>
                  {viewDialog.settlement.parentCompanyName || 'PAYMENT SETTLEMENT'}
                </Typography>
                
                <Grid container spacing={2} sx={{ mb: 2 }}>
                  <Grid item xs={6}>
                    <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>
                      SITE:
                    </Typography>
                    <Typography variant="body2">
                      {viewDialog.settlement.site || 'Head Office'}
                    </Typography>
                  </Grid>
                  <Grid item xs={6}>
                    <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>
                      FROM:
                    </Typography>
                    <Typography variant="body2">
                      {viewDialog.settlement.fromDepartment || 'Administration'}
                    </Typography>
                  </Grid>
                  <Grid item xs={6}>
                    <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>
                      CUSTODIEN:
                    </Typography>
                    <Typography variant="body2">
                      {viewDialog.settlement.custodian || 'N/A'}
                    </Typography>
                  </Grid>
                  <Grid item xs={6}>
                    <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>
                      DATE:
                    </Typography>
                    <Typography variant="body2">
                      {formatDateForDocument(viewDialog.settlement.date)}
                    </Typography>
                  </Grid>
                  <Grid item xs={6}>
                    <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>
                      DOCUMENT NUMBER:
                    </Typography>
                    <Typography variant="body2">
                      {viewDialog.settlement.referenceNumber?.trim() || viewDialog.settlement._id || 'N/A'}
                    </Typography>
                  </Grid>
                  <Grid item xs={6}>
                    <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>
                      NOTE:
                    </Typography>
                    <Typography variant="body2">
                      {viewDialog.settlement.attachments && viewDialog.settlement.attachments.length > 0 
                        ? 'All Supportings Attached' 
                        : 'No Attachments'}
                    </Typography>
                  </Grid>
                </Grid>
              </Box>

              {/* Transaction Details Table */}
              <Box sx={{ mb: 3 }}>
                <TableContainer component={Paper} sx={{ 
                  boxShadow: 'none',
                  border: '1px solid #000'
                }}>
                  <Table>
                    <TableHead>
                      <TableRow sx={{ bgcolor: 'grey.100' }}>
                        <TableCell sx={{ 
                          border: '1px solid #000', 
                          fontWeight: 700,
                          py: 1.5,
                          fontSize: '13px'
                        }}>
                          Date
                        </TableCell>
                        <TableCell sx={{ 
                          border: '1px solid #000', 
                          fontWeight: 700,
                          py: 1.5,
                          fontSize: '13px'
                        }}>
                          Reference No
                        </TableCell>
                        <TableCell sx={{ 
                          border: '1px solid #000', 
                          fontWeight: 700,
                          py: 1.5,
                          fontSize: '13px'
                        }}>
                          To Whom Paid
                        </TableCell>
                        <TableCell sx={{ 
                          border: '1px solid #000', 
                          fontWeight: 700,
                          py: 1.5,
                          fontSize: '13px'
                        }}>
                          For What
                        </TableCell>
                        <TableCell sx={{ 
                          border: '1px solid #000', 
                          fontWeight: 700,
                          py: 1.5,
                          fontSize: '13px',
                          textAlign: 'right'
                        }}>
                          Amount
                        </TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      <TableRow>
                        <TableCell sx={{ 
                          border: '1px solid #000',
                          py: 2,
                          fontSize: '13px'
                        }}>
                          {formatDateForDocument(viewDialog.settlement.date)}
                        </TableCell>
                        <TableCell sx={{ 
                          border: '1px solid #000',
                          py: 2,
                          fontSize: '13px'
                        }}>
                          {viewDialog.settlement.referenceNumber?.trim() || viewDialog.settlement._id || 'N/A'}
                        </TableCell>
                        <TableCell sx={{ 
                          border: '1px solid #000',
                          py: 2,
                          fontSize: '13px'
                        }}>
                          {viewDialog.settlement.toWhomPaid || 'N/A'}
                        </TableCell>
                        <TableCell sx={{ 
                          border: '1px solid #000',
                          py: 2,
                          fontSize: '13px',
                          whiteSpace: 'pre-wrap'
                        }}>
                          {viewDialog.settlement.forWhat || 'N/A'}
                        </TableCell>
                        <TableCell sx={{ 
                          border: '1px solid #000',
                          py: 2,
                          fontSize: '13px',
                          textAlign: 'right',
                          fontWeight: 600
                        }}>
                          {formatPKR(viewDialog.settlement.amount)}
                        </TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </TableContainer>
              </Box>

              {/* Grand Total */}
              <Box sx={{ 
                mb: 4,
                display: 'flex',
                justifyContent: 'flex-end'
              }}>
                <Box sx={{ 
                  border: '2px solid #000',
                  p: 2,
                  minWidth: '250px',
                  bgcolor: 'grey.50'
                }}>
                  <Typography variant="h6" sx={{ 
                    fontWeight: 700,
                    textAlign: 'right',
                    fontSize: '18px'
                  }}>
                    Grand Total: {formatPKR(viewDialog.settlement.grandTotal || viewDialog.settlement.amount || 0)}
                  </Typography>
                </Box>
              </Box>

              {/* Approval Section */}
              <Box sx={{ 
                mt: 4,
                borderTop: '1px solid #000',
                pt: 3
              }}>
                <Grid container spacing={4}>
                  <Grid item xs={4}>
                    <Box sx={{ textAlign: 'center' }}>
                      <Typography variant="body2" sx={{ 
                        fontWeight: 600, 
                        mb: 2,
                        fontSize: '13px',
                        textDecoration: 'underline'
                      }}>
                        Prepared By:
                      </Typography>
                      <Typography variant="body2" sx={{ 
                        fontWeight: 600,
                        mb: 0.5,
                        fontSize: '13px'
                      }}>
                        {viewDialog.settlement.preparedBy || 'N/A'}
                      </Typography>
                      <Typography variant="body2" sx={{ 
                        fontSize: '12px',
                        color: 'text.secondary'
                      }}>
                        {viewDialog.settlement.preparedByDesignation || 'Not specified'}
                      </Typography>
                    </Box>
                  </Grid>
                  <Grid item xs={4}>
                    <Box sx={{ textAlign: 'center' }}>
                      <Typography variant="body2" sx={{ 
                        fontWeight: 600, 
                        mb: 2,
                        fontSize: '13px',
                        textDecoration: 'underline'
                      }}>
                        Verified By:
                      </Typography>
                      <Typography variant="body2" sx={{ 
                        fontWeight: 600,
                        mb: 0.5,
                        fontSize: '13px'
                      }}>
                        {viewDialog.settlement.verifiedBy || 'N/A'}
                      </Typography>
                      <Typography variant="body2" sx={{ 
                        fontSize: '12px',
                        color: 'text.secondary'
                      }}>
                        {viewDialog.settlement.verifiedByDesignation || 'Not specified'}
                      </Typography>
                    </Box>
                  </Grid>
                  <Grid item xs={4}>
                    <Box sx={{ textAlign: 'center' }}>
                      <Typography variant="body2" sx={{ 
                        fontWeight: 600, 
                        mb: 2,
                        fontSize: '13px',
                        textDecoration: 'underline'
                      }}>
                        Approved by:
                      </Typography>
                      <Typography variant="body2" sx={{ 
                        fontWeight: 600,
                        mb: 0.5,
                        fontSize: '13px'
                      }}>
                        {viewDialog.settlement.approvedBy || 'N/A'}
                      </Typography>
                      <Typography variant="body2" sx={{ 
                        fontSize: '12px',
                        color: 'text.secondary'
                      }}>
                        {viewDialog.settlement.approvedByDesignation || 'Not specified'}
                      </Typography>
                    </Box>
                  </Grid>
                </Grid>
              </Box>

              {/* Document Attachments Section */}
              {viewDialog.settlement.attachments && viewDialog.settlement.attachments.length > 0 && (
                <Box sx={{ 
                  mt: 4,
                  borderTop: '1px solid #000',
                  pt: 3
                }}>
                  <Typography variant="body2" sx={{ 
                    fontWeight: 700, 
                    mb: 2,
                    fontSize: '14px',
                    textDecoration: 'underline'
                  }}>
                    ATTACHMENTS ({viewDialog.settlement.attachments.length}):
                  </Typography>
                  <Box sx={{ 
                    border: '1px solid #000',
                    p: 2
                  }}>
                    <Grid container spacing={1}>
                      {viewDialog.settlement.attachments.map((attachment, index) => {
                        const attachmentUrl = paymentSettlementService.getAttachmentUrl(viewDialog.settlement._id, attachment._id);
                        const isImage = attachment.mimeType.startsWith('image/');
                        const isPdf = attachment.mimeType === 'application/pdf';
                        
                        return (
                          <Grid item xs={12} key={attachment._id || index}>
                            <Box 
                              sx={{ 
                                p: 1.5, 
                                border: (t) => `1px solid ${t.palette.divider}`,
                                cursor: 'pointer',
                                transition: 'all 0.2s',
                                '&:hover': {
                                  borderColor: '#000',
                                  bgcolor: 'grey.100'
                                }
                              }}
                              onClick={async () => {
                                if (isImage) {
                                  try {
                                    const blobUrl = await paymentSettlementService.getAttachmentBlobUrl(viewDialog.settlement._id, attachment._id);
                                    setImageViewer({
                                      open: true,
                                      imageUrl: blobUrl,
                                      imageName: attachment.originalName,
                                      isBlob: true
                                    });
                                  } catch (error) {
                                    toast.error('Failed to load image');
                                  }
                                } else if (isPdf) {
                                  window.open(attachmentUrl, '_blank');
                                } else {
                                  const link = document.createElement('a');
                                  link.href = attachmentUrl;
                                  link.download = attachment.originalName;
                                  link.target = '_blank';
                                  document.body.appendChild(link);
                                  link.click();
                                  document.body.removeChild(link);
                                }
                              }}
                            >
                              <Typography variant="body2" sx={{ 
                                fontSize: '12px',
                                fontWeight: 500
                              }}>
                                {index + 1}. {attachment.originalName}
                              </Typography>
                            </Box>
                          </Grid>
                        );
                      })}
                    </Grid>
                  </Box>
                </Box>
              )}
                </>
              )}
            </Box>
          )}
        </DialogContent>
        <DialogActions sx={{ 
          p: 2, 
          borderTop: (t) => `1px solid ${t.palette.divider}`,
          bgcolor: 'grey.50',
          justifyContent: 'space-between',
          '@media print': { display: 'none' }
        }}>
          <Box>
            {!viewDialog.isPurchaseOrder && !viewDialog.isCashApproval && (
              <>
                <Chip
                  label={viewDialog.settlement?.workflowStatus || 'Draft'}
                  color={getWorkflowStatusColor(viewDialog.settlement?.workflowStatus || 'Draft')}
                  size="small"
                  sx={{ mr: 1 }}
                />
                {viewDialog.settlement?.paymentType && (
                  <Chip
                    label={viewDialog.settlement.paymentType}
                    variant="outlined"
                    size="small"
                  />
                )}
              </>
            )}
            {viewDialog.isCashApproval && (
              <Chip
                label={viewDialog.settlement?.status || viewDialog.settlement?.workflowStatus || '—'}
                color={getWorkflowStatusColor(viewDialog.settlement?.status || viewDialog.settlement?.workflowStatus || '')}
                size="small"
              />
            )}
          </Box>
          <Box>
            <Button 
              variant="outlined" 
              startIcon={<HistoryIcon />}
              onClick={() => setWorkflowHistoryDialog({ open: true, settlement: viewDialog.settlement })}
              sx={{ minWidth: 150, mr: 1 }}
            >
              See Workflow History
            </Button>
            <Button 
              variant="outlined" 
              onClick={() => setViewDialog({ open: false, settlement: null, isPurchaseOrder: false, isCashApproval: false, quotations: [], caLinkedDocs: [], poQuotations: [], poGrns: [], poLinkedDocs: [], poAuditTab: 0 })}
              sx={{ minWidth: 80, mr: 1 }}
            >
              Close
            </Button>
            {!viewDialog.isPurchaseOrder && !viewDialog.isCashApproval && (
              <Button 
                variant="outlined" 
                startIcon={<PrintIcon />}
                onClick={handlePrint}
                sx={{ minWidth: 100 }}
              >
                Print
              </Button>
            )}
          </Box>
        </DialogActions>
      </Dialog>

      {/* Print Styles for Purchase Order / Cash Approval Dialog */}
      {(viewDialog.isPurchaseOrder || viewDialog.isCashApproval) && (
        <Box
          component="style"
          dangerouslySetInnerHTML={{
            __html: `
              @media print {
                @page {
                  size: A4;
                  margin: 15mm;
                }
                body * {
                  visibility: hidden;
                }
                .MuiDialog-container,
                .MuiDialog-container *,
                .MuiDialog-paper,
                .MuiDialog-paper *,
                .print-content,
                .print-content * {
                  visibility: visible;
                }
                .MuiDialog-container {
                  position: absolute !important;
                  left: 0 !important;
                  top: 0 !important;
                  width: 100% !important;
                  height: 100% !important;
                  display: block !important;
                  padding: 0 !important;
                  margin: 0 !important;
                  overflow: visible !important;
                }
                .MuiDialog-paper {
                  box-shadow: none !important;
                  margin: 0 !important;
                  max-width: 100% !important;
                  width: 100% !important;
                  height: auto !important;
                  max-height: none !important;
                  position: relative !important;
                  transform: none !important;
                  overflow: visible !important;
                }
                .MuiDialogContent-root {
                  overflow: visible !important;
                  padding: 0 !important;
                  height: auto !important;
                  max-height: none !important;
                  margin: 0 !important;
                }
                .MuiDialogTitle-root {
                  display: none !important;
                }
                .MuiDialogActions-root {
                  display: none !important;
                }
                .MuiBackdrop-root {
                  display: none !important;
                }
                .MuiPaper-root {
                  box-shadow: none !important;
                }
              }
            `
          }}
        />
      )}

      {/* Workflow History Dialog */}
      <WorkflowHistoryDialog
        open={workflowHistoryDialog.open}
        onClose={() => setWorkflowHistoryDialog({ open: false, settlement: null })}
        document={workflowHistoryDialog.settlement}
        documentType={workflowHistoryDialog.settlement?.orderNumber ? undefined : 'settlement'}
      />

      {/* Image Viewer Modal */}
      <Dialog
        open={imageViewer.open}
        onClose={() => {
          if (imageViewer.isBlob && imageViewer.imageUrl) {
            URL.revokeObjectURL(imageViewer.imageUrl);
          }
          setImageViewer({ open: false, imageUrl: '', imageName: '', isBlob: false });
        }}
        maxWidth="lg"
        fullWidth
        PaperProps={{
          sx: {
            backgroundColor: 'transparent',
            boxShadow: 'none',
            maxHeight: '90vh'
          }
        }}
      >
        <Box
          sx={{
            position: 'relative',
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            minHeight: '400px'
          }}
        >
          <IconButton
            sx={{
              position: 'absolute',
              top: 8,
              right: 8,
              bgcolor: 'rgba(0,0,0,0.5)',
              color: 'white',
              '&:hover': { bgcolor: 'rgba(0,0,0,0.7)' }
            }}
            onClick={() => {
              if (imageViewer.isBlob && imageViewer.imageUrl) {
                URL.revokeObjectURL(imageViewer.imageUrl);
              }
              setImageViewer({ open: false, imageUrl: '', imageName: '', isBlob: false });
            }}
          >
            <CloseIcon />
          </IconButton>
          <img
            src={imageViewer.imageUrl}
            alt={imageViewer.imageName}
            style={{
              maxWidth: '100%',
              maxHeight: '90vh',
              objectFit: 'contain'
            }}
          />
        </Box>
      </Dialog>
    </Box>
  );
};

export default IndentsDashboard;


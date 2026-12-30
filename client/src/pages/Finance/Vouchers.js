import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Paper,
  Typography,
  TextField,
  MenuItem,
  Grid,
  Button,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TablePagination,
  Chip,
  IconButton,
  Tooltip,
  CircularProgress,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Menu,
  Checkbox,
  FormControlLabel,
  FormGroup,
  Divider as MuiDivider
} from '@mui/material';
import {
  Visibility as ViewIcon,
  Edit as EditIcon,
  ReceiptLong as VoucherIcon,
  Description as DescriptionIcon,
  Print as PrintIcon,
  Close as CloseIcon,
  Add as AddIcon,
  ArrowDropDown as ArrowDropDownIcon,
  Checklist as ChecklistIcon
} from '@mui/icons-material';
import Tabs from '@mui/material/Tabs';
import Tab from '@mui/material/Tab';
import Stack from '@mui/material/Stack';
import { useLocation, useNavigate } from 'react-router-dom';
import api from '../../services/api';
import { formatDate } from '../../utils/dateUtils';
import { formatPKR } from '../../utils/currency';
import { useFinanceCompany } from '../../context/FinanceCompanyContext';
import FinanceCompanySelector from '../../components/Finance/FinanceCompanySelector';
import ComparativeStatementView from '../../components/Procurement/ComparativeStatementView';
import QuotationDetailView from '../../components/Procurement/QuotationDetailView';
import CentralizedStoreBillInvoiceBody from '../../components/UtilityBill/CentralizedStoreBillInvoiceBody';
import { DigitalSignatureImage } from '../../components/common/DigitalSignatureImage';
import VoucherSignaturesCell from '../../components/Finance/VoucherSignaturesCell';
import BillAttachmentPages from '../../components/Finance/BillAttachmentPages';
import {
  getDuePaymentAmountFromBill,
  getLineDuePaymentAmount
} from '../../utils/centralizedStoreBillDisplay';
import { useAuth } from '../../contexts/AuthContext';
import toast from 'react-hot-toast';
import DeleteIcon from '@mui/icons-material/Delete';
import { scopeComparativeToDocumentLot } from '../../utils/comparativeQuoteItemMatch';
import { printTovusDocumentsIn } from '../../utils/tovusPrintBrand';
import { usePrintGate, BlockBrowserPrint } from '../../components/Finance/PrintGate';
import { auditSignatureEntries, isFinanceCeoBill } from '../../utils/auditSignatureEntries';

import LightDocument from '../../theme/LightDocument';
import PurchaseRequestDocument from '../../components/Procurement/PurchaseRequestDocument';
import PODocumentView from '../Procurement/Store/PODocumentView';
import GrnCopyView from '../../components/Procurement/GrnCopyView';
import { FINANCE_AUTHORITY_SLOTS } from '../../utils/financeAuthoritySlots';
const formatDateForPrint = (date) => {
  if (!date) return '—';
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

/** User-facing voucher status (journal status + signed / clearance workflow + bill payment status). */
function getVoucherStatusDisplay(row) {
  // A reversed entry stays 'posted' (so reports net to zero) and carries isReversed
  const journalStatus = row?.isReversed ? 'reversed' : String(row?.status || '').toLowerCase();
  const refType = String(row?.referenceType || '').toLowerCase();

  // For BILL vouchers, display the settlement/payment status (Paid, Partial, Unpaid)
  if (refType === 'bill') {
    if (journalStatus === 'reversed') return { label: 'Reversed', color: 'default', tooltip: 'Journal entry reversed' };
    if (journalStatus === 'cancelled' || row?.billPaymentStatus === 'cancelled' || row?.billStatus === 'cancelled') {
      return { label: 'Cancelled', color: 'default', tooltip: 'Bill / Voucher Cancelled' };
    }
    if (row?.billPaymentStatus === 'paid' || row?.billStatus === 'paid') {
      return { label: 'Paid', color: 'success', tooltip: 'Bill fully paid' };
    }
    if (row?.billPaymentStatus === 'partial' || row?.billStatus === 'partial') {
      const settled = row?.billSettledAmount ? ` (Paid: ${Number(row.billSettledAmount).toLocaleString()})` : '';
      const balance = row?.billBalanceDue ? ` - Bal: ${Number(row.billBalanceDue).toLocaleString()}` : '';
      return {
        label: 'Partially Paid',
        color: 'warning',
        tooltip: `Bill partially paid${settled}${balance}`
      };
    }
    // Default for active bill with no payments recorded yet
    return {
      label: 'Unpaid',
      color: 'error',
      variant: 'outlined',
      tooltip: 'Bill is posted/open, awaiting payment'
    };
  }

  if (journalStatus === 'reversed') return { label: 'Reversed', color: 'default' };
  if (journalStatus === 'cancelled') return { label: 'Cancelled', color: 'default' };
  if (journalStatus === 'posted') return { label: 'Posted', color: 'success' };
  if (journalStatus === 'draft') return { label: 'Draft', color: 'warning' };
  const fallback = journalStatus
    ? journalStatus.charAt(0).toUpperCase() + journalStatus.slice(1)
    : '—';
  return { label: fallback, color: 'default' };
}

/** The paper voucher was marked signed in Bank Reconciliation. This is not a finance approval. */
const isPaperSigned = (row) =>
  row?.signedDocumentStatus === 'signed' && Boolean(row?.signedDocumentAt);

const paperSignedTooltip = (row) => [
  `Paper document marked signed on ${formatDateForPrint(row.signedDocumentAt)}`,
  row.signedBySignatory ? `signatory: ${row.signedBySignatory}` : '',
  'this is not a finance approval'
].filter(Boolean).join(' · ');

/** Journal referenceType values → Voucher Type filter labels (Finance → Vouchers) */
const VOUCHER_TYPE_FILTER_OPTIONS = [
  { value: 'payment', label: 'PAYMENT' },
  { value: 'receipt', label: 'RECEIPT' },
  { value: 'bill', label: 'BILL' },
  { value: 'invoice', label: 'INVOICE' },
  { value: 'grn', label: 'GRN' },
  { value: 'sin', label: 'SIN' },
  { value: 'manual', label: 'MANUAL' },
  { value: 'adjustment', label: 'ADJUSTMENT' },
  { value: 'purchase_order', label: 'PURCHASE ORDER' },
  { value: 'depreciation', label: 'DEPRECIATION' },
  { value: 'expense', label: 'EXPENSE' },
  { value: 'stock_adjustment', label: 'STOCK ADJUSTMENT' },
  { value: 'purchase_return', label: 'PURCHASE RETURN' }
];

/** Vendor Bills tab of View Docs */
const BILLS_TAB = 6;

const Vouchers = () => {
  const navigate = useNavigate();
  const location = useLocation();
  /**
   * Where the user was when a voucher was opened from here (page, filters, row). It is kept on this page's own
   * history entry, so Back returns to it, while opening Voucher Center from the menu starts fresh.
   */
  const [returnTo] = useState(() => location.state?.voucherList || null);
  const { selectedCompanyId } = useFinanceCompany();
  const { user } = useAuth();
  const isDeveloper = user?.role === 'developer' || (user?.roles && user?.roles.includes('developer'));
  const [loading, setLoading] = useState(true);
  const [entries, setEntries] = useState([]);
  const [search, setSearch] = useState(returnTo?.search || '');
  /** '' | 'all' = no status filter; never send literal status=all to API historically matched nothing */
  const [status, setStatus] = useState(returnTo?.status || 'all');
  const [initialDraftCheckDone, setInitialDraftCheckDone] = useState(Boolean(returnTo));
  const [page, setPage] = useState(returnTo?.page || 0);
  const [rowsPerPage, setRowsPerPage] = useState(returnTo?.rowsPerPage || 100);
  const [totalCount, setTotalCount] = useState(0);
  /** Default: PAYMENT vouchers (referenceType payment on journal) */
  const [voucherType, setVoucherType] = useState(returnTo?.voucherType ?? 'payment');
  const fetchSeqRef = React.useRef(0);
  /** Filters of the list on screen (the boxes may hold something not applied yet) */
  const shownFiltersRef = useRef(null);
  /** Company the restored place belongs to; null once it no longer applies */
  const returnCompanyRef = useRef(returnTo ? returnTo.companyId || '' : null);
  const returnRowPendingRef = useRef(Boolean(returnTo));
  const rowRefs = useRef({});
  const [highlightedId, setHighlightedId] = useState('');
  const [viewDialog, setViewDialog] = useState({
    open: false,
    voucher: null,
    billVoucher: null,
    billVouchers: [],
    activeVoucherSubTab: 'bill',
    po: null,
    poQuotations: [],
    poGrns: [],
    poLinkedDocs: [],
    poAuditTab: 0,
    financeAuthorityDoc: null,
    vendorAdvanceDoc: null,
    apPaymentApp: null,
    payrollPeriodPaymentApp: null,
    cashApproval: null,
    loading: false
  });

  // Print selection dialog state
  const [printSelectDialogOpen, setPrintSelectDialogOpen] = useState(false);
  const [printSelection, setPrintSelection] = useState({
    voucher: true,
    indent: true,
    po: true,
    bills: true,
    comparative: true,
    quotations: true,
    grns: true,
    attachments: true
  });
  const [multiPrintMode, setMultiPrintMode] = useState(false); // true when printing all or selected
  // Print waits for the attachments: images must have loaded and PDFs been drawn, or they print blank
  const [attachmentsReady, setAttachmentsReady] = useState(false);
  const [printWaiting, setPrintWaiting] = useState(false);
  const [printMenuAnchor, setPrintMenuAnchor] = useState(null);
  // Print waits for the voucher's digital signatures (Sr Manager Accounts → GM Finance); otherwise a guide opens
  const { guardPrint, printGateDialog } = usePrintGate();
  
  const [newVoucherDialog, setNewVoucherDialog] = useState(false);
  const [selectedNewVoucherType, setSelectedNewVoucherType] = useState('');

  const handleDeleteVoucher = async (voucherId) => {
    if (!window.confirm('Are you sure you want to permanently delete this voucher and its ledger entries? This action cannot be undone.')) {
      return;
    }
    try {
      await api.delete(`/finance/journal-entries/${voucherId}`);
      toast.success('Voucher and ledger entries deleted successfully');
      fetchEntries({ quiet: true }); // Refresh the list without losing the place
    } catch (err) {
      console.error('Error deleting voucher:', err);
      toast.error(err.response?.data?.message || 'Failed to delete voucher');
    }
  };

  /** Open a voucher and remember this place for the way back */
  const openFromList = (row, rowIndex, path) => {
    navigate(`${location.pathname}${location.search}`, {
      replace: true,
      state: {
        ...location.state,
        voucherList: {
          ...(shownFiltersRef.current || { search, status, voucherType }),
          page,
          rowsPerPage,
          companyId: selectedCompanyId || '',
          voucherId: row._id,
          rowIndex
        }
      }
    });
    navigate(path, { state: { backAfterSave: true } });
  };

  const handleCreateVoucher = () => {
    if (!selectedNewVoucherType) return;
    
    switch (selectedNewVoucherType) {
      case 'purchase_bill':
        navigate('/finance/accounts-payable/new');
        break;
      case 'payment_voucher':
        navigate('/finance/vendor-payments');
        break;
      case 'receipt_voucher':
        navigate('/finance/customer-payments');
        break;
      case 'journal_voucher':
        navigate('/finance/journal-entries/new');
        break;
      case 'vendor_advance':
        navigate('/finance/vendor-advance');
        break;
      default:
        break;
    }
  };

  const handleOpenVoucherDocs = async (voucherRow) => {
    setViewDialog({
      open: true,
      voucher: voucherRow,
      po: null,
      poQuotations: [],
      poGrns: [],
      poLinkedDocs: [],
      poAuditTab: 0,
      financeAuthorityDoc: null,
      vendorAdvanceDoc: null,
      apPaymentApp: null,
      payrollPeriodPaymentApp: null,
      cashApproval: null,
      loading: true
    });
    setMultiPrintMode(false);

    try {
      // 1. Fetch full journal entry to ensure complete lines, populated accounts and approval authorities
      let fullVoucher = voucherRow;
      if (voucherRow?._id) {
        try {
          const vRes = await api.get(`/finance/journal-entries/${voucherRow._id}`);
          if (vRes.data?.data) {
            fullVoucher = vRes.data.data;
          }
        } catch (_) {}
      }

      let poId = null;
      if (fullVoucher.purchaseOrder || fullVoucher.purchaseOrderId) {
        poId = fullVoucher.purchaseOrder?._id || fullVoucher.purchaseOrder || fullVoucher.purchaseOrderId;
      } else if (fullVoucher.referenceModel === 'PurchaseOrder' && fullVoucher.referenceId) {
        poId = fullVoucher.referenceId;
      }

      let vaData = null;
      let apData = null;
      let payrollData = null;
      let caData = null;

      if (fullVoucher._id) {
        try {
          const vaRes = await api.get(`/finance/vendor-advances/by-journal-entry/${fullVoucher._id}`);
          vaData = vaRes.data?.data || null;
          if (!poId && vaData && vaData.referenceType === 'purchase_order' && vaData.referenceId) {
            poId = vaData.referenceId;
          }
        } catch (_) {}
      }

      if (fullVoucher._id) {
        try {
          const apRes = await api.get(`/finance/ap-payment-applications/by-journal-entry/${fullVoucher._id}`);
          apData = apRes.data?.data || null;
          if (!poId && apData && apData.referenceType === 'purchase_order' && apData.referenceId) {
            poId = apData.referenceId;
          }
        } catch (_) {}
      }

      if (fullVoucher._id) {
        try {
          const pRes = await api.get(`/finance/payroll-period-payments/by-journal-entry/${fullVoucher._id}`);
          payrollData = pRes.data?.data || null;
        } catch (_) {}
      }

      if (fullVoucher.referenceId && fullVoucher.referenceModel === 'CashApproval') {
        try {
          const cRes = await api.get(`/cash-approvals/${fullVoucher.referenceId}`);
          caData = cRes.data?.data || null;
        } catch (_) {}
      }

      const financeAuthDoc = apData || payrollData || vaData || caData;

      // Fetch Vendor Bills linked to THIS payment voucher (prefer AP settlement bills only)
      let poBills = [];
      let billsFromPaymentApp = false;
      try {
        if (apData?.bills?.length > 0) {
          for (const item of apData.bills) {
            const bId = item.billId?._id || item.billId;
            if (!bId) continue;
            const bRes = await api.get(`/finance/accounts-payable/${bId}`).catch(() => null);
            if (bRes?.data?.data) {
              poBills.push(bRes.data.data);
            }
          }
          billsFromPaymentApp = poBills.length > 0;
        } else if (apData?.accountsPayableId?._id || apData?.accountsPayableId) {
          const bId = apData.accountsPayableId._id || apData.accountsPayableId;
          const bRes = await api.get(`/finance/accounts-payable/${bId}`).catch(() => null);
          if (bRes?.data?.data) {
            poBills.push(bRes.data.data);
            billsFromPaymentApp = true;
          }
        }

        // BPV journal entry often stores referenceId = AccountsPayable _id
        if (
          !billsFromPaymentApp
          && fullVoucher.referenceId
          && (fullVoucher.referenceModel === 'AccountsPayable'
            || fullVoucher.referenceType === 'payment'
            || fullVoucher.voucherSeries === 'BPV')
        ) {
          const bRes = await api.get(`/finance/accounts-payable/${fullVoucher.referenceId}`).catch(() => null);
          if (bRes?.data?.data) {
            poBills.push(bRes.data.data);
            billsFromPaymentApp = true;
          }
        }

        if (fullVoucher.referenceModel === 'AccountsPayable' && fullVoucher.referenceId) {
          const bRes = await api.get(`/finance/accounts-payable/${fullVoucher.referenceId}`).catch(() => null);
          if (bRes?.data?.data && !poBills.some((existing) => String(existing._id) === String(bRes.data.data._id))) {
            poBills.push(bRes.data.data);
            billsFromPaymentApp = true;
          }
        }

        // Only fall back to PO-linked bills when this voucher has no explicit settlement/bill link.
        // Otherwise a multi-bill PO would show unrelated bills for this BPV.
        if (!billsFromPaymentApp && poId) {
          const bRes = await api.get('/finance/accounts-payable', { params: { limit: 100, purchaseOrderId: poId } }).catch(() => null);
          const allBills = bRes?.data?.data?.bills || bRes?.data?.data || [];
          const matchedBills = allBills.filter((b) => {
            if (String(b.referenceId || '') === String(poId)) return true;
            if (b.lineItems?.some((li) => String(li.poId || '') === String(poId))) return true;
            if (b.linkedGRNs?.some((lg) => String(lg.poId || '') === String(poId))) return true;
            return false;
          });
          matchedBills.forEach((b) => {
            if (!poBills.some((existing) => String(existing._id) === String(b._id))) {
              poBills.push(b);
            }
          });
        }
      } catch (_) {}

      // Resolve Bill Voucher (Voucher Type: BILL) created when the bill was created
      let billVouchers = [];
      if (fullVoucher.voucherSeries === 'BILL' || fullVoucher.referenceType === 'bill') {
        billVouchers.push(fullVoucher);
      } else {
        if (poBills && poBills.length > 0) {
          for (const b of poBills) {
            try {
              const jRes = await api.get(`/finance/journal-entries/by-bill/${b._id || b.billNumber}`).catch(() => null);
              if (jRes?.data?.data && !billVouchers.some(jv => String(jv._id) === String(jRes.data.data._id))) {
                billVouchers.push(jRes.data.data);
              }
            } catch (_) {}
          }
        }
        // Only look up BILL voucher by ObjectId referenceId (never by cheque/reference text)
        if (
          billVouchers.length === 0
          && fullVoucher.referenceId
          && /^[a-fA-F0-9]{24}$/.test(String(fullVoucher.referenceId))
        ) {
          try {
            const jRes = await api.get(`/finance/journal-entries/by-bill/${fullVoucher.referenceId}`).catch(() => null);
            if (jRes?.data?.data && !billVouchers.some(jv => String(jv._id) === String(jRes.data.data._id))) {
              billVouchers.push(jRes.data.data);
            }
          } catch (_) {}
        }
      }
      const billVoucher = billVouchers[0] || null;

      if (!poId) {
        const fallbackDocs = (fullVoucher.attachments || []).map((att, idx) => ({
          id: att._id || `att-${idx}`,
          source: 'Voucher Attachment',
          name: att.originalName || att.filename || `Attachment ${idx + 1}`,
          url: att.filename ? `${(api.defaults.baseURL || '').replace(/\/api\/?$/, '')}/uploads/finance/${encodeURIComponent(att.filename)}` : '',
          uploadedAt: att.uploadedAt || null
        }));

        poBills.forEach((b) => {
          (b.attachments || []).forEach((att, idx) => {
            const pathUrl = att.path ? `${(api.defaults.baseURL || '').replace(/\/api\/?$/, '')}/${att.path.replace(/^\/+/, '')}` : '';
            fallbackDocs.push({
              id: att._id || `bill-att-${idx}`,
              source: `Vendor Bill (${b.billNumber})`,
              name: att.originalName || att.filename || `Bill Document ${idx + 1}`,
              url: pathUrl,
              uploadedAt: b.billDate || null
            });
          });
        });

        setViewDialog({
          open: true,
          voucher: fullVoucher,
          billVoucher,
          billVouchers,
          activeVoucherSubTab: billVoucher ? 'bill' : 'payment',
          po: null,
          poBills,
          poQuotations: [],
          poGrns: [],
          poLinkedDocs: fallbackDocs,
          poAuditTab: 0,
          financeAuthorityDoc: financeAuthDoc,
          vendorAdvanceDoc: vaData,
          apPaymentApp: apData,
          payrollPeriodPaymentApp: payrollData,
          cashApproval: caData,
          loading: false
        });
        return;
      }

      const r = await api.get(`/procurement/purchase-orders/${poId}`);
      const d = r.data?.data || null;

      const [qRes, grnRes] = await Promise.all([
        d?.indent?._id
          ? api.get(`/procurement/quotations/by-indent/${d.indent._id}`).catch(() => ({ data: { data: [] } }))
          : Promise.resolve({ data: { data: [] } }),
        d?._id
          ? api.get('/procurement/goods-receive', { params: { purchaseOrder: d._id, limit: 100 } }).catch(() => ({ data: { data: { receives: [] } } }))
          : Promise.resolve({ data: { data: { receives: [] } } })
      ]);

      const poQuotations = Array.isArray(qRes?.data?.data) ? qRes.data.data : [];
      const poGrns = Array.isArray(grnRes?.data?.data?.receives) ? grnRes.data.data.receives : [];
      const poLinkedDocs = [];

      const pushDocs = (items = [], source = 'Attachment') => {
        items.forEach((item, idx) => {
          const url = item?.url || (item?.path ? `${(api.defaults.baseURL || '').replace(/\/api\/?$/, '')}/${item.path.replace(/^\/+/, '')}` : '');
          const name = item?.originalName || item?.filename || `Document ${idx + 1}`;
          if (!name && !url) return;
          poLinkedDocs.push({
            id: item?._id || `${source}-${idx}`,
            source,
            name,
            url,
            uploadedAt: item?.uploadedAt || null,
            mimeType: item?.mimeType || ''
          });
        });
      };

      if (d) {
        pushDocs(d.attachments, 'PO Attachment');
        if (d.indent) pushDocs(d.indent.attachments, 'Indent Attachment');
        poQuotations.forEach((q) => pushDocs(q?.attachments, `Quotation ${q?.quotationNumber || ''}`.trim()));
      }

      if (caData && caData.attachments) {
        pushDocs(caData.attachments, 'Cash Approval Attachment');
      }

      if (vaData && vaData.attachments) {
        pushDocs(vaData.attachments, 'Vendor Advance Attachment');
      }

      if (apData && apData.attachments) {
        pushDocs(apData.attachments, 'Payment App Attachment');
      }

      poBills.forEach((b) => {
        pushDocs(b.attachments, `Vendor Bill (${b.billNumber})`);
      });

      (fullVoucher.attachments || []).forEach((att, idx) => {
        const url = att.filename
          ? `${(api.defaults.baseURL || '').replace(/\/api\/?$/, '')}/uploads/finance/${encodeURIComponent(att.filename)}`
          : (att.path ? `${(api.defaults.baseURL || '').replace(/\/api\/?$/, '')}/${att.path.replace(/^\/+/, '')}` : (att.url || ''));
        poLinkedDocs.push({
          id: att._id || `v-att-${idx}`,
          source: 'Voucher Attachment',
          name: att.originalName || att.filename || `Attachment ${idx + 1}`,
          url,
          uploadedAt: att.uploadedAt || null
        });
      });

      setViewDialog({
        open: true,
        voucher: fullVoucher,
        billVoucher,
        billVouchers,
        activeVoucherSubTab: billVoucher ? 'bill' : 'payment',
        po: d,
        poBills,
        poQuotations,
        poGrns,
        poLinkedDocs,
        poAuditTab: 0,
        financeAuthorityDoc: financeAuthDoc,
        vendorAdvanceDoc: vaData,
        apPaymentApp: apData,
        payrollPeriodPaymentApp: payrollData,
        cashApproval: caData,
        loading: false
      });
    } catch (e) {
      console.error('Error loading voucher documents:', e);
      const fallbackDocs = (voucherRow.attachments || []).map((att, idx) => ({
        id: att._id || `att-${idx}`,
        source: 'Voucher Attachment',
        name: att.originalName || att.filename || `Attachment ${idx + 1}`,
        url: att.filename ? `${(api.defaults.baseURL || '').replace(/\/api\/?$/, '')}/uploads/finance/${encodeURIComponent(att.filename)}` : '',
        uploadedAt: att.uploadedAt || null
      }));
      setViewDialog({
        open: true,
        voucher: voucherRow,
        po: null,
        poBills: [],
        poQuotations: [],
        poGrns: [],
        poLinkedDocs: fallbackDocs,
        poAuditTab: 0,
        financeAuthorityDoc: null,
        vendorAdvanceDoc: null,
        apPaymentApp: null,
        payrollPeriodPaymentApp: null,
        cashApproval: null,
        loading: false
      });
    }
  };

  // Watermark of the package being printed ('' when signed; UNSIGNED text for an allowed print before signatures)
  const multiPrintWatermarkRef = useRef('');

  /**
   * Tovus-branded print of what View Docs shows: EACH document (voucher, purchase request, PO, comparative,
   * quotations, GRNs, bills, attachment list, each attachment page) on its own page with its own header
   * (title + number), the footer and page number on every page, fitted to one page when it can be.
   */
  const printViewDocs = (watermark = '') => {
    const host = document.querySelector('.MuiDialog-root .print-content');
    if (!host) return;
    const activeVoucher = viewDialog.billVoucher || viewDialog.voucher;
    printTovusDocumentsIn(host, {
      extraSelector: '.bill-attachment-page',
      fallbackTitle: 'Voucher & Linked Documents',
      fallbackRef: activeVoucher?.entryNumber,
      watermark
    });
  };

  const printMultiBranded = () => printViewDocs(multiPrintWatermarkRef.current);

  /** Print the whole package; if attachments are included, the print opens once they are ready. */
  const startMultiPrint = (includeAttachments, watermark = '') => {
    multiPrintWatermarkRef.current = watermark;
    setMultiPrintMode(true);
    if (includeAttachments) {
      setAttachmentsReady(false);
      setPrintWaiting(true);
      toast.loading('Preparing attachments for printing…', { id: 'voucher-print-prep' });
    } else {
      // let the selected documents render before they are copied for printing
      setTimeout(printMultiBranded, 250);
    }
  };

  useEffect(() => {
    if (!printWaiting) return undefined;
    // Dialog closed while preparing — drop the print instead of printing the list behind it
    if (!viewDialog.open) {
      toast.dismiss('voucher-print-prep');
      setPrintWaiting(false);
      return undefined;
    }
    const go = () => {
      toast.dismiss('voucher-print-prep');
      setPrintWaiting(false);
      // Give the browser a moment to lay the pages out before they are copied for printing
      setTimeout(printMultiBranded, 300);
    };
    if (attachmentsReady) {
      go();
      return undefined;
    }
    // One file that never loads must not block the print for ever
    const timer = setTimeout(() => {
      toast('Some attachments are still loading — printing what is ready');
      go();
    }, 30000);
    return () => clearTimeout(timer);
    // printMultiBranded only reads the open dialog and a ref; re-running on its identity would re-print
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [printWaiting, attachmentsReady, viewDialog.open]);

  /**
   * The voucher whose signatures decide whether this package may print (none: a PO-only audit view).
   * The voucher that was opened (e.g. the payment voucher waiting for Sr Manager Accounts / GM Finance)
   * decides: the bill voucher shown beside it is usually posted already and would always say "ready".
   */
  const voucherPrintTarget = () => {
    const v = viewDialog.voucher || viewDialog.billVoucher;
    return { kind: 'voucher', id: v?._id };
  };

  /** Vendor bills print any time; anything with the voucher waits for its signatures. */
  const guardDocs = (onlyBills, doPrint) => (onlyBills
    ? doPrint({ watermark: '' })
    : guardPrint(voucherPrintTarget(), doPrint));

  const handlePrintAllInOneGo = () => {
    setPrintMenuAnchor(null);
    guardPrint(voucherPrintTarget(), ({ watermark }) => printAllInOneGo(watermark));
  };

  const printAllInOneGo = (watermark = '') => {
    const includeAttachments = Boolean(viewDialog.poLinkedDocs?.some((d) => d.url));
    setPrintSelection({
      voucher: true,
      indent: Boolean(viewDialog.po?.indent),
      po: Boolean(viewDialog.po),
      bills: Boolean(viewDialog.poBills?.length > 0),
      comparative: Boolean(viewDialog.poQuotations?.length > 0 || viewDialog.po?.indent?.comparativeApproval),
      quotations: Boolean(viewDialog.poQuotations?.length > 0),
      grns: Boolean(viewDialog.poGrns?.length > 0),
      attachments: Boolean(viewDialog.poLinkedDocs?.length > 0)
    });
    setPrintMenuAnchor(null);
    startMultiPrint(includeAttachments, watermark);
  };

  const handleOpenPrintCustomizer = () => {
    setPrintSelection({
      voucher: true,
      indent: Boolean(viewDialog.po?.indent),
      po: Boolean(viewDialog.po),
      bills: Boolean(viewDialog.poBills?.length > 0),
      comparative: Boolean(viewDialog.poQuotations?.length > 0 || viewDialog.po?.indent?.comparativeApproval),
      quotations: Boolean(viewDialog.poQuotations?.length > 0),
      grns: Boolean(viewDialog.poGrns?.length > 0),
      attachments: Boolean(viewDialog.poLinkedDocs?.length > 0)
    });
    setPrintMenuAnchor(null);
    setPrintSelectDialogOpen(true);
  };

  const handleExecuteCustomPrint = () => {
    setPrintSelectDialogOpen(false);
    const includeAttachments = Boolean(printSelection.attachments && viewDialog.poLinkedDocs?.some((d) => d.url));
    const onlyBills = printSelection.bills && Object.entries(printSelection).every(([doc, on]) => doc === 'bills' || !on);
    guardDocs(onlyBills, ({ watermark }) => startMultiPrint(includeAttachments, watermark));
  };

  const handlePrintCurrentTabOnly = () => {
    setPrintMenuAnchor(null);
    const onlyBills = viewDialog.poAuditTab === BILLS_TAB;
    guardDocs(onlyBills, ({ watermark }) => printCurrentTabOnly(watermark));
  };

  const printCurrentTabOnly = (watermark) => {
    setMultiPrintMode(false);
    // the open tab's documents, each on its own branded page
    setTimeout(() => printViewDocs(watermark), 150);
  };

  const fetchEntries = async (opts = {}) => {
    const nextPage = opts.page ?? page;
    const nextRowsPerPage = opts.rowsPerPage ?? rowsPerPage;
    const currentStatus = opts.status !== undefined ? opts.status : status;
    const seq = ++fetchSeqRef.current;
    try {
      if (!opts.quiet) setLoading(true);
      const params = new URLSearchParams();
      params.append('page', String(nextPage + 1));
      params.append('limit', String(nextRowsPerPage));
      // Only send real journal/signed filters — never "all" / blank (those match zero docs)
      const statusFilter = String(currentStatus || '').trim().toLowerCase();
      if (statusFilter && statusFilter !== 'all') {
        params.append('status', statusFilter);
      }
      if (search.trim()) params.append('search', search.trim());
      if (voucherType) params.append('referenceType', voucherType);
      // Payroll accrual JVs are auto-posted backend entries; finance uses Payroll Queue + BPV on payment.
      params.append('excludeReferenceTypes', 'payroll');
      if (selectedCompanyId) params.append('companyId', selectedCompanyId);
      const res = await api.get(`/finance/journal-entries?${params.toString()}`);
      if (seq !== fetchSeqRef.current) return; // stale response
      const rows = res?.data?.data?.entries || [];
      const total = res?.data?.data?.pagination?.totalCount || 0;
      shownFiltersRef.current = { search, status: currentStatus, voucherType };
      setEntries(rows);
      setTotalCount(total);
      // The last voucher of the last page left the list (approved, deleted): show the page before it
      if (!rows.length && total > 0 && nextPage > 0) {
        setPage(Math.min(nextPage - 1, Math.ceil(total / nextRowsPerPage) - 1));
      }
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      console.error('Error loading vouchers:', err);
      setEntries([]);
      setTotalCount(0);
      toast.error(err.response?.data?.message || 'Failed to load vouchers');
    } finally {
      if (seq === fetchSeqRef.current) setLoading(false);
    }
  };

  const applyFilters = () => {
    setPage(0);
    fetchEntries({ page: 0, status });
  };

  useEffect(() => {
    // Coming back to the same company (it loads a moment later after a page refresh): keep the place
    if (returnCompanyRef.current !== null
      && (!selectedCompanyId || selectedCompanyId === returnCompanyRef.current)) return;
    returnCompanyRef.current = null;
    returnRowPendingRef.current = false;
    setPage(0);
    setInitialDraftCheckDone(false);
  }, [selectedCompanyId]);

  useEffect(() => {
    if (!initialDraftCheckDone) {
      const checkDrafts = async () => {
        try {
          setLoading(true);
          const params = new URLSearchParams();
          params.append('page', '1');
          params.append('limit', '1');
          params.append('status', 'draft');
          if (voucherType) params.append('referenceType', voucherType);
          params.append('excludeReferenceTypes', 'payroll');
          if (selectedCompanyId) params.append('companyId', selectedCompanyId);
          
          const res = await api.get(`/finance/journal-entries?${params.toString()}`);
          const count = res?.data?.data?.pagination?.totalCount || 0;
          
          if (count > 0) {
            setStatus('draft');
            await fetchEntries({ page: 0, status: 'draft' });
          } else {
            setStatus('all');
            await fetchEntries({ page: 0, status: 'all' });
          }
        } catch (e) {
          await fetchEntries({ page: 0, status: 'all' });
        } finally {
          setInitialDraftCheckDone(true);
        }
      };
      checkDrafts();
    } else {
      fetchEntries();
    }
  }, [page, rowsPerPage, selectedCompanyId]); // eslint-disable-line react-hooks/exhaustive-deps

  const voucherRows = useMemo(() => (
    entries.map((entry) => ({
      ...entry,
      voucherType: String(entry?.referenceType || 'manual').toUpperCase()
    }))
  ), [entries]);

  // Back from a voucher: show its row again. If it left this list, show the row now in its place.
  useEffect(() => {
    if (!returnRowPendingRef.current || loading || !selectedCompanyId || !voucherRows.length) return;
    returnRowPendingRef.current = false;
    const same = voucherRows.find((r) => r._id === returnTo.voucherId);
    const target = same || voucherRows[Math.min(returnTo.rowIndex || 0, voucherRows.length - 1)];
    rowRefs.current[target._id]?.scrollIntoView({ block: 'center' });
    if (same) setHighlightedId(same._id);
  }, [voucherRows, loading, selectedCompanyId, returnTo]);

  useEffect(() => {
    if (!highlightedId) return undefined;
    const timer = setTimeout(() => setHighlightedId(''), 3000);
    return () => clearTimeout(timer);
  }, [highlightedId]);

  return (
    <Box sx={{ p: 3, '@media print': { display: 'none !important' } }} className="app-print-hide">
      <Paper sx={{ p: 3, mb: 3 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <VoucherIcon color="primary" />
            <Typography variant="h5" fontWeight={700}>Voucher Center</Typography>
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <FinanceCompanySelector minWidth={280} showHelper={false} />
            <Button
              variant="contained"
              startIcon={<AddIcon />}
              onClick={() => setNewVoucherDialog(true)}
            >
              New Voucher
            </Button>
          </Box>
        </Box>
      </Paper>

      <Paper sx={{ p: 2, mb: 2 }}>
        <Grid container spacing={2}>
          <Grid item xs={12} md={4}>
            <TextField
              fullWidth
              size="small"
              label="Search Voucher"
              placeholder="Entry number / reference / description"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </Grid>
          <Grid item xs={12} md={3}>
            <TextField
              fullWidth
              select
              size="small"
              label="Voucher type"
              value={voucherType}
              onChange={(e) => setVoucherType(e.target.value)}
            >
              <MenuItem value="">
                <em>All types</em>
              </MenuItem>
              {VOUCHER_TYPE_FILTER_OPTIONS.map((opt) => (
                <MenuItem key={opt.value} value={opt.value}>
                  {opt.label}
                </MenuItem>
              ))}
            </TextField>
          </Grid>
          <Grid item xs={12} md={3}>
            <TextField
              fullWidth
              select
              size="small"
              label="Status"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <MenuItem value="all">All</MenuItem>
              <MenuItem value="posted">Posted</MenuItem>
              <MenuItem value="draft">Draft</MenuItem>
              <MenuItem value="signed">Paper signed</MenuItem>
              <MenuItem value="reversed">Reversed</MenuItem>
            </TextField>
          </Grid>
          <Grid item xs={12} md={2}>
            <Button fullWidth variant="contained" onClick={applyFilters}>Apply</Button>
          </Grid>
        </Grid>
      </Paper>

      <Paper>
        <TableContainer>
          <Table>
            <TableHead>
              <TableRow>
                <TableCell>Date</TableCell>
                <TableCell>Voucher No</TableCell>
                <TableCell>Voucher Type</TableCell>
                <TableCell>Company</TableCell>
                <TableCell>Vendor/Customer/Employee</TableCell>
                <TableCell>Cost Center</TableCell>
                <TableCell>Cheque Number</TableCell>
                <TableCell>Description</TableCell>
                <TableCell align="right">Amount</TableCell>
                <TableCell>Status</TableCell>
                <TableCell>Signed By</TableCell>
                <TableCell align="center">Action</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {loading ? (
                <TableRow><TableCell colSpan={12} align="center"><CircularProgress size={24} /></TableCell></TableRow>
              ) : voucherRows.length === 0 ? (
                <TableRow><TableCell colSpan={12} align="center">No vouchers found</TableCell></TableRow>
              ) : voucherRows.map((row, rowIndex) => {
                return (
                <TableRow
                  key={row._id}
                  hover
                  selected={highlightedId === row._id}
                  ref={(el) => { if (el) rowRefs.current[row._id] = el; else delete rowRefs.current[row._id]; }}
                >
                  <TableCell>{formatDate(row.date)}</TableCell>
                  <TableCell>{row.entryNumber}</TableCell>
                  <TableCell>{row.voucherType}</TableCell>
                    <TableCell>{row.companyId?.name || row.customCompany || '—'}</TableCell>
                    <TableCell>{row.vendorOrEmployeeName || '—'}</TableCell>
                    <TableCell>{row.costCenter?.name || row.costCenter || '—'}</TableCell>
                    <TableCell>{row.reference || '—'}</TableCell>
                  <TableCell>{row.description}</TableCell>
                  <TableCell align="right">{formatPKR(row.totalDebits || 0)}</TableCell>
                    <TableCell>
                      {(() => {
                        const display = getVoucherStatusDisplay(row);
                        const chip = (
                          <Chip
                            size="small"
                            label={display.label}
                            color={display.color}
                            variant={display.variant || (display.color === 'default' ? 'outlined' : 'filled')}
                          />
                        );
                        return (
                          <>
                            {display.tooltip ? (
                              <Tooltip title={display.tooltip} arrow>{chip}</Tooltip>
                            ) : chip}
                            {isPaperSigned(row) && (
                              <Tooltip title={paperSignedTooltip(row)} arrow>
                                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.25, whiteSpace: 'nowrap' }}>
                                  Paper signed
                                </Typography>
                              </Tooltip>
                            )}
                          </>
                        );
                      })()}
                    </TableCell>
                  <TableCell>
                    <VoucherSignaturesCell signatures={row.signatures} />
                  </TableCell>
                  <TableCell align="center">
                      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 0.5 }}>
                        <Tooltip title="View Voucher">
                          <IconButton size="small" onClick={() => openFromList(row, rowIndex, `/finance/vouchers/${row._id}`)}>
                            <ViewIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title="Edit Voucher">
                          <IconButton size="small" color="primary" onClick={() => openFromList(row, rowIndex, `/finance/journal-entries/${row._id}/edit`)}>
                            <EditIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title="View Docs (PO & Audit Trail)">
                          <IconButton size="small" color="info" onClick={() => handleOpenVoucherDocs(row)}>
                            <DescriptionIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        {isDeveloper && (
                          <Tooltip title="Delete Voucher (Developer Only)">
                            <IconButton size="small" color="error" onClick={() => handleDeleteVoucher(row._id)}>
                              <DeleteIcon fontSize="small" />
                            </IconButton>
                          </Tooltip>
                        )}
                      </Box>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
        <TablePagination
          component="div"
          count={totalCount}
          // the count is still 0 while a remembered page loads
          page={Math.min(page, Math.max(0, Math.ceil(totalCount / rowsPerPage) - 1))}
          onPageChange={(e, newPage) => setPage(newPage)}
          rowsPerPage={rowsPerPage}
          onRowsPerPageChange={(e) => {
            setRowsPerPage(parseInt(e.target.value, 10));
            setPage(0);
          }}
          rowsPerPageOptions={[25, 50, 100, 250, 500]}
        />
      </Paper>

      <Dialog open={newVoucherDialog} onClose={() => setNewVoucherDialog(false)} maxWidth="xs" fullWidth>
        <DialogTitle>
          <Typography fontWeight={700}>Create New Voucher</Typography>
        </DialogTitle>
        <DialogContent dividers>
          <Box sx={{ pt: 1 }}>
            <TextField
              select
              fullWidth
              label="Select Voucher Type"
              value={selectedNewVoucherType}
              onChange={(e) => setSelectedNewVoucherType(e.target.value)}
            >
              <MenuItem value="purchase_bill">Purchase Bill (PB)</MenuItem>
              <MenuItem value="payment_voucher">Payment Voucher (PV)</MenuItem>
              <MenuItem value="receipt_voucher">Receipt Voucher (RV)</MenuItem>
              <MenuItem value="vendor_advance">Vendor Advance (VA)</MenuItem>
              <MenuItem value="journal_voucher">Journal Voucher (JV)</MenuItem>
            </TextField>
            <Typography variant="caption" color="text.secondary" sx={{ mt: 2, display: 'block' }}>
              Select the type of voucher you wish to create. This will redirect you to the corresponding financial form.
            </Typography>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setNewVoucherDialog(false)}>Cancel</Button>
          <Button 
            variant="contained" 
            onClick={handleCreateVoucher} 
            disabled={!selectedNewVoucherType}
          >
            Continue
          </Button>
        </DialogActions>
      </Dialog>

      {/* Related PO & Voucher Audit Documents Dialog */}
      <LightDocument><Dialog
        open={viewDialog.open}
        onClose={() => {
          setViewDialog((prev) => ({ ...prev, open: false }));
          setMultiPrintMode(false);
        }}
        maxWidth={false}
        fullWidth
        PaperProps={{
          sx: {
            borderRadius: 0,
            boxShadow: '0 4px 20px rgba(0,0,0,0.15)',
            bgcolor: 'background.paper',
            width: '90%',
            maxWidth: '210mm',
            maxHeight: '95vh',
            '@media print': {
              boxShadow: 'none',
              maxWidth: '100%',
              margin: 0,
              padding: 0,
              height: 'auto',
              width: '100%',
              maxHeight: 'none',
              overflow: 'visible',
              position: 'static'
            }
          }
        }}
      >
        <DialogTitle sx={{ p: 0, m: 0, '@media print': { display: 'none !important' } }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', p: 2, borderBottom: (t) => `1px solid ${t.palette.divider}` }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <VoucherIcon color="primary" />
              <Typography variant="h6" sx={{ fontWeight: 600, color: 'text.primary' }}>
                Voucher &amp; Linked Documents ({viewDialog.voucher?.entryNumber || viewDialog.po?.orderNumber || 'Audit View'})
              </Typography>
            </Box>
            <Box sx={{ display: 'flex', gap: 1 }}>
              <Button
                variant="contained"
                startIcon={<PrintIcon />}
                endIcon={<ArrowDropDownIcon />}
                onClick={(e) => setPrintMenuAnchor(e.currentTarget)}
                size="small"
                sx={{ '@media print': { display: 'none' } }}
              >
                Print Options
              </Button>
              <Menu
                anchorEl={printMenuAnchor}
                open={Boolean(printMenuAnchor)}
                onClose={() => setPrintMenuAnchor(null)}
                anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
                transformOrigin={{ vertical: 'top', horizontal: 'right' }}
              >
                <MenuItem onClick={handlePrintAllInOneGo}>
                  <PrintIcon fontSize="small" sx={{ mr: 1.5, color: 'primary.main' }} />
                  <Box>
                    <Typography variant="body2" fontWeight={600}>Print All in One Go</Typography>
                    <Typography variant="caption" color="text.secondary">Prints Voucher + all attached docs in a single queue</Typography>
                  </Box>
                </MenuItem>
                <MenuItem onClick={handleOpenPrintCustomizer}>
                  <ChecklistIcon fontSize="small" sx={{ mr: 1.5, color: 'info.main' }} />
                  <Box>
                    <Typography variant="body2" fontWeight={600}>Select Documents to Print...</Typography>
                    <Typography variant="caption" color="text.secondary">Choose which documents you want to include</Typography>
                  </Box>
                </MenuItem>
                <MuiDivider />
                <MenuItem onClick={handlePrintCurrentTabOnly}>
                  <DescriptionIcon fontSize="small" sx={{ mr: 1.5, color: 'text.secondary' }} />
                  <Box>
                    <Typography variant="body2">Print Current View Only</Typography>
                    <Typography variant="caption" color="text.secondary">Prints currently selected tab</Typography>
                  </Box>
                </MenuItem>
              </Menu>
                      <IconButton
                        size="small"
                onClick={() => {
                  setViewDialog((prev) => ({ ...prev, open: false }));
                  setMultiPrintMode(false);
                }}
                sx={{ color: 'text.secondary', '@media print': { display: 'none' } }}
              >
                <CloseIcon />
                      </IconButton>
            </Box>
          </Box>
        </DialogTitle>
        <DialogContent sx={{ p: 0, bgcolor: 'background.paper', overflow: 'auto', '@media print': { p: 0, overflow: 'visible' } }}>
          {viewDialog.loading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
              <CircularProgress />
            </Box>
          ) : (
            <Box sx={{ p: 0, bgcolor: 'background.paper', fontFamily: 'Arial, sans-serif' }} className="print-content">
              {/* Screen Tab Navigation */}
              <Tabs
                value={viewDialog.poAuditTab ?? 0}
                onChange={(_, v) => {
                  setMultiPrintMode(false);
                  setViewDialog((prev) => ({ ...prev, poAuditTab: v }));
                }}
                sx={{ px: 2, pt: 1, borderBottom: 1, borderColor: 'divider', '@media print': { display: 'none' } }}
                variant="scrollable"
                scrollButtons="auto"
              >
                <Tab label="Voucher" />
                <Tab label="Indent" />
                <Tab label="Purchase Order" />
                <Tab label="Comparative Statement" />
                <Tab label={`Quotations (${viewDialog.poQuotations?.length || 0})`} />
                <Tab label={viewDialog.poGrns?.length > 0 ? `GRN(s) (${viewDialog.poGrns.length})` : 'GRN(s)'} />
                <Tab label={viewDialog.poBills?.length > 0 ? `Vendor Bills (${viewDialog.poBills.length})` : 'Vendor Bills'} />
                <Tab label={`Attached Documents (${viewDialog.poLinkedDocs?.length || 0})`} />
              </Tabs>

              {/* ----------------- SECTION 0: VOUCHER DETAILS ----------------- */}
              {(multiPrintMode ? printSelection.voucher : viewDialog.poAuditTab === 0) && (viewDialog.billVoucher || viewDialog.voucher) && (
                (() => {
                  const activeVoucher = (multiPrintMode && viewDialog.billVoucher)
                    ? viewDialog.billVoucher
                    : (viewDialog.activeVoucherSubTab === 'payment' && viewDialog.voucher)
                      ? viewDialog.voucher
                      : (viewDialog.billVoucher || viewDialog.voucher);
                  if (!activeVoucher) return null;

                  const hasBothVouchers = Boolean(
                    viewDialog.billVoucher &&
                    viewDialog.voucher &&
                    String(viewDialog.billVoucher._id || '') !== String(viewDialog.voucher._id || '')
                  );

                  return (
                    <Box data-print-doc={activeVoucher?.voucherSeries ? `${activeVoucher.voucherSeries} Voucher` : 'Voucher'} data-print-ref={activeVoucher?.entryNumber || ''}
                      sx={{
                        p: 2,
                        '@media print': {
                          p: 0,
                          m: 0,
                          pageBreakAfter: 'always',
                          breakAfter: 'page',
                          pageBreakInside: 'avoid',
                          breakInside: 'avoid',
                          height: 'auto',
                          maxHeight: 'none',
                          overflow: 'visible'
                        }
                      }}
                    >
                      {/* Sub-tab toggle for Screen view when viewing linked Payment Voucher */}
                      {hasBothVouchers && !multiPrintMode && (
                        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 2, '@media print': { display: 'none !important' } }}>
                          <Box sx={{ display: 'flex', gap: 1 }}>
                            <Button
                          size="small"
                              variant={viewDialog.activeVoucherSubTab === 'bill' ? 'contained' : 'outlined'}
                              onClick={() => setViewDialog((prev) => ({ ...prev, activeVoucherSubTab: 'bill' }))}
                              startIcon={<VoucherIcon />}
                              sx={{ textTransform: 'none', fontWeight: 600 }}
                            >
                              Bill Voucher ({viewDialog.billVoucher.entryNumber || 'Voucher Type: BILL'})
                            </Button>
                            <Button
                          size="small"
                              variant={viewDialog.activeVoucherSubTab === 'payment' ? 'contained' : 'outlined'}
                              onClick={() => setViewDialog((prev) => ({ ...prev, activeVoucherSubTab: 'payment' }))}
                              sx={{ textTransform: 'none', fontWeight: 600 }}
                            >
                              Payment Voucher ({viewDialog.voucher.entryNumber || 'Payment'})
                            </Button>
                          </Box>
                          <Typography variant="caption" color="text.secondary">
                            (Print All will print the <strong>Bill Voucher</strong>)
                          </Typography>
                        </Box>
                      )}

                      {/* Same look as the voucher page (Finance → Voucher): compact header, info strip, details grid,
                          lines and the finance authority table. Styling only — the data is View Docs' own. */}
                      <Paper
                        className="voucher-print-doc"
                        sx={{
                          p: 3,
                          maxWidth: '210mm',
                          mx: 'auto',
                          boxShadow: 'none',
                          border: '1px solid',
                          borderColor: 'divider',
                          '@media print': {
                            p: '0 !important',
                            m: '0 !important',
                            maxWidth: '100% !important',
                            boxShadow: 'none !important',
                            border: 'none !important',
                            fontSize: '12px !important',
                            '& .MuiTypography-root': { fontSize: '12px !important' },
                            '& .MuiTypography-subtitle1': { fontSize: '14px !important', fontWeight: '700 !important' },
                            '& .MuiTableCell-root': { padding: '5px 8px !important', fontSize: '11.5px !important' },
                            '& .MuiChip-root': { height: '22px !important', fontSize: '11px !important' },
                            '& img': { maxHeight: '34px !important' }
                          }
                        }}
                      >
                        {(() => {
                          const v = activeVoucher;
                          const title = v?.voucherSeries
                            ? `${v.voucherSeries} Voucher`
                            : `${String(v?.voucherType || v?.referenceType || 'Bill').toUpperCase()} Voucher`;
                          const timeText = new Date(v.createdAt || v.date).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });
                          const monthText = v?.date ? new Date(v.date).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) : '—';
                          const nameOf = (x) => (x && typeof x === 'object' ? x.name : x) || '';
                          // Cost center name, never a raw id: an unpopulated id takes the voucher's cost center name when it is the same one
                          const costCenterName = (cc, fallback) => {
                            if (!cc) return '';
                            if (typeof cc === 'object') return cc.name || '';
                            if (fallback && typeof fallback === 'object' && String(fallback._id) === String(cc)) return fallback.name || '';
                            return /^[a-f0-9]{24}$/i.test(String(cc)) ? '' : String(cc);
                          };
                          const details = [
                            { label: 'Amount', value: formatPKR(v.totalDebits || 0), bold: true },
                            { label: 'Status', value: getVoucherStatusDisplay(v).label },
                            { label: 'Module', value: v.module || 'Finance' },
                            { label: 'Reference', value: v.reference || '—' },
                            ...(costCenterName(v.costCenter) ? [{ label: 'Cost Center', value: costCenterName(v.costCenter) }] : []),
                            ...(nameOf(v.project) || v.customProject ? [{ label: 'Project', value: nameOf(v.project) || v.customProject }] : []),
                            ...(v.description ? [{ label: 'Narration', value: v.description, wide: true }] : [])
                          ];
                          const lineReference = (line) => {
                            const acc = line?.account || {};
                            const category = (acc.category || line?.category || '').toLowerCase();
                            const detailType = (acc.detailType || line?.detailType || '').toLowerCase();
                            const accountCode = (acc.accountCode || line?.accountCode || '').toUpperCase();
                            const name = (acc.name || line?.accountTitle || line?.name || '').toLowerCase();
                            const isTaxOrWhtLine = accountCode.includes('WHT') || accountCode.includes('TAX') ||
                              name.includes('wht') || name.includes('withholding') || name.includes('tax payable') || name.includes('income tax');
                            if (isTaxOrWhtLine) return '—';
                            const isBankOrCashLine = line?.isBank || line?.isBankLine ||
                              category.includes('bank') || category.includes('cash') ||
                              detailType.includes('bank') || detailType.includes('cash') ||
                              accountCode.includes('BANK') || accountCode.includes('CASH') ||
                              name.includes('bank') || name.includes('hbl') || name.includes('meezan') || name.includes('mcb') || name.includes('ubl') || name.includes('faysal') || name.includes('bop') || name.includes('allied') || name.includes('cash') || name.includes('c/a') || name.includes('a/c');
                            if (line?.reference || line?.chequeNumber) return line.reference || line.chequeNumber;
                            if (isBankOrCashLine) return v.chequeNumber || v.reference || '—';
                            return '—';
                          };
                          return (
                            <>
                              <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 1.5 }}>
                                <Box>
                                  <Typography fontWeight={700} sx={{ fontSize: '17px !important' }}>{v?.companyId?.name || v?.customCompany || '—'}</Typography>
                                  <Typography fontWeight={700} color="primary" sx={{ fontSize: '15px !important' }}>{title}</Typography>
                                </Box>
                                <Box sx={{ textAlign: 'right' }}>
                                  <Typography variant="body2">{formatDateForPrint(v.date)}</Typography>
                                  <Typography variant="body2">{timeText}</Typography>
                                </Box>
                              </Box>

                              <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 1, p: 1, bgcolor: 'grey.50', borderRadius: 1, border: (t) => `1px solid ${t.palette.divider}`, '@media print': { p: '6px 10px', mb: 1 } }}>
                                <Box>
                                  <Typography variant="body2"><strong>Voucher Type:</strong> {String(v.voucherType || v.voucherSeries || v.referenceType || 'BILL').toUpperCase()}</Typography>
                                  <Typography variant="body2"><strong>Voucher No:</strong> {v.entryNumber || '—'}</Typography>
                                  <Typography variant="body2"><strong>Month:</strong> {monthText}</Typography>
                                </Box>
                                <Box sx={{ textAlign: 'right' }}>
                                  <Typography variant="body2"><strong>Date:</strong> {formatDateForPrint(v.date)}</Typography>
                                  {v.signedBySignatory ? (
                                    <Typography variant="body2"><strong>Signed By:</strong> {v.signedBySignatory}</Typography>
                                  ) : null}
                                </Box>
                              </Box>

                              <Box
                                sx={{
                                  mb: 1.5,
                                  p: 1.25,
                                  border: (t) => `1px solid ${t.palette.divider}`,
                                  borderRadius: 1,
                                  display: 'grid',
                                  gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, minmax(0, 1fr))' },
                                  columnGap: 2,
                                  rowGap: 1,
                                  '@media print': { p: '6px 10px', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', rowGap: '4px' }
                                }}
                              >
                                {details.map((d) => (
                                  <Box key={d.label} sx={{ minWidth: 0, gridColumn: d.wide ? '1 / -1' : undefined }}>
                                    <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary', textTransform: 'uppercase', letterSpacing: 0.5, fontWeight: 600, fontSize: '10px !important' }}>
                                      {d.label}
                                    </Typography>
                                    <Typography variant="body2" sx={{ fontWeight: d.bold ? 700 : 400, wordBreak: 'break-word', whiteSpace: d.wide ? 'pre-wrap' : undefined }}>
                                      {d.value}
                                    </Typography>
                                  </Box>
                                ))}
                              </Box>

                              <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 0.5, fontSize: '13px' }}>Voucher Lines</Typography>
                              <Table size="small" sx={{ mb: 1.5 }}>
                                <TableHead>
                                  <TableRow>
                                    <TableCell sx={{ fontWeight: 700 }}>Account Title</TableCell>
                                    <TableCell sx={{ fontWeight: 700 }}>Narration</TableCell>
                                    <TableCell sx={{ fontWeight: 700 }}>Reference</TableCell>
                                    <TableCell sx={{ fontWeight: 700 }}>Cost Center</TableCell>
                                    <TableCell align="right" sx={{ fontWeight: 700 }}>Debit</TableCell>
                                    <TableCell align="right" sx={{ fontWeight: 700 }}>Credit</TableCell>
                                  </TableRow>
                                </TableHead>
                                <TableBody>
                                  {(v.lines || []).map((line, idx) => (
                                    <TableRow key={idx}>
                                      <TableCell>
                                        {line?.account?.name || line?.accountTitle || '—'}
                                        {line?.account?.accountNumber ? <Typography variant="caption" display="block" sx={{ fontSize: '9.5px !important' }}>({line.account.accountNumber})</Typography> : null}
                                      </TableCell>
                                      <TableCell>{line.description || v.description || '—'}</TableCell>
                                      <TableCell>{lineReference(line)}</TableCell>
                                      <TableCell>{costCenterName(line.costCenter, v.costCenter) || costCenterName(v.costCenter) || '—'}</TableCell>
                                      <TableCell align="right">{line.debit ? formatPKR(line.debit) : '0'}</TableCell>
                                      <TableCell align="right">{line.credit ? formatPKR(line.credit) : '0'}</TableCell>
                                    </TableRow>
                                  ))}
                                  <TableRow>
                                    <TableCell colSpan={4} align="right"><strong>Total</strong></TableCell>
                                    <TableCell align="right"><strong>{formatPKR(v.totalDebits || 0)}</strong></TableCell>
                                    <TableCell align="right"><strong>{formatPKR(v.totalCredits || 0)}</strong></TableCell>
                                  </TableRow>
                                </TableBody>
                              </Table>

                              {viewDialog.financeAuthorityDoc && (
                                <Box sx={{ mt: 1.5, '@media print': { breakInside: 'avoid', pageBreakInside: 'avoid' } }}>
                                  <Typography variant="subtitle1" fontWeight={700} sx={{ mb: 1, fontSize: '13px' }}>
                                    Finance Document Approval Authority
                                  </Typography>
                                  <Table size="small">
                                    <TableHead>
                                      <TableRow>
                                        <TableCell sx={{ fontWeight: 700 }}>Authority</TableCell>
                                        <TableCell sx={{ fontWeight: 700 }}>Approver</TableCell>
                                        <TableCell sx={{ fontWeight: 700 }}>Status</TableCell>
                                        <TableCell sx={{ fontWeight: 700 }}>Date &amp; Time</TableCell>
                                        <TableCell sx={{ fontWeight: 700 }} align="center">Digital Signature</TableCell>
                                      </TableRow>
                                    </TableHead>
                                    <TableBody>
                                      {(() => {
                                        const authorityDoc = viewDialog.financeAuthorityDoc;
                                        const approvals = Array.isArray(authorityDoc?.financeAuthorityApprovals) ? authorityDoc.financeAuthorityApprovals : [];
                                        const byKey = new Map(approvals.map((a) => [String(a?.authorityKey || '').trim(), a]).filter(([k]) => Boolean(k)));
                                        const slots = FINANCE_AUTHORITY_SLOTS;
                                        return slots.map((slot) => {
                                          const approval = byKey.get(slot.key);
                                          const assigned = authorityDoc?.financeApprovalAuthorities?.[slot.key] || null;
                                          const approver = approval?.approver || assigned || null;
                                          const decision = approval ? String(approval.decision || 'approved').toLowerCase() : 'pending';
                                          const approvedAt = approval?.approvedAt || null;
                                          const approverName = slot.hardcodedName
                                            ? slot.hardcodedName
                                            : approver
                                              ? ([approver?.firstName, approver?.lastName].filter(Boolean).join(' ').trim() || approver?.email || '—')
                                              : '—';
                                          return (
                                            <TableRow key={slot.key}>
                                              <TableCell>{slot.label}</TableCell>
                                              <TableCell>{approverName}</TableCell>
                                              <TableCell>
                                                <Chip
                                                  size="small"
                                                  label={decision === 'rejected' ? 'Rejected' : (decision === 'approved' ? 'Approved' : 'Pending')}
                                                  color={decision === 'rejected' ? 'error' : (decision === 'approved' ? 'success' : 'warning')}
                                                  variant={decision === 'approved' || decision === 'rejected' ? 'filled' : 'outlined'}
                                                />
                                              </TableCell>
                                              <TableCell>{approvedAt ? new Date(approvedAt).toLocaleString() : '—'}</TableCell>
                                              <TableCell align="center">
                                                {decision === 'approved' && approver?.digitalSignature ? (
                                                  <DigitalSignatureImage userOrPath={approver} alt={`${slot.label} signature`} />
                                                ) : decision === 'approved' ? (
                                                  <Typography variant="caption" color="text.secondary">No signature on file</Typography>
                                                ) : (
                                                  <Typography variant="caption" color="text.secondary">—</Typography>
                                                )}
                                              </TableCell>
                                            </TableRow>
                                          );
                                        });
                                      })()}
                                    </TableBody>
                                  </Table>
                                </Box>
                              )}
                            </>
                          );
                        })()}
                      </Paper>
                </Box>
              );
            })()
          )}

              {/* ----------------- SECTION 1: INDENT ----------------- */}
              {(multiPrintMode ? (printSelection.indent && viewDialog.po?.indent) : viewDialog.poAuditTab === 1) && (
                <Box data-print-doc="Purchase Request Form" data-print-ref={viewDialog.po?.indent?.indentNumber || ''}
                  sx={{
                    p: 2,
                    overflowX: 'auto',
                    '@media print': {
                      p: 0,
                      m: 0,
                      pageBreakAfter: 'always',
                      breakAfter: 'page',
                      pageBreakInside: 'avoid',
                      breakInside: 'avoid',
                      height: '100%',
                      maxHeight: '100vh',
                      overflow: 'hidden'
                    }
                  }}
                >
                  {!viewDialog.po?.indent ? (
                    <Typography color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
                      No indent linked with this Purchase Order.
                    </Typography>
                  ) : (
                    <PurchaseRequestDocument indent={viewDialog.po.indent} />
                  )}
                </Box>
              )}

              {/* ----------------- SECTION 2: PURCHASE ORDER ----------------- */}
              {(multiPrintMode ? (printSelection.po && viewDialog.po) : viewDialog.poAuditTab === 2) && (
                <Box data-print-doc="Purchase Order" data-print-ref={viewDialog.po?.orderNumber || ''}
                  sx={{
                    p: 2,
                    '@media print': {
                      p: 0,
                      m: 0,
                      pageBreakAfter: 'always',
                      breakAfter: 'page',
                      pageBreakInside: 'avoid',
                      breakInside: 'avoid',
                      height: '100%',
                      maxHeight: '100vh',
                      overflow: 'hidden'
                    }
                  }}
                >
                  {!viewDialog.po ? (
                    <Typography color="text.secondary" sx={{ py: 4, textAlign: 'center' }}>
                      No direct Purchase Order linked with this voucher. See Attached Documents tab.
                    </Typography>
                  ) : (
                    <PODocumentView data={viewDialog.po} extras={false} />
                  )}
                </Box>
              )}

              {/* ----------------- SECTION 3: COMPARATIVE STATEMENT ----------------- */}
              {(multiPrintMode ? (printSelection.comparative && (viewDialog.poQuotations?.length > 0 || viewDialog.po?.indent?.comparativeApproval)) : viewDialog.poAuditTab === 3) && (
                <Box data-print-doc="Comparative Statement" data-print-ref={viewDialog.po?.indent?.indentNumber || ''}
                  sx={{
                    p: 2,
                    overflowX: 'auto',
                    '@media print': {
                      p: 0,
                      m: 0,
                      pageBreakAfter: 'always',
                      breakAfter: 'page',
                      pageBreakInside: 'avoid',
                      breakInside: 'avoid'
                    }
                  }}
                >
                  <ComparativeStatementView
                    requisition={viewDialog.po?.indent}
                    {...scopeComparativeToDocumentLot(viewDialog.po, viewDialog.poQuotations)}
                    approvalAuthority={viewDialog.po?.indent?.comparativeStatementApprovals || {}}
                    note={viewDialog.po?.indent?.notes ?? ''}
                    readOnly
                    formatNumber={(n) => Number(n || 0).toLocaleString()}
                    loadingQuotations={false}
                    showPrintButton={false}
                  />
                </Box>
              )}

              {/* ----------------- SECTION 4: QUOTATIONS ----------------- */}
              {(multiPrintMode ? (printSelection.quotations && viewDialog.poQuotations?.length > 0) : viewDialog.poAuditTab === 4) && (
                <Box
                  sx={{
                    p: 2,
                    '@media print': {
                      p: 0,
                      m: 0,
                      pageBreakAfter: 'always',
                      breakAfter: 'page',
                      pageBreakInside: 'avoid',
                      breakInside: 'avoid'
                    }
                  }}
                >
                  {(!viewDialog.poQuotations || viewDialog.poQuotations.length === 0) ? (
                    <Typography color="text.secondary">No quotations linked with this PO.</Typography>
                  ) : (
                    <Stack spacing={4}>
                      {viewDialog.poQuotations.map((q) => (
                        <Box key={q._id} data-print-doc="Quotation" data-print-ref={q.quotationNumber || ''} sx={{ '@media print': { pageBreakAfter: 'always', breakAfter: 'page', pageBreakInside: 'avoid', breakInside: 'avoid' } }}>
                          <QuotationDetailView
                            quotation={q}
                            formatNumber={(n) => Number(n || 0).toLocaleString()}
                            formatDateForPrint={formatDateForPrint}
                          />
          </Box>
                      ))}
                    </Stack>
                  )}
            </Box>
          )}

              {/* ----------------- SECTION 5: GRNS ----------------- */}
              {(multiPrintMode ? (printSelection.grns && viewDialog.poGrns?.length > 0) : viewDialog.poAuditTab === 5) && (
                <Box data-print-doc="Goods Received Notes"
                  sx={{
                    p: 2,
                    '@media print': {
                      p: 0,
                      m: 0,
                      pageBreakAfter: 'always',
                      breakAfter: 'page',
                      pageBreakInside: 'avoid',
                      breakInside: 'avoid'
                    }
                  }}
                >
                  {(!viewDialog.poGrns || viewDialog.poGrns.length === 0) ? (
                    <Typography color="text.secondary">No GRN attached to this PO.</Typography>
                  ) : (
                    // every GRN in full (same document as the GRN's own screen), each printed on its own page
                    viewDialog.poGrns.map((grn) => (
                      <Box key={grn._id} data-print-doc="Goods Received Note" data-print-ref={grn.receiveNumber || ''}>
                        <GrnCopyView grn={grn} poNumber={viewDialog.po?.orderNumber} companyName={viewDialog.po?.companyId?.name || viewDialog.po?.indent?.companyId?.name} />
                      </Box>
                    ))
                  )}
                </Box>
              )}

              {/* ----------------- SECTION 6: VENDOR BILLS ----------------- */}
              {(multiPrintMode ? (printSelection.bills && viewDialog.poBills?.length > 0) : viewDialog.poAuditTab === BILLS_TAB) && (
                <Box
                  sx={{
                    p: 2,
                    '@media print': {
                      p: 0,
                      m: 0,
                      pageBreakAfter: 'always',
                      breakAfter: 'page',
                      pageBreakInside: 'avoid',
                      breakInside: 'avoid'
                    }
                  }}
                >
                  {(!viewDialog.poBills || viewDialog.poBills.length === 0) ? (
                    <Typography color="text.secondary">No vendor bills attached.</Typography>
                  ) : (
                    <Stack spacing={4}>
                      {viewDialog.poBills.map((b) => {
                        const getApprovalRows = () => {
                          const formatDateTime = (date) => {
                            if (!date) return '-';
                            return new Date(date).toLocaleString('en-PK', {
                              day: '2-digit', month: 'short', year: 'numeric',
                              hour: '2-digit', minute: '2-digit'
                            });
                          };

                          const userDisplayName = (u) => {
                            if (!u) return '-';
                            if (typeof u === 'string') return u;
                            const name = [u.firstName, u.lastName].filter(Boolean).join(' ') || u.name || u.email;
                            return name || '-';
                          };

                          const rows = [];
                          const isCentralizedStore = b?.referenceType === 'utility_bill' || b?.module === 'taj_utilities';
                          const srcBill = b?.sourceUtilityBill;

                          // 1. Sig of Requester
                          const requester = (isCentralizedStore && srcBill?.createdBy) ? srcBill.createdBy : b?.createdBy;
                          const requesterDate = (isCentralizedStore && srcBill?.createdAt) ? srcBill.createdAt : b?.createdAt;
                          rows.push({
                            authority: 'Sig of Requester',
                            name: userDisplayName(requester),
                            status: 'Approved',
                            signatureUser: requester || null,
                            signaturePath: requester?.digitalSignature || '',
                            dateTime: requesterDate ? formatDateTime(requesterDate) : '-'
                          });

                          // 2. Manager / HOD Approver (from source utility bill)
                          if (isCentralizedStore && srcBill) {
                            const approvalChain = Array.isArray(srcBill.approvalChain) ? srcBill.approvalChain : [];
                            approvalChain.forEach((step) => {
                              if (step.status === 'approved' && step.approver) {
                                rows.push({
                                  authority: 'Manager / HOD Approver',
                                  name: userDisplayName(step.approver),
                                  status: 'Approved',
                                  signatureUser: step.approver || null,
                                  signaturePath: step.approver?.digitalSignature || '',
                                  dateTime: step.actedAt ? formatDateTime(step.actedAt) : '-'
                                });
                              }
                            });
                            if (!rows.some(r => r.authority === 'Manager / HOD Approver') && srcBill.approvedBy) {
                              rows.push({
                                authority: 'Manager / HOD Approver',
                                name: userDisplayName(srcBill.approvedBy),
                                status: 'Approved',
                                signatureUser: srcBill.approvedBy || null,
                                signaturePath: srcBill.approvedBy?.digitalSignature || '',
                                dateTime: srcBill.approvedAt ? formatDateTime(srcBill.approvedAt) : '-'
                              });
                            }
                          }

                          // Bills raised by Finance: Sr Manager Finance → GM Finance
                          if (isFinanceCeoBill(b)) {
                            b.approvalChain.forEach((step, idx) => {
                              const signed = step.status === 'approved';
                              rows.push({
                                authority: step.roleLabel || (idx === 0 ? 'Sr Manager Finance' : 'GM Finance'),
                                name: userDisplayName(step.approver),
                                status: signed ? 'Approved' : 'Pending',
                                signatureUser: signed ? step.approver : null,
                                signaturePath: signed ? (step.approver?.digitalSignature || '') : '',
                                dateTime: signed && step.actedAt ? formatDateTime(step.actedAt) : '-'
                              });
                            });
                          }

                          // 3. Pre-Audit & 4. Audit Director
                          const auditHistory = (isCentralizedStore && srcBill && Array.isArray(srcBill.workflowHistory) && srcBill.workflowHistory.length > 0)
                            ? [...srcBill.workflowHistory]
                            : (Array.isArray(b?.workflowHistory) ? [...b.workflowHistory] : []);

                          const { preAuditEntry, directorEntry, ceoEntry, showCeo } = auditSignatureEntries(auditHistory);
                          const ceoOnly = isFinanceCeoBill(b); // raised by Finance: CEO signs, no audit step

                          if (!ceoOnly) rows.push({
                            authority: 'Pre-Audit Authority',
                            name: userDisplayName(preAuditEntry?.changedBy),
                            status: preAuditEntry ? 'Approved' : 'Pending',
                            signatureUser: preAuditEntry?.changedBy || null,
                            signaturePath: preAuditEntry?.stampUsed && preAuditEntry?.stampImage ? preAuditEntry.stampImage : (preAuditEntry?.changedBy?.digitalSignature || ''),
                            dateTime: preAuditEntry?.changedAt ? formatDateTime(preAuditEntry.changedAt) : '-'
                          });

                          if (!ceoOnly) rows.push({
                            authority: 'Audit Director',
                            name: userDisplayName(directorEntry?.changedBy),
                            status: directorEntry ? 'Approved' : 'Pending',
                            signatureUser: directorEntry?.changedBy || null,
                            signaturePath: directorEntry?.stampUsed && directorEntry?.stampImage ? directorEntry.stampImage : (directorEntry?.changedBy?.digitalSignature || ''),
                            dateTime: directorEntry?.changedAt ? formatDateTime(directorEntry.changedAt) : '-'
                          });

                          // Store bills: the CEO approves after the Audit Director; Finance's own bills: after GM Finance
                          if (ceoOnly || (isCentralizedStore && srcBill?.useCentralizedStore && showCeo)) {
                            rows.push({
                              authority: 'CEO',
                              name: userDisplayName(ceoEntry?.changedBy),
                              status: ceoEntry ? 'Approved' : 'Pending',
                              signatureUser: ceoEntry?.changedBy || null,
                              signaturePath: ceoEntry?.changedBy?.digitalSignature || '',
                              dateTime: ceoEntry?.changedAt ? formatDateTime(ceoEntry.changedAt) : '-'
                            });
                          }

                          // 5. Finance
                          if (Array.isArray(b?.financeApprovalAuthorities) && b.financeApprovalAuthorities.length > 0) {
                            b.financeApprovalAuthorities.forEach((auth) => {
                              rows.push({
                                authority: auth.levelName || auth.levelKey || 'Finance Authority',
                                name: auth.assignedUser ? userDisplayName(auth.assignedUser) : (auth.userName || '-'),
                                status: auth.status || 'Pending',
                                signatureUser: auth.assignedUser || null,
                                signaturePath: auth.digitalSignature || auth.assignedUser?.digitalSignature || '',
                                dateTime: auth.actedAt ? formatDateTime(auth.actedAt) : '-'
                              });
                            });
                          } else {
                            rows.push({
                              authority: 'Finance Authority',
                              name: userDisplayName(b?.approval?.approvedBy),
                              status: b?.approval?.approvedBy ? 'Approved' : (b?.status === 'paid' ? 'Approved' : 'Pending'),
                              signatureUser: b?.approval?.approvedBy || null,
                              dateTime: b?.approval?.approvedDate ? formatDateTime(b.approval.approvedDate) : '-'
                            });
                          }

                          return rows;
                        };

                        const getSignatureSource = (row) => row?.signaturePath || row?.signatureUser?.digitalSignature || '';
                        const vendorName = b?.vendorName || b?.vendor?.name || (typeof b?.vendor === 'string' ? b?.vendor : '—');
                        const billCompanyName = b?.companyId?.name || b?.company?.name || b?.company || 'SGC International';

                        const normalizedBillData = {
                          ...b,
                          billId: b.billNumber,
                          billDate: b.billDate,
                          createdAt: b.createdAt || b.billDate,
                          provider: vendorName,
                          location: billCompanyName,
                          notes: b.notes || b.internalNotes,
                          forWhat: b.forWhat || b.notes,
                          duePaymentAmount: getDuePaymentAmountFromBill(b),
                          billLines: (b.lineItems && b.lineItems.length > 0)
                            ? b.lineItems.map((line, idx) => {
                                let code = (line.itemCode && line.itemCode !== '—') ? line.itemCode : '';
                                if (!code) {
                                  const text = [line.description, line.itemName].filter(Boolean).join(' ');
                                  const match = text.match(/\[([A-Za-z0-9_-]+)\]/);
                                  if (match && match[1]) code = match[1];
                                }
                                return {
                                  ...line,
                                  category: line.category || line.accountName || line.account?.name || (line.accountNumber ? `Account ${line.accountNumber}` : '—'),
                                  accountName: line.accountName || line.account?.name || '',
                                  accountNumber: line.accountNumber || line.account?.accountNumber || '',
                                  itemName: line.itemName || line.description || (line.accountNumber ? `Account ${line.accountNumber}` : 'Item'),
                                  description: line.description || line.itemName || '',
                                  itemCode: code || line.accountNumber || '—',
                                  amount: line.amount || (line.quantity * line.unitPrice) || 0,
                                  duePaymentAmount: getLineDuePaymentAmount(b, line, idx),
                                  attachments: idx === 0 && b.attachments?.length ? b.attachments.map(a => ({ url: a.path || a.filename, originalName: a.originalName })) : undefined
                                };
                              })
                            : (b.billLines || [])
                        };

                        const billStatusColorMap = {
                          draft: 'default',
                          pending: 'warning',
                          approved: 'info',
                          paid: 'success',
                          partial: 'warning',
                          cancelled: 'error'
                        };

                        return (
                          <Box key={b._id} data-print-doc="Vendor Bill" data-print-ref={b.billNumber || ''} sx={{ '@media print': { pageBreakAfter: 'always', breakAfter: 'page', pageBreakInside: 'avoid', breakInside: 'avoid' } }}>
                            <Paper
                              sx={{
                                p: { xs: 3, sm: 4 },
                                maxWidth: '210mm',
                                mx: 'auto',
                                backgroundColor: 'background.paper',
                                boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
                                borderRadius: 1,
                                fontFamily: 'Arial, sans-serif',
                                border: '1px solid',
                                borderColor: 'divider',
                                '@media print': {
                                  p: '8mm 12mm',
                                  boxShadow: 'none',
                                  border: 'none',
                                  maxWidth: '100%',
                                  mx: 0,
                                  pageBreakInside: 'avoid',
                                  breakInside: 'avoid'
                                }
                              }}
                            >
                              {/* Document Header */}
                              <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 2.5, pb: 2, borderBottom: '2px solid #1e293b' }}>
                                <Box>
                                  <Typography fontWeight={900} sx={{ fontSize: '1.5rem', color: 'text.primary' }}>
                                    {billCompanyName}
                                  </Typography>
                                  <Typography fontWeight={800} color="primary" sx={{ fontSize: '1.15rem', textTransform: 'uppercase', mt: 0.5 }}>
                                    VENDOR BILL INVOICE
                                  </Typography>
                                </Box>
                                <Box sx={{ textAlign: 'right' }}>
                                  <Typography variant="h6" fontWeight={800} color="primary.main">
                                    {b.billNumber}
                                  </Typography>
                                  <Typography variant="body2" sx={{ mt: 0.5 }}>
                                    <strong>Date:</strong> {formatDateForPrint(b.billDate)}
                                  </Typography>
                                  <Box sx={{ mt: 0.5 }}>
                                    <Chip
                                      label={b.status?.toUpperCase() || 'DRAFT'}
                                      size="small"
                                      color={billStatusColorMap[b.status] || 'default'}
                                      sx={{ fontWeight: 700 }}
                                    />
                                  </Box>
                                </Box>
                              </Box>

                              {/* Body */}
                              <CentralizedStoreBillInvoiceBody
                                bill={normalizedBillData}
                                showChargesSummary={true}
                              />

                              {/* Finance Document Approval Authority Table */}
                              <Box sx={{ mt: 2.5, '@media print': { mt: 2, pageBreakInside: 'avoid', breakInside: 'avoid' } }}>
                                <Typography variant="subtitle2" fontWeight={800} sx={{ mb: 1, color: 'text.primary', '@media print': { fontSize: '11px', mb: 0.5 } }}>
                                  Finance Document Approval Authority
                                </Typography>
                                <Table
                      size="small"
                                  sx={{
                                    border: '1.5px solid #334155',
                                    '& th': {
                                      bgcolor: 'grey.100',
                                      fontWeight: 800,
                                      fontSize: 12,
                                      border: (t) => `1px solid ${t.palette.divider}`,
                                      color: 'text.primary',
                                      py: 0.6,
                                      px: 1,
                                      '@media print': { py: 0.4, px: 0.8, fontSize: '10px' }
                                    },
                                    '& td': {
                                      fontSize: 12,
                                      border: (t) => `1px solid ${t.palette.divider}`,
                                      py: 0.6,
                                      px: 1,
                                      verticalAlign: 'middle',
                                      '@media print': { py: 0.4, px: 0.8, fontSize: '10px' }
                                    }
                                  }}
                                >
                                  <TableHead>
                                    <TableRow>
                                      <TableCell sx={{ width: '25%' }}>Authority</TableCell>
                                      <TableCell sx={{ width: '25%' }}>Name</TableCell>
                                      <TableCell sx={{ width: '25%' }} align="center">Digital Signature</TableCell>
                                      <TableCell sx={{ width: '25%' }}>Date &amp; Time</TableCell>
                                    </TableRow>
                                  </TableHead>
                                  <TableBody>
                                    {getApprovalRows().map((row) => (
                                      <TableRow key={row.authority}>
                                        <TableCell sx={{ fontWeight: 800 }}>{row.authority}</TableCell>
                                        <TableCell>{row.name || '-'}</TableCell>
                                        <TableCell align="center">
                                          {getSignatureSource(row) ? (
                                            <Box sx={{ maxHeight: 28, display: 'flex', justifyContent: 'center', alignItems: 'center', '& img': { maxHeight: 28, width: 'auto', objectFit: 'contain' } }}>
                                              <DigitalSignatureImage userOrPath={getSignatureSource(row)} alt={`${row.authority} signature`} />
                                            </Box>
                                          ) : (
                                            '-'
                                          )}
                                        </TableCell>
                                        <TableCell>{row.dateTime || '-'}</TableCell>
                                      </TableRow>
                                    ))}
                                  </TableBody>
                                </Table>
                              </Box>
                            </Paper>
                          </Box>
                        );
                      })}
                    </Stack>
                  )}
                </Box>
              )}

              {/* ----------------- SECTION 7: ATTACHED DOCUMENTS ----------------- */}
              {(multiPrintMode ? printSelection.attachments && viewDialog.poLinkedDocs?.length > 0 : viewDialog.poAuditTab === 7) && (
                <Box sx={{ p: 2, pageBreakBefore: multiPrintMode ? 'always' : 'auto' }}>
                  <Typography variant="h6" fontWeight={700} sx={{ mb: 2 }}>
                    Attached Documents ({viewDialog.poLinkedDocs?.length || 0})
                  </Typography>
                  {(!viewDialog.poLinkedDocs || viewDialog.poLinkedDocs.length === 0) ? (
                    <Typography color="text.secondary">No attached documents found.</Typography>
                  ) : (
                    <>
                      <TableContainer component={Paper} variant="outlined" sx={{ mb: 3 }} data-print-doc="Attached Documents">
                        <Table size="small">
                          <TableHead>
                            <TableRow>
                              <TableCell>#</TableCell>
                              <TableCell>Source</TableCell>
                              <TableCell>Document</TableCell>
                              <TableCell>Date</TableCell>
                              <TableCell align="right" className="no-print">Action</TableCell>
                            </TableRow>
                          </TableHead>
                          <TableBody>
                            {viewDialog.poLinkedDocs.map((doc, idx) => (
                              <TableRow key={doc.id || idx}>
                                <TableCell>{idx + 1}</TableCell>
                                <TableCell>{doc.source || 'Attachment'}</TableCell>
                                <TableCell>{doc.name || 'Document'}</TableCell>
                                <TableCell>{doc.uploadedAt ? formatDateForPrint(doc.uploadedAt) : '—'}</TableCell>
                                <TableCell align="right" className="no-print">
                                  {doc.url ? (
                                    <Button size="small" variant="outlined" onClick={() => window.open(doc.url, '_blank', 'noopener,noreferrer')}>
                                      Open in New Tab
                                    </Button>
                                  ) : '—'}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </TableContainer>

                      {/* Full preview for viewing and printing: images as they are, PDFs page by page */}
                      <BillAttachmentPages
                        attachments={viewDialog.poLinkedDocs.filter((doc) => doc.url)}
                        onReady={() => setAttachmentsReady(true)}
                      />
                    </>
                  )}
                </Box>
              )}
            </Box>
          )}
        </DialogContent>
      </Dialog></LightDocument>

      {/* Select Documents to Print Dialog */}
      <Dialog
        open={printSelectDialogOpen}
        onClose={() => setPrintSelectDialogOpen(false)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <ChecklistIcon color="primary" />
          <Typography variant="h6" fontWeight={600}>Select Documents to Print</Typography>
        </DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Choose which documents from this voucher package to include in the single print job:
          </Typography>
          <FormGroup>
            <FormControlLabel
              control={
                <Checkbox
                  checked={printSelection.voucher}
                  onChange={(e) => setPrintSelection((prev) => ({ ...prev, voucher: e.target.checked }))}
                />
              }
              label={
                <Box>
                  <Typography variant="body2" fontWeight={600}>
                    {viewDialog.billVoucher ? `Bill Voucher (${viewDialog.billVoucher.entryNumber || 'Voucher Type: BILL'})` : 'Voucher (General Ledger & Lines)'}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {viewDialog.billVoucher ? 'Bill creation voucher entries & lines (Voucher Type: BILL)' : 'Voucher summary, accounting entries & authorities'}
                  </Typography>
                </Box>
              }
              sx={{ mb: 1 }}
            />
            <FormControlLabel
              control={
                <Checkbox
                  checked={printSelection.indent}
                  disabled={!viewDialog.po?.indent}
                  onChange={(e) => setPrintSelection((prev) => ({ ...prev, indent: e.target.checked }))}
                />
              }
              label={
                <Box>
                  <Typography variant="body2" fontWeight={600}>Indent (Purchase Request Form)</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {viewDialog.po?.indent ? `PR #${viewDialog.po.indent.indentNumber || ''}` : 'No indent linked'}
                  </Typography>
                </Box>
              }
              sx={{ mb: 1 }}
            />
            <FormControlLabel
              control={
                <Checkbox
                  checked={printSelection.po}
                  disabled={!viewDialog.po}
                  onChange={(e) => setPrintSelection((prev) => ({ ...prev, po: e.target.checked }))}
                />
              }
              label={
                <Box>
                  <Typography variant="body2" fontWeight={600}>Purchase Order (PO)</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {viewDialog.po ? `PO #${viewDialog.po.orderNumber || ''}` : 'No PO linked'}
                  </Typography>
                </Box>
              }
              sx={{ mb: 1 }}
            />
            <FormControlLabel
              control={
                <Checkbox
                  checked={printSelection.bills}
                  disabled={!viewDialog.poBills || viewDialog.poBills.length === 0}
                  onChange={(e) => setPrintSelection((prev) => ({ ...prev, bills: e.target.checked }))}
                />
              }
              label={
                <Box>
                  <Typography variant="body2" fontWeight={600}>Vendor Bills ({viewDialog.poBills?.length || 0})</Typography>
                  <Typography variant="caption" color="text.secondary">Attached vendor bills &amp; line invoices</Typography>
                </Box>
              }
              sx={{ mb: 1 }}
            />
            <FormControlLabel
              control={
                <Checkbox
                  checked={printSelection.comparative}
                  disabled={!viewDialog.poQuotations?.length && !viewDialog.po?.indent?.comparativeApproval}
                  onChange={(e) => setPrintSelection((prev) => ({ ...prev, comparative: e.target.checked }))}
                />
              }
              label={
                <Box>
                  <Typography variant="body2" fontWeight={600}>Comparative Statement</Typography>
                  <Typography variant="caption" color="text.secondary">Vendor rate comparison &amp; committee approvals</Typography>
                </Box>
              }
              sx={{ mb: 1 }}
            />
            <FormControlLabel
              control={
                <Checkbox
                  checked={printSelection.quotations}
                  disabled={!viewDialog.poQuotations || viewDialog.poQuotations.length === 0}
                  onChange={(e) => setPrintSelection((prev) => ({ ...prev, quotations: e.target.checked }))}
                />
              }
              label={
                <Box>
                  <Typography variant="body2" fontWeight={600}>Quotations ({viewDialog.poQuotations?.length || 0})</Typography>
                  <Typography variant="caption" color="text.secondary">Official vendor quotation sheets</Typography>
                </Box>
              }
              sx={{ mb: 1 }}
            />
            <FormControlLabel
              control={
                <Checkbox
                  checked={printSelection.grns}
                  disabled={!viewDialog.poGrns || viewDialog.poGrns.length === 0}
                  onChange={(e) => setPrintSelection((prev) => ({ ...prev, grns: e.target.checked }))}
                />
              }
              label={
                <Box>
                  <Typography variant="body2" fontWeight={600}>GRN(s) ({viewDialog.poGrns?.length || 0})</Typography>
                  <Typography variant="caption" color="text.secondary">Goods Receipt Notes for delivered items</Typography>
                </Box>
              }
              sx={{ mb: 1 }}
            />
            <FormControlLabel
              control={
                <Checkbox
                  checked={printSelection.attachments}
                  disabled={!viewDialog.poLinkedDocs || viewDialog.poLinkedDocs.length === 0}
                  onChange={(e) => setPrintSelection((prev) => ({ ...prev, attachments: e.target.checked }))}
                />
              }
              label={
                <Box>
                  <Typography variant="body2" fontWeight={600}>Attached Documents ({viewDialog.poLinkedDocs?.length || 0})</Typography>
                  <Typography variant="caption" color="text.secondary">All attached receipts, bills, approval files &amp; image documents</Typography>
                </Box>
              }
            />
          </FormGroup>
        </DialogContent>
        <DialogActions sx={{ px: 2.5, py: 1.5 }}>
          <Button onClick={() => setPrintSelectDialogOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            startIcon={<PrintIcon />}
            onClick={handleExecuteCustomPrint}
            disabled={!Object.values(printSelection).some(Boolean)}
          >
            Print Selected
          </Button>
        </DialogActions>
      </Dialog>
      {printGateDialog}
      {/* The browser's own print (Ctrl+P) prints nothing of this page: vouchers print only from their Print
          buttons, which wait for the digital signatures */}
      <BlockBrowserPrint active wholePage />
    </Box>
  );
};

export default Vouchers;

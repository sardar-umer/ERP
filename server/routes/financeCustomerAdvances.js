/**
 * Customer advances (money received before a sales invoice).
 * Mounted at /api/finance/customer-advances (authMiddleware applied in index.js).
 */
const express = require('express');
const { authorize } = require('../middleware/auth');
const { financeScope } = require('../utils/financeRouteScope');
const flow = require('../utils/customerAdvanceFinance');

const router = express.Router();
const financeOnly = authorize('super_admin', 'admin', 'finance_manager');

const handle = (label, fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    if (error.statusCode && error.statusCode < 500) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    console.error(`Customer advances — ${label}:`, error);
    return res.status(500).json({ success: false, message: error.message || `Error ${label}` });
  }
};

// GET /api/finance/customer-advances?status=unused|open|partially_applied|applied|cancelled|all&customerId=
router.get('/', financeOnly, handle('listing', async (req, res) => {
  const { companyId } = await financeScope(req);
  const data = await flow.listCustomerAdvances({
    companyId,
    status: req.query.status || 'all',
    customerId: req.query.customerId
  });
  res.json({ success: true, data });
}));

// POST /api/finance/customer-advances { customerId, amount, bankAccountId, receivedDate, paymentMethod, reference, chequeNumber, narration, costCenter }
router.post('/', financeOnly, handle('receiving', async (req, res) => {
  const { companyId } = await financeScope(req);
  const advance = await flow.receiveCustomerAdvance(req.body || {}, req.user, companyId);
  res.status(201).json({
    success: true,
    message: `${advance.advanceNumber} received — voucher ${advance.voucherNumber}`,
    data: advance
  });
}));

// POST /api/finance/customer-advances/:id/cancel { reason } — reverses the receipt voucher
router.post('/:id/cancel', financeOnly, handle('cancelling', async (req, res) => {
  const { companyId } = await financeScope(req);
  const advance = await flow.cancelCustomerAdvance(req.params.id, req.body?.reason, req.user, companyId);
  res.json({ success: true, message: `${advance.advanceNumber} cancelled and its voucher reversed`, data: advance });
}));

// GET /api/finance/customer-advances/for-invoice/:invoiceId — the invoice's customer's unused advances
router.get('/for-invoice/:invoiceId', financeOnly, handle('loading advances', async (req, res) => {
  const { companyId } = await financeScope(req);
  const data = await flow.advancesForInvoice(req.params.invoiceId, companyId);
  res.json({ success: true, data });
}));

// GET /api/finance/customer-advances/:id/open-invoices — that customer's invoices with a balance
router.get('/:id/open-invoices', financeOnly, handle('loading invoices', async (req, res) => {
  const { companyId } = await financeScope(req);
  const data = await flow.openInvoicesForAdvance(req.params.id, companyId);
  res.json({ success: true, data });
}));

// POST /api/finance/customer-advances/:id/apply { invoiceId, amount?, date? } — amount left out = as much as fits
router.post('/:id/apply', financeOnly, handle('applying', async (req, res) => {
  const { companyId } = await financeScope(req);
  const { advance, invoice, voucherNumber, amount } = await flow.applyAdvanceToInvoice(req.params.id, req.body || {}, req.user, companyId);
  res.json({
    success: true,
    message: `PKR ${amount.toLocaleString()} of ${advance.advanceNumber} applied to ${invoice.invoiceNumber} (voucher ${voucherNumber}); invoice is now ${invoice.status}`,
    data: { advance, invoiceStatus: invoice.status, voucherNumber }
  });
}));

// POST /api/finance/customer-advances/:id/unapply/:allocationId { reason } — reverses that use
router.post('/:id/unapply/:allocationId', financeOnly, handle('undoing', async (req, res) => {
  const { companyId } = await financeScope(req);
  const { advance, invoiceNumber } = await flow.unapplyAdvance(req.params.id, req.params.allocationId, req.body?.reason, req.user, companyId);
  res.json({ success: true, message: `Advance taken back off ${invoiceNumber}; its voucher was reversed`, data: advance });
}));

module.exports = router;

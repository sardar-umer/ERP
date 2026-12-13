const express = require('express');
const router = express.Router();
const PropertyReceipt = require('../models/tajResidencia/PropertyReceipt');
const PropertyInvoice = require('../models/tajResidencia/PropertyInvoice');
const TajProperty = require('../models/tajResidencia/TajProperty');
const { authMiddleware } = require('../middleware/auth');
const asyncHandler = require('../middleware/errorHandler').asyncHandler;
const dayjs = require('dayjs');
const { getCamCarryForwardFromPrevious } = require('../utils/camInvoiceArrears');

const GRACE_PERIOD_DAYS = 6;

// CAM-only helper: derive payable carry-forward from previous invoice.
const getInvoicePayableForCarryForward = (invoice, asOfDate = new Date()) =>
  getCamCarryForwardFromPrevious(invoice, asOfDate);

// Recalculate future CAM invoices only (do not touch other modules).
const recalculateFutureCamInvoices = async (propertyId, anchorDate) => {
  if (!propertyId || !anchorDate) return;

  const allCamInvoices = await PropertyInvoice.find({
    property: propertyId,
    chargeTypes: { $in: ['CAM'] },
    status: { $ne: 'Cancelled' }
  })
    .sort({ periodTo: 1, createdAt: 1 })
    .select('invoiceDate createdAt periodTo chargeTypes charges subtotal totalArrears grandTotal totalPaid balance dueDate paymentStatus status')
    .lean();

  if (!allCamInvoices.length) return;

  const anchorMs = new Date(anchorDate).getTime();
  for (let i = 1; i < allCamInvoices.length; i++) {
    const previous = allCamInvoices[i - 1];
    const current = allCamInvoices[i];
    const currentMs = new Date(current.periodTo || current.invoiceDate || current.createdAt || 0).getTime();
    if (!(currentMs > anchorMs)) continue;
    if (!['unpaid', 'partial_paid'].includes(current.paymentStatus)) continue;

    const asOf = current.invoiceDate || current.createdAt || new Date();
    const carryForward = getInvoicePayableForCarryForward(previous, asOf);
    const updatedCharges = (current.charges || []).map((ch) => {
      if (String(ch.type || '').toUpperCase() !== 'CAM') return ch;
      const amount = Number(ch.amount) || 0;
      return {
        ...ch,
        arrears: carryForward,
        total: Math.round((amount + carryForward) * 100) / 100
      };
    });

    const subtotal = Math.round(updatedCharges.reduce((sum, ch) => sum + (Number(ch.amount) || 0), 0) * 100) / 100;
    const totalArrears = Math.round(updatedCharges.reduce((sum, ch) => sum + (Number(ch.arrears) || 0), 0) * 100) / 100;
    const grandTotal = Math.round((subtotal + totalArrears) * 100) / 100;

    const invoiceDoc = await PropertyInvoice.findById(current._id);
    if (!invoiceDoc) continue;
    invoiceDoc.charges = updatedCharges;
    invoiceDoc.subtotal = subtotal;
    invoiceDoc.totalArrears = totalArrears;
    invoiceDoc.grandTotal = grandTotal;
    await invoiceDoc.save();

    // Keep in-memory chain aligned with persisted update for next iteration.
    allCamInvoices[i] = {
      ...current,
      charges: updatedCharges,
      subtotal,
      totalArrears,
      grandTotal,
      totalPaid: invoiceDoc.totalPaid,
      paymentStatus: invoiceDoc.paymentStatus,
      dueDate: invoiceDoc.dueDate
    };
  }
};

// Generic version that works for any charge type (ELECTRICITY, RENT, CAM, etc.).
const recalculateFutureInvoicesByChargeType = async (propertyId, chargeType, anchorDate) => {
  if (!propertyId || !chargeType || !anchorDate) return;
  const upperType = String(chargeType).toUpperCase();

  const allInvoices = await PropertyInvoice.find({
    property: propertyId,
    chargeTypes: { $in: [chargeType] },
    status: { $ne: 'Cancelled' }
  })
    .sort({ invoiceDate: 1, createdAt: 1 })
    .select('invoiceDate createdAt chargeTypes charges subtotal totalArrears grandTotal totalPaid balance dueDate paymentStatus status')
    .lean();

  if (!allInvoices.length) return;

  const anchorMs = new Date(anchorDate).getTime();
  for (let i = 1; i < allInvoices.length; i++) {
    const previous = allInvoices[i - 1];
    const current = allInvoices[i];
    const currentMs = new Date(current.invoiceDate || current.createdAt || 0).getTime();
    if (!(currentMs > anchorMs)) continue;
    if (!['unpaid', 'partial_paid'].includes(current.paymentStatus)) continue;

    const carryForward = getInvoicePayableForCarryForward(previous);
    const updatedCharges = (current.charges || []).map((ch) => {
      if (String(ch.type || '').toUpperCase() !== upperType) return ch;
      const amount = Number(ch.amount) || 0;
      return {
        ...ch,
        arrears: carryForward,
        total: Math.round((amount + carryForward) * 100) / 100
      };
    });

    const subtotal = Math.round(updatedCharges.reduce((sum, ch) => sum + (Number(ch.amount) || 0), 0) * 100) / 100;
    const totalArrears = Math.round(updatedCharges.reduce((sum, ch) => sum + (Number(ch.arrears) || 0), 0) * 100) / 100;
    const grandTotal = Math.round((subtotal + totalArrears) * 100) / 100;

    const invoiceDoc = await PropertyInvoice.findById(current._id);
    if (!invoiceDoc) continue;
    invoiceDoc.charges = updatedCharges;
    invoiceDoc.subtotal = subtotal;
    invoiceDoc.totalArrears = totalArrears;
    invoiceDoc.grandTotal = grandTotal;
    await invoiceDoc.save();

    allInvoices[i] = {
      ...current,
      charges: updatedCharges,
      subtotal,
      totalArrears,
      grandTotal,
      totalPaid: invoiceDoc.totalPaid,
      paymentStatus: invoiceDoc.paymentStatus,
      dueDate: invoiceDoc.dueDate
    };
  }
};

// Generate receipt number
const generateReceiptNumber = () => {
  const year = dayjs().year();
  const month = String(dayjs().month() + 1).padStart(2, '0');
  const random = Math.floor(Math.random() * 10000).toString().padStart(4, '0');
  return `REC-${year}-${month}-${random}`;
};

// Get invoices for property (for allocation) - ESSENTIAL ENDPOINT
router.get('/property/:propertyId/invoices', authMiddleware, asyncHandler(async (req, res) => {
  try {
    const invoices = await PropertyInvoice.find({
      property: req.params.propertyId,
      paymentStatus: { $in: ['unpaid', 'partial_paid'] },
      balance: { $gt: 0 }
    })
    .select('invoiceNumber invoiceDate periodFrom periodTo dueDate chargeTypes charges subtotal totalArrears grandTotal totalPaid balance paymentStatus')
    .sort({ invoiceDate: 1 })
    .lean();

    const formattedInvoices = invoices.map(inv => ({
      _id: inv._id,
      invoiceNumber: inv.invoiceNumber,
      invoiceDate: inv.invoiceDate,
      periodFrom: inv.periodFrom,
      periodTo: inv.periodTo,
      dueDate: inv.dueDate,
      chargeTypes: inv.chargeTypes,
      charges: inv.charges,
      subtotal: inv.subtotal,
      totalArrears: inv.totalArrears,
      description: inv.charges?.map(c => c.description).join(', ') || 'Invoice',
      grandTotal: inv.grandTotal,
      totalPaid: inv.totalPaid,
      balance: inv.balance,
      paymentStatus: inv.paymentStatus
    }));

    res.json({ success: true, data: formattedInvoices });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
}));

// Create receipt with allocations
router.post('/', authMiddleware, asyncHandler(async (req, res) => {
  try {
    const { property, receiptDate, amount, bankName, bankReference, description, paymentMethod, allocations } = req.body;

    if (!property || !amount || !allocations || allocations.length === 0) {
      return res.status(400).json({ success: false, message: 'Property, amount, and allocations are required' });
    }

    // Validate allocations
    const totalAllocated = allocations.reduce((sum, alloc) => sum + (alloc.allocatedAmount || 0), 0);
    if (totalAllocated > amount) {
      return res.status(400).json({ success: false, message: 'Total allocated amount cannot exceed receipt amount' });
    }

    // Generate receipt number
    let receiptNumber = generateReceiptNumber();
    while (await PropertyReceipt.findOne({ receiptNumber })) {
      receiptNumber = generateReceiptNumber();
    }

    // Create receipt
    const receipt = new PropertyReceipt({
      receiptNumber,
      property,
      receiptDate: receiptDate ? new Date(receiptDate) : new Date(),
      amount,
      bankName,
      bankReference,
      description,
      paymentMethod: paymentMethod || 'Bank Transfer',
      allocations: allocations.map(alloc => ({
        invoice: alloc.invoice,
        invoiceNumber: alloc.invoiceNumber,
        invoiceType: alloc.invoiceType,
        balance: alloc.balance,
        allocatedAmount: alloc.allocatedAmount,
        remaining: alloc.remaining
      })),
      status: 'Posted',
      createdBy: req.user.id
    });

    await receipt.save();

    // Update invoices with payments
    const recalcAnchorsByType = {}; // chargeType -> earliest anchor ms
    for (const alloc of receipt.allocations) {
      const invoice = await PropertyInvoice.findById(alloc.invoice);
      if (invoice) {
        invoice.payments.push({
          amount: alloc.allocatedAmount,
          paymentDate: receipt.receiptDate,
          paymentMethod: receipt.paymentMethod,
          bankName: receipt.bankName,
          reference: receipt.bankReference,
          receiptId: receipt._id,
          recordedBy: req.user.id
        });
        await invoice.save(); // Pre-save hook handles calculations
        // Track earliest anchor per charge type for post-payment arrears recalculation
        const anchorMs = new Date(invoice.invoiceDate || invoice.createdAt || new Date()).getTime();
        for (const ct of (invoice.chargeTypes || [])) {
          if (!recalcAnchorsByType[ct] || anchorMs < recalcAnchorsByType[ct]) {
            recalcAnchorsByType[ct] = anchorMs;
          }
        }
      }
    }

    for (const [chargeType, anchorMs] of Object.entries(recalcAnchorsByType)) {
      if (Number.isFinite(anchorMs)) {
        await recalculateFutureInvoicesByChargeType(property, chargeType, new Date(anchorMs));
      }
    }

    // Book in Taj Residencia: Dr bank (Taj bank mapping), Cr Accounts Receivable. Never fails the receipt.
    const financePosting = await require('../utils/tajFinancePosting').postReceipt(receipt._id, { userId: req.user.id });

    await receipt.populate('property', 'propertyName plotNumber address ownerName');

    res.status(201).json({
      success: true,
      message: 'Receipt created successfully',
      data: receipt,
      financePosting
    });
  } catch (error) {
    console.error('Error creating receipt:', error);
    res.status(500).json({ success: false, message: error.message });
  }
}));

// Get all receipts
router.get('/', authMiddleware, asyncHandler(async (req, res) => {
  try {
    const { propertyId, search } = req.query;
    const filter = {};
    
    if (propertyId) filter.property = propertyId;
    if (search) {
      filter.$or = [
        { receiptNumber: new RegExp(search, 'i') },
        { bankReference: new RegExp(search, 'i') }
      ];
    }

    const receipts = await PropertyReceipt.find(filter)
      .populate('property', 'propertyName plotNumber address ownerName')
      .sort({ receiptDate: -1 })
      .limit(100)
      .lean();

    res.json({ success: true, data: receipts });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
}));

// Get receipt by ID
router.get('/:id', authMiddleware, asyncHandler(async (req, res) => {
  try {
    const receipt = await PropertyReceipt.findById(req.params.id)
      .populate('property', 'propertyName plotNumber address ownerName')
      .populate('allocations.invoice', 'invoiceNumber invoiceDate grandTotal balance');

    if (!receipt) {
      return res.status(404).json({ success: false, message: 'Receipt not found' });
    }

    res.json({ success: true, data: receipt });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
}));

// Delete receipt (and reverse invoice payments)
router.delete('/:id', authMiddleware, asyncHandler(async (req, res) => {
  try {
    const receipt = await PropertyReceipt.findById(req.params.id);
    if (!receipt) {
      return res.status(404).json({ success: false, message: 'Receipt not found' });
    }

    if (receipt.status === 'Posted') {
      // Remove payments from invoices and recalculate arrears for all affected charge types
      const recalcAnchorsByType = {};
      for (const alloc of receipt.allocations) {
        const invoice = await PropertyInvoice.findById(alloc.invoice);
        if (invoice) {
          invoice.payments = invoice.payments.filter(
            p => p.receiptId?.toString() !== receipt._id.toString()
          );
          await invoice.save();
          const anchorMs = new Date(invoice.invoiceDate || invoice.createdAt || new Date()).getTime();
          for (const ct of (invoice.chargeTypes || [])) {
            if (!recalcAnchorsByType[ct] || anchorMs < recalcAnchorsByType[ct]) {
              recalcAnchorsByType[ct] = anchorMs;
            }
          }
        }
      }
      for (const [chargeType, anchorMs] of Object.entries(recalcAnchorsByType)) {
        if (Number.isFinite(anchorMs)) {
          await recalculateFutureInvoicesByChargeType(receipt.property, chargeType, new Date(anchorMs));
        }
      }
    }

    // Undo its Finance booking (reversing entry, receivable applications taken back)
    await require('../utils/tajFinancePosting').reversePosting(PropertyReceipt, receipt.toObject(), { reason: 'receipt deleted', userId: req.user.id });
    await PropertyReceipt.findByIdAndDelete(req.params.id);

    res.json({ success: true, message: 'Receipt deleted successfully' });
  } catch (error) {
    console.error('Error deleting receipt:', error);
    res.status(500).json({ success: false, message: error.message });
  }
}));

module.exports = router;


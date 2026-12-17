const mongoose = require('mongoose');

/**
 * Money a customer pays before any sales invoice exists.
 * Received: DR Bank/Cash, CR Advance from Customers (liability), tagged to the customer.
 * Applied later to sales invoices (Phase 2): DR Advance from Customers, CR Accounts Receivable.
 */
const customerAdvanceSchema = new mongoose.Schema({
  advanceNumber: { type: String, trim: true, index: true },
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'PlacementCompany', index: true, required: true },
  customer: {
    name: { type: String, required: true, trim: true },
    customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'SalesCustomer', required: true }
  },
  amount: { type: Number, required: true, min: 0.01 },
  appliedAmount: { type: Number, default: 0, min: 0 },
  // Which sales invoices used this advance (Phase 2)
  allocations: [{
    invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'AccountsReceivable' },
    invoiceNumber: { type: String, default: '' },
    amount: { type: Number, default: 0, min: 0 },
    journalEntryId: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry', default: null },
    appliedAt: { type: Date, default: Date.now },
    appliedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  }],
  paymentMethod: {
    type: String,
    enum: ['cash', 'cheque', 'bank_transfer', 'online', 'other'],
    default: 'bank_transfer'
  },
  bankAccountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
  advanceAccountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
  reference: { type: String, trim: true, default: '' },
  chequeNumber: { type: String, trim: true, default: '' },
  receivedDate: { type: Date, default: Date.now },
  narration: { type: String, trim: true, default: '' },
  costCenter: { type: mongoose.Schema.Types.ObjectId, ref: 'FinanceCostCenter', default: null },
  // Receipt voucher (RV) posted when the advance was received
  journalEntryId: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry', default: null },
  voucherNumber: { type: String, trim: true, default: '' },
  status: {
    type: String,
    enum: ['open', 'partially_applied', 'applied', 'cancelled'],
    default: 'open',
    index: true
  },
  cancelledAt: Date,
  cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  cancelReason: { type: String, trim: true, default: '' },
  reversalJournalEntryId: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry', default: null },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
}, { timestamps: true, toJSON: { virtuals: true }, toObject: { virtuals: true } });

customerAdvanceSchema.virtual('remainingAmount').get(function remaining() {
  if (this.status === 'cancelled') return 0;
  return Math.round(((this.amount || 0) - (this.appliedAmount || 0)) * 100) / 100;
});

customerAdvanceSchema.index({ companyId: 1, 'customer.customerId': 1, status: 1 });

module.exports = mongoose.model('CustomerAdvance', customerAdvanceSchema);

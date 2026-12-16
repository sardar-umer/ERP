const mongoose = require('mongoose');

/**
 * Land payment: money Finance pays for land of Taj Residencia — the token or installments of a land purchase, or the
 * charges of a land transfer. Its voucher(s) stay drafts until Sr Manager Accounts and then GM Finance sign.
 *   journalEntryId        the land company's voucher: DR land account, CR bank (or CR the paying company)
 *   payingJournalEntryId  only when another company pays: its BPV / CPV, DR land company, CR bank
 * See utils/landPayment.js
 */
const landPaymentApplicationSchema = new mongoose.Schema({
  sourceType: { type: String, enum: ['purchase', 'transfer'], required: true },
  /** LandPurchase or LandTransfer */
  sourceId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  sourceNo: { type: String, trim: true, default: '' },
  dealNo: { type: String, trim: true, default: '' },
  /** What this payment paid, so a rejected payment can be taken back exactly */
  rows: [{
    _id: false,
    kind: { type: String, enum: ['token', 'installment', 'transfer'], required: true },
    rowId: { type: mongoose.Schema.Types.ObjectId, default: null },
    label: { type: String, trim: true, default: '' },
    amount: { type: Number, required: true, min: 0.01 },
    /** Token amount before this payment */
    previousAmount: { type: Number, default: 0 }
  }],
  amount: { type: Number, required: true, min: 0.01 },
  payeeName: { type: String, trim: true, default: '' },
  reference: { type: String, trim: true, default: '' },
  paymentDate: { type: Date, required: true },
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'PlacementCompany', required: true },
  companyName: { type: String, trim: true, default: '' },
  payingCompanyId: { type: mongoose.Schema.Types.ObjectId, ref: 'PlacementCompany', default: null },
  payingCompanyName: { type: String, trim: true, default: '' },
  journalEntryId: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry', required: true, index: true },
  payingJournalEntryId: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry', default: null, index: true },
  workflowStatus: {
    type: String,
    // cancelled: a developer deleted its voucher
    enum: ['pending_authority', 'fully_approved', 'rejected', 'cancelled'],
    default: 'pending_authority',
    index: true
  },
  financeApprovalAuthorities: {
    accountsManagerUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    financeControllerUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  },
  financeAuthorityApprovals: [{
    authorityKey: { type: String, trim: true },
    authorityLabel: { type: String, trim: true },
    approver: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    decision: { type: String, enum: ['approved', 'rejected'], default: 'approved' },
    approvedAt: { type: Date, default: Date.now },
    comments: { type: String, trim: true }
  }],
  rejectionObservation: { type: String, trim: true, default: '' },
  finalizedAt: { type: Date, default: null },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
}, { timestamps: true });

module.exports = mongoose.model('LandPaymentApplication', landPaymentApplicationSchema);

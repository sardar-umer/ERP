const mongoose = require('mongoose');

/**
 * Post-dated cheque — received from a customer / party, or issued to a vendor — kept as a memorandum record (nothing
 * in the ledger) until it is presented on or after its date. Presenting makes a draft BRV (received) or BPV (issued)
 * that goes through the normal voucher approvals. A presented cheque that bounces gets its draft voucher cancelled, or
 * a draft reversal JV when the voucher was already posted.
 *
 * status: held (in hand / not yet presented) → presented → (bounced) ; held → cancelled (returned / replaced)
 */
const pdcSchema = new mongoose.Schema({
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'PlacementCompany', default: null, index: true },
  direction: { type: String, enum: ['received', 'issued'], required: true, index: true },
  partyName: { type: String, required: true, trim: true },
  partyType: { type: String, enum: ['customer', 'vendor', 'employee', 'other'], default: 'other' },
  drawerBank: { type: String, trim: true, default: '' },
  chequeNo: { type: String, required: true, trim: true },
  chequeDate: { type: Date, required: true, index: true },
  amount: { type: Number, required: true, min: 0.01 },
  /** Our bank account: deposited into (received) or drawn on (issued) */
  bankAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
  /** The other side of the voucher: e.g. Accounts Receivable / customer advance (received), Accounts Payable (issued) */
  counterAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
  costCenter: { type: mongoose.Schema.Types.ObjectId, ref: 'FinanceCostCenter', default: null },
  notes: { type: String, trim: true, default: '' },
  status: { type: String, enum: ['held', 'presented', 'bounced', 'cancelled'], default: 'held', index: true },
  presentedOn: Date,
  voucher: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry', default: null },
  bouncedOn: Date,
  bounceReason: { type: String, trim: true, default: '' },
  reversalVoucher: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry', default: null },
  cancelReason: { type: String, trim: true, default: '' },
  importBatch: { type: String, default: '' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  history: [{ action: String, by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, at: { type: Date, default: Date.now }, note: String, _id: false }]
}, { timestamps: true });

pdcSchema.index({ companyId: 1, direction: 1, chequeNo: 1 });

module.exports = mongoose.models.PostDatedCheque || mongoose.model('PostDatedCheque', pdcSchema);

const mongoose = require('mongoose');

/**
 * Petty cash on the imprest system.
 *   Fund           a cash account kept at a fixed float, looked after by a custodian
 *   Slip           cash paid out of the fund (expense account, amount, receipt) — not in the ledger yet
 *   Replenishment  open slips claimed together: one draft BPV (Dr each slip's expense, Cr bank) that, once posted,
 *                  books the expenses and gives the custodian the cash back up to the float
 *   Count          a physical cash count by denomination against the cash that should be in hand
 * Cash that should be in hand = ledger balance of the fund's cash account − slips not yet replenished (posted).
 */
const by = { type: mongoose.Schema.Types.ObjectId, ref: 'User' };

const countSchema = new mongoose.Schema({
  date: { type: Date, required: true },
  denominations: [{ value: Number, count: Number, _id: false }],
  counted: { type: Number, required: true },
  expected: { type: Number, required: true },
  variance: { type: Number, required: true },
  explanation: { type: String, trim: true, default: '' },
  countedBy: by,
  witnessName: { type: String, trim: true, default: '' },
  at: { type: Date, default: Date.now }
});

const fundSchema = new mongoose.Schema({
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'PlacementCompany', default: null, index: true },
  name: { type: String, required: true, trim: true },
  code: { type: String, required: true, trim: true, uppercase: true },
  cashAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
  /** Bank account replenishments are drawn from */
  bankAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
  custodian: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  floatAmount: { type: Number, required: true, min: 1 },
  /** Largest single slip (0 = no limit) */
  slipLimit: { type: Number, default: 0, min: 0 },
  costCenter: { type: mongoose.Schema.Types.ObjectId, ref: 'FinanceCostCenter', default: null },
  status: { type: String, enum: ['active', 'closed'], default: 'active' },
  nextSlipNo: { type: Number, default: 1 },
  nextReplenishmentNo: { type: Number, default: 1 },
  counts: { type: [countSchema], default: [] },
  createdBy: by,
  history: [{ action: String, by, at: { type: Date, default: Date.now }, note: String, _id: false }]
}, { timestamps: true });
fundSchema.index({ companyId: 1, code: 1 }, { unique: true });

const slipSchema = new mongoose.Schema({
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'PlacementCompany', default: null, index: true },
  fund: { type: mongoose.Schema.Types.ObjectId, ref: 'PettyCashFund', required: true, index: true },
  number: { type: String, required: true, trim: true },
  date: { type: Date, required: true },
  payee: { type: String, required: true, trim: true },
  description: { type: String, required: true, trim: true },
  expenseAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true },
  costCenter: { type: mongoose.Schema.Types.ObjectId, ref: 'FinanceCostCenter', default: null },
  amount: { type: Number, required: true, min: 0.01 },
  receiptRef: { type: String, trim: true, default: '' },
  /** open → claimed (in a replenishment) ; open → cancelled */
  status: { type: String, enum: ['open', 'claimed', 'cancelled'], default: 'open', index: true },
  replenishment: { type: mongoose.Schema.Types.ObjectId, ref: 'PettyCashReplenishment', default: null },
  cancelReason: { type: String, trim: true, default: '' },
  createdBy: by
}, { timestamps: true });

const replenishmentSchema = new mongoose.Schema({
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'PlacementCompany', default: null, index: true },
  fund: { type: mongoose.Schema.Types.ObjectId, ref: 'PettyCashFund', required: true, index: true },
  number: { type: String, required: true, trim: true },
  date: { type: Date, required: true },
  slips: [{ type: mongoose.Schema.Types.ObjectId, ref: 'PettyCashSlip' }],
  total: { type: Number, required: true },
  voucher: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry', default: null },
  status: { type: String, enum: ['active', 'cancelled'], default: 'active' },
  cancelReason: { type: String, trim: true, default: '' },
  createdBy: by
}, { timestamps: true });

module.exports = {
  PettyCashFund: mongoose.models.PettyCashFund || mongoose.model('PettyCashFund', fundSchema),
  PettyCashSlip: mongoose.models.PettyCashSlip || mongoose.model('PettyCashSlip', slipSchema),
  PettyCashReplenishment: mongoose.models.PettyCashReplenishment || mongoose.model('PettyCashReplenishment', replenishmentSchema)
};

const mongoose = require('mongoose');

/**
 * A deposit of tax withheld (or sales tax) into the government treasury for one tax account and one month.
 * Either Tovus makes the draft BPV (Dr tax account, Cr bank), or an existing voucher is linked. The PSID is known
 * before paying; the CPR (Computerised Payment Receipt) number comes after and can be added later.
 */
const taxDepositSchema = new mongoose.Schema({
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'PlacementCompany', default: null, index: true },
  taxAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
  /** Month of the deductions this deposit settles, YYYY-MM */
  period: { type: String, required: true, match: /^\d{4}-\d{2}$/, index: true },
  amount: { type: Number, required: true, min: 0.01 },
  psid: { type: String, trim: true, default: '' },
  cprNo: { type: String, trim: true, default: '' },
  depositDate: { type: Date, required: true },
  bankAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
  voucher: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry', default: null },
  /** made = Tovus made the draft voucher; linked = an existing voucher was linked */
  source: { type: String, enum: ['made', 'linked'], default: 'made' },
  notes: { type: String, trim: true, default: '' },
  status: { type: String, enum: ['active', 'cancelled'], default: 'active', index: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  history: [{ action: String, by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, at: { type: Date, default: Date.now }, note: String, _id: false }]
}, { timestamps: true });

module.exports = mongoose.models.TaxDeposit || mongoose.model('TaxDeposit', taxDepositSchema);

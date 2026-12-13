const mongoose = require('mongoose');

/**
 * One row of a bank statement imported for Bank Reconciliation.
 * Bank view: debit = money OUT of the account, credit = money IN.
 * Matching a row clears the ledger line(s) of the bank GL account with the row's date as clearing date.
 */
const matchSchema = new mongoose.Schema({
  glId: { type: String, required: true },
  linkedGlIds: [{ type: String }],
  journalEntryId: { type: String, default: null },
  vrNo: { type: String, default: '' },
  date: { type: Date },
  reference: { type: String, default: '' },
  narration: { type: String, default: '' },
  debit: { type: Number, default: 0 },
  credit: { type: Number, default: 0 },
  type: { type: String, enum: ['Dr', 'Cr'] },
  amount: { type: Number, default: 0 }
}, { _id: false });

const bankStatementLineSchema = new mongoose.Schema({
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'PlacementCompany', default: null, index: true },
  account: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
  importBatch: { type: mongoose.Schema.Types.ObjectId, ref: 'BankStatementImport', required: true, index: true },
  rowNo: { type: Number, default: 0 },
  date: { type: Date, required: true, index: true },
  description: { type: String, trim: true, default: '' },
  chequeNo: { type: String, trim: true, default: '' },
  reference: { type: String, trim: true, default: '' },
  debit: { type: Number, default: 0 },
  credit: { type: Number, default: 0 },
  balance: { type: Number, default: null },
  /** Same bank row imported twice (overlapping statements) is skipped by this key. */
  dupKey: { type: String, required: true },

  status: { type: String, enum: ['unmatched', 'matched', 'excluded'], default: 'unmatched', index: true },
  matchType: { type: String, enum: ['auto', 'manual', null], default: null },
  matches: { type: [matchSchema], default: [] },
  matchedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  matchedAt: Date,

  excludedReason: { type: String, trim: true, default: '' },
  excludedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  excludedAt: Date,

  /** Draft voucher made from this row (bank charges, profit, tax on profit, …). */
  voucher: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry', default: null },
  voucherCreatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  voucherCreatedAt: Date
}, { timestamps: true });

bankStatementLineSchema.index({ account: 1, dupKey: 1 }, { unique: true });
bankStatementLineSchema.index({ account: 1, date: 1, rowNo: 1 });

module.exports = mongoose.models.BankStatementLine
  || mongoose.model('BankStatementLine', bankStatementLineSchema);

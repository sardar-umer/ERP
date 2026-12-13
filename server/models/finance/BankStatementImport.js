const mongoose = require('mongoose');

/** One uploaded bank statement file (its rows live in BankStatementLine). */
const bankStatementImportSchema = new mongoose.Schema({
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'PlacementCompany', default: null, index: true },
  account: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
  fileName: { type: String, trim: true, default: '' },
  fromDate: Date,
  toDate: Date,
  openingBalance: { type: Number, default: null },
  closingBalance: { type: Number, default: null },
  rowsImported: { type: Number, default: 0 },
  duplicatesSkipped: { type: Number, default: 0 },
  invalidRows: { type: Number, default: 0 },
  /** Rows where previous balance − debit + credit ≠ balance (a row missing or mistyped). */
  balanceBreaks: { type: Number, default: 0 },
  importedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

module.exports = mongoose.models.BankStatementImport
  || mongoose.model('BankStatementImport', bankStatementImportSchema);

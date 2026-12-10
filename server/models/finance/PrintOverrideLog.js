const mongoose = require('mongoose');

/**
 * A voucher, bill, cash approval or PO printed before its digital signatures were complete (developer / super admin only),
 * with the reason given. Normal printing waits for the signatures (routes/financePrintGate.js).
 */
const printOverrideLogSchema = new mongoose.Schema({
  kind: { type: String, enum: ['voucher', 'bill', 'cash_approval', 'po_advance'], required: true },
  documentId: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
  documentNumber: { type: String, trim: true, default: '' },
  stage: { type: String, trim: true, default: '' },
  pendingSummary: { type: String, trim: true, default: '' },
  reason: { type: String, trim: true, required: true },
  printedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
}, { timestamps: true });

module.exports = mongoose.models.PrintOverrideLog || mongoose.model('PrintOverrideLog', printOverrideLogSchema);

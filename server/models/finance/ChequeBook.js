const mongoose = require('mongoose');

/**
 * A cheque book of one bank account: its leaf numbers fromNo..toNo. Which leaves are used comes from the vouchers
 * (cheque number on the bank line); leaves spoiled or cancelled before use are recorded here.
 */
const chequeBookSchema = new mongoose.Schema({
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'PlacementCompany', default: null, index: true },
  account: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
  /** Leaf numbers as printed (leading zeros kept for display); compared as numbers */
  fromNo: { type: String, required: true, trim: true },
  toNo: { type: String, required: true, trim: true },
  receivedOn: { type: Date },
  notes: { type: String, trim: true, default: '' },
  status: { type: String, enum: ['active', 'closed'], default: 'active' },
  cancelledLeaves: [{
    no: { type: String, trim: true },
    reason: { type: String, trim: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    at: { type: Date, default: Date.now },
    _id: false
  }],
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  history: [{ action: String, by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, at: { type: Date, default: Date.now }, note: String, _id: false }]
}, { timestamps: true });

module.exports = mongoose.models.ChequeBook || mongoose.model('ChequeBook', chequeBookSchema);

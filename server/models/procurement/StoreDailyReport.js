const mongoose = require('mongoose');

const signature = {
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  name: { type: String, default: '' },
  signature: { type: String, default: '' }, // the user's signature picture as it was when signing
  at: { type: Date, default: null }
};

/**
 * The signed daily "Material Received and Issued" report of a store. The report itself is always made from the store
 * documents (utils/storeDailyReport); this keeps what was signed. _id is '<store id or all>-<YYYY-MM-DD>': one per day.
 */
const storeDailyReportSchema = new mongoose.Schema({
  _id: String,
  day: { type: String, required: true },
  store: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', default: null }, // null = all stores
  revision: { type: Number, default: 0 },
  status: { type: String, enum: ['Submitted', 'Approved'], required: true },
  rows: { type: [mongoose.Schema.Types.Mixed], default: [] },
  preparedBy: signature,
  approvedBy: signature,
  history: [{ _id: false, action: String, revision: Number, by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, byName: String, at: Date }]
}, { timestamps: true });

module.exports = mongoose.model('StoreDailyReport', storeDailyReportSchema);

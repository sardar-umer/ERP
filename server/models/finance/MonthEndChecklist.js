const mongoose = require('mongoose');

/**
 * Month-end close checklist of one fiscal period (one company, one month).
 * Automatic checks are worked out live (routes/monthEndClose.js); this stores the manual ticks, and — when a month is
 * closed with something still open — the written reason and what was open at that moment.
 */
const manualSchema = new mongoose.Schema({
  key: { type: String, required: true },
  done: { type: Boolean, default: false },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  at: Date,
  note: { type: String, trim: true, default: '' }
}, { _id: false });

const historySchema = new mongoose.Schema({
  action: String,
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  at: { type: Date, default: Date.now },
  note: String
}, { _id: false });

const monthEndChecklistSchema = new mongoose.Schema({
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'PlacementCompany', default: null, index: true },
  fiscalPeriod: { type: mongoose.Schema.Types.ObjectId, ref: 'FiscalPeriod', required: true, unique: true },
  manual: { type: [manualSchema], default: [] },
  closedWithOpenItems: [{ key: String, label: String, detail: String, _id: false }],
  overrideReason: { type: String, trim: true, default: '' },
  history: { type: [historySchema], default: [] }
}, { timestamps: true });

module.exports = mongoose.models.MonthEndChecklist || mongoose.model('MonthEndChecklist', monthEndChecklistSchema);

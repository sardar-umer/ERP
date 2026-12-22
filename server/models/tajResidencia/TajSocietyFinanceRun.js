const mongoose = require('mongoose');

const { ObjectId } = mongoose.Schema.Types;

/** A voucher made on request, not by one receipt: the opening balance, or fees and surcharge moved to income. Counts until its voucher is cancelled or reversed */
const tajSocietyFinanceRunSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ['opening', 'fees'], required: true },
    after: { type: String, default: '' }, // the run before it: two made at the same moment have the same one, and only the first is saved
    fees: { type: Number, default: 0 },
    surcharge: { type: Number, default: 0 },
    amount: { type: Number, default: 0 },
    entry: { type: ObjectId, ref: 'JournalEntry', required: true },
    createdBy: { type: ObjectId, ref: 'User', required: true },
    createdByName: { type: String, default: '' }
  },
  { timestamps: true }
);

tajSocietyFinanceRunSchema.index({ kind: 1, after: 1 }, { unique: true });

module.exports = mongoose.model('TajSocietyFinanceRun', tajSocietyFinanceRunSchema);

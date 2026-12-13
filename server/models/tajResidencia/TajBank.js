const mongoose = require('mongoose');

/**
 * Bank / channel a Taj resident deposit comes through. Deposits store the bank by NAME, so this list
 * also says how money through it is booked in Taj Residencia's books (Dec 2026):
 *   bank       — real bank money → financeAccount (a Taj Residencia bank account, Asset)
 *   cash       — cash in hand    → financeAccount (a Taj Residencia cash account, Asset)
 *   adjustment — no money moves; the bill is reduced (waiver / correction) → financeAccount
 *                (Expense or Revenue account the reduction is charged to)
 *   refund     — money given back to residents → financeAccount (chosen by Finance)
 *   none       — not booked in Finance (test / duplicate entries)
 * Unset postingType = not mapped yet: Finance must map it before deposits through it can be posted.
 */
const POSTING_TYPES = ['bank', 'cash', 'adjustment', 'refund', 'none'];

const tajBankSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    postingType: { type: String, enum: [...POSTING_TYPES, null], default: null },
    financeAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    mappingNote: { type: String, trim: true, maxlength: 300, default: '' },
    mappingUpdatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    mappingUpdatedAt: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  },
  { timestamps: true }
);

tajBankSchema.statics.POSTING_TYPES = POSTING_TYPES;

module.exports = mongoose.model('TajBank', tajBankSchema);
module.exports.POSTING_TYPES = POSTING_TYPES;

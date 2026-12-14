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

/**
 * What the entry is (Dec 2026, set when it is added; older entries have none until edited):
 *   bank       — one real bank account: bank, branch, title, current / savings, account number (IBAN)
 *   cash       — cash in hand (name only)
 *   adjustment — no money moves: waiver / correction (name only)
 * One entry = one account number, so each account is picked separately on deposits.
 */
const KINDS = ['bank', 'cash', 'adjustment'];
const ACCOUNT_TYPES = ['current', 'savings'];

const tajBankSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true, trim: true },
    kind: { type: String, enum: [...KINDS, null], default: null },
    bankName: { type: String, trim: true, default: '' },
    branch: { type: String, trim: true, default: '' },
    branchCode: { type: String, trim: true, default: '' },
    accountTitle: { type: String, trim: true, default: '' },
    accountType: { type: String, enum: [...ACCOUNT_TYPES, null], default: null },
    /** Stored without spaces or dashes, upper case (PK81ABPA0010000076780246) */
    accountNumber: { type: String, trim: true, default: null },
    postingType: { type: String, enum: [...POSTING_TYPES, null], default: null },
    financeAccount: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', default: null },
    mappingNote: { type: String, trim: true, maxlength: 300, default: '' },
    mappingUpdatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    mappingUpdatedAt: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  },
  { timestamps: true }
);

// The same account number can be added only once
tajBankSchema.index(
  { accountNumber: 1 },
  { unique: true, partialFilterExpression: { accountNumber: { $type: 'string' } } }
);

tajBankSchema.statics.POSTING_TYPES = POSTING_TYPES;

module.exports = mongoose.model('TajBank', tajBankSchema);
module.exports.POSTING_TYPES = POSTING_TYPES;
module.exports.KINDS = KINDS;
module.exports.ACCOUNT_TYPES = ACCOUNT_TYPES;

/**
 * School system (TIGES, later Tenacious) data copied into Tovus from the school's ERP API.
 * Phase 1 only stores it (no accounting): Finance reviews what came in before anything is posted.
 * Every record is keyed by source + the school's own id, so a re-sync updates instead of duplicating.
 */
const mongoose = require('mongoose');

const { Schema } = mongoose;
const base = {
  source: { type: String, required: true, default: 'TIGES', index: true },
  campusCode: { type: String, index: true },
  sourceCreatedAt: Date,
  sourceUpdatedAt: { type: Date, index: true },
  raw: { type: Schema.Types.Mixed },
  syncedAt: { type: Date, default: Date.now }
};

const studentSchema = new Schema({
  ...base,
  studentId: { type: String, required: true },
  name: String,
  rollNumber: String,
  enrollmentNumber: String,
  status: String,
  rawStatus: String
}, { timestamps: true });
studentSchema.index({ source: 1, studentId: 1 }, { unique: true });
studentSchema.index({ name: 1 });

const voucherSchema = new Schema({
  ...base,
  voucherId: { type: String, required: true },
  voucherNumber: { type: String, index: true },
  studentId: { type: String, index: true },
  studentName: String,
  issueDate: Date,
  dueDate: Date,
  feeMonth: String,
  feeHeads: [{ _id: false, feeHeadId: String, code: String, head: String, amount: Number }],
  discount: { type: Number, default: 0 },
  amount: { type: Number, default: 0 },
  arrears: { type: Number, default: 0 },
  status: { type: String, index: true },
  cancelledAt: Date,
  cancelReason: String
}, { timestamps: true });
voucherSchema.index({ source: 1, voucherId: 1 }, { unique: true });
voucherSchema.index({ feeMonth: 1 });

const paymentSchema = new Schema({
  ...base,
  paymentId: { type: String, required: true },
  internalId: String,
  voucherNumbers: [{ _id: false, voucherId: String, voucherNumber: String, amount: Number }],
  studentId: { type: String, index: true },
  amount: { type: Number, default: 0 },
  unallocatedAmount: { type: Number, default: 0 },
  receivedDate: { type: Date, index: true },
  mode: String,
  bankName: String,
  bankAccountNumber: String,
  bankReference: String,
  lateFine: { type: Number, default: 0 },
  /** active | reversed | suspense (money in the bank the school has not matched to a student yet) */
  status: { type: String, index: true },
  remarks: String,
  reversedAt: Date,
  reversedReason: String
}, { timestamps: true });
paymentSchema.index({ source: 1, paymentId: 1 }, { unique: true });

const adjustmentSchema = new Schema({
  ...base,
  adjustmentId: { type: String, required: true },
  type: { type: String, index: true },
  /** The payment a refund / reversal belongs to */
  paymentId: { type: String, index: true },
  voucherNumber: String,
  studentId: { type: String, index: true },
  amount: { type: Number, default: 0 },
  date: { type: Date, index: true },
  mode: String,
  bankName: String,
  bankAccountNumber: String,
  bankReference: String,
  reason: String,
  approvedBy: String,
  status: { type: String, index: true }
}, { timestamps: true });
adjustmentSchema.index({ source: 1, adjustmentId: 1 }, { unique: true });

const openingBalanceSchema = new Schema({
  ...base,
  asOf: { type: String, required: true },
  studentId: { type: String, required: true },
  balance: { type: Number, default: 0 },
  voucherNumbers: [String]
}, { timestamps: true });
openingBalanceSchema.index({ source: 1, asOf: 1, studentId: 1 }, { unique: true });

/** One row per source: master lists, the updatedSince cursor per list, and the last run's result. */
const syncStateSchema = new Schema({
  source: { type: String, required: true, unique: true },
  campuses: [Schema.Types.Mixed],
  feeHeads: [Schema.Types.Mixed],
  banks: [Schema.Types.Mixed],
  cursors: { type: Map, of: Date, default: {} },
  running: { type: Boolean, default: false },
  runningSince: Date,
  lastRunAt: Date,
  lastSuccessAt: Date,
  lastRun: { type: Schema.Types.Mixed },
  lastError: String,
  /** Posting to the books: one run at a time, progress shown on the screen */
  postingRunning: { type: Boolean, default: false },
  postingSince: Date,
  postingProgress: { type: Schema.Types.Mixed },
  lastPosting: { type: Schema.Types.Mixed },
  /** Last receivable report read per month ('2026-11' → { data, fetchedAt }), shown when the school does not answer */
  reports: { type: Schema.Types.Mixed }
}, { timestamps: true });


/**
 * Phase 2: how each school record lands in Tovus. One row per source.
 * Campus → finance cost center, school bank account → Tovus bank account, fee head → income / liability
 * account or skipped (Arrears), cash → one account or one per campus, plus the receivable control account.
 */
const ref = (model) => ({ type: Schema.Types.ObjectId, ref: model, default: null });
const mappingSchema = new Schema({
  source: { type: String, required: true, unique: true },
  companyId: ref('PlacementCompany'),
  receivableAccount: ref('Account'),
  /** Other side of the opening balances */
  openingAccount: ref('Account'),
  /** Fees for months up to the cut-off whose voucher was issued later: last year's balance, or this year's income */
  oldFeeMonths: { type: String, enum: ['opening', 'income'], default: 'opening' },
  campuses: [{ _id: false, code: String, name: String, costCenter: ref('FinanceCostCenter') }],
  banks: [{ _id: false, accountNumber: String, bankName: String, accountTitle: String, account: ref('Account') }],
  feeHeads: [{
    _id: false,
    code: String,
    name: String,
    treatment: { type: String, enum: ['income', 'liability', 'skip', null], default: null },
    account: ref('Account')
  }],
  cashMode: { type: String, enum: ['single', 'per_campus'], default: 'single' },
  cashAccount: ref('Account'),
  cashByCampus: [{ _id: false, code: String, account: ref('Account') }],
  /** Vouchers Finance typed by hand for school receipts, with the receipts each one covers (their bank side is never booked again) */
  handBooked: [{
    _id: false,
    journalEntryId: ref('JournalEntry'),
    entryNumber: String,
    amount: Number,
    paymentIds: [String],
    linkedBy: ref('User'),
    linkedAt: Date
  }],
  updatedBy: ref('User')
}, { timestamps: true });

/**
 * Phase 3: what is in the books for each school record. One row per record, so nothing is booked twice.
 * `posted` is what the ledger holds now; `pending` is claimed before the journal is written and cleared after it.
 */
const postedShape = {
  _id: false,
  sig: String, // the school's facts this was booked from; a different sig later means a correction
  day: String,
  amount: Number, // effect on the receivable (+ owes more, − owes less)
  lines: [{ _id: false, role: String, account: ref('Account'), debit: Number, credit: Number, description: String, reference: String, bankRef: String }],
  journalEntryId: ref('JournalEntry'),
  entryNumber: String,
  postedAt: Date
};
const postingSchema = new Schema({
  source: { type: String, required: true, default: 'TIGES' },
  kind: { type: String, enum: ['opening', 'voucher', 'payment', 'reversal', 'refund'], required: true },
  key: { type: String, required: true },
  label: String,
  studentId: { type: String, index: true },
  studentName: String,
  campusCode: String,
  posted: { type: new Schema(postedShape), default: null },
  pending: { type: new Schema({ ...postedShape, batchId: Schema.Types.ObjectId, remove: Boolean }, { suppressReservedKeysWarning: true }), default: null },
  history: [{ _id: false, journalEntryId: ref('JournalEntry'), entryNumber: String, at: Date, note: String }]
}, { timestamps: true });
postingSchema.index({ source: 1, kind: 1, key: 1 }, { unique: true });
postingSchema.index({ 'pending.batchId': 1 }, { sparse: true });

const model = (name, schema, collection) =>
  mongoose.models[name] || mongoose.model(name, schema, collection);

module.exports = {
  SchoolStudent: model('SchoolStudent', studentSchema, 'school_students'),
  SchoolFeeVoucher: model('SchoolFeeVoucher', voucherSchema, 'school_fee_vouchers'),
  SchoolFeePayment: model('SchoolFeePayment', paymentSchema, 'school_fee_payments'),
  SchoolFeeAdjustment: model('SchoolFeeAdjustment', adjustmentSchema, 'school_fee_adjustments'),
  SchoolOpeningBalance: model('SchoolOpeningBalance', openingBalanceSchema, 'school_opening_balances'),
  SchoolErpSyncState: model('SchoolErpSyncState', syncStateSchema, 'school_erp_sync_states'),
  SchoolPosting: model('SchoolPosting', postingSchema, 'school_postings'),
  SchoolErpMapping: model('SchoolErpMapping', mappingSchema, 'school_erp_mappings')
};

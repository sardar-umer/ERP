const mongoose = require('mongoose');

/**
 * Bank Reconciliation Statement: the reconciliation of one bank GL account as of a date, frozen when prepared and
 * signed by Sr Manager Accounts then GM Finance. Once approved it locks clearance changes that would alter it
 * (utils/bankRecLock). Figures and item lists are snapshots, so the printed statement never changes later.
 */
const bookItemSchema = new mongoose.Schema({
  glId: String,
  vrNo: String,
  date: Date,
  reference: String,
  narration: String,
  type: { type: String, enum: ['Dr', 'Cr'] },
  amount: Number
}, { _id: false });

const bankItemSchema = new mongoose.Schema({
  lineId: String,
  date: Date,
  description: String,
  chequeNo: String,
  reference: String,
  debit: Number,
  credit: Number,
  reason: String
}, { _id: false });

const approvalSchema = new mongoose.Schema({
  authorityKey: String,
  authorityLabel: String,
  approver: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  decision: { type: String, enum: ['approved', 'rejected'], default: 'approved' },
  approvedAt: Date,
  comments: String
}, { _id: false });

const historySchema = new mongoose.Schema({
  action: String,
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  at: { type: Date, default: Date.now },
  note: String
}, { _id: false });

const statementSchema = new mongoose.Schema({
  number: { type: String, required: true, trim: true, index: true },
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'PlacementCompany', default: null, index: true },
  account: { type: mongoose.Schema.Types.ObjectId, ref: 'Account', required: true, index: true },
  accountName: String,
  accountNumber: String,
  asOfDate: { type: Date, required: true },

  statementBalance: { type: Number, default: null },
  statementBalanceSource: { type: String, enum: ['import', 'manual', null], default: null },
  statementBalanceDate: Date,
  bookBalance: Number,
  bookOnlyDr: Number,
  bookOnlyCr: Number,
  bankOnlyIn: Number,
  bankOnlyOut: Number,
  expectedStatement: Number,
  difference: { type: Number, default: null },
  differenceExplanation: { type: String, trim: true, default: '' },
  bookOnly: { type: [bookItemSchema], default: [] },
  bankOnly: { type: [bankItemSchema], default: [] },
  excluded: { type: [bankItemSchema], default: [] },
  matchedCount: { type: Number, default: 0 },
  notes: { type: String, trim: true, default: '' },
  snapshotAt: Date,

  workflowStatus: { type: String, enum: ['draft', 'pending_authority', 'approved', 'cancelled'], default: 'draft', index: true },
  financeApprovalAuthorities: {
    accountsManagerUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    financeControllerUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  },
  financeAuthorityApprovals: { type: [approvalSchema], default: [] },
  returnNote: { type: String, default: '' },
  submittedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  submittedAt: Date,
  approvedAt: Date,
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  history: { type: [historySchema], default: [] }
}, { timestamps: true });

statementSchema.index({ account: 1, asOfDate: -1, workflowStatus: 1 });

module.exports = mongoose.models.BankReconciliationStatement
  || mongoose.model('BankReconciliationStatement', statementSchema);

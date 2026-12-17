const mongoose = require('mongoose');

const payrollPeriodPaymentApplicationSchema = new mongoose.Schema({
  month: { type: Number, required: true, min: 1, max: 12 },
  year: { type: Number, required: true },
  periodLabel: { type: String, trim: true },
  companyName: { type: String, required: true, trim: true, index: true },
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'PlacementCompany', default: null },
  /** Project-wise payment: only this project's employees of the company. null = the company's remaining employees */
  projectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', default: null },
  projectName: { type: String, trim: true, default: '' },
  /** Advance salary payment: only advance payrolls of the month (made early for selected employees). Kept apart
   * from the month's regular payment of the same company — neither blocks nor includes the other. */
  isAdvance: { type: Boolean, default: false, index: true },
  /** Advance salary batch (ADV-YYYY-MM-NN) this payment pays: each batch is paid on its own, never mixed with another.
   * null on an advance payment = advances made before batches existed (paid together as before) */
  advanceBatch: { type: mongoose.Schema.Types.ObjectId, ref: 'PayrollAdvanceBatch', default: null, index: true },
  advanceBatchNumber: { type: String, trim: true, default: '' },
  amount: { type: Number, required: true, min: 0.01 },
  employeeCount: { type: Number, default: 0 },
  payrollIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Payroll' }],
  /** Employees of this payment whose salary is on hold: still in the voucher's expense, their net credited to
   * Salaries Payable instead of the bank, and left out of the bank letter and Mark as Paid */
  heldPayrollIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Payroll' }],
  heldAmount: { type: Number, default: 0 },
  /** Advance salary payment: the fuel + 5% the bank does not pay now (credited to Salaries Payable) */
  advanceHeldAmount: { type: Number, default: 0 },
  /** Regular payment: advance payrolls whose held balance (fuel + 5%) this payment pays (DR Salaries Payable, CR bank) */
  advanceBalancePayrollIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Payroll' }],
  advanceBalanceAmount: { type: Number, default: 0 },
  /** Regular payment: advance balances (fuel + 5%) put on hold — dropped from the bank payment, still owed in Salaries Payable */
  heldAdvanceBalancePayrollIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Payroll' }],
  heldAdvanceBalanceAmount: { type: Number, default: 0 },
  holdHistory: [{
    payrollIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Payroll' }],
    amount: { type: Number, default: 0 },
    reason: { type: String, trim: true },
    decidedBy: { type: String, trim: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    at: { type: Date, default: Date.now },
    /** Stage the payment was at: draft / pending_authority / fully_approved (signed vouchers get replaced) */
    stage: { type: String, trim: true }
  }],
  /** Signed vouchers reversed and replaced because salaries were put on hold after GM Finance signed */
  replacedVouchers: [{
    journalEntryId: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry' },
    payingJournalEntryId: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry' },
    reversalEntryId: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry' },
    payingReversalEntryId: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry' },
    amount: { type: Number, default: 0 },
    reason: { type: String, trim: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    at: { type: Date, default: Date.now }
  }],
  /** Set when another company pays this payroll from its own bank (intercompany BPV); null = the payroll's own company */
  payingCompanyId: { type: mongoose.Schema.Types.ObjectId, ref: 'PlacementCompany', default: null },
  paymentMeta: {
    paymentMethod: { type: String },
    reference: { type: String, trim: true },
    narration: { type: String, trim: true, maxlength: 500 },
    paymentDate: { type: Date },
    bankAccountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account' },
    /** Finance cost center picked on Make Payment; stamped on the BPV header and every line */
    costCenter: { type: mongoose.Schema.Types.ObjectId, ref: 'FinanceCostCenter', default: null },
    grossSalary: { type: Number, default: 0 },
    breakdown: { type: mongoose.Schema.Types.Mixed, default: null }
  },
  journalEntryId: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry', required: true, index: true },
  /** Intercompany only: the paying company's BPV/CPV (journalEntryId is then the payroll company's JV) */
  payingJournalEntryId: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry', default: null, index: true },
  workflowStatus: {
    type: String,
    enum: ['draft', 'pending_authority', 'fully_approved', 'rejected'],
    default: 'draft',
    index: true
  },
  financeApprovalAuthorities: {
    accountsOfficerUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    accountsManagerUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    financeControllerUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  },
  financeAuthorityApprovals: [{
    authorityKey: { type: String, trim: true },
    authorityLabel: { type: String, trim: true },
    approver: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    decision: { type: String, enum: ['approved', 'rejected'], default: 'approved' },
    approvedAt: { type: Date, default: Date.now },
    comments: { type: String, trim: true }
  }],
  rejectionObservation: { type: String, trim: true, default: '' },
  /** GM Finance rejected it: back to draft with Sr Manager Accounts to correct and resubmit (or delete and redo) */
  returnedAt: { type: Date, default: null },
  returnedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  returnHistory: [{
    observation: { type: String, trim: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    at: { type: Date, default: Date.now }
  }],
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  finalizedAt: { type: Date, default: null },
  /** Finance confirmed the salaries were actually paid ("Mark as Paid" after GM Finance approval) */
  paidAt: { type: Date, default: null },
  paidBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
}, { timestamps: true });

payrollPeriodPaymentApplicationSchema.index({ month: 1, year: 1, companyName: 1, workflowStatus: 1 });

module.exports = mongoose.model('PayrollPeriodPaymentApplication', payrollPeriodPaymentApplicationSchema);

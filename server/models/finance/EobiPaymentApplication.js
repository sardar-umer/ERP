const mongoose = require('mongoose');

/**
 * EOBI payment: Finance pays EOBI (employee + employer share) that the month's salary vouchers credited to
 * EOBI Payable (2211-01 / 2211-02). BPV: DR EOBI Payable — Employee, DR EOBI Payable — Employer, CR Bank.
 * It settles the EOBI of the GM Finance-signed salary payments listed in salaryPaymentIds (one company, one month).
 */
const eobiPaymentApplicationSchema = new mongoose.Schema({
  month: { type: Number, required: true, min: 1, max: 12 },
  year: { type: Number, required: true },
  periodLabel: { type: String, trim: true },
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'PlacementCompany', required: true, index: true },
  companyName: { type: String, trim: true, default: '' },
  /** Salary payments (PayrollPeriodPaymentApplication, signed) whose EOBI this payment pays */
  salaryPaymentIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'PayrollPeriodPaymentApplication' }],
  /** Employees covered (payrolls of those salary payments with EOBI) */
  payrollIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Payroll' }],
  employeeCount: { type: Number, default: 0 },
  employeeShare: { type: Number, default: 0 },
  employerShare: { type: Number, default: 0 },
  amount: { type: Number, required: true, min: 0.01 },
  paymentMeta: {
    paymentMethod: { type: String, default: 'bank_transfer' },
    reference: { type: String, trim: true },
    /** No cheque / reference was entered: reference is the automatic EOBI-… one (cheque no. can be added later) */
    referenceIsAuto: { type: Boolean, default: false },
    narration: { type: String, trim: true, maxlength: 500 },
    paymentDate: { type: Date },
    bankAccountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account' },
    costCenter: { type: mongoose.Schema.Types.ObjectId, ref: 'FinanceCostCenter', default: null }
  },
  journalEntryId: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry', required: true, index: true },
  workflowStatus: {
    type: String,
    enum: ['draft', 'pending_authority', 'fully_approved'],
    default: 'draft',
    index: true
  },
  financeApprovalAuthorities: {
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
  /** GM Finance returned it: back to draft with Sr Manager Accounts (same voucher number) */
  rejectionObservation: { type: String, trim: true, default: '' },
  returnHistory: [{
    observation: { type: String, trim: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    at: { type: Date, default: Date.now }
  }],
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  finalizedAt: { type: Date, default: null },
  /** Another company paid this EOBI from its own bank: its BPV / CPV (this company's voucher is then a JV) */
  payingCompanyId: { type: mongoose.Schema.Types.ObjectId, ref: 'PlacementCompany', default: null },
  payingCompanyName: { type: String, trim: true, default: '' },
  payingJournalEntryId: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry', default: null },
  /**
   * Paid together: several companies' EOBI for the month paid by one company with one cheque. Each company keeps its
   * own record (and its JV); all records of a batch share batchId, the paying company's one BPV / CPV
   * (payingJournalEntryId; for the paying company's own EOBI it is its journalEntryId), the cheque, the approvals and
   * the challan / PSID. batchLead is the record shown in Finance → Approvals for the whole batch.
   */
  batchId: { type: mongoose.Schema.Types.ObjectId, default: null, index: true },
  batchLead: { type: Boolean, default: false },
  batchSummary: {
    companies: [{ type: String, trim: true }],
    amount: { type: Number, default: 0 },
    employeeShare: { type: Number, default: 0 },
    employerShare: { type: Number, default: 0 },
    employeeCount: { type: Number, default: 0 }
  },
  /** Cheque number added or corrected after saving (allowed until marked paid) */
  chequeHistory: [{
    from: { type: String, trim: true, default: '' },
    to: { type: String, trim: true, default: '' },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    at: { type: Date, default: Date.now }
  }],
  /** Finance confirmed EOBI received the money (after GM Finance approval): challan / PSID and bank receipt */
  paidAt: { type: Date, default: null },
  paidBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  challanNumber: { type: String, trim: true, default: '' },
  challanDate: { type: Date, default: null },
  paidRemarks: { type: String, trim: true, default: '' },
  receipt: {
    filename: String,
    originalName: String,
    path: String,
    size: Number,
    mimetype: String,
    uploadedAt: Date,
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  }
}, { timestamps: true });

eobiPaymentApplicationSchema.index({ month: 1, year: 1, companyId: 1, workflowStatus: 1 });

module.exports = mongoose.model('EobiPaymentApplication', eobiPaymentApplicationSchema);

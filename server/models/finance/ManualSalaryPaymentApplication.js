const mongoose = require('mongoose');

const manualSalaryPaymentApplicationSchema = new mongoose.Schema({
  month: { type: Number, required: true, min: 1, max: 12 },
  year: { type: Number, required: true },
  periodLabel: { type: String, trim: true },
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'PlacementCompany', default: null },
  companyName: { type: String, trim: true, default: '' },
  /** Project-wise payment: the project text on the manual salary records ('' = every project of the company) */
  projectName: { type: String, trim: true, default: '' },
  amount: { type: Number, required: true, min: 0.01 },
  employeeCount: { type: Number, default: 0 },
  manualSalaryIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'ManualSalary' }],
  paymentMeta: {
    paymentMethod: { type: String },
    reference: { type: String, trim: true },
    narration: { type: String, trim: true, maxlength: 500 },
    paymentDate: { type: Date },
    bankAccountId: { type: mongoose.Schema.Types.ObjectId, ref: 'Account' },
    grossSalary: { type: Number, default: 0 },
    /** Company's Finance cost center (required, like payroll payments) */
    costCenter: { type: mongoose.Schema.Types.ObjectId, ref: 'FinanceCostCenter', default: null }
  },
  journalEntryId: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry', required: true, index: true },
  /** Intercompany: another company pays from its bank. journalEntryId is then the salary company's JV and this is
   *  the paying company's BPV/CPV. */
  payingCompanyId: { type: mongoose.Schema.Types.ObjectId, ref: 'PlacementCompany', default: null },
  payingCompanyName: { type: String, trim: true, default: '' },
  payingJournalEntryId: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry', default: null, index: true },
  workflowStatus: {
    type: String,
    enum: ['draft', 'pending_authority', 'fully_approved', 'rejected'],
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
  rejectionObservation: { type: String, trim: true, default: '' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  finalizedAt: { type: Date, default: null },
  /** Finance confirmed the salaries were paid ("Mark as Paid" after GM Finance approval) */
  paidAt: { type: Date, default: null },
  paidBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
}, { timestamps: true });

manualSalaryPaymentApplicationSchema.index({ month: 1, year: 1, workflowStatus: 1 });

module.exports = mongoose.model('ManualSalaryPaymentApplication', manualSalaryPaymentApplicationSchema);

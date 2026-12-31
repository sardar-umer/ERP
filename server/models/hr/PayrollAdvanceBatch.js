const mongoose = require('mongoose');

/**
 * One advance salary run (e.g. ADV-2026-12-01): its own payrolls, its own HR approval chain
 * (Deputy Manager Payroll HR → GM HR), separate from the month's regular payroll approval and from other batches.
 * Approval fields mirror PayrollMonthlyApproval so the same authority helpers work on both.
 */
const payrollAdvanceBatchSchema = new mongoose.Schema({
  batchNumber: { type: String, required: true, unique: true, trim: true },
  // advance = salary paid early (ADV-…); left = employees left out of the month's run, full salary (LEFT-…)
  kind: { type: String, enum: ['advance', 'left'], default: 'advance' },
  month: { type: Number, required: true, min: 1, max: 12 },
  year: { type: Number, required: true },
  sequence: { type: Number, required: true },
  reason: { type: String, trim: true, default: '' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  payrollCount: { type: Number, default: 0 },

  financeApprovalAuthorities: {
    accountsOfficerUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    accountsManagerUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    financeControllerUser: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  },
  financeAuthorityApprovals: [{
    authorityKey: String,
    authorityLabel: String,
    approver: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    decision: { type: String, enum: ['approved', 'rejected'], default: 'approved' },
    approvedAt: Date,
    comments: String
  }],
  financeAuthoritiesAssignedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  financeAuthoritiesAssignedAt: Date,
  authorityStatus: {
    type: String,
    enum: ['pending', 'approved', 'rejected'],
    default: 'pending'
  }
}, { timestamps: true });

payrollAdvanceBatchSchema.index({ month: 1, year: 1, sequence: 1 }, { unique: true });

module.exports = mongoose.model('PayrollAdvanceBatch', payrollAdvanceBatchSchema);

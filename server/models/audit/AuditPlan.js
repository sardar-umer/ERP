const mongoose = require('mongoose');

/** The audit plan of one financial year (July to June). Its audits are Audit records with `plan` set. See utils/auditPlan.js */
const auditPlanSchema = new mongoose.Schema(
  {
    year: { type: Number, required: true, unique: true }, // the year it starts in: 2026 = FY 2026-27
    objective: { type: String, default: '', maxlength: 2000 },
    status: { type: String, enum: ['draft', 'submitted', 'approved'], default: 'draft' },
    submittedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    submittedByName: { type: String, default: '' },
    submittedAt: Date,
    // Kept when the plan is opened again: what was approved then may go on
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    approvedByName: { type: String, default: '' },
    approvedAt: Date,
    log: [{ _id: false, at: Date, byName: String, note: String, reason: String }],
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    rev: { type: Number, default: 1 }
  },
  { timestamps: true }
);

module.exports = mongoose.model('AuditPlan', auditPlanSchema);

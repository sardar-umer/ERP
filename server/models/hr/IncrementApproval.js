const mongoose = require('mongoose');

/**
 * Increment Approval — one request covering one or more employees, approved like
 * New-Hiring Approval (NonEmployeeRecord): HOD HR → Chairman → CEO (Sr Director removed Jan 2027).
 *
 * Employee columns are a snapshot taken from the employee record (and increment history)
 * while the request is still editable, so the approvers see what HR saw. HR only types
 * the after-increment package and remarks.
 */

const incrementLineSchema = new mongoose.Schema({
  employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
  employeeCode: { type: String, trim: true, default: '' },
  name: { type: String, trim: true, default: '' },
  designation: { type: String, trim: true, default: '' },
  department: { type: String, trim: true, default: '' },
  project: { type: String, trim: true, default: '' },
  dateOfJoining: { type: Date },
  /** Latest increment before this request (from EmployeeIncrement), e.g. Feb-26 Rs.4,500 */
  lastIncrementDate: { type: Date },
  lastIncrementAmount: { type: Number },
  /** Gross monthly salary at the time of the request */
  currentGross: { type: Number, default: 0, min: 0 },
  /** After-increment gross monthly package (typed by HR) */
  proposedGross: { type: Number, required: true, min: 0 },
  incrementAmount: { type: Number, default: 0 },
  incrementPercentage: { type: Number, default: 0 },
  remarks: { type: String, trim: true, default: '' },
  /** Phase 3 — what happened after CEO approval */
  applyStatus: { type: String, enum: ['applied', 'scheduled', 'skipped'] },
  appliedIncrement: { type: mongoose.Schema.Types.ObjectId, ref: 'EmployeeIncrement' },
  appliedAt: { type: Date },
  applyNote: { type: String, trim: true }
}, { _id: true });

const STAGES = ['Pending HOD HR', 'Pending Chairman', 'Pending Sr Director', 'Forwarded to CEO'];

const incrementApprovalSchema = new mongoose.Schema({
  recordNumber: { type: String, unique: true },
  /** Salary changes from this date once the CEO approves (applied in Phase 3) */
  effectiveDate: { type: Date, required: [true, 'Effective date is required'] },
  /** Optional cover note shown above the table */
  description: { type: String, trim: true, default: '' },
  employees: {
    type: [incrementLineSchema],
    validate: {
      validator: (v) => Array.isArray(v) && v.length > 0,
      message: 'At least one employee is required'
    }
  },

  workflowStatus: {
    type: String,
    enum: ['Draft', ...STAGES, 'Approved by CEO', 'Rejected by CEO', 'Returned'],
    default: 'Draft',
    index: true
  },

  initiator: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  initiatedAt: { type: Date, default: Date.now },
  requesterSignature: { type: String },

  assignedHod: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  hodApprovedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  hodApprovedAt: { type: Date },
  hodComments: { type: String },
  hodSignature: { type: String },

  assignedChairman: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  chairmanApprovedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  chairmanApprovedAt: { type: Date },
  chairmanComments: { type: String },
  chairmanSignature: { type: String },

  assignedSrDirector: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  srDirectorApprovedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  srDirectorApprovedAt: { type: Date },
  srDirectorComments: { type: String },
  srDirectorSignature: { type: String },

  ceoApprovedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  ceoApprovedAt: { type: Date },
  ceoComments: { type: String },
  ceoSignature: { type: String },

  rejectionComments: { type: String },
  returnComments: { type: String },
  returnObservations: [{
    observation: { type: String, trim: true },
    severity: { type: String, enum: ['low', 'medium', 'high', 'critical'], default: 'medium' },
    addedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    addedAt: { type: Date, default: Date.now },
    resolved: { type: Boolean, default: false }
  }],
  returnedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  returnedAt: { type: Date },
  /** Stage that returned/rejected it, so resubmit goes back there */
  returnedFromStatus: { type: String, enum: STAGES },
  resubmissionHistory: [{
    returnedFromStatus: { type: String, trim: true },
    returnedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    returnedByName: { type: String, trim: true },
    returnedAt: { type: Date },
    returnComments: { type: String, trim: true },
    observations: [{
      observation: { type: String, trim: true },
      severity: { type: String, trim: true },
      response: { type: String, trim: true, default: '' }
    }],
    initiatorComment: { type: String, trim: true },
    resubmittedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    resubmittedByName: { type: String, trim: true },
    resubmittedAt: { type: Date, default: Date.now },
    resubmittedTo: { type: String, trim: true }
  }],

  /** Phase 3: when the approved increments were written to the employees */
  appliedAt: { type: Date },
  appliedIncrements: [{ type: mongoose.Schema.Types.ObjectId, ref: 'EmployeeIncrement' }],
  /** Last error while applying (retried by the daily job) */
  applyError: { type: String }
}, { timestamps: true });

incrementApprovalSchema.index({ 'employees.employee': 1, workflowStatus: 1 });

incrementApprovalSchema.statics.STAGES = STAGES;

/** Keep amount / % in step with current and proposed gross */
incrementApprovalSchema.pre('validate', function (next) {
  (this.employees || []).forEach((line) => {
    const cur = Number(line.currentGross) || 0;
    const next = Number(line.proposedGross) || 0;
    line.incrementAmount = Math.round((next - cur) * 100) / 100;
    line.incrementPercentage = cur > 0 ? Math.round(((next - cur) / cur) * 10000) / 100 : 0;
  });
  next();
});

incrementApprovalSchema.pre('save', async function (next) {
  if (this.isNew && !this.recordNumber) {
    try {
      const last = await this.constructor.findOne({}, 'recordNumber').sort({ createdAt: -1 });
      let nextNum = 1;
      if (last && last.recordNumber) {
        const n = parseInt(String(last.recordNumber).split('-')[1], 10);
        if (Number.isFinite(n)) nextNum = n + 1;
      }
      this.recordNumber = `INC-${String(nextNum).padStart(4, '0')}`;
    } catch (err) {
      return next(err);
    }
  }
  next();
});

module.exports = mongoose.model('IncrementApproval', incrementApprovalSchema);

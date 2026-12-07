const mongoose = require('mongoose');

/**
 * Death Assistance — two types:
 *  - employee: the employee passed away; paid to a family member.
 *  - relative: a close relative of the employee passed away; paid to the employee.
 *
 * HR creates → forwards to GM HR → GM HR approves → Finance gets a payable bill → Paid.
 * Draft / Returned → Pending GM HR → Pending Finance → Paid
 * GM HR can Return (back to HR to edit) or Reject. HR can cancel a Draft / Returned case.
 * 'Approved' only when GM HR approved but the Finance hand-off failed (HR sends it again).
 * Cases created before 2026-12-01 were Direct Approval (signed memo) and have no GM HR step.
 */
const deathAssistanceSchema = new mongoose.Schema({
  caseNumber: { type: String, trim: true, unique: true, sparse: true },

  caseType: { type: String, enum: ['employee', 'relative'], default: 'employee', index: true },

  // The employee (late employee, or the employee whose relative passed away)
  employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
  employeeName: { type: String, trim: true, required: [true, 'Employee name is required'] },
  employeeCode: { type: String, trim: true, default: '' },
  employeeCnic: { type: String, trim: true, default: '' },
  designation: { type: String, trim: true, default: '' },
  department: { type: String, trim: true, default: '' },
  location: { type: String, trim: true, default: '' },
  dateOfDeath: { type: Date },

  // Relative who passed away (caseType 'relative' only)
  deceasedName: { type: String, trim: true, default: '' },
  deceasedRelation: { type: String, trim: true, default: '' }, // relation to the employee

  // Who receives the assistance: a family member (employee death) or the employee (relative death)
  recipientName: { type: String, trim: true, default: '' }, // optional
  recipientRelation: { type: String, trim: true, default: '' },
  recipientCnic: { type: String, trim: true, default: '' },
  recipientPhone: { type: String, trim: true, default: '' },

  amount: { type: Number, required: true, min: [1, 'Amount must be greater than zero'] },
  paymentMethod: { type: String, enum: ['Cash', 'Bank Transfer', 'Cheque'], default: 'Cash' },
  bankName: { type: String, trim: true, default: '' },
  accountTitle: { type: String, trim: true, default: '' },
  accountNumber: { type: String, trim: true, default: '' },

  remarks: { type: String, trim: true, default: '' },

  // Finance company the bill posts to
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'PlacementCompany', default: null },
  companyName: { type: String, trim: true, default: '' },
  /** Store cost center (utils/costCenterPolicy) — copied to the Finance bill */
  costCenter: { type: mongoose.Schema.Types.ObjectId, ref: 'CostCenter', default: null },

  documents: [{
    name: { type: String, trim: true, required: true },
    filePath: { type: String, required: true },
    mimeType: { type: String, trim: true },
    size: { type: Number },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    uploadedAt: { type: Date, default: Date.now }
  }],

  status: {
    type: String,
    enum: ['Draft', 'Pending GM HR', 'Returned', 'Approved', 'Pending Finance', 'Paid', 'Rejected', 'Cancelled'],
    default: 'Draft',
    index: true
  },

  // GM HR approval
  assignedGmHr: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
  forwardedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  forwardedAt: { type: Date },
  gmHrApprovedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  gmHrApprovedAt: { type: Date },
  gmHrComments: { type: String, trim: true },
  returnComments: { type: String, trim: true },

  financeApBillId: { type: mongoose.Schema.Types.ObjectId, ref: 'AccountsPayable', default: null },
  financeApBillNumber: { type: String, trim: true },
  financePostedAt: { type: Date },
  financePostedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  financePostError: { type: String, trim: true },
  paidAt: { type: Date },

  history: [{
    action: { type: String, trim: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    at: { type: Date, default: Date.now },
    comments: { type: String, trim: true }
  }],

  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

deathAssistanceSchema.index({ createdAt: -1 });
deathAssistanceSchema.index({ employee: 1 });

// DA-0001, DA-0002, …
deathAssistanceSchema.pre('save', async function nextNumber(next) {
  if (this.caseNumber) return next();
  try {
    const last = await this.constructor.findOne({ caseNumber: /^DA-\d+$/ }).sort({ createdAt: -1 }).select('caseNumber').lean();
    const n = last ? parseInt(last.caseNumber.slice(3), 10) + 1 : 1;
    this.caseNumber = `DA-${String(n).padStart(4, '0')}`;
    return next();
  } catch (err) {
    return next(err);
  }
});

module.exports = mongoose.model('DeathAssistance', deathAssistanceSchema);

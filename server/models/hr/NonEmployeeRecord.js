const mongoose = require('mongoose');

const employeeLineSchema = new mongoose.Schema({
  /** Full name (memo: Name) */
  name: { type: String, trim: true, default: '' },
  /** CNIC / Passport No. */
  cnic: { type: String, trim: true, default: '' },
  designation: { type: String, trim: true, default: '' },
  /** Department / Subject */
  departmentSubject: { type: String, trim: true, default: '' },
  project: { type: String, trim: true, default: '' },
  location: { type: String, trim: true, default: '' },
  /** Current Package Monthly — free text (numbers and/or words, e.g. "80,000" or "As per negotiation") */
  currentPackageMonthly: { type: String, trim: true, default: '' },
  /** Tentative Date of Joining — free text (date and/or words, e.g. "15 Mar 2026" or "Immediate") */
  tentativeDoj: { type: String, trim: true, default: '' },
  remark: { type: String, trim: true, default: '' },
  /** Job description for the position — long free text, shown in full on the approval and print */
  jobDescription: { type: String, trim: true, default: '' },
  /** Candidate's photo uploaded on this form (/uploads/...) */
  photo: { type: String, trim: true, default: '' },
  /** Photo removed by the developer: the employee profile photo is not shown in its place */
  photoHidden: { type: Boolean, default: false },
  /** Per-candidate files (CNIC, CV, photo, etc.) — travel with the approval batch */
  attachments: [{
    filename: String,
    originalName: String,
    url: String,
    uploadedAt: { type: Date, default: Date.now }
  }],

  // Legacy fields kept optional so old documents still load without a new collection
  firstName: { type: String, trim: true },
  lastName: { type: String, trim: true },
  phone: { type: String, trim: true },
  address: { type: String, trim: true },
  role: { type: String, trim: true },
  expectedWages: { type: Number },
  justification: { type: String, trim: true }
}, { _id: false });

const nonEmployeeRecordSchema = new mongoose.Schema({
  recordNumber: { type: String, unique: true },
  employees: {
    type: [employeeLineSchema],
    validate: {
      validator: (v) => Array.isArray(v) && v.length > 0,
      message: 'At least one candidate is required'
    }
  },

  // Workflow tracking
  workflowStatus: {
    type: String,
    enum: [
      'Draft',
      'Pending HOD HR',
      'Pending Sr Director',
      'Pending AVP',
      'Pending Chairman',
      'Forwarded to CEO',
      'Approved by CEO',
      'Rejected by CEO',
      'Returned'
    ],
    default: 'Pending HOD HR'
  },

  initiator: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  initiatedAt: { type: Date, default: Date.now },
  requesterSignature: { type: String },
  assignedHod: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },

  hodApprovedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  hodApprovedAt: { type: Date },
  hodComments: { type: String },
  hodSignature: { type: String },

  assignedSrDirector: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  srDirectorApprovedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  srDirectorApprovedAt: { type: Date },
  srDirectorComments: { type: String },
  srDirectorSignature: { type: String },

  assignedAvp: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  avpApprovedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  avpApprovedAt: { type: Date },
  avpComments: { type: String },
  avpSignature: { type: String },

  assignedChairman: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  chairmanApprovedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  chairmanApprovedAt: { type: Date },
  chairmanComments: { type: String },
  chairmanSignature: { type: String },

  ceoApprovedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  ceoApprovedAt: { type: Date },
  ceoComments: { type: String },
  ceoSignature: { type: String },

  rejectionComments: { type: String },
  returnComments: { type: String },
  /** Structured observations from return/reject (shown to initiator). */
  returnObservations: [{
    observation: { type: String, trim: true },
    severity: {
      type: String,
      enum: ['low', 'medium', 'high', 'critical'],
      default: 'medium'
    },
    addedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    addedAt: { type: Date, default: Date.now },
    resolved: { type: Boolean, default: false }
  }],
  /** Who returned/rejected the record most recently (cleared on resubmit). */
  returnedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  returnedAt: { type: Date },
  /**
   * One entry per return → resubmit cycle: what the authority said and how the
   * initiator responded (overall comment + per-observation response).
   */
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
  /**
   * Stage that rejected/returned the record so resubmit goes back there
   * (e.g. 'Pending AVP'), not a fresh HOD cycle.
   */
  returnedFromStatus: {
    type: String,
    enum: [
      'Pending HOD HR',
      'Pending AVP',
      'Pending Chairman',
      'Pending Sr Director',
      'Forwarded to CEO'
    ]
  },

  // Attachments (e.g. CNIC copy, photo)
  attachments: [{
    filename: String,
    originalName: String,
    url: String,
    uploadedAt: { type: Date, default: Date.now }
  }],
}, { timestamps: true });

/** Normalize legacy employee rows → memo columns (same collection, no new table). */
nonEmployeeRecordSchema.statics.normalizeEmployeeLine = (raw = {}) => {
  const name = String(raw.name || '').trim()
    || [raw.firstName, raw.lastName].filter(Boolean).join(' ').trim();
  const designation = String(raw.designation || raw.role || '').trim();
  const packageRaw = raw.currentPackageMonthly != null && String(raw.currentPackageMonthly).trim() !== ''
    ? String(raw.currentPackageMonthly).trim()
    : (raw.expectedWages != null && String(raw.expectedWages).trim() !== ''
      ? String(raw.expectedWages).trim()
      : '');
  let tentativeDoj = '';
  if (raw.tentativeDoj != null && String(raw.tentativeDoj).trim() !== '') {
    if (raw.tentativeDoj instanceof Date && !Number.isNaN(raw.tentativeDoj.getTime())) {
      // Legacy Date docs → keep a readable calendar value
      tentativeDoj = raw.tentativeDoj.toISOString().slice(0, 10);
    } else {
      tentativeDoj = String(raw.tentativeDoj).trim();
    }
  }

  const attachments = Array.isArray(raw.attachments)
    ? raw.attachments
      .map((a) => {
        if (!a || typeof a !== 'object') return null;
        const filename = String(a.filename || '').trim();
        const originalName = String(a.originalName || a.originalname || filename).trim();
        const url = String(a.url || a.path || '').trim();
        if (!filename && !url) return null;
        return {
          filename: filename || url.split(/[/\\]/).pop() || '',
          originalName: originalName || filename || 'attachment',
          url,
          uploadedAt: a.uploadedAt ? new Date(a.uploadedAt) : new Date()
        };
      })
      .filter(Boolean)
    : [];

  const photo = String(raw.photo || '').trim();

  return {
    name,
    photoHidden: !photo && raw.photoHidden === true,
    cnic: String(raw.cnic || raw.cnicPassport || '').trim(),
    designation,
    departmentSubject: String(raw.departmentSubject || raw.department || '').trim(),
    project: String(raw.project || '').trim(),
    location: String(raw.location || '').trim(),
    currentPackageMonthly: packageRaw,
    tentativeDoj,
    remark: String(raw.remark || raw.justification || '').trim(),
    jobDescription: String(raw.jobDescription || '').trim(),
    // Only our own uploaded files, never an outside link
    photo: photo.startsWith('/uploads/') ? photo : '',
    attachments
  };
};

nonEmployeeRecordSchema.pre('validate', function (next) {
  if (Array.isArray(this.employees)) {
    this.employees = this.employees.map((e) => this.constructor.normalizeEmployeeLine(e));
  }
  next();
});

// Auto-generate recordNumber before saving
nonEmployeeRecordSchema.pre('save', async function (next) {
  if (this.isNew && !this.recordNumber) {
    try {
      const lastRecord = await this.constructor.findOne({}, 'recordNumber').sort({ createdAt: -1 });
      let nextNum = 1;
      if (lastRecord && lastRecord.recordNumber) {
        const parts = lastRecord.recordNumber.split('-');
        if (parts.length > 1) {
          nextNum = parseInt(parts[1], 10) + 1;
        }
      }
      this.recordNumber = `NE-${nextNum.toString().padStart(4, '0')}`;
    } catch (err) {
      return next(err);
    }
  }
  next();
});

module.exports = mongoose.model('NonEmployeeRecord', nonEmployeeRecordSchema);

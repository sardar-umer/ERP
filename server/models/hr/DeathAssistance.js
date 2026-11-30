const mongoose = require('mongoose');

/**
 * Death Assistance: financial assistance paid to the family of an employee who passed away.
 * Direct Approval: approved offline on the signed memo, so there is no approval step in the ERP. HR records the case and
 * sends it to Finance, which gets a payable bill for the family member.
 *
 * Draft → Pending Finance (bill created) → Paid · Draft → Cancelled
 */
const deathAssistanceSchema = new mongoose.Schema({
  caseNumber: { type: String, trim: true, unique: true, sparse: true },

  // The employee who passed away (picked from the list; details typed by HR)
  employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
  employeeName: { type: String, trim: true, required: [true, 'Employee name is required'] },
  employeeCode: { type: String, trim: true, default: '' },
  designation: { type: String, trim: true, default: '' },
  department: { type: String, trim: true, default: '' },
  location: { type: String, trim: true, default: '' },
  dateOfDeath: { type: Date },

  // Family member who receives the assistance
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

  documents: [{
    name: { type: String, trim: true, required: true },
    filePath: { type: String, required: true },
    mimeType: { type: String, trim: true },
    size: { type: Number },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    uploadedAt: { type: Date, default: Date.now }
  }],

  status: { type: String, enum: ['Draft', 'Pending Finance', 'Paid', 'Cancelled'], default: 'Draft', index: true },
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

const mongoose = require('mongoose');
const mongoosePaginate = require('mongoose-paginate-v2');
const {
  getCalendarDaysInMonth,
  resolveSettlementRateDate,
  getSettlementDailyRate,
  getSettlementActualSalary,
  getSettlementShortfallDeduction
} = require('../../utils/finalSettlementDays');

const finalSettlementSchema = new mongoose.Schema({
  // Employee Information
  employee: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Employee',
    required: true
  },
  employeeId: {
    type: String,
    required: true
  },
  employeeName: {
    type: String,
    required: true
  },
  department: {
    type: String,
    required: true
  },
  designation: {
    type: String,
    required: true
  },

  // Company whose name is printed on the settlement and whose books Finance pays it from
  companyId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'PlacementCompany',
    index: true
  },
  companyName: {
    type: String,
    trim: true,
    default: ''
  },
  /** Store cost center (utils/costCenterPolicy) — copied to the Finance bill */
  costCenter: { type: mongoose.Schema.Types.ObjectId, ref: 'CostCenter', default: null },

  // Settlement Details
  settlementType: {
    type: String,
    enum: ['resignation', 'termination', 'retirement', 'contract_end', 'death', 'other'],
    required: true
  },
  reason: {
    type: String,
    required: true
  },
  noticePeriod: {
    type: Number, // in days
    default: 0
  },
  noticePeriodServed: {
    type: Number, // in days
    default: 0
  },
  noticePeriodShortfall: {
    type: Number, // in days
    default: 0
  },

  // Dates
  lastWorkingDate: {
    type: Date,
    required: true
  },
  settlementDate: {
    type: Date,
    required: true
  },
  applicationDate: {
    type: Date,
    default: Date.now
  },
  approvalDate: {
    type: Date
  },
  processedDate: {
    type: Date
  },

  // Salary Calculations
  basicSalary: {
    type: Number,
    required: true
  },
  grossSalary: {
    type: Number,
    required: true
  },
  actualSalary: {
    type: Number,
    default: 0
  },
  netSalary: {
    type: Number,
    required: true
  },

  // Earnings
  earnings: {
    basicSalary: { type: Number, default: 0 },
    houseRent: { type: Number, default: 0 },
    medicalAllowance: { type: Number, default: 0 },
    conveyanceAllowance: { type: Number, default: 0 },
    foodAllowance: { type: Number, default: 0 },
    mobileAllowance: { type: Number, default: 0 },
    vehicleAllowance: { type: Number, default: 0 },
    fuelAllowance: { type: Number, default: 0 },
    specialAllowance: { type: Number, default: 0 },
    otherAllowances: { type: Number, default: 0 },
    otherEarnings: { type: Number, default: 0 },
    overtime: { type: Number, default: 0 },
    bonus: { type: Number, default: 0 },
    gratuity: { type: Number, default: 0 },
    leaveEncashment: { type: Number, default: 0 },
    noticePay: { type: Number, default: 0 },
    providentFund: { type: Number, default: 0 },
    eobi: { type: Number, default: 0 },
    totalEarnings: { type: Number, default: 0 }
  },

  /**
   * Salary of any month paid through this settlement (e.g. an unpaid earlier month) — the amount is
   * typed by HR as-is: not calculated, not prorated, no tax worked out on it. Added to total earnings.
   */
  monthSalaries: [{
    _id: false,
    month: { type: Number, min: 1, max: 12, required: true },
    year: { type: Number, min: 2000, required: true },
    amount: { type: Number, min: 0, default: 0 },
    note: { type: String, trim: true, maxlength: 200 }
  }],

  /** Supporting papers (resignation, clearance form, etc.) — seen by approvers and Finance with the settlement */
  documents: [{
    name: { type: String, required: true, trim: true },
    filePath: { type: String, required: true },
    mimeType: { type: String, trim: true },
    size: { type: Number },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    uploadedAt: { type: Date, default: Date.now }
  }],

  /** Monthly (standard) amounts the actual earnings were prorated from — the "Standard" column of Final Dues */
  standardEarnings: {
    basicSalary: { type: Number, default: 0 },
    houseRent: { type: Number, default: 0 },
    medicalAllowance: { type: Number, default: 0 },
    conveyanceAllowance: { type: Number, default: 0 },
    foodAllowance: { type: Number, default: 0 },
    mobileAllowance: { type: Number, default: 0 },
    vehicleAllowance: { type: Number, default: 0 },
    fuelAllowance: { type: Number, default: 0 },
    specialAllowance: { type: Number, default: 0 },
    otherAllowances: { type: Number, default: 0 }
  },

  // Deductions
  deductions: {
    incomeTax: { type: Number, default: 0 },
    providentFund: { type: Number, default: 0 },
    eobi: { type: Number, default: 0 },
    loanDeductions: { type: Number, default: 0 },
    noticePeriodDeduction: { type: Number, default: 0 },
    security: { type: Number, default: 0 },
    healthInsurance: { type: Number, default: 0 },
    advanceDeductions: { type: Number, default: 0 },
    pension: { type: Number, default: 0 },
    otherDeductions: { type: Number, default: 0 },
    totalDeductions: { type: Number, default: 0 }
  },

  // Leave Calculations
  leaveBalance: {
    annual: { type: Number, default: 0 },
    sick: { type: Number, default: 0 },
    casual: { type: Number, default: 0 },
    other: { type: Number, default: 0 },
    total: { type: Number, default: 0 }
  },
  leaveEncashmentAmount: {
    type: Number,
    default: 0
  },

  // Loan Settlement
  loans: [{
    loanId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Loan'
    },
    loanType: String,
    originalAmount: Number,
    outstandingBalance: Number,
    settledAmount: Number,
    settlementType: {
      type: String,
      enum: ['full_settlement', 'partial_settlement', 'waived', 'pending'],
      default: 'pending'
    }
  }],
  totalLoanSettlement: {
    type: Number,
    default: 0
  },

  // Final Calculations
  grossSettlementAmount: {
    type: Number,
    required: true
  },
  netSettlementAmount: {
    type: Number,
    required: true
  },
  paymentMethod: {
    type: String,
    enum: ['bank_transfer', 'cash', 'cheque', 'online'],
    default: 'bank_transfer'
  },
  bankDetails: {
    bankName: String,
    accountNumber: String,
    accountTitle: String
  },

  // Approval workflow: HR forwards → GM HR → Audit (pre-audit staff → Audit Director) → CEO → status "approved".
  // AVP was removed on 2026-11-24; 'Pending AVP' stays only so older records still load.
  workflowStatus: {
    type: String,
    enum: ['Draft', 'Pending HOD HR', 'Pending AVP', 'Pending Audit', 'Forwarded to Audit Director', 'Forwarded to CEO', 'Approved by CEO', 'Approved by Audit Director', 'Pending Finance', 'Paid', 'Returned', 'Rejected by CEO'],
    default: 'Draft',
    index: true
  },
  forwardedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  forwardedAt: { type: Date },
  assignedHod: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  hodApprovedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  hodApprovedAt: { type: Date },
  hodComments: { type: String, trim: true },
  assignedAvp: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  avpApprovedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  avpApprovedAt: { type: Date },
  avpComments: { type: String, trim: true },
  // Audit (Pre-Audit screen): initial approval by pre-audit staff → forward → Audit Director final approval
  preAuditInitialApprovedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  preAuditInitialApprovedAt: { type: Date },
  preAuditInitialComments: { type: String, trim: true },
  auditForwardedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  auditForwardedAt: { type: Date },
  auditApprovedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  auditApprovedAt: { type: Date },
  auditComments: { type: String, trim: true },
  returnedFromStatus: { type: String, trim: true },
  auditObservations: [{
    observation: { type: String, trim: true },
    severity: { type: String, default: 'medium' },
    addedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    addedAt: { type: Date, default: Date.now }
  }],
  workflowHistory: [{
    fromStatus: String,
    toStatus: String,
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    changedAt: { type: Date, default: Date.now },
    comments: String,
    module: String
  }],
  ceoApprovedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  ceoApprovedAt: { type: Date },
  ceoComments: { type: String, trim: true },
  returnedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  returnedAt: { type: Date },
  returnComments: { type: String, trim: true },

  // Finance hand-off: after CEO approval a payable (AP bill) is created for the employee under companyId and
  // paid from Finance → Payables (Bills, POs & Cash Approvals)
  financeApBillId: { type: mongoose.Schema.Types.ObjectId, ref: 'AccountsPayable' },
  financeApBillNumber: { type: String, trim: true },
  financePostedAt: { type: Date },
  financePostedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  financePostError: { type: String, trim: true },
  paidAt: { type: Date },
  // Loan recovery: the settlement's loan deduction is applied to the employee's loans once Finance pays it
  loansSettledAt: { type: Date },
  loanRecoveryNote: { type: String, trim: true },

  // Status and Workflow
  status: {
    type: String,
    enum: ['pending', 'approved', 'processed', 'paid', 'cancelled'],
    default: 'pending'
  },
  approvalLevel: {
    type: String,
    enum: ['hr_manager', 'finance_manager', 'general_manager', 'ceo'],
    default: 'hr_manager'
  },
  currentApprover: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  approvedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  processedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },

  // Comments and Notes
  comments: [{
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    comment: String,
    timestamp: { type: Date, default: Date.now }
  }],
  notes: String,

  // Audit
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }
}, {
  timestamps: true
});

// Add pagination plugin
finalSettlementSchema.plugin(mongoosePaginate);

// Virtual for calculating notice period shortfall
finalSettlementSchema.virtual('noticePeriodShortfallDays').get(function() {
  return Math.max(0, this.noticePeriod - this.noticePeriodServed);
});

// Virtual for calculating notice period deduction amount
finalSettlementSchema.virtual('noticePeriodDeductionAmount').get(function() {
  if (this.noticePeriodShortfallDays <= 0) return 0;
  const rateDate = resolveSettlementRateDate({
    lastWorkingDate: this.lastWorkingDate,
    settlementDate: this.settlementDate
  });
  return getSettlementShortfallDeduction(
    this.grossSalary,
    this.noticePeriod,
    this.noticePeriodServed,
    rateDate
  );
});

// Virtual for calculating total outstanding loans
finalSettlementSchema.virtual('totalOutstandingLoans').get(function() {
  return this.loans.reduce((total, loan) => total + (loan.outstandingBalance || 0), 0);
});

// Virtual for calculating settlement progress
finalSettlementSchema.virtual('settlementProgress').get(function() {
  const statusOrder = ['pending', 'approved', 'processed', 'paid'];
  const currentIndex = statusOrder.indexOf(this.status);
  return ((currentIndex + 1) / statusOrder.length) * 100;
});

  // Pre-save middleware to calculate totals
finalSettlementSchema.pre('save', function(next) {
  const rateDate = resolveSettlementRateDate({
    lastWorkingDate: this.lastWorkingDate,
    settlementDate: this.settlementDate
  });
  const servedDays = Math.max(0, Number(this.noticePeriodServed) || 0);
  // Days served are days paid in the last working month — reject impossible values (e.g. 50,000)
  const monthDays = getCalendarDaysInMonth(rateDate);
  if (servedDays > monthDays) {
    return next(new Error(`Days served (${servedDays}) cannot be more than the ${monthDays} days in the last working month`));
  }
  const shortfallDays = Math.max(0, (Number(this.noticePeriod) || 0) - servedDays);

  // Actual salary = GROSS daily rate × days served (matches Salary & Calculations)
  this.actualSalary = getSettlementActualSalary(this.grossSalary, servedDays, rateDate);
  this.noticePeriodShortfall = shortfallDays;

  // Notice period deduction is user-controlled (default 0). Do not auto-fill shortfall.
  if (!this.deductions) this.deductions = {};
  if (this.deductions.noticePeriodDeduction == null || this.deductions.noticePeriodDeduction === '') {
    this.deductions.noticePeriodDeduction = 0;
  }

  // Calculate total earnings (include all allowance components from the form)
  const e = this.earnings || {};
  this.earnings.totalEarnings =
    (e.basicSalary || 0) +
    (e.houseRent || 0) +
    (e.medicalAllowance || 0) +
    (e.conveyanceAllowance || 0) +
    (e.foodAllowance || 0) +
    (e.mobileAllowance || 0) +
    (e.vehicleAllowance || 0) +
    (e.fuelAllowance || 0) +
    (e.specialAllowance || 0) +
    (e.otherAllowances || 0) +
    (e.otherEarnings || 0) +
    (e.overtime || 0) +
    (e.bonus || 0) +
    (e.gratuity || 0) +
    (e.leaveEncashment || 0) +
    (e.noticePay || 0) +
    (e.providentFund || 0) +
    (e.eobi || 0) +
    (this.monthSalaries || []).reduce((sum, row) => sum + (Number(row.amount) || 0), 0);

  // Calculate total deductions
  const d = this.deductions || {};
  this.deductions.totalDeductions =
    (d.incomeTax || 0) +
    (d.providentFund || 0) +
    (d.eobi || 0) +
    (d.loanDeductions || 0) +
    (d.noticePeriodDeduction || 0) +
    (d.security || 0) +
    (d.healthInsurance || 0) +
    (d.advanceDeductions || 0) +
    (d.pension || 0) +
    (d.otherDeductions || 0);

  // Lines may keep 2 decimals (prorated salary); totals are whole rupees, rounded once (Sidat Final Dues)
  this.earnings.totalEarnings = Math.round(this.earnings.totalEarnings);
  this.deductions.totalDeductions = Math.round(this.deductions.totalDeductions);
  const computedGross = this.earnings.totalEarnings;
  const computedNet = computedGross - this.deductions.totalDeductions;
  if (!(Number(this.grossSettlementAmount) > 0)) {
    this.grossSettlementAmount = computedGross;
  } else {
    this.grossSettlementAmount = computedGross;
  }
  this.netSettlementAmount = computedNet;

  // Calculate total loan settlement
  this.totalLoanSettlement = (this.loans || []).reduce((total, loan) => {
    return total + (loan.settledAmount || 0);
  }, 0);

  next();
});

// Method to calculate leave encashment
finalSettlementSchema.methods.calculateLeaveEncashment = function() {
  const rateDate = resolveSettlementRateDate({
    lastWorkingDate: this.lastWorkingDate,
    settlementDate: this.settlementDate
  });
  const dailyRate = getSettlementDailyRate(this.grossSalary, rateDate);
  const encashableLeaves = Math.min(this.leaveBalance.total, 30); // Max 30 days encashment (policy cap)
  return dailyRate * encashableLeaves;
};

// Method to calculate gratuity
finalSettlementSchema.methods.calculateGratuity = function() {
  // One month's gross salary for each completed year (calendar month of settlement)
  const yearsOfService = this.getYearsOfService();
  const rateDate = resolveSettlementRateDate({
    lastWorkingDate: this.lastWorkingDate,
    settlementDate: this.settlementDate
  });
  const daysInMonth = getCalendarDaysInMonth(rateDate);
  const dailyRate = getSettlementDailyRate(this.grossSalary, rateDate);
  return dailyRate * daysInMonth * yearsOfService;
};

// Method to get years of service
finalSettlementSchema.methods.getYearsOfService = function() {
  // This would need to be calculated based on employee joining date
  // For now, returning a placeholder
  return 1;
};

// Method to process loan settlements
finalSettlementSchema.methods.processLoanSettlements = function() {
  this.loans.forEach(loan => {
    if (loan.outstandingBalance > 0) {
      if (this.netSettlementAmount >= loan.outstandingBalance) {
        // Full settlement
        loan.settledAmount = loan.outstandingBalance;
        loan.settlementType = 'full_settlement';
        this.deductions.loanDeductions += loan.outstandingBalance;
      } else {
        // Partial settlement
        loan.settledAmount = this.netSettlementAmount;
        loan.settlementType = 'partial_settlement';
        this.deductions.loanDeductions += this.netSettlementAmount;
      }
    }
  });
};

// Static method to get settlement statistics
finalSettlementSchema.statics.getSettlementStats = async function() {
  const stats = await this.aggregate([
    {
      $group: {
        _id: null,
        totalSettlements: { $sum: 1 },
        totalAmount: { $sum: '$netSettlementAmount' },
        pendingSettlements: {
          $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] }
        },
        approvedSettlements: {
          $sum: { $cond: [{ $eq: ['$status', 'approved'] }, 1, 0] }
        },
        processedSettlements: {
          $sum: { $cond: [{ $eq: ['$status', 'processed'] }, 1, 0] }
        },
        paidSettlements: {
          $sum: { $cond: [{ $eq: ['$status', 'paid'] }, 1, 0] }
        },
        avgSettlementAmount: { $avg: '$netSettlementAmount' }
      }
    }
  ]);

  return stats[0] || {
    totalSettlements: 0,
    totalAmount: 0,
    pendingSettlements: 0,
    approvedSettlements: 0,
    processedSettlements: 0,
    paidSettlements: 0,
    avgSettlementAmount: 0
  };
};

// Disabled approvers (utils/disabledApprovers): skip their pending step without a signature
{
  const { attachAutoSkip, skipOnHrAvp } = require('../../utils/disabledApprovers');
  attachAutoSkip(finalSettlementSchema, {
    isWaiting: (doc) => doc.workflowStatus === 'Pending AVP',
    skip: (doc, disabled) => skipOnHrAvp(doc, disabled, 'FinalSettlement')
  });
}

module.exports = mongoose.model('FinalSettlement', finalSettlementSchema); 
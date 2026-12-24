const mongoose = require('mongoose');
const mongoosePaginate = require('mongoose-paginate-v2');

const loanSchema = new mongoose.Schema({
  employee: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Employee',
    required: [true, 'Employee is required']
  },
  loanType: {
    type: String,
    enum: ['Personal', 'Housing', 'Vehicle', 'Education', 'Medical', 'Emergency', 'Other'],
    required: [true, 'Loan type is required']
  },
  loanAmount: {
    type: Number,
    required: [true, 'Loan amount is required'],
    min: [1000, 'Loan amount must be at least 1000'],
    max: [10000000, 'Loan amount cannot exceed 10,000,000']
  },
  /**
   * Optional help from the company, paid with the loan. Never recovered: it is not part of the EMI, the schedule,
   * totalPayable or the outstanding balance. Finance books it as an expense (utils/loanFinance.js).
   */
  donationAmount: {
    type: Number,
    default: 0,
    min: [0, 'Donation cannot be negative'],
    max: [10000000, 'Donation cannot exceed 10,000,000']
  },
  interestRate: {
    type: Number,
    required: [true, 'Interest rate is required'],
    min: [0, 'Interest rate cannot be negative'],
    max: [100, 'Interest rate cannot exceed 100%']
  },
  loanTerm: {
    type: Number,
    required: [true, 'Loan term is required'],
    min: [1, 'Loan term must be at least 1 month'],
    max: [120, 'Loan term cannot exceed 120 months']
  },
  monthlyInstallment: {
    type: Number,
    required: [true, 'Monthly installment is required'],
    min: [0, 'Monthly installment cannot be negative']
  },
  totalPayable: {
    type: Number,
    required: [true, 'Total payable amount is required'],
    min: [0, 'Total payable cannot be negative']
  },
  purpose: {
    type: String,
    required: [true, 'Loan purpose is required'],
    trim: true,
    maxlength: [500, 'Purpose cannot exceed 500 characters']
  },
  status: {
    type: String,
    // Pending Finance: finally approved, payable bill raised; payroll deducts nothing until Finance pays (→ Disbursed)
    enum: ['Pending', 'Approved', 'Pending Finance', 'Rejected', 'Disbursed', 'Active', 'Completed', 'Defaulted'],
    default: 'Pending'
  },
  /** Company that pays the loan (Finance bill); defaults to the employee's company */
  companyId: { type: mongoose.Schema.Types.ObjectId, ref: 'PlacementCompany', default: null },
  companyName: { type: String, trim: true, default: '' },
  /** Store cost center (utils/costCenterPolicy) — copied to the Finance bill */
  costCenter: { type: mongoose.Schema.Types.ObjectId, ref: 'CostCenter', default: null },
  // Finance payment (server/utils/loanFinance.js): bill to the employee raised on final approval
  financeApBillId: { type: mongoose.Schema.Types.ObjectId, ref: 'AccountsPayable' },
  financeApBillNumber: { type: String, trim: true },
  financePostedAt: { type: Date },
  financePostedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  financePostError: { type: String, trim: true },
  financePaidAt: { type: Date },
  applicationDate: {
    type: Date,
    default: Date.now
  },
  approvalDate: {
    type: Date
  },
  disbursementDate: {
    type: Date
  },

  /** Imported already-running loan (history + remaining schedule) */
  isOngoingLoan: {
    type: Boolean,
    default: false,
    index: true
  },
  /** When EMI cycle originally started (used for schedule due dates) */
  loanStartDate: {
    type: Date
  },
  /**
   * First payroll month the installment is deducted. Payroll deducts nothing for earlier months,
   * and installment 1 of the schedule falls in this month. Editable until the first deduction.
   */
  deductionStartMonth: { type: Number, min: 1, max: 12 },
  deductionStartYear: { type: Number, min: 2000, max: 2100 },
  /** How many EMIs were already paid before import into ERP */
  installmentsAlreadyPaid: {
    type: Number,
    default: 0,
    min: [0, 'Installments already paid cannot be negative']
  },
  /** Derived from paid installments at import (kept for reporting/display) */
  amountAlreadyPaid: {
    type: Number,
    default: 0,
    min: [0, 'Amount already paid cannot be negative']
  },
  approvedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  disbursedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  rejectionReason: {
    type: String,
    trim: true,
    maxlength: [500, 'Rejection reason cannot exceed 500 characters']
  },
  // Approval chain: HR forwards → GM HR → CEO. CEO approval is final: a payable bill goes to Finance (status →
  // Pending Finance) and the loan is Disbursed when Finance pays it.
  // AVP removed 2026-11-30 — an older loan still at 'Pending AVP' is approved by that AVP and then goes to the CEO.
  // Loans created before the chain have no workflowStatus.
  workflowStatus: {
    type: String,
    enum: ['Draft', 'Pending HOD HR', 'Pending AVP', 'Forwarded to CEO', 'Approved by CEO', 'Returned', 'Rejected by CEO', 'Direct Approved']
  },
  // Loan – Direct Approval: created by a user holding the HR "loan_direct_approval" permission. It waits in
  // Draft, that user sends it to GM HR, and GM HR's approval is final — no CEO (→ Pending Finance, then Disbursed when Finance pays).
  // directApprovedBy = the GM HR who approved (before 2026-12-24: the permission holder, without GM HR).
  directApproval: { type: Boolean, default: false },
  directApprovedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  directApprovedAt: { type: Date },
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
  ceoApprovedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  ceoApprovedAt: { type: Date },
  ceoComments: { type: String, trim: true },
  returnedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  returnedAt: { type: Date },
  returnComments: { type: String, trim: true },
  // Loan disbursement details
  disbursementMethod: {
    type: String,
    enum: ['Bank Transfer', 'Cash', 'Check', 'Direct Deposit'],
    default: 'Bank Transfer'
  },
  bankAccount: {
    type: String,
    trim: true
  },
  // Collateral information
  collateral: {
    type: String,
    trim: true,
    maxlength: [200, 'Collateral description cannot exceed 200 characters']
  },
  collateralValue: {
    type: Number,
    min: [0, 'Collateral value cannot be negative']
  },
  // Guarantor information
  guarantor: {
    name: {
      type: String,
      trim: true,
      maxlength: [100, 'Guarantor name cannot exceed 100 characters']
    },
    relationship: {
      type: String,
      trim: true,
      maxlength: [50, 'Relationship cannot exceed 50 characters']
    },
    phone: {
      type: String,
      trim: true
    },
    idCard: {
      type: String,
      trim: true
    }
  },
  // Loan schedule and payments
  loanSchedule: [{
    installmentNumber: {
      type: Number,
      required: true
    },
    dueDate: {
      type: Date,
      required: true
    },
    amount: {
      type: Number,
      required: true,
      min: [0, 'Installment amount cannot be negative']
    },
    principal: {
      type: Number,
      required: true,
      min: [0, 'Principal cannot be negative']
    },
    interest: {
      type: Number,
      required: true,
      min: [0, 'Interest cannot be negative']
    },
    balance: {
      type: Number,
      required: true,
      min: [0, 'Balance cannot be negative']
    },
    status: {
      type: String,
      enum: ['Pending', 'Paid', 'Overdue', 'Partial', 'Paused'],
      default: 'Pending'
    },
    isPauseExtension: {
      type: Boolean,
      default: false
    },
    pauseMonth: { type: Number, min: 1, max: 12 },
    pauseYear: { type: Number },
    pauseCalendarMonth: { type: Number, min: 1, max: 12 },
    pauseCalendarYear: { type: Number },
    paymentDate: {
      type: Date
    },
    paymentMethod: {
      type: String,
      // null = not paid yet: imported loans stored null on their pending rows, and a null the enum refused made every
      // later save of the loan fail (payroll loan recovery was silently lost)
      enum: ['Salary Deduction', 'Direct Payment', 'Bank Transfer', 'Cash', 'Cheque', null]
    },
    /** Amount received against this row (Partial rows). Was missing from schema, so partials were lost on save. */
    paidAmount: { type: Number, default: 0, min: 0 },
    paymentReference: { type: String, trim: true },
    /** Row added for a lump-sum (advance) payment outside the normal EMI */
    isLumpSum: { type: Boolean, default: false }
  }],
  /**
   * Payment ledger for payments recorded by HR outside payroll (lump sum / full settlement).
   * Each entry keeps the before/after picture so the reschedule is auditable.
   */
  payments: [{
    paymentType: {
      type: String,
      enum: ['Lump Sum', 'Full Settlement'],
      required: true
    },
    amount: { type: Number, required: true, min: 0 },
    paymentDate: { type: Date, required: true },
    paymentMethod: {
      type: String,
      enum: ['Cash', 'Bank Transfer', 'Cheque', 'Direct Payment'],
      default: 'Cash'
    },
    reference: { type: String, trim: true, maxlength: 100 },
    /** reduce_tenure = keep installment, fewer months; reduce_installment = keep months, smaller installment */
    rescheduleMode: { type: String, enum: ['reduce_tenure', 'reduce_installment'] },
    principalBefore: { type: Number },
    principalAfter: { type: Number },
    installmentBefore: { type: Number },
    installmentAfter: { type: Number },
    remainingInstallmentsBefore: { type: Number },
    remainingInstallmentsAfter: { type: Number },
    remarks: { type: String, trim: true, maxlength: 500 },
    /** Finance receipt voucher + HR request this payment came from */
    lumpSumRequest: { type: mongoose.Schema.Types.ObjectId, ref: 'LoanLumpSumRequest' },
    requestNumber: { type: String, trim: true },
    journalEntry: { type: mongoose.Schema.Types.ObjectId, ref: 'JournalEntry' },
    voucherNumber: { type: String, trim: true },
    recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    recordedAt: { type: Date, default: Date.now }
  }],
  // Payment tracking
  totalPaid: {
    type: Number,
    default: 0,
    min: [0, 'Total paid cannot be negative']
  },
  totalPrincipalPaid: {
    type: Number,
    default: 0,
    min: [0, 'Total principal paid cannot be negative']
  },
  totalInterestPaid: {
    type: Number,
    default: 0,
    min: [0, 'Total interest paid cannot be negative']
  },
  outstandingBalance: {
    type: Number,
    default: 0,
    min: [0, 'Outstanding balance cannot be negative']
  },
  overdueAmount: {
    type: Number,
    default: 0,
    min: [0, 'Overdue amount cannot be negative']
  },
  // Salary deduction settings
  salaryDeduction: {
    enabled: {
      type: Boolean,
      default: true
    },
    percentage: {
      type: Number,
      min: [0, 'Deduction percentage cannot be negative'],
      max: [100, 'Deduction percentage cannot exceed 100%']
    },
    fixedAmount: {
      type: Number,
      min: [0, 'Fixed deduction amount cannot be negative']
    },
    deductionType: {
      type: String,
      enum: ['Percentage', 'Fixed Amount'],
      default: 'Fixed Amount'
    }
  },
  // Documents
  documents: [{
    name: {
      type: String,
      required: true,
      trim: true
    },
    filePath: {
      type: String,
      required: true
    },
    mimeType: { type: String, trim: true },
    size: { type: Number },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    uploadedAt: {
      type: Date,
      default: Date.now
    }
  }],
  // Notes and comments
  notes: [{
    content: {
      type: String,
      required: true,
      trim: true
    },
    addedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true
    },
    addedAt: {
      type: Date,
      default: Date.now
    }
  }],
  /**
   * Paused months: deduction is skipped for payroll in these month/year combinations.
   * The installment is NOT forgiven: the unpaid installments move forward by the paused months.
   */
  pausedMonths: [{
    month: { type: Number, required: true, min: 1, max: 12 },
    year: { type: Number, required: true },
    reason: { type: String, trim: true, maxlength: 300 },
    pausedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    pausedAt: { type: Date, default: Date.now },
    /** This month moved the unpaid installments one month forward (utils/loanPauseSchedule) */
    scheduleShifted: { type: Boolean, default: false }
  }],
  /** Payrolls whose loan deduction has been applied to this loan (prevents applying the same payroll twice). */
  appliedPayrolls: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Payroll' }],
  /** When true, pre-save will not overwrite monthlyInstallment from loanAmount/term. */
  emiManuallyAdjusted: {
    type: Boolean,
    default: false
  },
  // Audit fields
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

// Indexes for better performance
loanSchema.index({ employee: 1, status: 1 });
loanSchema.index({ applicationDate: -1 });
loanSchema.index({ status: 1 });
loanSchema.index({ loanType: 1 });

// Virtual for loan progress percentage
loanSchema.virtual('progressPercentage').get(function () {
  if (this.totalPayable === 0) return 0;
  return Math.round((this.totalPaid / this.totalPayable) * 100);
});

// Virtual for remaining installments
loanSchema.virtual('remainingInstallments').get(function () {
  return this.loanSchedule.filter(installment =>
    ['Pending', 'Overdue', 'Partial', 'Paused'].includes(installment.status)
  ).length;
});

// Virtual for next due date
loanSchema.virtual('nextDueDate').get(function () {
  const nextInstallment = this.loanSchedule.find(installment =>
    ['Pending', 'Overdue', 'Partial'].includes(installment.status)
  );
  return nextInstallment ? nextInstallment.dueDate : null;
});

// Pre-save middleware to calculate loan details
loanSchema.pre('save', function (next) {
  // Don't wipe an intentional EMI override (create/edit with emiManuallyAdjusted: true)
  if (
    !this.isNew &&
    (this.isModified('loanAmount') || this.isModified('interestRate')) &&
    !this.isModified('emiManuallyAdjusted')
  ) {
    this.emiManuallyAdjusted = false;
  }

  const shouldAutoCalcEmi =
    !this.emiManuallyAdjusted &&
    (this.isNew ||
      this.isModified('loanAmount') ||
      this.isModified('interestRate') ||
      this.isModified('loanTerm'));

  if (shouldAutoCalcEmi) {
    // Calculate monthly installment using EMI formula
    const principal = this.loanAmount;
    const rate = this.interestRate / 100 / 12; // Monthly interest rate
    const time = this.loanTerm;

    if (rate === 0) {
      this.monthlyInstallment = principal / time;
    } else {
      this.monthlyInstallment = principal * (rate * Math.pow(1 + rate, time)) / (Math.pow(1 + rate, time) - 1);
    }

    // Ensure values are valid numbers
    this.monthlyInstallment = Math.max(0, this.monthlyInstallment || 0);
    this.totalPayable = this.monthlyInstallment * this.loanTerm;
    this.outstandingBalance = this.totalPayable - (this.totalPaid || 0);
  }

  next();
});

// Method to generate loan schedule (last installment balances remaining principal)
loanSchema.methods.generateLoanSchedule = function () {
  const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const schedule = [];
  let remainingBalance = Number(this.loanAmount) || 0;
  const monthlyRate = (Number(this.interestRate) || 0) / 100 / 12;
  const term = parseInt(this.loanTerm, 10) || 0;

  // Ensure monthlyInstallment is calculated and valid
  if (!this.monthlyInstallment || isNaN(this.monthlyInstallment) || this.monthlyInstallment <= 0) {
    const principal = this.loanAmount;
    const rate = monthlyRate;
    const time = term;

    if (rate === 0) {
      this.monthlyInstallment = principal / time;
    } else {
      this.monthlyInstallment = principal * (rate * Math.pow(1 + rate, time)) / (Math.pow(1 + rate, time) - 1);
    }
  }

  this.monthlyInstallment = round2(this.monthlyInstallment);

  for (let i = 1; i <= term; i++) {
    const interest = round2(remainingBalance * monthlyRate);
    const isLast = i === term;
    let principalPart = round2(this.monthlyInstallment - interest);
    let amount = this.monthlyInstallment;

    if (isLast || principalPart >= remainingBalance) {
      principalPart = round2(remainingBalance);
      amount = round2(principalPart + interest);
      remainingBalance = 0;
    } else {
      principalPart = Math.max(0, principalPart);
      remainingBalance = round2(Math.max(0, remainingBalance - principalPart));
    }

    let dueDate;
    if (this.deductionStartMonth && this.deductionStartYear) {
      // First EMI in the chosen deduction start month, then one per month
      dueDate = new Date(this.deductionStartYear, this.deductionStartMonth - 1 + (i - 1), 1);
    } else {
      const baseDate = new Date(
        this.loanStartDate || this.disbursementDate || this.applicationDate || Date.now()
      );
      dueDate = new Date(baseDate);
      // Ongoing loans: first EMI on start month; new loans: first EMI one month after application
      dueDate.setMonth(dueDate.getMonth() + (this.isOngoingLoan || this.loanStartDate ? (i - 1) : i));
    }

    schedule.push({
      installmentNumber: i,
      dueDate: dueDate,
      amount: round2(amount),
      principal: round2(Math.max(0, principalPart)),
      interest: round2(Math.max(0, interest)),
      balance: round2(Math.max(0, remainingBalance)),
      status: 'Pending'
    });

    if (remainingBalance <= 0 && !isLast) break;
  }

  this.loanSchedule = schedule;
  const scheduleTotal = schedule.reduce((s, row) => s + (Number(row.amount) || 0), 0);
  this.totalPayable = round2(scheduleTotal);
  this.outstandingBalance = round2(this.totalPayable - (this.totalPaid || 0));
  return schedule;
};

/**
 * Mark the first N schedule installments as Paid (ongoing loan import).
 * Amount already paid is derived from those EMI amounts (incl. balancing last EMI if included).
 */
loanSchema.methods.applyPriorInstallments = function (installmentsPaid) {
  const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const schedule = this.loanSchedule || [];
  const maxCount = schedule.length;
  const count = Math.min(Math.max(0, parseInt(installmentsPaid, 10) || 0), maxCount);

  this.totalPaid = 0;
  this.totalPrincipalPaid = 0;
  this.totalInterestPaid = 0;

  for (let i = 0; i < schedule.length; i++) {
    const inst = schedule[i];
    if (i < count) {
      const amt = round2(inst.amount);
      inst.status = 'Paid';
      inst.paymentDate = inst.dueDate;
      inst.paymentMethod = 'Direct Payment';
      this.totalPaid = round2(this.totalPaid + amt);
      this.totalPrincipalPaid = round2(this.totalPrincipalPaid + (Number(inst.principal) || 0));
      this.totalInterestPaid = round2(this.totalInterestPaid + (Number(inst.interest) || 0));
    } else if (inst.status === 'Paid' || inst.status === 'Partial') {
      // leave future rows pending for a fresh import
      inst.status = 'Pending';
      inst.paymentDate = undefined;
      inst.paymentMethod = undefined;
    }
  }

  this.installmentsAlreadyPaid = count;
  this.amountAlreadyPaid = this.totalPaid;
  this.outstandingBalance = round2(Math.max(0, (this.totalPayable || 0) - this.totalPaid));

  if (this.outstandingBalance <= 0.01) {
    this.status = 'Completed';
    this.outstandingBalance = 0;
  } else {
    this.status = 'Active';
  }

  return {
    totalPaid: this.totalPaid,
    outstandingBalance: this.outstandingBalance,
    paidInstallments: count
  };
};

/**
 * Recalculate pending schedule when EMI is permanently adjusted.
 * Paid/partial installments are kept; remaining months auto increase or decrease.
 */
loanSchema.methods.recalculateScheduleFromNewEmi = function (newEmi) {
  const {
    calculateRemainingMonths,
    getRemainingPrincipal,
    getNextDueDate,
    buildPendingSchedule,
    sumUnpaidScheduleAmount
  } = require('../../utils/loanEmiRecalculation');

  const previousEmi = this.monthlyInstallment;
  const previousTerm = this.loanSchedule?.length || this.loanTerm || 0;
  const emi = Math.round(Number(newEmi));

  if (!emi || emi <= 0) {
    throw new Error('EMI must be greater than zero');
  }

  const remainingPrincipal = getRemainingPrincipal(this);

  if (remainingPrincipal <= 0) {
    this.monthlyInstallment = emi;
    this.emiManuallyAdjusted = true;
    return {
      previousEmi,
      newEmi: emi,
      previousTerm,
      newTerm: this.loanSchedule?.length || 0,
      remainingMonths: 0,
      outstandingBalance: 0
    };
  }

  const remainingMonths = calculateRemainingMonths(
    remainingPrincipal,
    emi,
    this.interestRate
  );

  const keptSchedule = (this.loanSchedule || []).filter((i) =>
    ['Paid', 'Partial'].includes(i.status)
  );

  const startNumber =
    keptSchedule.length > 0
      ? Math.max(...keptSchedule.map((i) => i.installmentNumber)) + 1
      : 1;

  const newPending = buildPendingSchedule({
    principal: remainingPrincipal,
    emi,
    interestRate: this.interestRate,
    months: remainingMonths,
    startInstallmentNumber: startNumber,
    startDueDate: getNextDueDate(this, keptSchedule)
  });

  this.loanSchedule = [...keptSchedule, ...newPending];
  this.monthlyInstallment = emi;
  this.loanTerm = this.loanSchedule.length;
  this.emiManuallyAdjusted = true;
  this.outstandingBalance = sumUnpaidScheduleAmount(this.loanSchedule);
  this.totalPayable = (this.totalPaid || 0) + this.outstandingBalance;

  if ((this.pausedMonths || []).length > 0) {
    const { reconcileScheduleWithPauses } = require('../../utils/loanPauseSchedule');
    reconcileScheduleWithPauses(this);
  }

  return {
    previousEmi,
    newEmi: emi,
    previousTerm,
    newTerm: this.loanTerm,
    remainingMonths: newPending.length,
    outstandingBalance: this.outstandingBalance
  };
};

/**
 * Record a lump-sum (advance) payment and rebuild the unpaid schedule.
 * - reduce_tenure (default): installment stays the same, fewer installments
 *   (e.g. 250,000 left at 100,000/month → 100k, 100k, 50k).
 * - reduce_installment: same number of remaining installments, smaller installment.
 * Paid rows are kept; a Partial row is closed at what was actually received.
 * Pass dryRun: true to get the preview without changing the document.
 */
loanSchema.methods.applyLumpSumPayment = function ({
  amount,
  mode = 'reduce_tenure',
  paymentDate,
  paymentMethod = 'Cash',
  reference,
  remarks,
  userId
} = {}, { dryRun = false } = {}) {
  const { applyLumpSumToLoan } = require('../../utils/loanLumpSumPayment');
  return applyLumpSumToLoan(this, {
    amount, mode, paymentDate, paymentMethod, reference, remarks, userId
  }, { dryRun });
};

loanSchema.methods.reconcileScheduleWithPauses = function () {
  const { reconcileScheduleWithPauses } = require('../../utils/loanPauseSchedule');
  return reconcileScheduleWithPauses(this);
};

// Method to process payment
loanSchema.methods.processPayment = function (amount, paymentMethod = 'Salary Deduction') {
  if (amount <= 0) {
    throw new Error('Payment amount must be positive');
  }

  let remainingAmount = amount;

  // Process payments starting from the oldest pending installment.
  // Rows are updated in place — the old version rebuilt the array and stopped at the
  // last row it touched, which silently dropped every later installment.
  for (let installment of this.loanSchedule) {
    if (remainingAmount <= 0) break;

    if (['Pending', 'Overdue', 'Partial'].includes(installment.status)) {
      const amountToPay = Math.min(remainingAmount, installment.amount - (installment.paidAmount || 0));
      const newPaidAmount = (installment.paidAmount || 0) + amountToPay;

      if (newPaidAmount >= installment.amount) {
        installment.status = 'Paid';
        installment.paymentDate = new Date();
        installment.paymentMethod = paymentMethod;
        installment.paidAmount = installment.amount;
      } else {
        installment.status = 'Partial';
        installment.paidAmount = newPaidAmount;
      }

      remainingAmount -= amountToPay;
    }
  }

  this.markModified('loanSchedule');
  this.totalPaid += (amount - remainingAmount);
  this.outstandingBalance = this.totalPayable - this.totalPaid;

  // Update status if loan is completed
  if (this.outstandingBalance <= 0) {
    this.status = 'Completed';
  } else if (this.status === 'Disbursed') {
    this.status = 'Active';
  }

  return {
    processedAmount: amount - remainingAmount,
    remainingAmount: remainingAmount,
    newOutstandingBalance: this.outstandingBalance
  };
};

// Static method to get loan statistics
loanSchema.statics.getLoanStatistics = async function () {
  const stats = await this.aggregate([
    {
      $group: {
        _id: null,
        totalLoans: { $sum: 1 },
        totalAmount: { $sum: '$loanAmount' },
        totalOutstanding: { $sum: '$outstandingBalance' },
        totalPaid: { $sum: '$totalPaid' },
        avgLoanAmount: { $avg: '$loanAmount' }
      }
    }
  ]);

  const statusStats = await this.aggregate([
    {
      $group: {
        _id: '$status',
        count: { $sum: 1 },
        totalAmount: { $sum: '$loanAmount' }
      }
    }
  ]);

  return {
    overall: stats[0] || {},
    byStatus: statusStats
  };
};

loanSchema.plugin(mongoosePaginate);

// Disabled approvers (utils/disabledApprovers): skip their pending step without a signature
{
  const { attachAutoSkip, skipOnHrAvp } = require('../../utils/disabledApprovers');
  attachAutoSkip(loanSchema, {
    isWaiting: (doc) => doc.workflowStatus === 'Pending AVP',
    skip: (doc, disabled) => skipOnHrAvp(doc, disabled, 'Loan')
  });
}

module.exports = mongoose.model('Loan', loanSchema); 
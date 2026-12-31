const mongoose = require('mongoose');
const Account = require('../models/finance/Account');
const JournalEntry = require('../models/finance/JournalEntry');
const Payroll = require('../models/hr/Payroll');
const Employee = require('../models/hr/Employee');
const PayrollPeriodPaymentApplication = require('../models/finance/PayrollPeriodPaymentApplication');
const FinanceHelper = require('./financeHelper');
const { parsePeriod, MONTH_NAMES } = require('./financePayrollQueue');
const { PAYROLL_FINAL_APPROVED_STATUSES, PAYROLL_FINANCE_APPROVED_STATUS } = require('./payrollAuthorityPayrollStatus');
const { resolveIftikharAccountsManager } = require('./payrollFinanceAuthorities');
const {
  aggregatePayrollBreakdown,
  validatePayrollAccrualTotals
} = require('./payrollBreakdown');
const { buildPayrollBpvPaymentJournalLines } = require('./payrollAccrual');
const {
  getRequiredFinanceAuthoritySlots,
  matchUserToFinanceSlots
} = require('./financeAuthoritySlots');
const { withVoucherNarration } = require('./documentNarration');
const { advanceSplitOf } = require('./advanceSalarySplit');
const { paymentBatchName, paymentBatchSuffix } = require('./payrollBatchLabel');
const { advanceBookedPayroll, advanceBalanceBooking } = require('./advanceFuelSync');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const normalizeCompanyName = (value) => String(value || '').trim() || 'Unassigned';

const resolvePlacementCompanyName = (placementCompany) => {
  if (!placementCompany) return '';
  if (typeof placementCompany === 'string') return placementCompany;
  if (typeof placementCompany === 'object' && placementCompany.name) return placementCompany.name;
  return '';
};

const resolvePayrollFinanceAuthorities = async ({ financeControllerUser }) => {
  const iftikhar = await resolveIftikharAccountsManager();
  const fc = financeControllerUser;
  if (!fc) {
    throw new Error('GM Finance approver is required.');
  }
  if (!mongoose.Types.ObjectId.isValid(String(fc))) {
    throw new Error('Invalid GM Finance user id');
  }
  return {
    accountsManagerUser: iftikhar._id,
    financeControllerUser: fc
  };
};

const accountsManagerApproval = (accountsManagerUserId) => ({
  authorityKey: 'accountsManagerUser',
  authorityLabel: 'Sr Manager Accounts',
  approver: accountsManagerUserId,
  decision: 'approved',
  approvedAt: new Date(),
  comments: 'Sr Manager Accounts — auto-approved on submission'
});

const postDraftJournal = async (je, userId) => {
  if (!je) throw new Error('Journal entry missing');
  if (je.status === 'draft') {
    await je.post(userId);
    const GeneralLedger = require('../models/finance/GeneralLedger');
    const glCount = await GeneralLedger.countDocuments({ journalEntry: je._id });
    if (glCount === 0) {
      await FinanceHelper.postToGeneralLedger(je._id);
    }
    return je;
  }
  if (je.status === 'posted') return je;
  throw new Error(`Journal entry cannot be finalized from status: ${je.status}`);
};

/** advance = true: only advance salary payrolls; false: only the month's regular payrolls (never mixed) */
// advanceBatchId: the payment pays exactly that batch, advance (ADV-…) or left employees (LEFT-…, advance false).
// null = the month's general payroll, or advances made before batches existed
const getPendingPayrollsForPeriod = async (month, year, { advance = false, advanceBatchId = null } = {}) => {
  const { month: m, year: y } = parsePeriod(month, year);
  return Payroll.find({
    month: m,
    year: y,
    status: { $in: PAYROLL_FINAL_APPROVED_STATUSES },
    isAdvancePayroll: advance ? true : { $ne: true },
    advanceBatch: advanceBatchId || null,
    // A salary on hold is never picked up by a new payment; it is paid only when released
    'salaryHold.isHeld': { $ne: true }
  }).populate({
    path: 'employee',
    select: 'placementCompany placementProject',
    populate: [{ path: 'placementCompany', select: 'name' }, { path: 'placementProject', select: 'name' }]
  });
};

/**
 * Advance payrolls whose advance (95%) is paid and whose held balance (fuel + 5%) is still owed: the month's
 * regular payment pays it. Not on hold, and not already in a GM Finance-signed payment.
 */
const getPendingAdvanceBalancesForPeriod = async (month, year) => {
  const { month: m, year: y } = parsePeriod(month, year);
  const rows = await Payroll.find({
    month: m,
    year: y,
    isAdvancePayroll: true,
    status: PAYROLL_FINANCE_APPROVED_STATUS,
    'advancePayment.advancePaidAt': { $ne: null },
    'advancePayment.balancePaidAt': null,
    'advancePayment.balancePaymentApplication': null,
    'salaryHold.isHeld': { $ne: true }
  }).populate({
    path: 'employee',
    select: 'placementCompany placementProject',
    populate: [{ path: 'placementCompany', select: 'name' }, { path: 'placementProject', select: 'name' }]
  });
  return rows.filter((row) => advanceSplitOf(row).heldAmount > 0);
};

/**
 * The advance balances an existing payment keeps when it is rebuilt (salary hold): exactly these payrolls, even when
 * GM Finance already signed the payment (then they carry this payment as advancePayment.balancePaymentApplication).
 */
const getAdvanceBalancesByIds = async (month, year, ids = []) => {
  if (!ids.length) return [];
  const { month: m, year: y } = parsePeriod(month, year);
  const rows = await Payroll.find({
    _id: { $in: ids },
    month: m,
    year: y,
    isAdvancePayroll: true,
    'advancePayment.advancePaidAt': { $ne: null },
    'advancePayment.balancePaidAt': null,
    'salaryHold.isHeld': { $ne: true }
  }).populate({
    path: 'employee',
    select: 'placementCompany placementProject',
    populate: [{ path: 'placementCompany', select: 'name' }, { path: 'placementProject', select: 'name' }]
  });
  return rows.filter((row) => advanceSplitOf(row).heldAmount > 0);
};

/** Project-wise payment: keep only this project's employees (null = all of the company) */
const filterPayrollsByProject = (payrolls, projectId) => {
  if (!projectId) return payrolls;
  return payrolls.filter((row) => String(row.employee?.placementProject?._id || row.employee?.placementProject || '') === String(projectId));
};

/** Payroll ids already in another open (draft / pending approval) payment of the period */
const payrollIdsInOtherOpenPayments = async (month, year, excludeId = null) => {
  const q = { month, year, workflowStatus: { $in: ['draft', 'pending_authority'] } };
  if (excludeId) q._id = { $ne: excludeId };
  const apps = await PayrollPeriodPaymentApplication.find(q).select('payrollIds advanceBalancePayrollIds projectName companyName isAdvance advanceBatchNumber').lean();
  const map = new Map();
  apps.forEach((a) => [...(a.payrollIds || []), ...(a.advanceBalancePayrollIds || [])].forEach((id) => map.set(String(id), a)));
  return map;
};

const scopeLabel = (companyName, projectName) => (projectName ? `${companyName} — ${projectName}` : companyName);

/** Voucher references are limited to 100 characters (JournalEntry.reference) */
const MAX_REFERENCE_LENGTH = 100;

/** Reference used when Finance types no cheque number. Too long: the company name is cut, the project name stays */
const automaticPaymentReference = ({ month, year, advance, batchNumber = '', companyName, projectName }) => {
  const slug = (text) => text.replace(/[\s—]+/g, '-').replace(/-+/g, '-').toUpperCase();
  const prefix = `${advance ? 'ADV-' : batchNumber ? `${batchNumber}-` : ''}PAYROLL-${month}-${year}-`;
  const full = `${prefix}${slug(scopeLabel(companyName, projectName))}`;
  if (full.length <= MAX_REFERENCE_LENGTH) return full;
  const project = projectName ? `-${slug(projectName)}`.slice(0, 50) : '';
  const company = slug(companyName).slice(0, MAX_REFERENCE_LENGTH - prefix.length - project.length).replace(/[-(]+$/, '');
  return `${prefix}${company}${project}`;
};

const filterPayrollsByCompany = (payrolls, companyName) => {
  const target = normalizeCompanyName(companyName);
  return payrolls.filter((row) => {
    // Note: Cash-salary employees are included so their Net Salary shows up as 'Cash Payment' in the BPV lines.
    const employeeCompany = resolvePlacementCompanyName(row.employee?.placementCompany) || 'Unassigned';
    return normalizeCompanyName(employeeCompany) === target;
  });
};

const ensurePayrollPaymentAccounts = async (companyId) => {
  const { ensurePayrollFinanceAccounts } = require('./payrollAccrual');
  await ensurePayrollFinanceAccounts(companyId);
};

const buildDetailedPayrollPaymentLines = async ({
  companyId,
  totals,
  bankAccount,
  periodLabel,
  companyName
}) => {
  validatePayrollAccrualTotals(totals);
  return buildPayrollBpvPaymentJournalLines({
    companyId,
    totals,
    bankAccount,
    periodLabel,
    companyName
  });
};

const populateApplication = (query) =>
  PayrollPeriodPaymentApplication.findOne(query)
    .populate('financeApprovalAuthorities.accountsOfficerUser', 'firstName lastName email employeeId digitalSignature')
    .populate('financeApprovalAuthorities.accountsManagerUser', 'firstName lastName email employeeId digitalSignature')
    .populate('financeApprovalAuthorities.financeControllerUser', 'firstName lastName email employeeId digitalSignature')
    .populate('financeAuthorityApprovals.approver', 'firstName lastName email employeeId digitalSignature')
    .populate('journalEntryId');

const finalizeApplication = async (app, userId) => {
  const payrollIds = Array.isArray(app.payrollIds) ? app.payrollIds.filter(Boolean) : [];
  const balanceIds = Array.isArray(app.advanceBalancePayrollIds) ? app.advanceBalancePayrollIds.filter(Boolean) : [];
  const payrolls = !payrollIds.length && balanceIds.length
    ? [] // only advance salary balances in this payment
    : payrollIds.length
    // GM Finance Approved too: a signed payment whose voucher was replaced after a salary hold is signed again
    ? await Payroll.find({ _id: { $in: payrollIds }, status: { $in: [...PAYROLL_FINAL_APPROVED_STATUSES, PAYROLL_FINANCE_APPROVED_STATUS] } })
    : filterPayrollsByProject(filterPayrollsByCompany(await getPendingPayrollsForPeriod(app.month, app.year, { advance: Boolean(app.isAdvance), advanceBatchId: app.advanceBatch || null }), app.companyName), app.projectId);

  if (!payrolls.length && !balanceIds.length) {
    throw new Error(`No pending payroll records remain for ${app.companyName}`);
  }

  const je = await JournalEntry.findById(app.journalEntryId);
  const payingJe = app.payingJournalEntryId ? await JournalEntry.findById(app.payingJournalEntryId) : null;
  if (app.payingJournalEntryId && !payingJe) {
    throw new Error('The paying company voucher of this intercompany payroll payment is missing');
  }
  await postDraftJournal(je, userId);
  if (payingJe) await postDraftJournal(payingJe, userId);

  // GM Finance's signature posts the voucher; the payrolls become "GM Finance Approved". They turn Paid (with the
  // loan recovery / salary advance steps) only when Finance clicks "Mark as Paid" — see markApplicationPaid.
  const ids = payrolls.map((p) => p._id);
  await Payroll.updateMany({ _id: { $in: ids } }, { $set: { status: PAYROLL_FINANCE_APPROVED_STATUS } });
  if (!(app.payrollIds || []).length && !balanceIds.length) app.payrollIds = ids;
  // The advance balances of this payment are taken: no other payment picks them up
  if (balanceIds.length) {
    await Payroll.updateMany(
      { _id: { $in: balanceIds } },
      { $set: { 'advancePayment.balancePaymentApplication': app._id } }
    );
  }

  app.workflowStatus = 'fully_approved';
  app.finalizedAt = new Date();
  app.rejectionObservation = '';
  await app.save();

  return { app, approved: ids.length, journalEntry: je };
};

/** Finance confirms the salaries of a GM Finance-approved payment were paid: payrolls → Paid (loans, advances) */
const markApplicationPaid = async (app, userId) => {
  if (app.workflowStatus !== 'fully_approved') {
    throw Object.assign(new Error('Only a payment approved by GM Finance can be marked as paid'), { statusCode: 400 });
  }
  if (app.paidAt) {
    throw Object.assign(new Error('This payment is already marked as paid'), { statusCode: 400 });
  }
  const payrolls = await Payroll.find({
    _id: { $in: app.payrollIds || [] },
    status: PAYROLL_FINANCE_APPROVED_STATUS,
    // An advance salary already marked paid (balance still owed) is not paid again by its advance payment
    'advancePayment.advancePaidAt': null
  });
  const balancePayrolls = (app.advanceBalancePayrollIds || []).length
    ? await Payroll.find({
      _id: { $in: app.advanceBalancePayrollIds },
      status: PAYROLL_FINANCE_APPROVED_STATUS,
      'advancePayment.balancePaidAt': null
    })
    : [];
  if (!payrolls.length && !balancePayrolls.length) {
    throw Object.assign(new Error('No GM Finance-approved payrolls left in this payment'), { statusCode: 400 });
  }
  const paymentMethodLabel = app.paymentMeta?.paymentMethod === 'cash' ? 'Cash' : 'Bank Transfer';
  let paid = 0;
  let advancePaid = 0;
  const errors = [];
  // Payrolls marked Paid whose loan installment could not be recorded: Finance / HR must correct the loan
  const loanWarnings = [];
  const collectLoanFailures = async (payroll) => {
    const failures = payroll.$locals?.loanFailures || [];
    if (!failures.length) return;
    const emp = await mongoose.model('Employee').findById(payroll.employee?._id || payroll.employee).select('employeeId firstName lastName').lean();
    failures.forEach((f) => loanWarnings.push({
      payrollId: String(payroll._id),
      employeeId: emp?.employeeId || '',
      employeeName: [emp?.firstName, emp?.lastName].filter(Boolean).join(' '),
      loanId: f.loanId ? String(f.loanId) : '',
      amount: f.amount,
      message: f.message
    }));
  };
  const now = new Date();
  for (const payroll of payrolls) {
    try {
      if (app.isAdvance && advanceSplitOf(payroll).heldAmount > 0) {
        // Advance (95%) paid; the payroll turns Paid (loan recovery etc.) when the regular payment pays the balance
        await Payroll.updateOne({ _id: payroll._id }, {
          $set: { 'advancePayment.advancePaidAt': now, 'advancePayment.advancePaymentApplication': app._id }
        });
        advancePaid += 1;
      } else {
        await payroll.markAsPaid(paymentMethodLabel);
        await collectLoanFailures(payroll);
      }
      paid += 1;
    } catch (err) {
      errors.push({ payrollId: String(payroll._id), message: err.message });
    }
  }
  for (const payroll of balancePayrolls) {
    try {
      payroll.set('advancePayment.balancePaymentApplication', app._id);
      payroll.set('advancePayment.balancePaidAt', now);
      await payroll.markAsPaid(paymentMethodLabel);
      await collectLoanFailures(payroll);
      paid += 1;
    } catch (err) {
      errors.push({ payrollId: String(payroll._id), message: err.message });
    }
  }
  if (paid) {
    app.paidAt = new Date();
    app.paidBy = userId;
    await app.save();
  }
  return { app, paid, advancePaid, balancePaid: balancePayrolls.length, failed: errors.length, errors, loanWarnings };
};

const rejectApplication = async (app, user, comments) => {
  app.workflowStatus = 'rejected';
  app.rejectionObservation = String(comments || '').trim();
  await app.save();

  await cancelDraftJournal(app.journalEntryId);
  await cancelDraftJournal(app.payingJournalEntryId);

  return app;
};

const recordAuthorityApproval = async (app, user, comments = '') => {
  if (app.workflowStatus !== 'pending_authority') {
    throw new Error('Approval only applies while payroll payment is pending signatures');
  }
  const slots = getRequiredFinanceAuthoritySlots(app);
  if (!slots.length) {
    throw new Error('Finance approval authorities are not configured on this payroll payment');
  }
  const matchedSlots = matchUserToFinanceSlots(slots, user);
  if (!matchedSlots.length) {
    throw new Error('Your user is not assigned as a finance authority for this voucher');
  }

  const approvals = Array.isArray(app.financeAuthorityApprovals) ? [...app.financeAuthorityApprovals] : [];
  const approvedKeys = new Set(
    approvals
      .filter((a) => String(a?.decision || 'approved').trim() !== 'rejected')
      .map((a) => String(a?.authorityKey || '').trim())
      .filter(Boolean)
  );
  const pendingMatchedSlots = matchedSlots.filter((slot) => !approvedKeys.has(slot.key));
  if (!pendingMatchedSlots.length) {
    throw new Error('You have already approved your assigned finance authority slot');
  }

  const now = new Date();
  pendingMatchedSlots.forEach((slot) => {
    approvals.push({
      authorityKey: slot.key,
      authorityLabel: slot.label,
      approver: user._id || user.id,
      decision: 'approved',
      approvedAt: now,
      comments
    });
  });
  app.financeAuthorityApprovals = approvals;
  await app.save();

  const requiredKeys = new Set(slots.map((s) => s.key));
  const approvedNow = new Set(
    app.financeAuthorityApprovals
      .filter((a) => String(a?.decision || 'approved').trim() !== 'rejected')
      .map((a) => String(a?.authorityKey || '').trim())
      .filter(Boolean)
  );
  const remaining = [...requiredKeys].filter((k) => !approvedNow.has(k)).length;

  if (remaining === 0) {
    await finalizeApplication(app, user._id || user.id);
  }

  return { remaining, finalized: remaining === 0 };
};

const recordAuthorityRejection = async (app, user, comments = '') => {
  if (app.workflowStatus !== 'pending_authority') {
    throw new Error('Rejection only applies while payroll payment is pending signatures');
  }
  const observation = String(comments || '').trim();
  if (!observation) {
    throw new Error('Rejection observation is required');
  }
  const slots = getRequiredFinanceAuthoritySlots(app);
  if (!slots.length) {
    throw new Error('Finance approval authorities are not configured on this payroll payment');
  }
  const matchedSlots = matchUserToFinanceSlots(slots, user);
  if (!matchedSlots.length) {
    throw new Error('Your user is not assigned as a finance authority for this voucher');
  }

  const approvals = Array.isArray(app.financeAuthorityApprovals) ? [...app.financeAuthorityApprovals] : [];
  const decidedKeys = new Set(approvals.map((a) => String(a?.authorityKey || '').trim()).filter(Boolean));
  const pendingMatchedSlots = matchedSlots.filter((slot) => !decidedKeys.has(slot.key));
  if (!pendingMatchedSlots.length) {
    throw new Error('You have already acted on your assigned finance authority slot');
  }

  const now = new Date();
  pendingMatchedSlots.forEach((slot) => {
    approvals.push({
      authorityKey: slot.key,
      authorityLabel: slot.label,
      approver: user._id || user.id,
      decision: 'rejected',
      approvedAt: now,
      comments: observation
    });
  });
  app.financeAuthorityApprovals = approvals;
  await returnApplicationToSrManager(app, user, observation);
  return app;
};

/**
 * GM Finance rejected: the BPV goes back to draft (same voucher number, not cancelled) with Sr Manager
 * Accounts, who corrects and resubmits it, or deletes it and makes a new payment. Payroll stays unpaid.
 */
const returnApplicationToSrManager = async (app, user, observation) => {
  const now = new Date();
  const by = user?._id || user?.id || null;
  app.workflowStatus = 'draft';
  app.rejectionObservation = observation;
  app.returnedAt = now;
  app.returnedBy = by;
  app.returnHistory = [...(app.returnHistory || []), { observation, by, at: now }];
  // A fresh approval round when it is submitted again
  app.financeAuthorityApprovals = [];
  await app.save();

  try {
    const iftikhar = await resolveIftikharAccountsManager().catch(() => null);
    const recipients = [...new Set([iftikhar?._id, app.createdBy].filter(Boolean).map(String))].filter((id) => id !== String(by || ''));
    if (recipients.length) {
      const je = app.journalEntryId ? await JournalEntry.findById(app.journalEntryId).select('entryNumber').lean() : null;
      const { createAndEmitNotification } = require('../services/realtimeNotificationService');
      await createAndEmitNotification({
        recipientIds: recipients,
        title: 'Salary BPV returned by GM Finance',
        message: `${je?.entryNumber ? `${je.entryNumber} — ` : ''}${app.periodLabel || ''} ${scopeLabel(app.companyName, app.projectName)} `
          + `(${Number(app.amount || 0).toLocaleString('en-PK')}) was rejected: ${observation}. Correct and submit it again, or delete it and make a new payment.`,
        type: 'warning',
        category: 'approval',
        priority: 'high',
        actionUrl: `/finance/payroll-queue?month=${app.month}&year=${app.year}`,
        createdBy: by,
        excludeUserId: by,
        metadata: { module: 'finance', entityId: app._id, entityType: 'PayrollPeriodPaymentApplication' }
      });
    }
  } catch (err) {
    console.error('Payroll BPV return notification failed:', err.message);
  }
  return app;
};

const assertNoConflictingPaymentApplication = async (month, year, companyName, { excludeId = null, projectId = null, projectName = '', advance = false, advanceBatchId = null, advanceBatchNumber = '' } = {}) => {
  const query = {
    month,
    year,
    companyName,
    projectId: projectId || null,
    // An advance salary payment and the month's regular payment of the same company are separate payments
    isAdvance: advance ? true : { $ne: true },
    // Each advance batch has its own payment: another batch's open payment never blocks this one
    advanceBatch: advanceBatchId || null,
    workflowStatus: { $in: ['draft', 'pending_authority'] }
  };
  companyName = `${scopeLabel(companyName, projectName)}${paymentBatchSuffix({ isAdvance: advance, advanceBatchNumber })}`;
  if (excludeId) {
    query._id = { $ne: excludeId };
  }
  const existing = await PayrollPeriodPaymentApplication.findOne(query).select('_id workflowStatus').lean();
  if (!existing) return;

  const err = new Error(
    existing.workflowStatus === 'draft'
      ? `A draft payroll payment for ${companyName} already exists. Open, submit, or delete it first.`
      : `A payroll payment for ${companyName} is already pending finance approval.`
  );
  err.statusCode = 400;
  throw err;
};

const buildPayrollPaymentContext = async (month, year, options = {}) => {
  const { month: m, year: y } = parsePeriod(month, year);
  const {
    companyName,
    paymentMethod = 'bank_transfer',
    reference = '',
    narration = '',
    paymentDate,
    bankAccountId = null,
    costCenterId = null,
    projectId = null,
    excludeApplicationId = null,
    advance = false
  } = options;
  // The one batch this payment pays (null = the general payroll, or advances made before batches existed)
  const advanceBatchId = options.advanceBatchId || null;
  let advanceBatchNumber = '';
  if (advanceBatchId) {
    const batch = await require('../models/hr/PayrollAdvanceBatch').findById(advanceBatchId).select('batchNumber month year kind').lean();
    if (!batch || (batch.kind === 'left') === Boolean(advance)) {
      const err = new Error('Payroll batch not found');
      err.statusCode = 400;
      throw err;
    }
    advanceBatchNumber = batch.batchNumber;
  }

  const normalizedCompany = normalizeCompanyName(companyName);
  if (!normalizedCompany) {
    const err = new Error('Company is required for payroll payment');
    err.statusCode = 400;
    throw err;
  }

  const heldIdSet = new Set((options.heldPayrollIds || []).map(String));
  const employeePopulate = {
    path: 'employee',
    select: 'placementCompany placementProject',
    populate: [{ path: 'placementCompany', select: 'name' }, { path: 'placementProject', select: 'name' }]
  };
  let projectName = '';
  if (projectId) {
    const Project = mongoose.model('Project');
    const proj = await Project.findById(projectId).select('name').lean();
    if (!proj) {
      const err = new Error('Project not found');
      err.statusCode = 400;
      throw err;
    }
    projectName = proj.name || '';
  }
  const label = scopeLabel(normalizedCompany, projectName);
  // Regular payment: also pays the held balance (fuel + 5%) of this month's advance salaries
  const takenByOthers = await payrollIdsInOtherOpenPayments(m, y, excludeApplicationId);
  const advanceBalanceRows = advance || advanceBatchId
    ? []
    : Array.isArray(options.advanceBalanceIdsOverride)
    // An existing payment rebuilt (salary hold): exactly its own advance balances, minus any put on hold
    ? await getAdvanceBalancesByIds(m, y, options.advanceBalanceIdsOverride)
    : filterPayrollsByProject(filterPayrollsByCompany(await getPendingAdvanceBalancesForPeriod(m, y), normalizedCompany), projectId)
      .filter((row) => !takenByOthers.has(String(row._id)));
  let payrolls;
  if (Array.isArray(options.payrollIdsOverride)) {
    // An existing payment rebuilt (salary hold): exactly its own employees, whatever their status now
    const rows = await Payroll.find({ _id: { $in: options.payrollIdsOverride }, month: m, year: y }).populate(employeePopulate);
    payrolls = rows.filter((row) => !heldIdSet.has(String(row._id)));
    if (!payrolls.length && !advanceBalanceRows.length) {
      const err = new Error(`At least one employee of ${label} must stay in the payment. To stop all of them, return or delete the payment instead.`);
      err.statusCode = 400;
      throw err;
    }
  } else {
    const allPending = await getPendingPayrollsForPeriod(m, y, { advance, advanceBatchId });
    const scoped = filterPayrollsByProject(filterPayrollsByCompany(allPending, normalizedCompany), projectId);
    // Skip employees already in another open payment (e.g. a project paid on its own, or the whole company)
    const taken = takenByOthers;
    payrolls = scoped.filter((row) => !taken.has(String(row._id)) && !heldIdSet.has(String(row._id)));
    if (!payrolls.length && !advanceBalanceRows.length) {
      const inOther = scoped.map((row) => taken.get(String(row._id))).find(Boolean);
      const err = new Error(inOther
        ? `All pending payrolls of ${label} are already in another open payment (${scopeLabel(inOther.companyName, inOther.projectName)}${paymentBatchSuffix(inOther)}). Open, submit or delete that one first.`
        : advance || advanceBatchId
          ? `No approved payrolls of ${paymentBatchName({ isAdvance: advance, advanceBatchNumber })} to pay for ${label}`
          : `No pending AVP-approved payrolls to pay for ${label}`);
      err.statusCode = 400;
      throw err;
    }
  }
  if (payrolls.some((row) => row.status === 'Paid')) {
    const err = new Error(`Some payrolls of ${label} are already Paid and cannot be paid again`);
    err.statusCode = 400;
    throw err;
  }

  // Salaries on hold in this payment: their expense stays in the voucher, their net goes to Salaries Payable, not the bank
  let heldPayrolls = heldIdSet.size
    ? await Payroll.find({ _id: { $in: [...heldIdSet] }, month: m, year: y }).populate(employeePopulate)
    : [];
  if (heldPayrolls.some((row) => row.status === 'Paid')) {
    const err = new Error('A salary that is already Paid cannot be put on hold');
    err.statusCode = 400;
    throw err;
  }

  // Fuel updated after the advance was approved: its own payment stays on the approved figures
  if (advance) {
    payrolls = payrolls.map(advanceBookedPayroll);
    heldPayrolls = heldPayrolls.map(advanceBookedPayroll);
  }

  // The voucher books the whole payroll of the payment (held salaries included); the bank pays only the rest
  const paymentBreakdown = aggregatePayrollBreakdown([...payrolls, ...heldPayrolls]);
  const heldBreakdown = heldPayrolls.length ? aggregatePayrollBreakdown(heldPayrolls) : null;
  const payableBreakdown = heldBreakdown ? aggregatePayrollBreakdown(payrolls) : paymentBreakdown;
  // Advance salary payment: the bank pays 95% of (net − fuel); fuel + 5% is held for the regular payment
  const advanceHeld = { bank: 0, cash: 0, count: 0 };
  if (advance) {
    payrolls.forEach((row) => {
      const held = advanceSplitOf(row).heldAmount;
      if (!(held > 0)) return;
      advanceHeld.count += 1;
      if (row.isCashSalary) advanceHeld.cash += held; else advanceHeld.bank += held;
    });
  }
  const advanceHeldAmount = advanceHeld.bank + advanceHeld.cash;
  // Regular payment: the advance balances it pays (bank / cash as the employee is paid)
  const advanceBalance = { bank: 0, cash: 0 };
  // Fuel updated after the advance: clear what the advance voucher owed, pay the new held amount, and book the
  // difference to salary expense (and income tax when the tax changed)
  const advanceBooking = { booked: 0, tax: 0, earnings: 0, count: 0 };
  advanceBalanceRows.forEach((row) => {
    const { booked, held, tax, earnings } = advanceBalanceBooking(row);
    advanceBooking.booked += booked;
    advanceBooking.tax += tax;
    advanceBooking.earnings += earnings;
    if (tax || earnings) advanceBooking.count += 1;
    if (row.isCashSalary) advanceBalance.cash += held; else advanceBalance.bank += held;
  });
  const advanceBalanceAmount = advanceBalance.bank + advanceBalance.cash;
  // Keep payment amount identical to BPV bank+cash credits and bank letter total
  const amount = (payrolls.length ? payableBreakdown.netPayable : 0) - advanceHeldAmount + advanceBalanceAmount;
  if (payrolls.length && paymentBreakdown.grossSalary <= 0) {
    const err = new Error('Payroll gross salary must be greater than zero');
    err.statusCode = 400;
    throw err;
  }
  if (amount <= 0) {
    const err = new Error('Payroll net bank payment must be greater than zero');
    err.statusCode = 400;
    throw err;
  }

  const firstRow = payrolls[0] || advanceBalanceRows[0];
  const companyId = firstRow?.employee?.placementCompany?._id
    || firstRow?.employee?.placementCompany
    || null;
  if (!companyId) {
    const err = new Error('Company is required for payroll payment accounts');
    err.statusCode = 400;
    throw err;
  }

  // Another company may pay this payroll from its own bank (intercompany); default is the payroll's own company
  let payingCompanyId = companyId;
  if (options.payingCompanyId && String(options.payingCompanyId) !== String(companyId)) {
    if (!mongoose.Types.ObjectId.isValid(String(options.payingCompanyId))
      || !(await mongoose.model('PlacementCompany').exists({ _id: options.payingCompanyId }))) {
      const err = new Error('Paying company not found');
      err.statusCode = 400;
      throw err;
    }
    payingCompanyId = new mongoose.Types.ObjectId(String(options.payingCompanyId));
  }
  const isIntercompany = payingCompanyId && companyId && String(payingCompanyId) !== String(companyId);

  const AccountResolver = require('./accountResolver');
  let bankAccount = bankAccountId
    ? await AccountResolver.mapAccountToCompany(payingCompanyId, bankAccountId)
    : null;
  if (bankAccountId && !bankAccount) {
    const err = new Error('Selected bank or cash account was not found for this company.');
    err.statusCode = 400;
    throw err;
  }
  if (!bankAccount) {
    bankAccount = await AccountResolver.resolveSystemAccount(
      payingCompanyId,
      paymentMethod === 'cash' ? FinanceHelper.ACCOUNTS.CASH : FinanceHelper.ACCOUNTS.BANK
    );
  }
  if (!bankAccount) {
    const err = new Error('Salaries payable or bank/cash account not found for this company. Seed the company chart of accounts first.');
    err.statusCode = 400;
    throw err;
  }

  // Finance rule: every payable carries a cost center. It must be one of this company's active Finance cost centers.
  // A payment rebuilt for a salary hold keeps the original voucher's cost center, even none on an older voucher.
  let costCenter = null;
  if (options.keepOriginalCostCenter) {
    costCenter = costCenterId && mongoose.Types.ObjectId.isValid(String(costCenterId)) ? costCenterId : null;
  } else {
    if (!costCenterId || !mongoose.Types.ObjectId.isValid(String(costCenterId))) {
      const err = new Error('Select a cost center for this payroll payment');
      err.statusCode = 400;
      throw err;
    }
    const FinanceCostCenter = require('../models/finance/CostCenter');
    const costCenterDoc = await FinanceCostCenter.findOne({ _id: costCenterId, companyId }).select('_id isActive').lean();
    if (!costCenterDoc || costCenterDoc.isActive === false) {
      const err = new Error('Selected cost center is not an active cost center of this company');
      err.statusCode = 400;
      throw err;
    }
    costCenter = costCenterDoc._id;
  }

  // Vouchers of an advance salary payment say so in every line ("Payroll December 2026 (advance salary) …")
  const periodLabel = `${MONTH_NAMES[m]} ${y}${paymentBatchSuffix({ isAdvance: advance, advanceBatchNumber })}`;
  const isCash = paymentMethod === 'cash';
  const postingDate = paymentDate ? new Date(paymentDate) : new Date();
  const payRef = reference || automaticPaymentReference({ month: m, year: y, advance, batchNumber: advanceBatchNumber, companyName: normalizedCompany, projectName });
  const narrationText = String(narration || '').trim();

  let journalLines = payrolls.length
    ? await buildDetailedPayrollPaymentLines({
      companyId,
      totals: paymentBreakdown,
      bankAccount,
      periodLabel,
      companyName: label
    })
    : [];
  // The festival (one-time) allowance line keeps saying what it is when Finance types a narration
  journalLines = journalLines.map((line) => (String(line.description || '').startsWith('Festival Allowance')
    ? { ...line, keepDescription: true }
    : line));

  // Salary hold: cut the held net from the bank / cash credit and owe it to the employees in Salaries Payable
  let holdLineAccountId = null;
  if (heldBreakdown && heldBreakdown.netPayable > 0) {
    const heldBank = round2(heldBreakdown.netPayableBank ?? heldBreakdown.netPayable);
    const heldCash = round2(heldBreakdown.netPayableCash || 0);
    journalLines = journalLines
      .map((line) => {
        if (String(line.account) !== String(bankAccount._id) || !(line.credit > 0)) return line;
        const isCashLine = String(line.description || '').startsWith('Payroll Cash Payment');
        return { ...line, credit: round2(line.credit - (isCashLine ? heldCash : heldBank)) };
      })
      .filter((line) => !(String(line.account) === String(bankAccount._id) && !(line.debit > 0) && !(line.credit > 0.004)));
    // Added to the chart when missing (a company may have renamed its 2200 to something else)
    const salariesPayable = await require('./companyChartOfAccounts').ensureSystemAccount(companyId, FinanceHelper.ACCOUNTS.SALARIES_PAYABLE);
    if (!salariesPayable) {
      const err = new Error('Salaries Payable account (2200) not found for this company — needed to hold salaries');
      err.statusCode = 400;
      throw err;
    }
    holdLineAccountId = salariesPayable._id;
    journalLines.push({
      account: salariesPayable._id,
      description: `Salary on hold — ${heldPayrolls.length} employee(s) — ${periodLabel} — ${label} (owed, not paid)`,
      credit: round2(heldBreakdown.netPayable),
      department: 'hr'
    });
  }

  // Advance salary: the bank pays only the advance; the held fuel + 5% is owed to the employees (Salaries Payable)
  // until the month's regular payment pays it
  let salariesPayableForAdvance = null;
  const resolveSalariesPayable = async () => {
    if (salariesPayableForAdvance) return salariesPayableForAdvance;
    salariesPayableForAdvance = await require('./companyChartOfAccounts').ensureSystemAccount(companyId, FinanceHelper.ACCOUNTS.SALARIES_PAYABLE);
    if (!salariesPayableForAdvance) {
      const err = new Error('Salaries Payable account (2200) not found for this company — needed for the advance salary balance');
      err.statusCode = 400;
      throw err;
    }
    return salariesPayableForAdvance;
  };
  if (advanceHeldAmount > 0) {
    journalLines = journalLines
      .map((line) => {
        if (String(line.account) !== String(bankAccount._id) || !(line.credit > 0)) return line;
        const isCashLine = String(line.description || '').startsWith('Payroll Cash Payment');
        return { ...line, credit: round2(line.credit - (isCashLine ? advanceHeld.cash : advanceHeld.bank)) };
      })
      .filter((line) => !(String(line.account) === String(bankAccount._id) && !(line.debit > 0) && !(line.credit > 0.004)));
    const salariesPayable = await resolveSalariesPayable();
    journalLines.push({
      account: salariesPayable._id,
      description: `Advance salary balance held (fuel + 5%) — ${advanceHeld.count} employee(s) — ${periodLabel} — ${label} (owed, paid with the monthly payroll)`.slice(0, 200),
      credit: round2(advanceHeldAmount),
      department: 'hr',
      keepDescription: true
    });
  }
  if (advanceBalanceAmount > 0) {
    const salariesPayable = await resolveSalariesPayable();
    const n = advanceBalanceRows.length;
    journalLines.push({
      account: salariesPayable._id,
      description: `Advance salary balance (fuel + 5%) paid — ${n} employee(s) — ${MONTH_NAMES[m]} ${y} — ${label}`.slice(0, 200),
      debit: round2(advanceBooking.booked),
      department: 'hr',
      keepDescription: true
    });
    // increaseSide: where an increase goes (expense = debit, tax = credit); a decrease goes to the other side
    const adjustmentLine = async (accountNumber, what, amount, increaseSide) => {
      if (!amount) return;
      const account = await require('./companyChartOfAccounts').ensureSystemAccount(companyId, accountNumber);
      if (!account) {
        const err = new Error(`Account ${accountNumber} not found for this company — needed for the updated fuel of advance salaries`);
        err.statusCode = 400;
        throw err;
      }
      const decreaseSide = increaseSide === 'debit' ? 'credit' : 'debit';
      journalLines.push({
        account: account._id,
        description: `${what} — fuel or allowance updated after advance salary — ${advanceBooking.count} employee(s) — ${MONTH_NAMES[m]} ${y} — ${label}`.slice(0, 200),
        [amount > 0 ? increaseSide : decreaseSide]: round2(Math.abs(amount)),
        department: 'hr',
        keepDescription: true
      });
    };
    await adjustmentLine('5002', 'Salaries Expense', advanceBooking.earnings, 'debit');
    await adjustmentLine(FinanceHelper.ACCOUNTS.WHT_PAYABLE, 'Income Tax Withheld', advanceBooking.tax, 'credit');
    if (advanceBalance.bank > 0) {
      journalLines.push({
        account: bankAccount._id,
        description: `Payroll Bank Payment — advance salary balance (fuel + 5%) — ${MONTH_NAMES[m]} ${y} — ${label}`.slice(0, 200),
        credit: round2(advanceBalance.bank),
        department: 'hr'
      });
    }
    if (advanceBalance.cash > 0) {
      journalLines.push({
        account: bankAccount._id,
        description: `Payroll Cash Payment — advance salary balance (fuel + 5%) — ${MONTH_NAMES[m]} ${y} — ${label}`.slice(0, 200),
        credit: round2(advanceBalance.cash),
        department: 'hr'
      });
    }
  }

  // Intercompany: the payroll company and the paying company each get their own voucher, like AP intercompany payments.
  // 1) Payroll company JV: DR salary + EOBI, CR deductions, CR Payable to Related Parties → paying company (net pay)
  // 2) Paying company BPV/CPV: DR Payable to Related Parties → payroll company, CR bank (net pay)
  // Both related-party accounts must already exist in the Chart of Accounts; nothing is auto-created.
  let payingLines = null;
  let payingCostCenter = null;
  let payingCompanyName = '';
  if (isIntercompany) {
    const { findExistingRelatedPartyAccount } = require('./financePosting');
    const PlacementCompany = mongoose.model('PlacementCompany');
    const [targetCo, payingCo] = await Promise.all([
      PlacementCompany.findById(companyId).select('name').lean(),
      PlacementCompany.findById(payingCompanyId).select('name').lean()
    ]);
    const targetName = targetCo?.name || normalizedCompany;
    payingCompanyName = payingCo?.name || 'Paying company';

    const [targetRelatedParty, payingRelatedParty] = await Promise.all([
      findExistingRelatedPartyAccount(companyId, payingCompanyName),
      findExistingRelatedPartyAccount(payingCompanyId, targetName)
    ]);
    if (!targetRelatedParty) {
      const err = new Error(`${targetName} needs a Payable to Related Parties account for ${payingCompanyName}. Set it up in Chart of Accounts — nothing is auto-created.`);
      err.statusCode = 400;
      throw err;
    }
    if (!payingRelatedParty) {
      const err = new Error(`${payingCompanyName} needs a Payable to Related Parties account for ${targetName}. Set it up in Chart of Accounts — nothing is auto-created.`);
      err.statusCode = 400;
      throw err;
    }

    // Net pay no longer leaves the payroll company's bank: it becomes owed to the paying company
    journalLines = journalLines.map((line) => (String(line.account) === String(bankAccount._id)
      ? { ...line, account: targetRelatedParty._id, description: `Due to ${payingCompanyName} — payroll ${periodLabel} paid on our behalf` }
      : line));

    payingCostCenter = costCenter
      ? await require('./costCenterLink').mapFinanceCostCenterToCompany(costCenter, payingCompanyId)
      : null;
    payingLines = [
      {
        account: payingRelatedParty._id,
        description: `Due from ${targetName} — payroll ${periodLabel} paid on their behalf`,
        debit: amount,
        department: 'hr'
      },
      {
        account: bankAccount._id,
        description: `Payroll ${periodLabel} — ${label} (${payrolls.length + advanceBalanceRows.length} employees)`,
        credit: amount,
        department: 'hr'
      }
    ].map((line) => ({ ...line, costCenter: payingCostCenter }));
  }

  // Every line of the payroll company's voucher carries the picked cost center
  journalLines = journalLines.map((line) => ({ ...line, costCenter }));

  return {
    month: m,
    year: y,
    periodLabel,
    plainPeriodLabel: `${MONTH_NAMES[m]} ${y}`,
    advance: Boolean(advance),
    advanceBatchId,
    advanceBatchNumber,
    normalizedCompany,
    costCenter,
    payingCompanyId: isIntercompany ? payingCompanyId : null,
    payingCompanyName,
    payingCostCenter,
    payingLines,
    projectId: projectId || null,
    projectName,
    label,
    payrolls,
    heldPayrolls,
    heldBreakdown,
    heldAmount: heldBreakdown ? heldBreakdown.netPayable : 0,
    holdLineAccountId,
    advanceHeldAmount,
    advanceBalanceRows,
    advanceBalanceAmount,
    amount,
    paymentBreakdown,
    companyId,
    bankAccount,
    isCash,
    postingDate,
    payRef,
    narrationText,
    journalLines,
    paymentMethod
  };
};

const applyAdvanceAmountsToApp = (app, ctx) => {
  app.advanceHeldAmount = ctx.advanceHeldAmount || 0;
  app.advanceBalancePayrollIds = (ctx.advanceBalanceRows || []).map((row) => row._id);
  app.advanceBalanceAmount = ctx.advanceBalanceAmount || 0;
};

const buildJournalPayloadFromContext = (ctx, { createdBy, submitted = false }) => {
  const isIntercompany = Boolean(ctx.payingLines);
  const stage = submitted ? 'pending GM Finance approval' : 'draft';
  const heldNote = (ctx.heldPayrolls?.length
    ? `; ${ctx.heldPayrolls.length} on hold, ${Number(ctx.heldAmount || 0).toLocaleString('en-PK')} not paid`
    : '')
    + (ctx.advanceHeldAmount > 0
      ? `; advance 95% of salary (arrears/festival in full), balance ${Number(ctx.advanceHeldAmount).toLocaleString('en-PK')} (fuel + 5%) held for monthly payroll`
      : '')
    + (ctx.advanceBalanceAmount > 0
      ? `; incl. advance salary balance ${Number(ctx.advanceBalanceAmount).toLocaleString('en-PK')} for ${ctx.advanceBalanceRows.length} employee(s)`
      : '')
    + (ctx.paymentBreakdown?.oneTimeAllowance > 0
      ? `; incl. festival allowance ${Number(ctx.paymentBreakdown.oneTimeAllowance).toLocaleString('en-PK')}${ctx.paymentBreakdown.oneTimeAllowanceReason ? ` (${ctx.paymentBreakdown.oneTimeAllowanceReason})` : ''} for ${ctx.paymentBreakdown.oneTimeAllowanceCount} employee(s)${ctx.advanceHeldAmount > 0 ? ', paid in full' : ''}`
      : '');
  const counts = `${ctx.payrolls.length} employees, gross ${ctx.paymentBreakdown.grossSalary.toLocaleString('en-PK')}, net ${ctx.amount.toLocaleString('en-PK')}${heldNote}`;
  const defaultDescription = isIntercompany
    ? `Payroll ${ctx.periodLabel} — ${ctx.label} (${counts}), paid by ${ctx.payingCompanyName} — ${stage}`
    : submitted
      ? `Payroll payment — ${ctx.periodLabel} — ${ctx.label} (${ctx.payrolls.length + (ctx.advanceBalanceRows?.length || 0)} employees, gross ${ctx.paymentBreakdown.grossSalary.toLocaleString('en-PK')}, net bank ${ctx.amount.toLocaleString('en-PK')}${heldNote}, pending GM Finance approval)`
      : `Payroll payment draft — ${ctx.periodLabel} — ${ctx.label} (${ctx.payrolls.length + (ctx.advanceBalanceRows?.length || 0)} employees, gross ${ctx.paymentBreakdown.grossSalary.toLocaleString('en-PK')}, net bank ${ctx.amount.toLocaleString('en-PK')}${heldNote})`;

  const paymentSeries = ctx.isCash ? 'CPV' : 'BPV';
  const main = withVoucherNarration({
    companyId: ctx.companyId,
    date: ctx.postingDate,
    reference: ctx.payRef,
    description: defaultDescription,
    department: 'hr',
    module: 'payroll',
    referenceType: 'payment',
    journalCode: 'BANK',
    // The payroll company's bank is not used when another company pays, so its side is a JV
    voucherSeries: isIntercompany ? 'JV' : paymentSeries,
    payingCompanyId: isIntercompany ? ctx.payingCompanyId : null,
    costCenter: ctx.costCenter,
    createdBy,
    lines: ctx.journalLines
  }, ctx.narrationText);
  // The narration replaces every line text; the salary-on-hold line keeps saying what it is
  if (ctx.holdLineAccountId && ctx.narrationText) {
    main.lines = main.lines.map((line) => (String(line.account) === String(ctx.holdLineAccountId) && line.credit > 0
      && Math.abs(line.credit - ctx.heldAmount) < 0.01
      ? { ...line, description: `${ctx.narrationText} — salary on hold, ${ctx.heldPayrolls.length} employee(s), owed not paid`.slice(0, 200) }
      : line));
  }
  // The advance salary balance lines keep saying what they are; the marker never reaches the voucher
  main.lines = main.lines.map((line, i) => {
    const { keepDescription, ...rest } = line;
    const source = ctx.journalLines[i];
    return source?.keepDescription && ctx.narrationText ? { ...rest, description: source.description } : rest;
  });

  const paying = isIntercompany
    ? withVoucherNarration({
      companyId: ctx.payingCompanyId,
      date: ctx.postingDate,
      reference: ctx.payRef,
      description: `Payroll ${ctx.periodLabel} paid on behalf of ${ctx.label} (${ctx.payrolls.length} employees, net ${ctx.amount.toLocaleString('en-PK')}) — ${stage}`,
      department: 'hr',
      module: 'payroll',
      referenceType: 'payment',
      journalCode: 'BANK',
      voucherSeries: paymentSeries,
      payingCompanyId: null,
      costCenter: ctx.payingCostCenter || null,
      createdBy,
      lines: ctx.payingLines
    }, ctx.narrationText)
    : null;

  return { main, paying };
};

const applyJournalPayload = async (journalEntry, payload) => {
  journalEntry.companyId = payload.companyId;
  journalEntry.date = payload.date;
  journalEntry.reference = payload.reference;
  journalEntry.description = payload.description;
  journalEntry.department = payload.department;
  journalEntry.module = payload.module;
  journalEntry.referenceType = payload.referenceType;
  journalEntry.voucherSeries = payload.voucherSeries;
  journalEntry.costCenter = payload.costCenter || null;
  journalEntry.payingCompanyId = payload.payingCompanyId || null;
  journalEntry.lines = payload.lines;
  await journalEntry.save();
  return journalEntry;
};

const createJournalFromPayload = async (payload) => {
  const je = await FinanceHelper.createDraftJournalEntry(payload);
  if (String(je.companyId || '') !== String(payload.companyId || '')) {
    je.companyId = payload.companyId;
    await je.save();
  }
  return je;
};

const cancelDraftJournal = async (id) => {
  if (!id) return;
  const je = await JournalEntry.findById(id);
  if (je && je.status === 'draft') {
    je.status = 'cancelled';
    await je.save();
  }
};

/**
 * Bring a draft payment's vouchers in line with its payloads: the payroll company's voucher (journalEntryId) and,
 * for an intercompany payment, the paying company's BPV/CPV (payingJournalEntryId). A voucher whose series or
 * company changes (e.g. BPV -> JV when another company starts paying) is cancelled and made again, since the
 * voucher number belongs to its series. Caller saves the application.
 */
const syncPaymentVouchers = async (app, { main, paying }) => {
  let je = app.journalEntryId ? await JournalEntry.findById(app.journalEntryId) : null;
  if (!je || je.status !== 'draft') {
    const err = new Error('Linked payroll voucher draft is missing or no longer editable');
    err.statusCode = 400;
    throw err;
  }
  if (String(je.voucherSeries || '') !== String(main.voucherSeries || '')
    || String(je.companyId || '') !== String(main.companyId || '')) {
    await cancelDraftJournal(je._id);
    je = await createJournalFromPayload(main);
    app.journalEntryId = je._id;
  } else {
    await applyJournalPayload(je, main);
  }

  let payingJe = app.payingJournalEntryId ? await JournalEntry.findById(app.payingJournalEntryId) : null;
  if (paying) {
    if (payingJe && payingJe.status === 'draft'
      && String(payingJe.voucherSeries || '') === String(paying.voucherSeries || '')
      && String(payingJe.companyId || '') === String(paying.companyId || '')) {
      await applyJournalPayload(payingJe, paying);
    } else {
      if (payingJe) await cancelDraftJournal(payingJe._id);
      payingJe = await createJournalFromPayload(paying);
      app.payingJournalEntryId = payingJe._id;
    }
  } else {
    if (payingJe) await cancelDraftJournal(payingJe._id);
    payingJe = null;
    app.payingJournalEntryId = null;
  }
  return { journalEntry: je, payingJournalEntry: payingJe };
};

const savePayrollPeriodPaymentDraft = async (month, year, options = {}) => {
  const {
    draftId = null,
    createdBy
  } = options;

  // A draft with salaries on hold keeps them on hold (in the voucher's expense, not in the bank payment)
  const existingDraft = draftId
    ? await PayrollPeriodPaymentApplication.findById(draftId).select('heldPayrollIds isAdvance advanceBatch').lean()
    : null;
  const existingHeld = existingDraft?.heldPayrollIds || [];
  const ctx = await buildPayrollPaymentContext(month, year, {
    ...options,
    // An existing draft stays what it is (advance or regular)
    advance: existingDraft ? Boolean(existingDraft.isAdvance) : Boolean(options.advance),
    advanceBatchId: existingDraft ? (existingDraft.advanceBatch || null) : (options.advanceBatchId || null),
    excludeApplicationId: draftId || null,
    heldPayrollIds: existingHeld
  });

  if (draftId) {
    const app = await PayrollPeriodPaymentApplication.findById(draftId);
    if (!app) {
      const err = new Error('Draft payroll payment not found');
      err.statusCode = 404;
      throw err;
    }
    if (app.workflowStatus !== 'draft') {
      const err = new Error('Only draft payroll payments can be updated');
      err.statusCode = 400;
      throw err;
    }
    if (normalizeCompanyName(app.companyName) !== ctx.normalizedCompany
      || String(app.projectId || '') !== String(ctx.projectId || '')) {
      const err = new Error('Company / project cannot be changed on an existing draft');
      err.statusCode = 400;
      throw err;
    }

    await assertNoConflictingPaymentApplication(ctx.month, ctx.year, ctx.normalizedCompany, { excludeId: app._id, projectId: ctx.projectId, projectName: ctx.projectName, advance: ctx.advance, advanceBatchId: ctx.advanceBatchId, advanceBatchNumber: ctx.advanceBatchNumber });

    const { journalEntry: je, payingJournalEntry } = await syncPaymentVouchers(
      app,
      buildJournalPayloadFromContext(ctx, { createdBy, submitted: false })
    );

    app.amount = ctx.amount;
    app.employeeCount = ctx.payrolls.length + ctx.advanceBalanceRows.length;
    app.payrollIds = ctx.payrolls.map((row) => row._id);
    app.heldPayrollIds = ctx.heldPayrolls.map((row) => row._id);
    app.heldAmount = ctx.heldAmount;
    applyAdvanceAmountsToApp(app, ctx);
    app.payingCompanyId = ctx.payingCompanyId;
    app.paymentMeta = {
      paymentMethod: ctx.paymentMethod,
      reference: ctx.payRef,
      narration: ctx.narrationText || undefined,
      paymentDate: ctx.postingDate,
      bankAccountId: ctx.bankAccount._id,
      costCenter: ctx.costCenter,
      grossSalary: ctx.paymentBreakdown.grossSalary,
      breakdown: ctx.paymentBreakdown
    };
    await app.save();

    return {
      application: app,
      journalEntry: je,
      payingJournalEntry,
      pendingAmount: ctx.amount,
      grossSalary: ctx.paymentBreakdown.grossSalary,
      paymentBreakdown: ctx.paymentBreakdown,
      employeeCount: ctx.payrolls.length,
      companyName: ctx.label
    };
  }

  await assertNoConflictingPaymentApplication(ctx.month, ctx.year, ctx.normalizedCompany, { projectId: ctx.projectId, projectName: ctx.projectName, advance: ctx.advance, advanceBatchId: ctx.advanceBatchId, advanceBatchNumber: ctx.advanceBatchNumber });

  const payloads = buildJournalPayloadFromContext(ctx, { createdBy, submitted: false });
  const journalEntry = await createJournalFromPayload(payloads.main);
  const payingJournalEntry = payloads.paying ? await createJournalFromPayload(payloads.paying) : null;

  const app = await PayrollPeriodPaymentApplication.create({
    month: ctx.month,
    year: ctx.year,
    periodLabel: ctx.plainPeriodLabel,
    isAdvance: ctx.advance,
    advanceBatch: ctx.advanceBatchId || null,
    advanceBatchNumber: ctx.advanceBatchNumber || '',
    companyName: ctx.normalizedCompany,
    companyId: ctx.companyId || null,
    projectId: ctx.projectId || null,
    projectName: ctx.projectName || '',
    payingCompanyId: ctx.payingCompanyId,
    amount: ctx.amount,
    employeeCount: ctx.payrolls.length + ctx.advanceBalanceRows.length,
    payrollIds: ctx.payrolls.map((row) => row._id),
    advanceHeldAmount: ctx.advanceHeldAmount,
    advanceBalancePayrollIds: ctx.advanceBalanceRows.map((row) => row._id),
    advanceBalanceAmount: ctx.advanceBalanceAmount,
    paymentMeta: {
      paymentMethod: ctx.paymentMethod,
      reference: ctx.payRef,
      narration: ctx.narrationText || undefined,
      paymentDate: ctx.postingDate,
      bankAccountId: ctx.bankAccount._id,
      costCenter: ctx.costCenter,
      grossSalary: ctx.paymentBreakdown.grossSalary,
      breakdown: ctx.paymentBreakdown
    },
    journalEntryId: journalEntry._id,
    payingJournalEntryId: payingJournalEntry?._id || null,
    workflowStatus: 'draft',
    financeApprovalAuthorities: {},
    financeAuthorityApprovals: [],
    createdBy
  });

  return {
    application: app,
    journalEntry,
    payingJournalEntry,
    pendingAmount: ctx.amount,
    grossSalary: ctx.paymentBreakdown.grossSalary,
    paymentBreakdown: ctx.paymentBreakdown,
    employeeCount: ctx.payrolls.length,
    companyName: ctx.label
  };
};

const submitPayrollPeriodPaymentDraft = async (draftId, options = {}) => {
  const {
    financeControllerUser,
    paymentMethod,
    reference,
    narration,
    paymentDate,
    bankAccountId,
    costCenterId,
    payingCompanyId,
    actorId
  } = options;

  const app = await PayrollPeriodPaymentApplication.findById(draftId);
  if (!app) {
    const err = new Error('Draft payroll payment not found');
    err.statusCode = 404;
    throw err;
  }
  if (app.workflowStatus !== 'draft') {
    const err = new Error('Only draft payroll payments can be submitted for approval');
    err.statusCode = 400;
    throw err;
  }

  const ctx = await buildPayrollPaymentContext(app.month, app.year, {
    companyName: app.companyName,
    projectId: app.projectId || null,
    advance: Boolean(app.isAdvance),
    advanceBatchId: app.advanceBatch || null,
    excludeApplicationId: app._id,
    paymentMethod: paymentMethod || app.paymentMeta?.paymentMethod || 'bank_transfer',
    reference: reference || app.paymentMeta?.reference || '',
    narration: narration ?? app.paymentMeta?.narration ?? '',
    paymentDate: paymentDate || app.paymentMeta?.paymentDate,
    bankAccountId: bankAccountId || app.paymentMeta?.bankAccountId || null,
    costCenterId: costCenterId || app.paymentMeta?.costCenter || null,
    // undefined = keep the draft's paying company; '' / null = the payroll's own company
    payingCompanyId: payingCompanyId === undefined ? (app.payingCompanyId || null) : (payingCompanyId || null),
    heldPayrollIds: app.heldPayrollIds || [],
    createdBy: actorId || app.createdBy
  });

  const authorities = await resolvePayrollFinanceAuthorities({ financeControllerUser });
  const { journalEntry: je, payingJournalEntry } = await syncPaymentVouchers(
    app,
    buildJournalPayloadFromContext(ctx, { createdBy: actorId || app.createdBy, submitted: true })
  );

  app.amount = ctx.amount;
  app.employeeCount = ctx.payrolls.length + ctx.advanceBalanceRows.length;
  app.payrollIds = ctx.payrolls.map((row) => row._id);
  app.heldPayrollIds = ctx.heldPayrolls.map((row) => row._id);
  app.heldAmount = ctx.heldAmount;
  applyAdvanceAmountsToApp(app, ctx);
  app.payingCompanyId = ctx.payingCompanyId;
  app.paymentMeta = {
    paymentMethod: ctx.paymentMethod,
    reference: ctx.payRef,
    narration: ctx.narrationText || undefined,
    paymentDate: ctx.postingDate,
    bankAccountId: ctx.bankAccount._id,
    costCenter: ctx.costCenter,
    grossSalary: ctx.paymentBreakdown.grossSalary,
    breakdown: ctx.paymentBreakdown
  };
  app.workflowStatus = 'pending_authority';
  app.returnedAt = null; // resubmitted after a GM Finance return (history stays in returnHistory)
  app.financeApprovalAuthorities = authorities;
  app.financeAuthorityApprovals = [
    accountsManagerApproval(authorities.accountsManagerUser)
  ];
  app.rejectionObservation = '';
  await app.save();

  return {
    application: app,
    journalEntry: je,
    payingJournalEntry,
    pendingAmount: ctx.amount,
    grossSalary: ctx.paymentBreakdown.grossSalary,
    paymentBreakdown: ctx.paymentBreakdown,
    employeeCount: ctx.payrolls.length,
    companyName: ctx.label
  };
};

const resolvePayrollVoucherSummaryForJournalEntry = async (journalEntryId) => {
  if (!journalEntryId) return null;

  const app = await PayrollPeriodPaymentApplication.findOne({ journalEntryId }).lean();
  if (!app) return null;

  let breakdown = app.paymentMeta?.breakdown || null;
  if (!breakdown?.grossSalary) {
    const payrollIds = Array.isArray(app.payrollIds) ? app.payrollIds.filter(Boolean) : [];
    if (payrollIds.length) {
      const payrolls = await Payroll.find({ _id: { $in: payrollIds } }).lean();
      if (payrolls.length) {
        breakdown = aggregatePayrollBreakdown(payrolls);
      }
    }
  }

  if (!breakdown?.grossSalary) return null;

  return {
    companyName: scopeLabel(app.companyName, app.projectName),
    periodLabel: `${app.periodLabel || ''}${paymentBatchSuffix(app)}`,
    isAdvance: Boolean(app.isAdvance),
    advanceBatchNumber: app.advanceBatchNumber || '',
    employeeCount: app.employeeCount || 0,
    breakdown
  };
};

const deletePayrollPeriodPaymentDraft = async (draftId) => {
  const app = await PayrollPeriodPaymentApplication.findById(draftId);
  if (!app) {
    const err = new Error('Draft payroll payment not found');
    err.statusCode = 404;
    throw err;
  }
  if (app.workflowStatus !== 'draft') {
    const err = new Error('Only draft payroll payments can be deleted');
    err.statusCode = 400;
    throw err;
  }

  const je = app.journalEntryId ? await JournalEntry.findById(app.journalEntryId) : null;
  await cancelDraftJournal(app.journalEntryId);
  await cancelDraftJournal(app.payingJournalEntryId);

  await PayrollPeriodPaymentApplication.deleteOne({ _id: app._id });

  return {
    deletedApplicationId: app._id,
    cancelledJournalEntryId: je?._id || null,
    companyName: app.companyName,
    periodLabel: app.periodLabel
  };
};

const httpError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

/**
 * Salary hold — e.g. the President stops one or more employees' salaries after the payment was made.
 * Only this payment changes; every other payment of the month stays as it is.
 *  - draft: the draft voucher is rebuilt
 *  - pending signatures: the draft voucher is rebuilt and the signatures start again (they signed another amount)
 *  - signed by GM Finance (not yet paid): the posted voucher is reversed on its own date and a corrected voucher
 *    goes to GM Finance to sign again
 * In the new voucher the held employees' salary expense, tax and EOBI stay (the salary was earned); their net is
 * credited to Salaries Payable instead of the bank. The bank letter and Mark as Paid leave them out.
 */
const holdSalariesInPayment = async (appId, { payrollIds = [], reason = '', decidedBy = '', user } = {}) => {
  const by = user?._id || user?.id || null;
  const app = await PayrollPeriodPaymentApplication.findById(appId);
  if (!app) throw httpError('Payroll payment not found', 404);
  if (app.paidAt) {
    throw httpError('This payment is already marked as paid — the salaries were sent, so they can no longer be held');
  }
  if (!['draft', 'pending_authority', 'fully_approved'].includes(app.workflowStatus)) {
    throw httpError('Salaries can only be held on a draft, pending or GM Finance-approved payment');
  }
  const reasonText = String(reason || '').trim();
  const decidedByText = String(decidedBy || '').trim();
  if (!reasonText) throw httpError('Reason for the hold is required');
  if (!decidedByText) throw httpError('Who decided the hold (e.g. President) is required');

  const inPayment = new Set((app.payrollIds || []).map(String));
  // A regular payment also pays advance salary balances (fuel + 5%): those can be held too
  const inBalances = new Set((app.advanceBalancePayrollIds || []).map(String));
  const toHold = [...new Set((payrollIds || []).map(String).filter(Boolean))];
  if (!toHold.length) throw httpError('Select at least one employee to hold');
  if (toHold.some((id) => !inPayment.has(id) && !inBalances.has(id))) {
    throw httpError('Some selected employees are not in this payment (or are already on hold)');
  }
  const toHoldSalaries = toHold.filter((id) => inPayment.has(id));
  const toHoldBalances = toHold.filter((id) => inBalances.has(id));
  const remainingIds = [...inPayment].filter((id) => !toHold.includes(id));
  const remainingBalanceIds = [...inBalances].filter((id) => !toHold.includes(id));
  if (!remainingIds.length && !remainingBalanceIds.length) {
    throw httpError('All employees of this payment would be on hold. Return or delete the payment instead.');
  }
  const heldIds = [...new Set([...(app.heldPayrollIds || []).map(String), ...toHoldSalaries])];
  // Advance balances being held: what each one was to be paid now (fuel + 5%), for the hold record
  const heldBalanceRows = toHoldBalances.length
    ? await Payroll.find({ _id: { $in: toHoldBalances } }).select('netSalary allowances advanceSplit isAdvancePayroll').lean()
    : [];

  const stage = app.workflowStatus;
  const oldJe = await JournalEntry.findById(app.journalEntryId);
  if (!oldJe) throw httpError('The voucher of this payment is missing');
  const oldPayingJe = app.payingJournalEntryId ? await JournalEntry.findById(app.payingJournalEntryId) : null;
  if (stage === 'fully_approved') {
    if (oldJe.status !== 'posted' || oldJe.isReversed) {
      throw httpError(`Voucher ${oldJe.entryNumber || ''} is not a posted, unreversed voucher — it cannot be replaced`);
    }
    if (app.payingJournalEntryId && (!oldPayingJe || oldPayingJe.status !== 'posted' || oldPayingJe.isReversed)) {
      throw httpError('The paying company voucher of this payment is not a posted, unreversed voucher');
    }
  }

  const ctx = await buildPayrollPaymentContext(app.month, app.year, {
    companyName: app.companyName,
    projectId: app.projectId || null,
    advance: Boolean(app.isAdvance),
    advanceBatchId: app.advanceBatch || null,
    excludeApplicationId: app._id,
    payrollIdsOverride: [...remainingIds, ...heldIds],
    heldPayrollIds: heldIds,
    // Keep this payment's own advance balances (they are already taken by it once GM Finance signed), minus held ones
    advanceBalanceIdsOverride: remainingBalanceIds,
    paymentMethod: app.paymentMeta?.paymentMethod || 'bank_transfer',
    reference: app.paymentMeta?.reference || '',
    narration: app.paymentMeta?.narration || '',
    // Same date as the original voucher, so the month's books stay in the month
    paymentDate: app.paymentMeta?.paymentDate || oldJe.date,
    bankAccountId: app.paymentMeta?.bankAccountId || null,
    costCenterId: app.paymentMeta?.costCenter || oldJe.costCenter
      || (oldJe.lines || []).find((line) => line.costCenter)?.costCenter || null,
    keepOriginalCostCenter: true,
    payingCompanyId: app.payingCompanyId || null
  });
  const payloads = buildJournalPayloadFromContext(ctx, { createdBy: by || app.createdBy, submitted: stage !== 'draft' });
  const holdNote = `Salary hold (${decidedByText}): ${reasonText}`;
  const newlyHeldBalanceAmount = heldBalanceRows.reduce((sum, row) => sum + Math.round(advanceSplitOf(row).heldAmount || 0), 0);
  const newlyHeldAmount = ctx.heldPayrolls
    .filter((row) => toHold.includes(String(row._id)))
    .reduce((sum, row) => sum + Math.round(Number(row.netSalary) || 0), 0) + newlyHeldBalanceAmount;

  let newJe = null;
  let newPayingJe = null;
  if (stage === 'fully_approved') {
    // New vouchers first, so a failed reversal leaves nothing half-done
    newJe = await createJournalFromPayload(payloads.main);
    try {
      newPayingJe = payloads.paying ? await createJournalFromPayload(payloads.paying) : null;
    } catch (err) {
      await cancelDraftJournal(newJe._id);
      throw err;
    }
    let reversal = null;
    let payingReversal = null;
    try {
      reversal = await FinanceHelper.reverseJournalEntry(oldJe, {
        reason: `Reversal of ${oldJe.entryNumber} — replaced by ${newJe.entryNumber} after ${holdNote}`,
        createdBy: by,
        date: oldJe.date
      });
      if (oldPayingJe) {
        payingReversal = await FinanceHelper.reverseJournalEntry(oldPayingJe, {
          reason: `Reversal of ${oldPayingJe.entryNumber} — replaced by ${newPayingJe?.entryNumber || 'a new voucher'} after ${holdNote}`,
          createdBy: by,
          date: oldPayingJe.date
        });
      }
    } catch (err) {
      await cancelDraftJournal(newJe._id);
      if (newPayingJe) await cancelDraftJournal(newPayingJe._id);
      if (reversal) {
        console.error(`Salary hold: ${oldJe.entryNumber} reversed by ${reversal.entryNumber} but the paying voucher reversal failed — reverse ${reversal.entryNumber} by hand`);
      }
      throw err;
    }
    app.replacedVouchers = [...(app.replacedVouchers || []), {
      journalEntryId: oldJe._id,
      payingJournalEntryId: oldPayingJe?._id || null,
      reversalEntryId: reversal?._id || null,
      payingReversalEntryId: payingReversal?._id || null,
      amount: app.amount,
      reason: holdNote,
      by,
      at: new Date()
    }];
    app.journalEntryId = newJe._id;
    app.payingJournalEntryId = newPayingJe?._id || null;
    app.finalizedAt = null;
  } else {
    const synced = await syncPaymentVouchers(app, payloads);
    newJe = synced.journalEntry;
    newPayingJe = synced.payingJournalEntry;
  }

  if (stage !== 'draft') {
    // The amount changed, so the payment is signed again (Sr Manager Accounts is auto-approved as on submission)
    app.workflowStatus = 'pending_authority';
    app.financeAuthorityApprovals = [accountsManagerApproval(app.financeApprovalAuthorities?.accountsManagerUser)];
  }
  app.amount = ctx.amount;
  app.employeeCount = ctx.payrolls.length + ctx.advanceBalanceRows.length;
  app.payrollIds = ctx.payrolls.map((row) => row._id);
  app.heldPayrollIds = ctx.heldPayrolls.map((row) => row._id);
  app.heldAmount = ctx.heldAmount;
  applyAdvanceAmountsToApp(app, ctx);
  if (toHoldBalances.length) {
    // The balance stays owed in Salaries Payable (the advance voucher booked it there); only the bank payment is dropped
    app.heldAdvanceBalancePayrollIds = [...new Set([...(app.heldAdvanceBalancePayrollIds || []).map(String), ...toHoldBalances])];
    app.heldAdvanceBalanceAmount = Math.round((Number(app.heldAdvanceBalanceAmount) || 0) + newlyHeldBalanceAmount);
  }
  app.paymentMeta = {
    ...(app.paymentMeta?.toObject ? app.paymentMeta.toObject() : app.paymentMeta || {}),
    costCenter: ctx.costCenter,
    grossSalary: ctx.paymentBreakdown.grossSalary,
    breakdown: ctx.paymentBreakdown
  };
  app.holdHistory = [...(app.holdHistory || []), {
    payrollIds: toHold,
    amount: newlyHeldAmount,
    reason: reasonText,
    decidedBy: decidedByText,
    by,
    at: new Date(),
    stage
  }];
  await app.save();

  const now = new Date();
  await Payroll.updateMany({ _id: { $in: toHold } }, {
    $set: {
      salaryHold: {
        isHeld: true,
        reason: reasonText,
        decidedBy: decidedByText,
        heldBy: by,
        heldAt: now,
        paymentApplication: app._id
      }
    }
  });
  if (toHoldBalances.length) {
    // Not taken by this payment any more: the balance is paid only when the hold is released
    await Payroll.updateMany(
      { _id: { $in: toHoldBalances }, 'advancePayment.balancePaymentApplication': app._id },
      { $set: { 'advancePayment.balancePaymentApplication': null } }
    );
  }

  // A bank letter printed before the hold still lists the held employees: it must not go to the bank
  const PayrollBankLetter = require('../models/finance/PayrollBankLetter');
  const superseded = await PayrollBankLetter.updateMany(
    { paymentApplicationId: app._id, supersededAt: null },
    { $set: { supersededAt: now, supersededReason: `${holdNote} — print the bank letter again after GM Finance signs` } }
  );

  if (stage !== 'draft') {
    try {
      const gmFinance = app.financeApprovalAuthorities?.financeControllerUser;
      const recipients = [...new Set([gmFinance, app.createdBy].filter(Boolean).map(String))].filter((id) => id !== String(by || ''));
      if (recipients.length) {
        const { createAndEmitNotification } = require('../services/realtimeNotificationService');
        await createAndEmitNotification({
          recipientIds: recipients,
          title: 'Salary BPV changed — salary on hold',
          message: `${app.periodLabel || ''} ${scopeLabel(app.companyName, app.projectName)}: ${toHold.length} salary(ies) put on hold (${holdNote}). `
            + `${stage === 'fully_approved' ? `${oldJe.entryNumber} was reversed; ` : ''}${newJe?.entryNumber || 'The voucher'} for ${Number(ctx.amount).toLocaleString('en-PK')} needs GM Finance signature again.`,
          type: 'warning',
          category: 'approval',
          priority: 'high',
          actionUrl: newJe?._id ? `/finance/vouchers/${newJe._id}` : `/finance/payroll-queue?month=${app.month}&year=${app.year}`,
          createdBy: by,
          excludeUserId: by,
          metadata: { module: 'finance', entityId: app._id, entityType: 'PayrollPeriodPaymentApplication' }
        });
      }
    } catch (err) {
      console.error('Salary hold notification failed:', err.message);
    }
  }

  return {
    application: app,
    stage,
    heldCount: toHold.length,
    heldBalanceCount: toHoldBalances.length,
    heldAmount: newlyHeldAmount,
    totalHeldAmount: ctx.heldAmount,
    newAmount: ctx.amount,
    journalEntry: newJe,
    payingJournalEntry: newPayingJe,
    replacedJournalEntry: stage === 'fully_approved' ? oldJe : null,
    supersededBankLetters: superseded?.modifiedCount || 0
  };
};

/** @deprecated Use savePayrollPeriodPaymentDraft + submitPayrollPeriodPaymentDraft */
const submitPayrollPeriodPayment = async (month, year, options = {}) => {
  const draft = await savePayrollPeriodPaymentDraft(month, year, options);
  return submitPayrollPeriodPaymentDraft(draft.application._id, options);
};

module.exports = {
  getPendingAdvanceBalancesForPeriod,
  savePayrollPeriodPaymentDraft,
  submitPayrollPeriodPaymentDraft,
  deletePayrollPeriodPaymentDraft,
  submitPayrollPeriodPayment,
  populateApplication,
  recordAuthorityApproval,
  recordAuthorityRejection,
  finalizeApplication,
  markApplicationPaid,
  holdSalariesInPayment,
  normalizeCompanyName,
  resolveIftikharAccountsManager,
  resolvePayrollVoucherSummaryForJournalEntry
};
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

const getPendingPayrollsForPeriod = async (month, year) => {
  const { month: m, year: y } = parsePeriod(month, year);
  return Payroll.find({
    month: m,
    year: y,
    status: { $in: PAYROLL_FINAL_APPROVED_STATUSES }
  }).populate({
    path: 'employee',
    select: 'placementCompany placementProject',
    populate: [{ path: 'placementCompany', select: 'name' }, { path: 'placementProject', select: 'name' }]
  });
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
  const apps = await PayrollPeriodPaymentApplication.find(q).select('payrollIds projectName companyName').lean();
  const map = new Map();
  apps.forEach((a) => (a.payrollIds || []).forEach((id) => map.set(String(id), a)));
  return map;
};

const scopeLabel = (companyName, projectName) => (projectName ? `${companyName} — ${projectName}` : companyName);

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
  const payrolls = payrollIds.length
    ? await Payroll.find({ _id: { $in: payrollIds }, status: { $in: PAYROLL_FINAL_APPROVED_STATUSES } })
    : filterPayrollsByProject(filterPayrollsByCompany(await getPendingPayrollsForPeriod(app.month, app.year), app.companyName), app.projectId);

  if (!payrolls.length) {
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
  if (!(app.payrollIds || []).length) app.payrollIds = ids;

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
  const payrolls = await Payroll.find({ _id: { $in: app.payrollIds || [] }, status: PAYROLL_FINANCE_APPROVED_STATUS });
  if (!payrolls.length) {
    throw Object.assign(new Error('No GM Finance-approved payrolls left in this payment'), { statusCode: 400 });
  }
  const paymentMethodLabel = app.paymentMeta?.paymentMethod === 'cash' ? 'Cash' : 'Bank Transfer';
  let paid = 0;
  const errors = [];
  for (const payroll of payrolls) {
    try {
      await payroll.markAsPaid(paymentMethodLabel);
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
  return { app, paid, failed: errors.length, errors };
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

const assertNoConflictingPaymentApplication = async (month, year, companyName, { excludeId = null, projectId = null, projectName = '' } = {}) => {
  const query = {
    month,
    year,
    companyName,
    projectId: projectId || null,
    workflowStatus: { $in: ['draft', 'pending_authority'] }
  };
  companyName = scopeLabel(companyName, projectName);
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
    excludeApplicationId = null
  } = options;

  const normalizedCompany = normalizeCompanyName(companyName);
  if (!normalizedCompany) {
    const err = new Error('Company is required for payroll payment');
    err.statusCode = 400;
    throw err;
  }

  const allPending = await getPendingPayrollsForPeriod(m, y);
  const companyPayrolls = filterPayrollsByCompany(allPending, normalizedCompany);
  const scoped = filterPayrollsByProject(companyPayrolls, projectId);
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
  // Skip employees already in another open payment (e.g. a project paid on its own, or the whole company)
  const taken = await payrollIdsInOtherOpenPayments(m, y, excludeApplicationId);
  const payrolls = scoped.filter((row) => !taken.has(String(row._id)));
  if (!payrolls.length) {
    const inOther = scoped.map((row) => taken.get(String(row._id))).find(Boolean);
    const err = new Error(inOther
      ? `All pending payrolls of ${label} are already in another open payment (${scopeLabel(inOther.companyName, inOther.projectName)}). Open, submit or delete that one first.`
      : `No pending AVP-approved payrolls to pay for ${label}`);
    err.statusCode = 400;
    throw err;
  }

  const paymentBreakdown = aggregatePayrollBreakdown(payrolls);
  // Keep payment amount identical to BPV bank+cash credits and bank letter total
  const amount = paymentBreakdown.netPayable;
  if (paymentBreakdown.grossSalary <= 0) {
    const err = new Error('Payroll gross salary must be greater than zero');
    err.statusCode = 400;
    throw err;
  }
  if (amount <= 0) {
    const err = new Error('Payroll net bank payment must be greater than zero');
    err.statusCode = 400;
    throw err;
  }

  const companyId = payrolls[0]?.employee?.placementCompany?._id
    || payrolls[0]?.employee?.placementCompany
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
  const costCenter = costCenterDoc._id;

  const periodLabel = `${MONTH_NAMES[m]} ${y}`;
  const isCash = paymentMethod === 'cash';
  const postingDate = paymentDate ? new Date(paymentDate) : new Date();
  const payRef = reference || `PAYROLL-${m}-${y}-${label.replace(/[\s—]+/g, '-').replace(/-+/g, '-').toUpperCase()}`;
  const narrationText = String(narration || '').trim();

  let journalLines = await buildDetailedPayrollPaymentLines({
    companyId,
    totals: paymentBreakdown,
    bankAccount,
    periodLabel,
    companyName: label
  });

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

    payingCostCenter = await require('./costCenterLink').mapFinanceCostCenterToCompany(costCenter, payingCompanyId);
    payingLines = [
      {
        account: payingRelatedParty._id,
        description: `Due from ${targetName} — payroll ${periodLabel} paid on their behalf`,
        debit: amount,
        department: 'hr'
      },
      {
        account: bankAccount._id,
        description: `Payroll ${periodLabel} — ${label} (${payrolls.length} employees)`,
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

const buildJournalPayloadFromContext = (ctx, { createdBy, submitted = false }) => {
  const isIntercompany = Boolean(ctx.payingLines);
  const stage = submitted ? 'pending GM Finance approval' : 'draft';
  const counts = `${ctx.payrolls.length} employees, gross ${ctx.paymentBreakdown.grossSalary.toLocaleString('en-PK')}, net ${ctx.amount.toLocaleString('en-PK')}`;
  const defaultDescription = isIntercompany
    ? `Payroll ${ctx.periodLabel} — ${ctx.label} (${counts}), paid by ${ctx.payingCompanyName} — ${stage}`
    : submitted
      ? `Payroll payment — ${ctx.periodLabel} — ${ctx.label} (${ctx.payrolls.length} employees, gross ${ctx.paymentBreakdown.grossSalary.toLocaleString('en-PK')}, net bank ${ctx.amount.toLocaleString('en-PK')}, pending GM Finance approval)`
      : `Payroll payment draft — ${ctx.periodLabel} — ${ctx.label} (${ctx.payrolls.length} employees, gross ${ctx.paymentBreakdown.grossSalary.toLocaleString('en-PK')}, net bank ${ctx.amount.toLocaleString('en-PK')})`;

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

  const ctx = await buildPayrollPaymentContext(month, year, { ...options, excludeApplicationId: draftId || null });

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

    await assertNoConflictingPaymentApplication(ctx.month, ctx.year, ctx.normalizedCompany, { excludeId: app._id, projectId: ctx.projectId, projectName: ctx.projectName });

    const { journalEntry: je, payingJournalEntry } = await syncPaymentVouchers(
      app,
      buildJournalPayloadFromContext(ctx, { createdBy, submitted: false })
    );

    app.amount = ctx.amount;
    app.employeeCount = ctx.payrolls.length;
    app.payrollIds = ctx.payrolls.map((row) => row._id);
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

  await assertNoConflictingPaymentApplication(ctx.month, ctx.year, ctx.normalizedCompany, { projectId: ctx.projectId, projectName: ctx.projectName });

  const payloads = buildJournalPayloadFromContext(ctx, { createdBy, submitted: false });
  const journalEntry = await createJournalFromPayload(payloads.main);
  const payingJournalEntry = payloads.paying ? await createJournalFromPayload(payloads.paying) : null;

  const app = await PayrollPeriodPaymentApplication.create({
    month: ctx.month,
    year: ctx.year,
    periodLabel: ctx.periodLabel,
    companyName: ctx.normalizedCompany,
    companyId: ctx.companyId || null,
    projectId: ctx.projectId || null,
    projectName: ctx.projectName || '',
    payingCompanyId: ctx.payingCompanyId,
    amount: ctx.amount,
    employeeCount: ctx.payrolls.length,
    payrollIds: ctx.payrolls.map((row) => row._id),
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
    excludeApplicationId: app._id,
    paymentMethod: paymentMethod || app.paymentMeta?.paymentMethod || 'bank_transfer',
    reference: reference || app.paymentMeta?.reference || '',
    narration: narration ?? app.paymentMeta?.narration ?? '',
    paymentDate: paymentDate || app.paymentMeta?.paymentDate,
    bankAccountId: bankAccountId || app.paymentMeta?.bankAccountId || null,
    costCenterId: costCenterId || app.paymentMeta?.costCenter || null,
    // undefined = keep the draft's paying company; '' / null = the payroll's own company
    payingCompanyId: payingCompanyId === undefined ? (app.payingCompanyId || null) : (payingCompanyId || null),
    createdBy: actorId || app.createdBy
  });

  const authorities = await resolvePayrollFinanceAuthorities({ financeControllerUser });
  const { journalEntry: je, payingJournalEntry } = await syncPaymentVouchers(
    app,
    buildJournalPayloadFromContext(ctx, { createdBy: actorId || app.createdBy, submitted: true })
  );

  app.amount = ctx.amount;
  app.employeeCount = ctx.payrolls.length;
  app.payrollIds = ctx.payrolls.map((row) => row._id);
  app.payingCompanyId = ctx.payingCompanyId;
  app.paymentMeta = {
    paymentMethod: ctx.paymentMethod,
    reference: ctx.payRef,
    narration: ctx.narrationText || undefined,
    paymentDate: ctx.postingDate,
    bankAccountId: ctx.bankAccount._id,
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
    periodLabel: app.periodLabel,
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

/** @deprecated Use savePayrollPeriodPaymentDraft + submitPayrollPeriodPaymentDraft */
const submitPayrollPeriodPayment = async (month, year, options = {}) => {
  const draft = await savePayrollPeriodPaymentDraft(month, year, options);
  return submitPayrollPeriodPaymentDraft(draft.application._id, options);
};

module.exports = {
  savePayrollPeriodPaymentDraft,
  submitPayrollPeriodPaymentDraft,
  deletePayrollPeriodPaymentDraft,
  submitPayrollPeriodPayment,
  populateApplication,
  recordAuthorityApproval,
  recordAuthorityRejection,
  finalizeApplication,
  markApplicationPaid,
  normalizeCompanyName,
  resolveIftikharAccountsManager,
  resolvePayrollVoucherSummaryForJournalEntry
};
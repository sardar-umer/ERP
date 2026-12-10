/**
 * EOBI payment (Finance). The month's salary vouchers credit EOBI Payable — Employee (2211-01) and Employer (2211-02);
 * this pays it: BPV / CPV DR 2211-01, DR 2211-02, CR Bank — Sr Manager Accounts (auto) then GM Finance signs.
 *
 * Unit of what is owed: a GM Finance-signed salary payment (PayrollPeriodPaymentApplication) of a company and month.
 * Its EOBI is in its voucher breakdown (held salaries included — their EOBI was booked too). An EOBI payment takes
 * one or more of them; a taken salary payment is never offered again.
 */
const mongoose = require('mongoose');
const JournalEntry = require('../models/finance/JournalEntry');
const Payroll = require('../models/hr/Payroll');
const PayrollPeriodPaymentApplication = require('../models/finance/PayrollPeriodPaymentApplication');
const EobiPaymentApplication = require('../models/finance/EobiPaymentApplication');
const FinanceHelper = require('./financeHelper');
const { resolveIftikharAccountsManager } = require('./payrollFinanceAuthorities');
const { getRequiredFinanceAuthoritySlots, matchUserToFinanceSlots } = require('./financeAuthoritySlots');
const { aggregatePayrollBreakdown } = require('./payrollBreakdown');
const { ensureEobiPayableAccounts } = require('./eobiPayableAccount');
const { withVoucherNarration } = require('./documentNarration');

const MONTH_NAMES = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September',
  'October', 'November', 'December'];
const OPEN_STATUSES = ['draft', 'pending_authority'];
const TAKEN_STATUSES = [...OPEN_STATUSES, 'fully_approved'];

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const idStr = (v) => String((v && typeof v === 'object' ? v._id : v) || '');
const httpError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

const parsePeriod = (month, year) => {
  const m = parseInt(month, 10);
  const y = parseInt(year, 10);
  if (!m || m < 1 || m > 12 || !y || y < 2020) throw httpError('Invalid month or year');
  return { month: m, year: y };
};

/** Payroll company of a salary payment (older payments may only carry the company name) */
const companyCache = new Map();
const companyIdOfSalaryPayment = async (app) => {
  if (app.companyId) return idStr(app.companyId);
  const key = String(app.companyName || '').trim();
  if (!key) return '';
  if (!companyCache.has(key)) {
    const co = await mongoose.model('PlacementCompany').findOne({ name: key }).select('_id').lean();
    companyCache.set(key, co ? String(co._id) : '');
  }
  return companyCache.get(key);
};

/** EOBI the salary payment's voucher booked (employee + employer share) */
const eobiOfSalaryPayment = async (app) => {
  let b = app.paymentMeta?.breakdown;
  if (!b || b.eobiEmployee == null) {
    const ids = [...(app.payrollIds || []), ...(app.heldPayrollIds || [])];
    const payrolls = ids.length ? await Payroll.find({ _id: { $in: ids } }).lean() : [];
    b = aggregatePayrollBreakdown(payrolls);
  }
  return {
    employeeShare: Math.round(Number(b.eobiEmployee) || 0),
    employerShare: Math.round(Number(b.eobiEmployer ?? b.eobiEmployerExpense) || 0)
  };
};

/** Salary payment ids already in an EOBI payment (open or signed), optionally ignoring one EOBI payment */
const takenSalaryPaymentIds = async (excludeId = null) => {
  const q = { workflowStatus: { $in: TAKEN_STATUSES } };
  if (excludeId) q._id = { $ne: excludeId };
  const apps = await EobiPaymentApplication.find(q).select('salaryPaymentIds').lean();
  return new Set(apps.flatMap((a) => (a.salaryPaymentIds || []).map(String)));
};

/**
 * Month × company overview: EOBI owed (signed salary payments not yet in an EOBI payment), salary payments still
 * waiting for GM Finance (their EOBI is not owed yet), and the EOBI payments made.
 */
async function listEobiPayables({ year = null } = {}) {
  const periodQ = year ? { year: parseInt(year, 10) } : {};
  const [salaryApps, eobiApps, taken] = await Promise.all([
    PayrollPeriodPaymentApplication.find({ ...periodQ, workflowStatus: { $in: ['draft', 'pending_authority', 'fully_approved'] } })
      .select('month year companyId companyName projectName isAdvance workflowStatus paymentMeta.breakdown payrollIds heldPayrollIds employeeCount journalEntryId')
      .populate('journalEntryId', 'entryNumber')
      .lean(),
    EobiPaymentApplication.find({ ...periodQ })
      .populate('journalEntryId', 'entryNumber status')
      .lean(),
    takenSalaryPaymentIds()
  ]);

  const rows = new Map();
  const rowOf = (month, y, companyId, companyName) => {
    const key = `${y}-${month}-${companyId}`;
    if (!rows.has(key)) {
      rows.set(key, {
        key,
        month,
        year: y,
        periodLabel: `${MONTH_NAMES[month]} ${y}`,
        companyId,
        companyName,
        owed: { employeeShare: 0, employerShare: 0, total: 0, employeeCount: 0, salaryPayments: [] },
        unsignedSalaryPayments: 0,
        eobiPayments: []
      });
    }
    return rows.get(key);
  };

  for (const app of salaryApps) {
    const companyId = await companyIdOfSalaryPayment(app);
    if (!companyId) continue;
    const row = rowOf(app.month, app.year, companyId, app.companyName);
    if (app.workflowStatus !== 'fully_approved') {
      row.unsignedSalaryPayments += 1;
      continue;
    }
    if (taken.has(String(app._id))) continue;
    const eobi = await eobiOfSalaryPayment(app);
    if (eobi.employeeShare + eobi.employerShare <= 0) continue;
    row.owed.employeeShare += eobi.employeeShare;
    row.owed.employerShare += eobi.employerShare;
    row.owed.total += eobi.employeeShare + eobi.employerShare;
    row.owed.salaryPayments.push({
      _id: app._id,
      label: [app.projectName, app.isAdvance ? 'Advance salary' : 'Salary'].filter(Boolean).join(' — '),
      voucherNumber: app.journalEntryId?.entryNumber || '',
      employeeShare: eobi.employeeShare,
      employerShare: eobi.employerShare
    });
  }

  eobiApps.forEach((app) => {
    const row = rowOf(app.month, app.year, idStr(app.companyId), app.companyName);
    row.eobiPayments.push({
      _id: app._id,
      workflowStatus: app.workflowStatus,
      amount: app.amount,
      employeeShare: app.employeeShare,
      employerShare: app.employerShare,
      employeeCount: app.employeeCount,
      voucherId: idStr(app.journalEntryId),
      voucherNumber: app.journalEntryId?.entryNumber || '',
      rejectionObservation: app.rejectionObservation || '',
      paymentMeta: app.paymentMeta || {},
      finalizedAt: app.finalizedAt || null,
      paidAt: app.paidAt || null,
      challanNumber: app.challanNumber || '',
      challanDate: app.challanDate || null,
      paidRemarks: app.paidRemarks || '',
      receipt: app.receipt?.path ? { path: app.receipt.path, originalName: app.receipt.originalName || app.receipt.filename } : null
    });
  });

  // Employees of what is owed: count payrolls with EOBI in those salary payments
  const result = [...rows.values()];
  for (const row of result) {
    if (!row.owed.salaryPayments.length) continue;
    const ids = await payrollIdsWithEobi(row.owed.salaryPayments.map((s) => s._id));
    row.owed.employeeCount = ids.length;
  }
  result.forEach((row) => {
    const posted = row.eobiPayments.filter((p) => p.workflowStatus === 'fully_approved');
    row.booked = {
      employeeShare: row.owed.employeeShare + row.eobiPayments.reduce((s, p) => s + (p.employeeShare || 0), 0),
      employerShare: row.owed.employerShare + row.eobiPayments.reduce((s, p) => s + (p.employerShare || 0), 0),
      employeeCount: row.owed.employeeCount + row.eobiPayments.reduce((s, p) => s + (p.employeeCount || 0), 0)
    };
    row.booked.total = row.booked.employeeShare + row.booked.employerShare;
    row.paidAmount = posted.filter((p) => p.paidAt).reduce((s, p) => s + (p.amount || 0), 0);
    row.outstanding = row.booked.total - row.paidAmount;
    row.awaitingMarkPaid = posted.filter((p) => !p.paidAt).length;
    row.status = row.eobiPayments.some((p) => p.workflowStatus === 'pending_authority')
      ? 'pending_approval'
      : row.eobiPayments.some((p) => p.workflowStatus === 'draft')
        ? 'draft'
        : row.owed.total > 0
          ? 'owed'
          : row.awaitingMarkPaid
            ? 'awaiting_mark_paid'
            : posted.length
            ? 'paid'
            : row.unsignedSalaryPayments ? 'salary_not_signed' : 'none';
  });
  return result
    .filter((row) => row.status !== 'none')
    .sort((a, b) => (b.year - a.year) || (b.month - a.month) || a.companyName.localeCompare(b.companyName));
}

/** Payroll ids (with EOBI) of the given salary payments — held salaries included */
async function payrollIdsWithEobi(salaryPaymentIds) {
  const apps = await PayrollPeriodPaymentApplication.find({ _id: { $in: salaryPaymentIds } })
    .select('payrollIds heldPayrollIds').lean();
  const ids = [...new Set(apps.flatMap((a) => [...(a.payrollIds || []), ...(a.heldPayrollIds || [])]).map(String))];
  if (!ids.length) return [];
  const rows = await Payroll.find({ _id: { $in: ids }, eobi: { $gt: 0 } }).select('_id').lean();
  return rows.map((r) => r._id);
}

/** Employees and their EOBI for a company and month: owed now, or of an EOBI payment */
async function listEobiEmployees({ month, year, companyId, eobiPaymentId = null }) {
  let salaryPaymentIds;
  if (eobiPaymentId) {
    const app = await EobiPaymentApplication.findById(eobiPaymentId).select('salaryPaymentIds').lean();
    if (!app) throw httpError('EOBI payment not found', 404);
    salaryPaymentIds = app.salaryPaymentIds || [];
  } else {
    salaryPaymentIds = (await owedSalaryPayments(month, year, companyId)).map((a) => a._id);
  }
  const ids = await payrollIdsWithEobi(salaryPaymentIds);
  const { resolveEobiEmployerContribution } = require('./payrollBreakdown');
  const payrolls = await Payroll.find({ _id: { $in: ids } })
    .populate('employee', 'firstName lastName employeeId idCard')
    .select('employee eobi netSalary isAdvancePayroll')
    .lean();
  return payrolls
    .map((p) => {
      const employeeShare = Math.round(Number(p.eobi) || 0);
      const employerShare = resolveEobiEmployerContribution(employeeShare);
      return {
        payrollId: p._id,
        employeeId: p.employee?.employeeId || '',
        name: [p.employee?.firstName, p.employee?.lastName].filter(Boolean).join(' '),
        cnic: p.employee?.idCard || '',
        employeeShare,
        employerShare,
        total: employeeShare + employerShare
      };
    })
    .sort((a, b) => String(a.employeeId).localeCompare(String(b.employeeId), undefined, { numeric: true }));
}

/** Signed salary payments of a company and month whose EOBI is not in any EOBI payment yet */
async function owedSalaryPayments(month, year, companyId, { excludeEobiPaymentId = null } = {}) {
  const { month: m, year: y } = parsePeriod(month, year);
  const [apps, taken] = await Promise.all([
    PayrollPeriodPaymentApplication.find({ month: m, year: y, workflowStatus: 'fully_approved' }).lean(),
    takenSalaryPaymentIds(excludeEobiPaymentId)
  ]);
  const out = [];
  for (const app of apps) {
    if (taken.has(String(app._id))) continue;
    if ((await companyIdOfSalaryPayment(app)) !== String(companyId)) continue;
    const eobi = await eobiOfSalaryPayment(app);
    if (eobi.employeeShare + eobi.employerShare <= 0) continue;
    out.push({ ...app, eobi });
  }
  return out;
}

async function resolveBankAccount(companyId, bankAccountId, paymentMethod) {
  const AccountResolver = require('./accountResolver');
  let bank = null;
  if (bankAccountId && mongoose.Types.ObjectId.isValid(String(bankAccountId))) {
    bank = await AccountResolver.mapAccountToCompany(companyId, bankAccountId);
    if (!bank) throw httpError('Selected bank or cash account was not found for this company.');
  }
  if (!bank) {
    bank = await AccountResolver.resolveSystemAccount(
      companyId,
      paymentMethod === 'cash' ? FinanceHelper.ACCOUNTS.CASH : FinanceHelper.ACCOUNTS.BANK
    );
  }
  if (!bank) throw httpError('Bank / cash account not found for this company. Select a pay-from account.');
  return bank;
}

async function resolveCostCenter(companyId, costCenterId) {
  if (!costCenterId || !mongoose.Types.ObjectId.isValid(String(costCenterId))) {
    throw httpError('Select a cost center for this EOBI payment');
  }
  const FinanceCostCenter = require('../models/finance/CostCenter');
  const cc = await FinanceCostCenter.findOne({ _id: costCenterId, companyId }).select('_id isActive').lean();
  if (!cc || cc.isActive === false) throw httpError('Selected cost center is not an active cost center of this company');
  return cc._id;
}

/** Everything an EOBI payment of a company and month is made of, and its voucher */
async function buildEobiPaymentContext(month, year, opts = {}) {
  const { month: m, year: y } = parsePeriod(month, year);
  const companyId = String(opts.companyId || '');
  if (!mongoose.Types.ObjectId.isValid(companyId)) throw httpError('Company is required');
  const company = await mongoose.model('PlacementCompany').findById(companyId).select('name').lean();
  if (!company) throw httpError('Company not found', 404);

  const salaryPayments = await owedSalaryPayments(m, y, companyId, { excludeEobiPaymentId: opts.excludeEobiPaymentId });
  if (!salaryPayments.length) {
    throw httpError(`No EOBI owed for ${company.name} — ${MONTH_NAMES[m]} ${y}: its salary vouchers are not signed by GM Finance yet, or their EOBI is already in an EOBI payment`);
  }
  const employeeShare = salaryPayments.reduce((s, a) => s + a.eobi.employeeShare, 0);
  const employerShare = salaryPayments.reduce((s, a) => s + a.eobi.employerShare, 0);
  const amount = employeeShare + employerShare;
  const payrollIds = await payrollIdsWithEobi(salaryPayments.map((a) => a._id));

  const paymentMethod = opts.paymentMethod === 'cash' ? 'cash' : (opts.paymentMethod || 'bank_transfer');
  const [{ employee: empAcc, employer: erAcc }, bank, costCenter] = await Promise.all([
    ensureEobiPayableAccounts(companyId),
    resolveBankAccount(companyId, opts.bankAccountId, paymentMethod),
    resolveCostCenter(companyId, opts.costCenterId)
  ]);

  const periodLabel = `${MONTH_NAMES[m]} ${y}`;
  const label = `EOBI ${periodLabel} — ${company.name}`;
  const reference = String(opts.reference || '').trim()
    || `EOBI-${m}-${y}-${company.name.replace(/[^A-Za-z0-9]+/g, '-').replace(/-+/g, '-').toUpperCase()}`.slice(0, 60);
  const narration = String(opts.narration || '').trim();
  const paymentDate = opts.paymentDate ? new Date(opts.paymentDate) : new Date();
  const lines = [
    { account: empAcc._id, description: `${label} — employee share (${payrollIds.length} employees)`, debit: round2(employeeShare), department: 'hr' },
    { account: erAcc._id, description: `${label} — employer share`, debit: round2(employerShare), department: 'hr' },
    { account: bank._id, description: `${paymentMethod === 'cash' ? 'Cash' : 'Bank'} payment — ${label}`, credit: round2(amount), department: 'hr' }
  ].filter((l) => (l.debit || l.credit) > 0).map((l) => ({ ...l, costCenter }));

  const stage = opts.submitted ? 'pending GM Finance approval' : 'draft';
  const journalPayload = withVoucherNarration({
    companyId,
    date: paymentDate,
    reference,
    description: `${label} (${payrollIds.length} employees; employee ${employeeShare.toLocaleString('en-PK')}, employer ${employerShare.toLocaleString('en-PK')}) — ${stage}`,
    department: 'hr',
    module: 'payroll',
    referenceType: 'payment',
    journalCode: 'BANK',
    voucherSeries: paymentMethod === 'cash' ? 'CPV' : 'BPV',
    costCenter,
    createdBy: opts.createdBy,
    lines
  }, narration);

  return {
    month: m,
    year: y,
    periodLabel,
    companyId,
    companyName: company.name,
    salaryPayments,
    payrollIds,
    employeeShare,
    employerShare,
    amount,
    paymentMeta: {
      paymentMethod,
      reference,
      narration: narration || undefined,
      paymentDate,
      bankAccountId: bank._id,
      costCenter
    },
    journalPayload
  };
}

const applyContextToApp = (app, ctx) => {
  app.salaryPaymentIds = ctx.salaryPayments.map((a) => a._id);
  app.payrollIds = ctx.payrollIds;
  app.employeeCount = ctx.payrollIds.length;
  app.employeeShare = ctx.employeeShare;
  app.employerShare = ctx.employerShare;
  app.amount = ctx.amount;
  app.paymentMeta = ctx.paymentMeta;
};

const syncVoucher = async (app, payload) => {
  const je = await JournalEntry.findById(app.journalEntryId);
  if (!je || je.status !== 'draft') throw httpError('The EOBI voucher draft is missing or no longer editable');
  if (String(je.voucherSeries || '') !== String(payload.voucherSeries || '')) {
    // Bank ↔ cash changes the series (its own numbering): make the voucher again
    je.status = 'cancelled';
    await je.save();
    const fresh = await FinanceHelper.createDraftJournalEntry(payload);
    app.journalEntryId = fresh._id;
    return fresh;
  }
  Object.assign(je, {
    date: payload.date,
    reference: payload.reference,
    description: payload.description,
    voucherSeries: payload.voucherSeries,
    costCenter: payload.costCenter || null,
    lines: payload.lines
  });
  await je.save();
  return je;
};

/** One open EOBI payment per company and month: what is owed goes on it */
async function assertNoOpenEobiPayment(month, year, companyId, excludeId = null) {
  const q = { month, year, companyId, workflowStatus: { $in: OPEN_STATUSES } };
  if (excludeId) q._id = { $ne: excludeId };
  const open = await EobiPaymentApplication.findOne(q).select('workflowStatus').lean();
  if (open) {
    throw httpError(open.workflowStatus === 'draft'
      ? 'A draft EOBI payment for this company and month already exists. Open, submit or delete it first.'
      : 'An EOBI payment for this company and month is already waiting for GM Finance approval.');
  }
}

async function saveEobiPaymentDraft(month, year, opts = {}) {
  const draftId = opts.draftId || null;
  if (!draftId && mongoose.Types.ObjectId.isValid(String(opts.companyId || ''))) {
    const { month: m, year: y } = parsePeriod(month, year);
    await assertNoOpenEobiPayment(m, y, opts.companyId);
  }
  const ctx = await buildEobiPaymentContext(month, year, { ...opts, excludeEobiPaymentId: draftId });
  if (draftId) {
    const app = await EobiPaymentApplication.findById(draftId);
    if (!app) throw httpError('Draft EOBI payment not found', 404);
    if (app.workflowStatus !== 'draft') throw httpError('Only a draft EOBI payment can be changed');
    if (String(app.companyId) !== ctx.companyId || app.month !== ctx.month || app.year !== ctx.year) {
      throw httpError('Company / month cannot be changed on an existing draft');
    }
    await assertNoOpenEobiPayment(ctx.month, ctx.year, ctx.companyId, app._id);
    await syncVoucher(app, ctx.journalPayload);
    applyContextToApp(app, ctx);
    await app.save();
    return { application: app, ctx };
  }
  await assertNoOpenEobiPayment(ctx.month, ctx.year, ctx.companyId);
  const je = await FinanceHelper.createDraftJournalEntry(ctx.journalPayload);
  const app = new EobiPaymentApplication({
    month: ctx.month,
    year: ctx.year,
    periodLabel: ctx.periodLabel,
    companyId: ctx.companyId,
    companyName: ctx.companyName,
    journalEntryId: je._id,
    workflowStatus: 'draft',
    createdBy: opts.createdBy
  });
  applyContextToApp(app, ctx);
  await app.save();
  return { application: app, ctx };
}

async function submitEobiPaymentDraft(draftId, opts = {}) {
  const fc = opts.financeControllerUser;
  if (!fc || !mongoose.Types.ObjectId.isValid(String(fc))) throw httpError('GM Finance is required');
  const app = await EobiPaymentApplication.findById(draftId);
  if (!app) throw httpError('Draft EOBI payment not found', 404);
  if (app.workflowStatus !== 'draft') throw httpError('Only a draft EOBI payment can be submitted');
  const meta = app.paymentMeta || {};
  const ctx = await buildEobiPaymentContext(app.month, app.year, {
    companyId: app.companyId,
    paymentMethod: opts.paymentMethod || meta.paymentMethod,
    reference: opts.reference ?? meta.reference,
    narration: opts.narration ?? meta.narration,
    paymentDate: opts.paymentDate || meta.paymentDate,
    bankAccountId: opts.bankAccountId || meta.bankAccountId,
    costCenterId: opts.costCenterId || meta.costCenter,
    excludeEobiPaymentId: app._id,
    createdBy: opts.actorId || app.createdBy,
    submitted: true
  });
  await syncVoucher(app, ctx.journalPayload);
  applyContextToApp(app, ctx);
  const iftikhar = await resolveIftikharAccountsManager().catch(() => null);
  app.financeApprovalAuthorities = { accountsManagerUser: iftikhar?._id || null, financeControllerUser: fc };
  app.financeAuthorityApprovals = iftikhar?._id
    ? [{
      authorityKey: 'accountsManagerUser',
      authorityLabel: 'Sr Manager Accounts',
      approver: iftikhar._id,
      decision: 'approved',
      approvedAt: new Date(),
      comments: 'Sr Manager Accounts — auto-approved on submission'
    }]
    : [];
  app.workflowStatus = 'pending_authority';
  app.rejectionObservation = '';
  await app.save();
  return { application: app, ctx };
}

async function deleteEobiPaymentDraft(draftId) {
  const app = await EobiPaymentApplication.findById(draftId);
  if (!app) throw httpError('Draft EOBI payment not found', 404);
  if (app.workflowStatus !== 'draft') throw httpError('Only a draft EOBI payment can be deleted');
  const je = await JournalEntry.findById(app.journalEntryId);
  if (je && je.status === 'draft') {
    je.status = 'cancelled';
    await je.save();
  }
  await EobiPaymentApplication.deleteOne({ _id: app._id });
  return app;
}

const populateEobiPayment = (query) => EobiPaymentApplication.findOne(query)
  .populate('journalEntryId')
  .populate('financeApprovalAuthorities.accountsManagerUser', 'firstName lastName email digitalSignature')
  .populate('financeApprovalAuthorities.financeControllerUser', 'firstName lastName email digitalSignature')
  .populate('financeAuthorityApprovals.approver', 'firstName lastName email digitalSignature')
  .populate('createdBy', 'firstName lastName email');

/** All signatures done: post the voucher (EOBI Payable cleared, bank credited) */
async function finalizeEobiPayment(app, userId) {
  const je = await JournalEntry.findById(app.journalEntryId);
  if (!je) throw httpError('The EOBI voucher is missing');
  if (je.status === 'draft') {
    await je.post(userId);
    const GeneralLedger = require('../models/finance/GeneralLedger');
    if (!(await GeneralLedger.countDocuments({ journalEntry: je._id }))) {
      await FinanceHelper.postToGeneralLedger(je._id);
    }
  } else if (je.status !== 'posted') {
    throw httpError(`The EOBI voucher cannot be posted from status ${je.status}`);
  }
  app.workflowStatus = 'fully_approved';
  app.finalizedAt = new Date();
  app.rejectionObservation = '';
  await app.save();
  return app;
}

async function recordEobiAuthorityApproval(app, user, comments = '') {
  if (app.workflowStatus !== 'pending_authority') throw httpError('This EOBI payment is not waiting for approval');
  const slots = getRequiredFinanceAuthoritySlots(app);
  if (!slots.length) throw httpError('Finance approval authorities are not set on this EOBI payment');
  const matched = matchUserToFinanceSlots(slots, user);
  if (!matched.length) throw httpError('You are not assigned as a finance authority for this EOBI payment', 403);
  const approvals = [...(app.financeAuthorityApprovals || [])];
  const done = new Set(approvals.filter((a) => a.decision !== 'rejected').map((a) => String(a.authorityKey || '')));
  const toApprove = matched.filter((s) => !done.has(s.key));
  if (!toApprove.length) throw httpError('You have already approved your assigned finance authority slot');
  const now = new Date();
  toApprove.forEach((slot) => approvals.push({
    authorityKey: slot.key,
    authorityLabel: slot.label,
    approver: user._id || user.id,
    decision: 'approved',
    approvedAt: now,
    comments
  }));
  app.financeAuthorityApprovals = approvals;
  await app.save();
  const approvedNow = new Set(approvals.filter((a) => a.decision !== 'rejected').map((a) => String(a.authorityKey || '')));
  const remaining = slots.filter((s) => !approvedNow.has(s.key)).length;
  if (remaining === 0) await finalizeEobiPayment(app, user._id || user.id);
  return { remaining, finalized: remaining === 0 };
}

/** GM Finance returns it: back to draft (same voucher number) for Sr Manager Accounts to correct and resubmit */
async function recordEobiAuthorityRejection(app, user, comments = '') {
  if (app.workflowStatus !== 'pending_authority') throw httpError('This EOBI payment is not waiting for approval');
  const observation = String(comments || '').trim();
  if (!observation) throw httpError('Rejection observation is required');
  const slots = getRequiredFinanceAuthoritySlots(app);
  if (!matchUserToFinanceSlots(slots, user).length) {
    throw httpError('You are not assigned as a finance authority for this EOBI payment', 403);
  }
  const by = user._id || user.id;
  app.workflowStatus = 'draft';
  app.rejectionObservation = observation;
  app.returnHistory = [...(app.returnHistory || []), { observation, by, at: new Date() }];
  app.financeAuthorityApprovals = [];
  await app.save();
  return app;
}

/**
 * Finance confirms EOBI received the money: challan / PSID number and date, optional bank receipt
 * (also attached to the EOBI voucher). Only after GM Finance approved (BPV posted); once only.
 */
async function markEobiPaymentPaid(app, { challanNumber, challanDate, remarks = '', receipt = null, user }) {
  if (app.workflowStatus !== 'fully_approved') throw httpError('Only an EOBI payment approved by GM Finance (BPV posted) can be marked as paid');
  if (app.paidAt) throw httpError('This EOBI payment is already marked as paid');
  const psid = String(challanNumber || '').trim();
  if (!psid) throw httpError('Challan / PSID number is required');
  const date = challanDate ? new Date(challanDate) : null;
  if (!date || Number.isNaN(date.getTime())) throw httpError('Payment date (as on the challan) is required');
  const dup = await EobiPaymentApplication.findOne({ _id: { $ne: app._id }, challanNumber: psid }).select('companyName periodLabel').lean();
  if (dup) throw httpError(`Challan / PSID ${psid} is already used on the EOBI payment of ${dup.companyName} — ${dup.periodLabel}`);
  const by = user?._id || user?.id || null;
  app.paidAt = new Date();
  app.paidBy = by;
  app.challanNumber = psid;
  app.challanDate = date;
  app.paidRemarks = String(remarks || '').trim();
  if (receipt) await attachEobiReceipt(app, receipt, by, { save: false });
  await app.save();
  return app;
}

/** Add or replace the bank receipt of an EOBI payment; it is also attached to the EOBI voucher */
async function attachEobiReceipt(app, file, by, { save = true } = {}) {
  app.receipt = {
    filename: file.filename,
    originalName: file.originalname,
    path: `/uploads/finance/${file.filename}`,
    size: file.size,
    mimetype: file.mimetype,
    uploadedAt: new Date(),
    uploadedBy: by
  };
  const je = await JournalEntry.findById(app.journalEntryId);
  if (je) {
    je.attachments = [...(je.attachments || []), {
      filename: file.filename,
      originalName: file.originalname,
      path: `/uploads/finance/${file.filename}`,
      uploadedBy: by,
      uploadedAt: new Date(),
      size: file.size,
      mimetype: file.mimetype
    }];
    await je.save();
  }
  if (save) await app.save();
  return app;
}

module.exports = {
  markEobiPaymentPaid,
  attachEobiReceipt,
  listEobiPayables,
  listEobiEmployees,
  saveEobiPaymentDraft,
  submitEobiPaymentDraft,
  deleteEobiPaymentDraft,
  populateEobiPayment,
  recordEobiAuthorityApproval,
  recordEobiAuthorityRejection,
  finalizeEobiPayment
};

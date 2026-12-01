/**
 * Finance payment flow for CEO-approved Manual Salary sheets.
 * Pattern mirrors payroll period payments (draft BPV → finance authority → post → Paid).
 */

const mongoose = require('mongoose');
const ManualSalary = require('../models/hr/ManualSalary');
const ManualSalaryPaymentApplication = require('../models/finance/ManualSalaryPaymentApplication');
const JournalEntry = require('../models/finance/JournalEntry');
const Account = require('../models/finance/Account');
const FinanceHelper = require('./financeHelper');
const { acct, co } = require('./financePosting');
const { resolveIftikharAccountsManager } = require('./payrollFinanceAuthorities');
const {
  getRequiredFinanceAuthoritySlots,
  matchUserToFinanceSlots
} = require('./financeAuthoritySlots');
const { withVoucherNarration } = require('./documentNarration');

const MONTH_NAMES = [
  '', 'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

// Records reach Finance when GM HR approves them (AVP Taj and Audit removed 2026-11-23; older records came via Audit)
const PENDING_FINANCE_STATUSES = ['Pending Finance'];
const PAYABLE_STATUSES = [...PENDING_FINANCE_STATUSES];
/** GM Finance signed the voucher; the records become Paid when Finance clicks "Mark as Paid" */
const FINANCE_APPROVED_STATUS = 'GM Finance Approved';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Payments are made per company, or per company + project (like monthly payroll). A manual salary's project is the
 * text HR typed, so projects are compared loosely ("SGC Head Office" = "sgc-head office").
 */
const normProject = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const idStr = (v) => String((v && typeof v === 'object' ? v._id : v) || '');
const scopeLabelOf = (companyName, projectName) => (projectName ? `${companyName} — ${projectName}` : companyName);
const OPEN_STATUSES = ['draft', 'pending_authority'];

/** Manual salary ids already on another open (draft / pending approval) payment of the period → that payment */
async function recordsInOtherOpenPayments(month, year, excludeId = null) {
  const q = { month, year, workflowStatus: { $in: OPEN_STATUSES } };
  if (excludeId) q._id = { $ne: excludeId };
  const apps = await ManualSalaryPaymentApplication.find(q).select('manualSalaryIds companyName projectName workflowStatus').lean();
  const map = new Map();
  apps.forEach((a) => (a.manualSalaryIds || []).forEach((id) => map.set(String(id), a)));
  return map;
}

const parsePeriod = (month, year) => {
  const m = parseInt(month, 10);
  const y = parseInt(year, 10);
  if (!m || m < 1 || m > 12 || !y) {
    const err = new Error('Invalid month or year');
    err.statusCode = 400;
    throw err;
  }
  return { month: m, year: y, periodLabel: `${MONTH_NAMES[m]} ${y}` };
};

const actorSig = (user) =>
  user?.digitalSignature
  || (user?.firstName ? `${user.firstName} ${user.lastName || ''}`.trim() : user?.email || '');

async function listManualSalaryFinanceQueue() {
  const rows = await ManualSalary.aggregate([
    {
      $match: {
        workflowStatus: {
          $in: [...PENDING_FINANCE_STATUSES, 'Payment Pending', FINANCE_APPROVED_STATUS, 'Paid']
        }
      }
    },
    {
      $group: {
        _id: { month: '$month', year: '$year' },
        totalRecords: { $sum: 1 },
        pendingFinance: {
          $sum: {
            $cond: [{ $in: ['$workflowStatus', PENDING_FINANCE_STATUSES] }, 1, 0]
          }
        },
        paymentPending: {
          $sum: { $cond: [{ $eq: ['$workflowStatus', 'Payment Pending'] }, 1, 0] }
        },
        paid: {
          $sum: { $cond: [{ $eq: ['$workflowStatus', 'Paid'] }, 1, 0] }
        },
        financeApproved: {
          $sum: { $cond: [{ $eq: ['$workflowStatus', FINANCE_APPROVED_STATUS] }, 1, 0] }
        },
        pendingAmount: {
          $sum: {
            $cond: [
              { $in: ['$workflowStatus', PENDING_FINANCE_STATUSES] },
              { $ifNull: ['$netPayable', 0] },
              0
            ]
          }
        },
        paymentPendingAmount: {
          $sum: {
            $cond: [
              { $eq: ['$workflowStatus', 'Payment Pending'] },
              { $ifNull: ['$netPayable', 0] },
              0
            ]
          }
        },
        paidAmount: {
          $sum: {
            $cond: [
              { $eq: ['$workflowStatus', 'Paid'] },
              { $ifNull: ['$netPayable', 0] },
              0
            ]
          }
        }
      }
    },
    { $sort: { '_id.year': -1, '_id.month': -1 } }
  ]);

  const draftApps = await ManualSalaryPaymentApplication.find({
    workflowStatus: 'draft',
    month: { $in: rows.map((r) => r._id.month) },
    year: { $in: rows.map((r) => r._id.year) }
  }).select('month year').lean();
  const draftKeys = new Set(draftApps.map((a) => `${a.month}-${a.year}`));

  return rows.map((r) => {
    const month = r._id.month;
    const year = r._id.year;
    let status = 'pending_payment';
    if (r.paymentPending > 0) status = 'payment_pending';
    else if (draftKeys.has(`${month}-${year}`)) status = 'draft_payment';
    else if (r.pendingFinance > 0) status = 'pending_payment';
    else if (r.financeApproved > 0) status = 'finance_approved';
    else if (r.paid > 0) status = 'paid';
    return {
      month,
      year,
      periodLabel: `${MONTH_NAMES[month]} ${year}`,
      totalRecords: r.totalRecords,
      pendingFinance: r.pendingFinance,
      paymentPending: r.paymentPending,
      paid: r.paid,
      financeApproved: r.financeApproved,
      pendingAmount: round2(r.pendingAmount),
      paymentPendingAmount: round2(r.paymentPendingAmount),
      paidAmount: round2(r.paidAmount),
      status
    };
  });
}

async function getManualSalaryFinancePeriodDetail(month, year) {
  const { month: m, year: y, periodLabel } = parsePeriod(month, year);
  const records = await ManualSalary.find({ month: m, year: y })
    .populate('ceoApprovedBy', 'firstName lastName email')
    .populate('assignedHod', 'firstName lastName')
    .populate('assignedAvp', 'firstName lastName')
    .sort({ name: 1 })
    .lean();

  const paymentApps = await ManualSalaryPaymentApplication.find({ month: m, year: y })
    .populate('journalEntryId', 'entryNumber status voucherSeries')
    .populate('financeApprovalAuthorities.financeControllerUser', 'firstName lastName email')
    .populate('financeApprovalAuthorities.accountsManagerUser', 'firstName lastName email')
    .sort({ createdAt: -1 })
    .lean();

  const summary = {
    employeeCount: records.length,
    pendingFinanceCount: records.filter((r) => PAYABLE_STATUSES.includes(r.workflowStatus)).length,
    paymentPendingCount: records.filter((r) => r.workflowStatus === 'Payment Pending').length,
    paidCount: records.filter((r) => r.workflowStatus === 'Paid').length,
    financeApprovedCount: records.filter((r) => r.workflowStatus === FINANCE_APPROVED_STATUS).length,
    totalNetPayable: round2(records.reduce((s, r) => s + (Number(r.netPayable) || 0), 0)),
    pendingNetPayable: round2(
      records
        .filter((r) => PAYABLE_STATUSES.includes(r.workflowStatus))
        .reduce((s, r) => s + (Number(r.netPayable) || 0), 0)
    )
  };

  const draftPayment = paymentApps.find((a) => a.workflowStatus === 'draft') || null;
  const pendingPayment = paymentApps.find((a) => a.workflowStatus === 'pending_authority') || null;

  // One entry per company + project scope ('' project = company-wide payment)
  const byScope = new Map();
  paymentApps.forEach((a) => {
    const key = `${idStr(a.companyId)}|${normProject(a.projectName)}`;
    if (!byScope.has(key)) byScope.set(key, []);
    byScope.get(key).push(a);
  });
  const companyPayments = [...byScope.values()].map((apps) => ({
    companyId: idStr(apps[0].companyId),
    companyName: apps[0].companyName || '',
    projectName: apps[0].projectName || '',
    draftPayment: apps.find((a) => a.workflowStatus === 'draft') || null,
    pendingPayment: apps.find((a) => a.workflowStatus === 'pending_authority') || null,
    latestApproval: apps.find((a) => a.workflowStatus === 'fully_approved') || null,
    latestRejection: apps.find((a) => a.workflowStatus === 'rejected') || null
  }));

  const openByRecord = new Map();
  paymentApps.filter((a) => OPEN_STATUSES.includes(a.workflowStatus))
    .forEach((a) => (a.manualSalaryIds || []).forEach((id) => openByRecord.set(String(id), {
      _id: a._id, workflowStatus: a.workflowStatus, companyName: a.companyName, projectName: a.projectName || ''
    })));

  return {
    month: m,
    year: y,
    periodLabel,
    records: records.map((r) => ({ ...r, openPayment: openByRecord.get(String(r._id)) || null })),
    paymentApps,
    draftPayment,
    pendingPayment,
    companyPayments,
    summary
  };
}

/** Salaries expense of the salary company; bank / cash of the paying company (the same company unless intercompany) */
async function resolvePaymentAccounts(companyId, payingCompanyId, bankAccountId, paymentMethod) {
  const A = acct(companyId);
  const expense = await A.resolve(FinanceHelper.ACCOUNTS.EXPENSE_SALARIES);
  if (!expense) {
    const err = new Error('Salaries expense account (5002) not found for this company');
    err.statusCode = 400;
    throw err;
  }
  const AccountResolver = require('./accountResolver');
  let bank = null;
  if (bankAccountId && mongoose.Types.ObjectId.isValid(String(bankAccountId))) {
    bank = await AccountResolver.mapAccountToCompany(payingCompanyId, bankAccountId);
    if (!bank) {
      const err = new Error('Selected bank or cash account was not found for the paying company.');
      err.statusCode = 400;
      throw err;
    }
  }
  if (!bank) {
    bank = await AccountResolver.resolveSystemAccount(
      payingCompanyId,
      paymentMethod === 'cash' ? FinanceHelper.ACCOUNTS.CASH : FinanceHelper.ACCOUNTS.BANK
    ) || await Account.findOne({ companyId: co(payingCompanyId) || payingCompanyId, type: 'Asset', isActive: true });
  }
  if (!bank) {
    const err = new Error('Bank / cash account not found. Select a pay-from account.');
    err.statusCode = 400;
    throw err;
  }
  return { expense, bank };
}

async function buildManualSalaryPaymentContext(month, year, opts = {}) {
  const { month: m, year: y, periodLabel } = parsePeriod(month, year);

  // Scope: the records' company (required), optionally one project of it
  const companyId = idStr(opts.companyId);
  if (!companyId || !mongoose.Types.ObjectId.isValid(companyId)) {
    const err = new Error('Select the company whose manual salaries this payment is for');
    err.statusCode = 400;
    throw err;
  }
  const PlacementCompany = require('../models/hr/Company');
  const companyDoc = await PlacementCompany.findById(companyId).select('name').lean();
  if (!companyDoc) {
    const err = new Error('Company not found');
    err.statusCode = 400;
    throw err;
  }
  const projectName = String(opts.projectName || '').trim();
  const scopeLabel = scopeLabelOf(companyDoc.name, projectName);

  const inOther = await recordsInOtherOpenPayments(m, y, opts.excludeAppId || null);
  const records = (await ManualSalary.find({
    month: m,
    year: y,
    companyId,
    workflowStatus: { $in: PAYABLE_STATUSES }
  })).filter((r) => (!projectName || normProject(r.project) === normProject(projectName))
    && !inOther.has(String(r._id)));
  if (!records.length) {
    const err = new Error(`No manual salaries of ${scopeLabel} are waiting for payment in ${periodLabel}`);
    err.statusCode = 400;
    throw err;
  }

  // Finance rule: every payable carries a cost center — one of this company's active Finance cost centers
  const costCenterId = idStr(opts.costCenterId);
  if (!costCenterId || !mongoose.Types.ObjectId.isValid(costCenterId)) {
    const err = new Error('Select a cost center for this manual salary payment');
    err.statusCode = 400;
    throw err;
  }
  const FinanceCostCenter = require('../models/finance/CostCenter');
  const costCenterDoc = await FinanceCostCenter.findOne({ _id: costCenterId, companyId }).select('_id isActive').lean();
  if (!costCenterDoc || costCenterDoc.isActive === false) {
    const err = new Error(`Selected cost center is not an active cost center of ${companyDoc.name}`);
    err.statusCode = 400;
    throw err;
  }
  const costCenter = costCenterDoc._id;

  const netTotal = round2(records.reduce((s, r) => s + (Number(r.netPayable) || 0), 0));
  const grossTotal = round2(records.reduce((s, r) => s + (Number(r.grossSalary) || 0), 0));
  if (netTotal <= 0) {
    const err = new Error('Net payable total must be greater than zero');
    err.statusCode = 400;
    throw err;
  }

  // Another company may pay these salaries from its own bank (intercompany); default is the salary company itself
  let payingCompanyId = companyId;
  let payingCompanyName = companyDoc.name;
  const wantedPayer = idStr(opts.payingCompanyId);
  if (wantedPayer && wantedPayer !== companyId) {
    const payer = mongoose.Types.ObjectId.isValid(wantedPayer)
      ? await PlacementCompany.findById(wantedPayer).select('name').lean()
      : null;
    if (!payer) {
      const err = new Error('Paying company not found');
      err.statusCode = 400;
      throw err;
    }
    payingCompanyId = wantedPayer;
    payingCompanyName = payer.name;
  }
  const isIntercompany = payingCompanyId !== companyId;

  const paymentMethod = opts.paymentMethod || 'bank_transfer';
  const { expense, bank } = await resolvePaymentAccounts(companyId, payingCompanyId, opts.bankAccountId, paymentMethod);
  const paymentDate = opts.paymentDate ? new Date(opts.paymentDate) : new Date();
  const narration = String(opts.narration || `Manual salary payment — ${periodLabel} — ${scopeLabel}`).slice(0, 500);
  const reference = String(opts.reference || '').trim()
    || `MSAL-${m}-${y}-${scopeLabel.replace(/[^A-Za-z0-9]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').toUpperCase()}`.slice(0, 80);
  const submitted = Boolean(opts.submitted);

  const lines = [
    {
      account: expense._id,
      description: `Manual salary expense — ${periodLabel} — ${scopeLabel} (${records.length} employees)`,
      debit: netTotal,
      credit: 0,
      costCenter
    },
    {
      account: bank._id,
      description: `Manual salary payment — ${periodLabel} — ${scopeLabel}`,
      debit: 0,
      credit: netTotal,
      costCenter
    }
  ];

  // Intercompany, like payroll: 1) salary company JV: DR salaries, CR Payable to Related Parties → paying company;
  // 2) paying company BPV/CPV: DR Payable to Related Parties → salary company, CR bank. Both related-party accounts
  // must already exist in the Chart of Accounts; nothing is auto-created.
  let payingLines = null;
  let payingCostCenter = null;
  if (isIntercompany) {
    const { findExistingRelatedPartyAccount } = require('./financePosting');
    const [ownRelatedParty, payingRelatedParty] = await Promise.all([
      findExistingRelatedPartyAccount(companyId, payingCompanyName),
      findExistingRelatedPartyAccount(payingCompanyId, companyDoc.name)
    ]);
    if (!ownRelatedParty) {
      const err = new Error(`${companyDoc.name} needs a Payable to Related Parties account for ${payingCompanyName}. Set it up in Chart of Accounts — nothing is auto-created.`);
      err.statusCode = 400;
      throw err;
    }
    if (!payingRelatedParty) {
      const err = new Error(`${payingCompanyName} needs a Payable to Related Parties account for ${companyDoc.name}. Set it up in Chart of Accounts — nothing is auto-created.`);
      err.statusCode = 400;
      throw err;
    }
    lines[1] = {
      ...lines[1],
      account: ownRelatedParty._id,
      description: `Due to ${payingCompanyName} — manual salary ${periodLabel} paid on our behalf`
    };
    payingCostCenter = await require('./costCenterLink').mapFinanceCostCenterToCompany(costCenter, payingCompanyId);
    payingLines = [
      {
        account: payingRelatedParty._id,
        description: `Due from ${companyDoc.name} — manual salary ${periodLabel} paid on their behalf`,
        debit: netTotal,
        credit: 0
      },
      {
        account: bank._id,
        description: `Manual salary ${periodLabel} — ${scopeLabel} (${records.length} employees)`,
        debit: 0,
        credit: netTotal
      }
    ].map((line) => ({ ...line, costCenter: payingCostCenter }));
  }

  const stage = submitted ? 'pending GM Finance approval' : 'draft';
  const description = isIntercompany
    ? `Manual salary ${periodLabel} — ${scopeLabel} (${records.length} employees, net ${netTotal.toLocaleString('en-PK')}), paid by ${payingCompanyName} — ${stage}`
    : submitted
      ? `Manual salary payment — ${periodLabel} — ${scopeLabel} (${records.length} employees, pending GM Finance approval)`
      : `Manual salary payment draft — ${periodLabel} — ${scopeLabel} (${records.length} employees)`;
  const paymentSeries = paymentMethod === 'cash' ? 'CPV' : 'BPV';

  const journalPayload = withVoucherNarration({
    date: paymentDate,
    description,
    reference,
    module: 'payroll',
    // The salary company's bank is not used when another company pays, so its side is a JV
    voucherSeries: isIntercompany ? 'JV' : paymentSeries,
    payingCompanyId: isIntercompany ? payingCompanyId : null,
    companyId,
    costCenter,
    status: 'draft',
    lines,
    createdBy: opts.actorId || opts.createdBy,
    customMeta: {
      source: 'manual_salary',
      month: m,
      year: y,
      periodLabel,
      companyName: companyDoc.name,
      projectName
    }
  }, narration);

  const payingJournalPayload = isIntercompany
    ? withVoucherNarration({
      date: paymentDate,
      description: `Manual salary ${periodLabel} paid on behalf of ${scopeLabel} (${records.length} employees, net ${netTotal.toLocaleString('en-PK')}) — ${stage}`,
      reference,
      module: 'payroll',
      voucherSeries: paymentSeries,
      payingCompanyId: null,
      companyId: payingCompanyId,
      costCenter: payingCostCenter || null,
      status: 'draft',
      lines: payingLines,
      createdBy: opts.actorId || opts.createdBy,
      customMeta: {
        source: 'manual_salary',
        month: m,
        year: y,
        periodLabel,
        companyName: companyDoc.name,
        projectName,
        paidOnBehalfOf: companyDoc.name
      }
    }, narration)
    : null;

  return {
    month: m,
    year: y,
    periodLabel,
    records,
    netTotal,
    grossTotal,
    companyId,
    companyName: companyDoc.name,
    projectName,
    scopeLabel,
    costCenter,
    paymentMethod,
    paymentDate,
    narration,
    reference,
    bank,
    payingCompanyId: isIntercompany ? payingCompanyId : null,
    payingCompanyName: isIntercompany ? payingCompanyName : '',
    journalPayload,
    payingJournalPayload
  };
}

const applyManualSalaryJournalPayload = async (journalEntry, payload) => {
  journalEntry.companyId = payload.companyId;
  journalEntry.date = payload.date;
  journalEntry.reference = payload.reference;
  journalEntry.description = payload.description;
  journalEntry.module = payload.module;
  journalEntry.voucherSeries = payload.voucherSeries;
  journalEntry.lines = payload.lines;
  journalEntry.customMeta = payload.customMeta;
  journalEntry.costCenter = payload.costCenter || null;
  journalEntry.payingCompanyId = payload.payingCompanyId || null;
  await journalEntry.save();
  return journalEntry;
};

const createManualSalaryJournal = async (payload) => {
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
 * Bring a draft payment's vouchers in line with the context: the salary company's voucher (journalEntryId) and, when
 * another company pays, its BPV/CPV (payingJournalEntryId). A voucher whose series or company changes (BPV → JV when
 * another company starts paying) is cancelled and made again, since its number belongs to its series.
 */
const syncManualSalaryVouchers = async (app, ctx) => {
  const main = ctx.journalPayload;
  let je = app.journalEntryId ? await JournalEntry.findById(app.journalEntryId) : null;
  if (!je || je.status !== 'draft') {
    const err = new Error('Linked BPV draft is missing or no longer editable');
    err.statusCode = 400;
    throw err;
  }
  if (String(je.voucherSeries || '') !== String(main.voucherSeries || '')
    || String(je.companyId || '') !== String(main.companyId || '')) {
    await cancelDraftJournal(je._id);
    je = await createManualSalaryJournal(main);
    app.journalEntryId = je._id;
  } else {
    await applyManualSalaryJournalPayload(je, main);
  }

  const paying = ctx.payingJournalPayload;
  let payingJe = app.payingJournalEntryId ? await JournalEntry.findById(app.payingJournalEntryId) : null;
  if (paying) {
    if (payingJe && payingJe.status === 'draft'
      && String(payingJe.voucherSeries || '') === String(paying.voucherSeries || '')
      && String(payingJe.companyId || '') === String(paying.companyId || '')) {
      await applyManualSalaryJournalPayload(payingJe, paying);
    } else {
      if (payingJe) await cancelDraftJournal(payingJe._id);
      payingJe = await createManualSalaryJournal(paying);
      app.payingJournalEntryId = payingJe._id;
    }
  } else {
    if (payingJe) await cancelDraftJournal(payingJe._id);
    payingJe = null;
    app.payingJournalEntryId = null;
  }
  app.payingCompanyId = ctx.payingCompanyId || null;
  app.payingCompanyName = ctx.payingCompanyName || '';
  return { journalEntry: je, payingJournalEntry: payingJe };
};

/** One open draft per company / project scope (its records are already kept off other payments) */
async function assertNoConflictingManualSalaryPayment(month, year, { excludeId = null, companyId, projectName = '' } = {}) {
  const query = { month, year, companyId, workflowStatus: 'draft' };
  if (excludeId) query._id = { $ne: excludeId };
  const drafts = await ManualSalaryPaymentApplication.find(query).select('projectName').lean();
  if (drafts.some((d) => normProject(d.projectName) === normProject(projectName))) {
    const err = new Error('A draft manual salary payment already exists for this company / project. Update or submit that draft.');
    err.statusCode = 400;
    throw err;
  }
}

const paymentMetaOf = (ctx) => ({
  paymentMethod: ctx.paymentMethod,
  reference: ctx.reference,
  narration: ctx.narration,
  paymentDate: ctx.paymentDate,
  bankAccountId: ctx.bank._id,
  grossSalary: ctx.grossTotal,
  costCenter: ctx.costCenter
});

async function saveManualSalaryPaymentDraft(month, year, opts = {}) {
  const draftId = opts.draftId || null;
  const createdBy = opts.createdBy || opts.actorId;
  const ctx = await buildManualSalaryPaymentContext(month, year, {
    ...opts, submitted: false, createdBy, excludeAppId: draftId
  });

  if (draftId) {
    const app = await ManualSalaryPaymentApplication.findById(draftId);
    if (!app) {
      const err = new Error('Draft manual salary payment not found');
      err.statusCode = 404;
      throw err;
    }
    if (app.workflowStatus !== 'draft') {
      const err = new Error('Only draft manual salary payments can be updated');
      err.statusCode = 400;
      throw err;
    }
    await assertNoConflictingManualSalaryPayment(ctx.month, ctx.year, {
      excludeId: app._id, companyId: ctx.companyId, projectName: ctx.projectName
    });

    const { journalEntry: je } = await syncManualSalaryVouchers(app, ctx);

    app.amount = ctx.netTotal;
    app.employeeCount = ctx.records.length;
    app.manualSalaryIds = ctx.records.map((r) => r._id);
    app.companyId = ctx.companyId;
    app.companyName = ctx.companyName;
    app.projectName = ctx.projectName;
    app.paymentMeta = paymentMetaOf(ctx);
    await app.save();

    return {
      application: app,
      journalEntryId: je._id,
      periodLabel: ctx.periodLabel,
      scopeLabel: ctx.scopeLabel,
      employeeCount: ctx.records.length,
      pendingAmount: ctx.netTotal,
      grossSalary: ctx.grossTotal
    };
  }

  await assertNoConflictingManualSalaryPayment(ctx.month, ctx.year, {
    companyId: ctx.companyId, projectName: ctx.projectName
  });

  const journalEntry = await createManualSalaryJournal(ctx.journalPayload);
  const payingJournalEntry = ctx.payingJournalPayload ? await createManualSalaryJournal(ctx.payingJournalPayload) : null;
  const app = await ManualSalaryPaymentApplication.create({
    month: ctx.month,
    year: ctx.year,
    periodLabel: ctx.periodLabel,
    scopeLabel: ctx.scopeLabel,
    companyId: ctx.companyId,
    companyName: ctx.companyName,
    projectName: ctx.projectName,
    amount: ctx.netTotal,
    employeeCount: ctx.records.length,
    manualSalaryIds: ctx.records.map((r) => r._id),
    paymentMeta: paymentMetaOf(ctx),
    journalEntryId: journalEntry._id,
    payingCompanyId: ctx.payingCompanyId || null,
    payingCompanyName: ctx.payingCompanyName || '',
    payingJournalEntryId: payingJournalEntry?._id || null,
    workflowStatus: 'draft',
    financeApprovalAuthorities: {},
    financeAuthorityApprovals: [],
    createdBy
  });

  return {
    application: app,
    journalEntryId: journalEntry._id,
    periodLabel: ctx.periodLabel,
    scopeLabel: ctx.scopeLabel,
    employeeCount: ctx.records.length,
    pendingAmount: ctx.netTotal,
    grossSalary: ctx.grossTotal
  };
}

async function submitManualSalaryPaymentDraft(draftId, opts = {}) {
  const financeControllerUser = opts.financeControllerUser;
  if (!financeControllerUser) {
    const err = new Error('GM Finance is required');
    err.statusCode = 400;
    throw err;
  }

  const app = await ManualSalaryPaymentApplication.findById(draftId);
  if (!app) {
    const err = new Error('Draft manual salary payment not found');
    err.statusCode = 404;
    throw err;
  }
  if (app.workflowStatus !== 'draft') {
    const err = new Error('Only draft manual salary payments can be submitted for approval');
    err.statusCode = 400;
    throw err;
  }

  const ctx = await buildManualSalaryPaymentContext(app.month, app.year, {
    paymentMethod: opts.paymentMethod || app.paymentMeta?.paymentMethod || 'bank_transfer',
    reference: opts.reference || app.paymentMeta?.reference || '',
    narration: opts.narration ?? app.paymentMeta?.narration ?? '',
    paymentDate: opts.paymentDate || app.paymentMeta?.paymentDate,
    bankAccountId: opts.bankAccountId || app.paymentMeta?.bankAccountId || null,
    companyId: app.companyId || opts.companyId || null,
    projectName: app.companyId ? (app.projectName || '') : (opts.projectName || ''),
    costCenterId: opts.costCenterId || app.paymentMeta?.costCenter || null,
    payingCompanyId: opts.payingCompanyId !== undefined ? opts.payingCompanyId : (app.payingCompanyId || null),
    excludeAppId: app._id,
    actorId: opts.actorId || app.createdBy,
    submitted: true
  });

  const iftikhar = await resolveIftikharAccountsManager();
  const { journalEntry: je } = await syncManualSalaryVouchers(app, ctx);

  app.amount = ctx.netTotal;
  app.employeeCount = ctx.records.length;
  app.manualSalaryIds = ctx.records.map((r) => r._id);
  app.companyId = ctx.companyId;
  app.companyName = ctx.companyName;
  app.projectName = ctx.projectName;
  app.paymentMeta = paymentMetaOf(ctx);
  app.workflowStatus = 'pending_authority';
  app.financeApprovalAuthorities = {
    accountsManagerUser: iftikhar?._id || null,
    financeControllerUser
  };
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
  app.rejectionObservation = '';
  await app.save();

  await ManualSalary.updateMany(
    { _id: { $in: ctx.records.map((r) => r._id) } },
    {
      $set: {
        workflowStatus: 'Payment Pending',
        paymentApplicationId: app._id,
        paymentJournalEntryId: je._id
      }
    }
  );

  return {
    application: app,
    journalEntryId: je._id,
    periodLabel: ctx.periodLabel,
    scopeLabel: ctx.scopeLabel,
    employeeCount: ctx.records.length,
    pendingAmount: ctx.netTotal,
    grossSalary: ctx.grossTotal
  };
}

async function deleteManualSalaryPaymentDraft(draftId) {
  const app = await ManualSalaryPaymentApplication.findById(draftId);
  if (!app) {
    const err = new Error('Draft manual salary payment not found');
    err.statusCode = 404;
    throw err;
  }
  if (app.workflowStatus !== 'draft') {
    const err = new Error('Only draft manual salary payments can be deleted');
    err.statusCode = 400;
    throw err;
  }

  const je = app.journalEntryId ? await JournalEntry.findById(app.journalEntryId) : null;
  await cancelDraftJournal(app.journalEntryId);
  await cancelDraftJournal(app.payingJournalEntryId);

  await ManualSalaryPaymentApplication.deleteOne({ _id: app._id });

  return {
    deletedApplicationId: app._id,
    cancelledJournalEntryId: je?._id || null,
    periodLabel: app.periodLabel
  };
}

/** Save draft then submit — same UX path as payroll make-payment shortcut */
async function submitManualSalaryPayment(month, year, opts = {}) {
  const draft = await saveManualSalaryPaymentDraft(month, year, opts);
  return submitManualSalaryPaymentDraft(draft.application._id, opts);
}

async function populateManualSalaryPaymentApp(query) {
  return ManualSalaryPaymentApplication.findOne(query)
    .populate('journalEntryId')
    .populate('financeApprovalAuthorities.accountsManagerUser', 'firstName lastName email digitalSignature')
    .populate('financeApprovalAuthorities.financeControllerUser', 'firstName lastName email digitalSignature')
    .populate('financeAuthorityApprovals.approver', 'firstName lastName email')
    .populate('createdBy', 'firstName lastName email');
}

async function finalizeManualSalaryPayment(app, actorId) {
  const je = await JournalEntry.findById(app.journalEntryId);
  if (!je) throw new Error('Journal entry missing for manual salary payment');
  const payingJe = app.payingJournalEntryId ? await JournalEntry.findById(app.payingJournalEntryId) : null;
  if (app.payingJournalEntryId && !payingJe) {
    throw new Error('The paying company voucher of this intercompany manual salary payment is missing');
  }

  const GeneralLedger = require('../models/finance/GeneralLedger');
  for (const entry of [je, payingJe].filter(Boolean)) {
    if (entry.status === 'draft') {
      await entry.post(actorId);
      const glCount = await GeneralLedger.countDocuments({ journalEntry: entry._id });
      if (glCount === 0) {
        await FinanceHelper.postToGeneralLedger(entry._id);
      }
    }
  }

  app.workflowStatus = 'fully_approved';
  app.finalizedAt = new Date();
  await app.save();

  // The vouchers are posted; the salaries are "GM Finance Approved" until Finance clicks "Mark as Paid"
  await ManualSalary.updateMany(
    { _id: { $in: app.manualSalaryIds } },
    { $set: { workflowStatus: FINANCE_APPROVED_STATUS } }
  );

  return app;
}

/** Finance confirms the salaries of a GM Finance-approved payment were paid → records Paid */
async function markManualSalaryPaymentPaid(app, actorId) {
  if (app.workflowStatus !== 'fully_approved') {
    const err = new Error('Only a payment approved by GM Finance can be marked as paid');
    err.statusCode = 400;
    throw err;
  }
  if (app.paidAt) {
    const err = new Error('This payment is already marked as paid');
    err.statusCode = 400;
    throw err;
  }
  const now = new Date();
  const result = await ManualSalary.updateMany(
    { _id: { $in: app.manualSalaryIds }, workflowStatus: FINANCE_APPROVED_STATUS },
    { $set: { workflowStatus: 'Paid', paidAt: now, paidBy: actorId } }
  );
  if (!result.modifiedCount) {
    const err = new Error('No GM Finance-approved manual salaries left in this payment');
    err.statusCode = 400;
    throw err;
  }
  app.paidAt = now;
  app.paidBy = actorId;
  await app.save();
  return { app, paid: result.modifiedCount };
}

async function recordManualSalaryAuthorityApproval(app, user, comments = '') {
  const requiredSlots = getRequiredFinanceAuthoritySlots(app);
  const requiredKeys = new Set(requiredSlots.map((s) => s.key));
  if (!requiredKeys.size) {
    requiredKeys.add('financeControllerUser');
  }

  const matched = matchUserToFinanceSlots(requiredSlots, user);
  const isAdmin = ['super_admin', 'admin', 'developer'].includes(user.role);
  if (!matched.length && !isAdmin) {
    const err = new Error('You are not assigned as a finance authority for this payment');
    err.statusCode = 403;
    throw err;
  }

  const approvals = Array.isArray(app.financeAuthorityApprovals) ? [...app.financeAuthorityApprovals] : [];
  const approvedKeys = new Set(
    approvals.filter((a) => a.decision !== 'rejected').map((a) => String(a.authorityKey || ''))
  );

  const toApprove = matched.length
    ? matched.filter((s) => !approvedKeys.has(s.key))
    : (isAdmin
      ? requiredSlots.filter((s) => !approvedKeys.has(s.key))
      : []);

  if (!toApprove.length) {
    const err = new Error('You have already approved your assigned finance authority slot');
    err.statusCode = 400;
    throw err;
  }

  const now = new Date();
  toApprove.forEach((slot) => {
    approvals.push({
      authorityKey: slot.key,
      authorityLabel: slot.label,
      approver: user.id || user._id,
      decision: 'approved',
      approvedAt: now,
      comments: comments || ''
    });
  });
  app.financeAuthorityApprovals = approvals;

  const approvedNow = new Set(
    app.financeAuthorityApprovals
      .filter((a) => a.decision !== 'rejected')
      .map((a) => String(a.authorityKey || ''))
  );
  const remaining = [...requiredKeys].filter((k) => !approvedNow.has(k)).length;
  await app.save();

  let finalized = false;
  if (remaining === 0) {
    await finalizeManualSalaryPayment(app, user.id || user._id);
    finalized = true;
  }

  return { remaining, finalized };
}

async function recordManualSalaryAuthorityRejection(app, user, comments = '') {
  app.workflowStatus = 'rejected';
  app.rejectionObservation = comments || 'Rejected by finance authority';
  app.financeAuthorityApprovals = [
    ...(app.financeAuthorityApprovals || []),
    {
      authorityKey: 'financeControllerUser',
      authorityLabel: 'GM Finance',
      approver: user.id || user._id,
      decision: 'rejected',
      approvedAt: new Date(),
      comments: comments || ''
    }
  ];
  await app.save();

  // Cancel the draft voucher(s): the salary company's and, when intercompany, the paying company's
  await cancelDraftJournal(app.journalEntryId);
  await cancelDraftJournal(app.payingJournalEntryId);

  await ManualSalary.updateMany(
    { _id: { $in: app.manualSalaryIds }, workflowStatus: 'Payment Pending' },
    {
      $set: { workflowStatus: 'Pending Finance' },
      $unset: { paymentApplicationId: 1, paymentJournalEntryId: 1 }
    }
  );

  return app;
}

module.exports = {
  markManualSalaryPaymentPaid,
  MONTH_NAMES,
  PENDING_FINANCE_STATUSES,
  listManualSalaryFinanceQueue,
  getManualSalaryFinancePeriodDetail,
  saveManualSalaryPaymentDraft,
  submitManualSalaryPaymentDraft,
  deleteManualSalaryPaymentDraft,
  submitManualSalaryPayment,
  populateManualSalaryPaymentApp,
  recordManualSalaryAuthorityApproval,
  recordManualSalaryAuthorityRejection,
  finalizeManualSalaryPayment,
  actorSig
};

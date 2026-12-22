/**
 * Finance side of land payments (Taj Residencia → Land Acquisition).
 *
 * The land belongs to Taj Residencia, so its land account is always the one debited:
 *   Taj Residencia pays         BPV / CPV  DR land account            CR its bank / cash
 *   Another company pays        JV         DR land account            CR that company (Payable to Related Parties)
 *                               BPV / CPV  DR Taj Residencia (same)   CR the paying company's bank / cash
 * WHT, when entered, stays in WHT Payable and only the net leaves the bank.
 *
 * Purchases default to "Land Purchased", transfer charges to "Land Transfer Charges"; any other land account of Taj
 * Residencia can be chosen. There is no fallback account: if one is missing the payment is refused, so nothing is
 * marked paid without a correct voucher. Vouchers post only after Sr Manager Accounts and then GM Finance sign.
 */
const mongoose = require('mongoose');
const Account = require('../models/finance/Account');
const JournalEntry = require('../models/finance/JournalEntry');
const LandPaymentApplication = require('../models/finance/LandPaymentApplication');
const { getRequiredFinanceAuthoritySlots, matchUserToFinanceSlots } = require('./financeAuthoritySlots');
const { ownerCompanyId } = require('./financeCompanyOwnership');
const { roundMoney, syncPurchasePaymentBalances, syncTransferPaymentStatus } = require('./landPurchaseBalances');

const LAND_COMPANY_NAME = /^\s*taj\s+residencia\s*$/i;
const LAND_ACCOUNT = /\bland\b/i;
const ACTIVE = ['pending_authority', 'fully_approved'];

const httpError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ''));
const userId = (user) => user?._id || user?.id;

async function landCompany() {
  const PlacementCompany = require('../models/hr/Company');
  const company = await PlacementCompany.findOne({ name: LAND_COMPANY_NAME }).select('name').lean();
  if (!company) throw httpError('The Taj Residencia company was not found, so the land payment cannot be sent to Finance.');
  return company;
}

/** Land accounts of Taj Residencia (Asset accounts with "land" in the name) and the two defaults */
async function landAccountOptions() {
  const company = await landCompany();
  const accounts = await Account.find({
    companyId: company._id, type: 'Asset', isActive: { $ne: false }, name: LAND_ACCOUNT
  }).select('accountNumber name').sort({ accountNumber: 1 }).lean();
  const byName = (re) => accounts.find((a) => re.test(a.name || ''))?._id || null;
  return {
    company,
    accounts,
    defaults: {
      purchase: byName(/^\s*land purchased?\s*$/i),
      transfer: byName(/^\s*land transfer charges?\s*$/i)
    }
  };
}

async function resolveLandAccount(sourceType, accountId) {
  const { company, accounts, defaults } = await landAccountOptions();
  if (accountId) {
    const chosen = accounts.find((a) => String(a._id) === String(accountId));
    if (!chosen) throw httpError(`Choose a land account of ${company.name}.`);
    return { company, account: chosen };
  }
  const account = accounts.find((a) => String(a._id) === String(defaults[sourceType] || ''));
  if (!account) {
    const needed = sourceType === 'transfer' ? 'Land Transfer Charges' : 'Land Purchased';
    throw httpError(`${company.name} has no "${needed}" account. Choose another land account, or ask Finance to add it in Chart of Accounts.`);
  }
  return { company, account };
}

/** Sr Manager Accounts and GM Finance (the active user with the GM Finance role, else the last one used on a payment) */
async function resolveSigners() {
  const User = require('../models/User');
  const { resolveIftikharAccountsManager } = require('./payrollFinanceAuthorities');
  const manager = await resolveIftikharAccountsManager().catch(() => null);
  if (!manager?._id) throw httpError('Sr Manager Accounts was not found in User Management, so the payment cannot be sent for signature.');

  const Role = require('../models/Role');
  const roles = await Role.find({ $or: [{ name: /^gm[\s_-]*finance$/i }, { displayName: /^gm[\s_-]*finance$/i }] }).distinct('_id');
  let gm = roles.length
    ? await User.findOne({ isActive: { $ne: false }, $or: [{ roles: { $in: roles } }, { roleRef: { $in: roles } }] }).select('_id').lean()
    : null;
  if (!gm) {
    const ApPaymentApplication = require('../models/finance/ApPaymentApplication');
    const last = await ApPaymentApplication.findOne({ 'financeApprovalAuthorities.financeControllerUser': { $ne: null } })
      .sort({ createdAt: -1 }).select('financeApprovalAuthorities').lean();
    const lastId = last?.financeApprovalAuthorities?.financeControllerUser;
    gm = lastId ? await User.findOne({ _id: lastId, isActive: { $ne: false } }).select('_id').lean() : null;
  }
  if (!gm) throw httpError('GM Finance was not found in User Management, so the payment cannot be sent for signature.');
  if (String(gm._id) === String(manager._id)) throw httpError('GM Finance must be a different person from Sr Manager Accounts.');
  return { manager: manager._id, gm: gm._id };
}

async function resolveWhtAccount(company) {
  const account = await Account.findOne({
    companyId: company._id, type: 'Liability', isActive: { $ne: false }, name: /\bwht\b|withholding/i
  }).sort({ accountNumber: 1 }).lean();
  if (!account) throw httpError(`${company.name} has no WHT Payable account. Ask Finance to add it, or set the WHT rate to 0.`);
  return account;
}

const isCashMode = (mode) => /^\s*cash\s*$/i.test(String(mode || ''));

/** Account the money leaves, with its company. Another company may only pay from its own bank / cash. */
async function resolvePayFrom(accountId, company) {
  const account = isId(accountId) ? await Account.findOne({ _id: accountId, isActive: { $ne: false } }).lean() : null;
  if (!account) throw httpError('The Pay From Account was not found or is inactive.');
  const ownerId = await ownerCompanyId(account);
  const own = String(ownerId) === String(company._id);
  if (account.type !== 'Asset' && !(own && account.type === 'Liability')) {
    throw httpError(`"${account.name}" is not a bank or cash account. Choose the bank or cash account the money was paid from.`);
  }
  if (account.type === 'Asset' && LAND_ACCOUNT.test(account.name || '')) {
    throw httpError(`"${account.name}" is a land account. Choose the bank or cash account the money was paid from.`);
  }
  return { account, ownerId };
}

/**
 * Work out one payment's voucher(s) without saving anything; throws when an account or signer is missing.
 * items: [{ kind, rowId, label, amount, previousAmount?, bankAccountId, whtRate }], all paid by one company on one date
 */
async function buildPayment({
  sourceType, source, items, landAccountId, paymentDate, paymentMode, reference, payeeName, narration, user
}) {
  const { company, account: landAccount } = await resolveLandAccount(sourceType, landAccountId);
  const signers = await resolveSigners();
  const date = paymentDate ? new Date(paymentDate) : new Date();
  if (Number.isNaN(date.getTime())) throw httpError('The payment date is not valid.');

  const sourceNo = sourceType === 'purchase' ? source.purchaseNo : source.transferNo;
  const what = `${sourceType === 'purchase' ? 'Land purchase' : 'Land transfer'} ${sourceNo}${source.dealNo ? ` (Deal ${source.dealNo})` : ''}`;

  let payingCompanyId = null;
  let fromBank = true;
  const debits = [];
  const bankCredits = new Map();
  let amount = 0;
  let wht = 0;
  for (const item of items) {
    const gross = roundMoney(item.amount);
    // eslint-disable-next-line no-await-in-loop
    const from = await resolvePayFrom(item.bankAccountId, company);
    if (payingCompanyId && payingCompanyId !== String(from.ownerId)) throw httpError('One land voucher can be paid by one company only.');
    payingCompanyId = String(from.ownerId);
    if (from.account.type !== 'Asset') fromBank = false;
    const tax = roundMoney(gross * Math.min(100, Math.max(0, Number(item.whtRate) || 0)) / 100);
    const net = roundMoney(gross - tax);
    amount = roundMoney(amount + gross);
    wht = roundMoney(wht + tax);
    debits.push({ account: landAccount._id, description: `${what} — ${item.label}`, debit: gross, credit: 0, department: 'general' });
    const key = String(from.account._id);
    bankCredits.set(key, { account: from.account, net: roundMoney((bankCredits.get(key)?.net || 0) + net) });
  }
  const net = roundMoney(amount - wht);
  const intercompany = payingCompanyId !== String(company._id);

  const cash = isCashMode(paymentMode);
  const series = cash ? 'CPV' : 'BPV';
  const payeeText = payeeName ? ` to ${payeeName}` : '';
  const bankLines = [...bankCredits.values()].filter((b) => b.net > 0).map((b) => ({
    account: b.account._id, description: `${cash ? 'Cash' : 'Bank'} payment${payeeText} — ${what}`, debit: 0, credit: b.net, department: 'general'
  }));
  const whtLines = wht > 0
    ? [{ account: (await resolveWhtAccount(company))._id, description: `Tax withheld — ${what}`, debit: 0, credit: wht, department: 'general' }]
    : [];

  let payingCompanyName = '';
  let related = null;
  if (intercompany) {
    const { resolveIntercompanyAccounts } = require('./financePosting');
    const PlacementCompany = require('../models/hr/Company');
    payingCompanyName = (await PlacementCompany.findById(payingCompanyId).select('name').lean())?.name || 'the paying company';
    related = await resolveIntercompanyAccounts({ targetCompanyId: company._id, payingCompanyId, createdBy: userId(user) });
  }

  const FiscalPeriod = require('../models/finance/FiscalPeriod');
  await FiscalPeriod.validatePostingDate(date, company._id);
  if (intercompany) await FiscalPeriod.validatePostingDate(date, payingCompanyId);

  const labels = items.map((i) => i.label).join(', ');
  const common = {
    date,
    reference: String(reference || '').trim() || sourceNo,
    referenceType: 'payment',
    referenceId: source._id,
    department: 'general',
    module: 'general',
    journalCode: 'BANK',
    createdBy: userId(user)
  };
  const note = String(narration || '').trim();
  const describe = (tail = '') => `${what}: ${labels}${payeeText}${tail}${note ? ` — ${note}` : ''}`;
  const ownPayload = {
    ...common,
    companyId: company._id,
    description: describe(intercompany ? `, paid by ${payingCompanyName}` : ''),
    // Its own bank is not used when another company pays (or a barter advance is adjusted), so that side is a JV
    voucherSeries: intercompany || !fromBank ? 'JV' : series,
    payingCompanyId: intercompany ? payingCompanyId : null,
    lines: intercompany
      ? [...debits, ...(net > 0 ? [{ account: related.icTargetAcc._id, description: `Due to ${payingCompanyName} — ${what}`, debit: 0, credit: net, department: 'general' }] : []), ...whtLines]
      : [...debits, ...bankLines, ...whtLines]
  };
  const payingPayload = intercompany && net > 0
    ? {
      ...common,
      companyId: payingCompanyId,
      description: describe(`, paid on behalf of ${company.name}`),
      voucherSeries: series,
      lines: [
        { account: related.icPayingAcc._id, description: `Due from ${company.name} — ${what}`, debit: net, credit: 0, department: 'general' },
        ...bankLines
      ]
    }
    : null;

  return {
    ownPayload,
    payingPayload,
    signers,
    application: {
      sourceType,
      sourceId: source._id,
      sourceNo,
      dealNo: String(source.dealNo || ''),
      rows: items.map((i) => ({ kind: i.kind, rowId: i.rowId || null, label: i.label, amount: roundMoney(i.amount), previousAmount: roundMoney(i.previousAmount) })),
      amount,
      payeeName: String(payeeName || '').trim(),
      reference: String(reference || '').trim(),
      paymentDate: date,
      companyId: company._id,
      companyName: company.name,
      payingCompanyId: intercompany ? payingCompanyId : null,
      payingCompanyName,
      createdBy: userId(user)
    }
  };
}

const cancelDraft = async (id) => {
  const je = id ? await JournalEntry.findById(id) : null;
  if (je && je.status === 'draft') {
    je.status = 'cancelled';
    await je.save();
  }
};

/** Undo payments whose land record could not be saved */
async function discardLandPayments(applications = []) {
  for (const app of applications) {
    await cancelDraft(app.journalEntryId);
    await cancelDraft(app.payingJournalEntryId);
    await LandPaymentApplication.deleteOne({ _id: app._id });
  }
}

/**
 * Draft voucher(s) + approval record for a payment. Every group is checked before anything is written.
 * Returns the LandPaymentApplication documents, in the order of the groups.
 */
async function createLandPayments(groups) {
  const FinanceHelper = require('./financeHelper');
  const built = [];
  for (const group of groups) built.push(await buildPayment(group));
  const created = [];
  let current = null;
  try {
    for (const { ownPayload, payingPayload, signers, application } of built) {
      current = { journalEntryId: null, payingJournalEntryId: null };
      current.journalEntryId = (await FinanceHelper.createDraftJournalEntry(ownPayload))._id;
      if (payingPayload) current.payingJournalEntryId = (await FinanceHelper.createDraftJournalEntry(payingPayload))._id;
      // Prepared by Sr Manager Accounts: that is their signature, it goes straight to GM Finance
      const preparedBySigner = String(application.createdBy) === String(signers.manager);
      created.push(await LandPaymentApplication.create({
        ...application,
        ...current,
        workflowStatus: 'pending_authority',
        financeApprovalAuthorities: { accountsManagerUser: signers.manager, financeControllerUser: signers.gm },
        financeAuthorityApprovals: preparedBySigner
          ? [{ authorityKey: 'accountsManagerUser', authorityLabel: 'Sr Manager Accounts', approver: signers.manager, comments: 'Approved on submission (prepared by Sr Manager Accounts)' }]
          : []
      }));
      current = null;
    }
  } catch (err) {
    if (current) {
      await cancelDraft(current.journalEntryId);
      await cancelDraft(current.payingJournalEntryId);
    }
    await discardLandPayments(created);
    throw err;
  }
  return created;
}

/** Installments paid together: one voucher per paying company and date */
async function groupByPayer(items) {
  const groups = new Map();
  for (const item of items) {
    // eslint-disable-next-line no-await-in-loop
    const account = isId(item.bankAccountId) ? await Account.findById(item.bankAccountId).select('companyId').lean() : null;
    if (!account) throw httpError(`The Pay From Account for ${item.label} was not found.`);
    // eslint-disable-next-line no-await-in-loop
    const key = [await ownerCompanyId(account), new Date(item.paymentDate).toISOString().slice(0, 10), isCashMode(item.paymentMode)].join('|');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }
  return [...groups.values()];
}

/** Voucher a row showed before this payment (an earlier part payment), if it still stands */
async function previousVoucher(app, row) {
  const earlier = await LandPaymentApplication.findOne({
    _id: { $ne: app._id }, sourceId: app.sourceId, workflowStatus: { $in: ACTIVE },
    rows: { $elemMatch: { kind: row.kind, rowId: row.rowId || null } }
  }).sort({ createdAt: -1 }).select('journalEntryId').lean();
  return earlier?.journalEntryId || undefined;
}

/** The payment did not happen: the land record goes back to unpaid by exactly what this payment paid */
async function restoreLandRecord(app) {
  if (app.sourceType === 'purchase') {
    const LandPurchase = require('../models/tajResidencia/LandPurchase');
    const purchase = await LandPurchase.findById(app.sourceId);
    if (!purchase) return;
    for (const row of app.rows) {
      if (row.kind === 'token') {
        purchase.tokenAmount = roundMoney(row.previousAmount);
        purchase.tokenAmountInWords = '';
        purchase.tokenVoucherEntryId = undefined;
        purchase.bankAccountId = undefined;
      } else {
        const inst = purchase.installments.id(row.rowId);
        if (!inst) continue;
        inst.paidAmount = Math.max(0, roundMoney(inst.paidAmount - row.amount));
        inst.voucherEntryId = await previousVoucher(app, row);
        if (!inst.paidAmount) {
          inst.paymentDate = undefined;
          inst.paidBy = undefined;
        }
      }
    }
    syncPurchasePaymentBalances(purchase);
    await purchase.save();
    return;
  }
  const LandTransfer = require('../models/tajResidencia/LandTransfer');
  const transfer = await LandTransfer.findById(app.sourceId);
  if (!transfer) return;
  for (const row of app.rows) {
    const pay = transfer.transferPayments.id(row.rowId);
    if (!pay) continue;
    pay.status = 'Pending';
    pay.voucherEntryId = undefined;
    pay.bankAccountId = undefined;
    pay.paymentDate = undefined;
  }
  syncTransferPaymentStatus(transfer);
  await transfer.save();
}

const postDraft = async (je, by) => {
  if (je.status === 'draft') {
    await je.post(by);
    const GeneralLedger = require('../models/finance/GeneralLedger');
    if (!(await GeneralLedger.countDocuments({ journalEntry: je._id }))) {
      await require('./financeHelper').postToGeneralLedger(je._id);
    }
  }
};

async function finalize(app, by) {
  const own = await JournalEntry.findById(app.journalEntryId);
  const paying = app.payingJournalEntryId ? await JournalEntry.findById(app.payingJournalEntryId) : null;
  const vouchers = [own, ...(app.payingJournalEntryId ? [paying] : [])];
  if (vouchers.some((v) => !v)) throw httpError('A voucher of this land payment is missing.');
  const FiscalPeriod = require('../models/finance/FiscalPeriod');
  // Check both first, so one company's voucher is never posted without the other's
  for (const v of vouchers) {
    if (!['draft', 'posted'].includes(v.status)) throw httpError(`Voucher ${v.entryNumber} cannot be posted (it is ${v.status}).`);
    if (v.status === 'draft') await FiscalPeriod.validatePostingDate(v.date, v.companyId || null);
  }
  for (const v of vouchers) await postDraft(v, by);
}

async function approveLandPayment(app, user, comments = '') {
  if (app.workflowStatus !== 'pending_authority') throw httpError('This land payment is not waiting for approval.');
  const slots = getRequiredFinanceAuthoritySlots(app);
  const matched = matchUserToFinanceSlots(slots, user);
  if (!matched.length) throw httpError('You are not a finance signer of this land payment.', 403);
  const done = new Set(app.financeAuthorityApprovals.filter((a) => a.decision !== 'rejected').map((a) => a.authorityKey));
  const open = matched.filter((s) => !done.has(s.key));
  if (!open.length) throw httpError('You have already signed this land payment.');
  const next = slots.find((s) => !done.has(s.key));
  if (!open.some((s) => s.key === next.key)) throw httpError(`${next.label} must approve this land payment first.`);

  app.financeAuthorityApprovals.push({
    authorityKey: next.key, authorityLabel: next.label, approver: userId(user), decision: 'approved', approvedAt: new Date(), comments
  });
  const finalized = slots.every((s) => done.has(s.key) || s.key === next.key);
  // Post first: if posting is refused (closed month …) the last signature is not recorded and can be given again
  if (finalized) {
    await finalize(app, userId(user));
    app.workflowStatus = 'fully_approved';
    app.finalizedAt = new Date();
  }
  await app.save();
  return { finalized };
}

async function rejectLandPayment(app, user, comments = '') {
  if (app.workflowStatus !== 'pending_authority') throw httpError('This land payment is not waiting for approval.');
  const observation = String(comments || '').trim();
  if (!observation) throw httpError('Enter the reason for returning this payment.');
  const slots = getRequiredFinanceAuthoritySlots(app);
  const done = new Set(app.financeAuthorityApprovals.map((a) => a.authorityKey));
  const matched = matchUserToFinanceSlots(slots, user);
  if (!matched.length) throw httpError('You are not a finance signer of this land payment.', 403);
  const slot = matched.find((s) => !done.has(s.key)) || matched[0];

  await cancelDraft(app.journalEntryId);
  await cancelDraft(app.payingJournalEntryId);
  app.financeAuthorityApprovals = [
    ...app.financeAuthorityApprovals.filter((a) => a.authorityKey !== slot.key),
    { authorityKey: slot.key, authorityLabel: slot.label, approver: userId(user), decision: 'rejected', approvedAt: new Date(), comments: observation }
  ];
  app.workflowStatus = 'rejected';
  app.rejectionObservation = observation;
  await app.save();
  await restoreLandRecord(app);
  return app;
}

/** A developer deleted one of its vouchers: the land goes back to unpaid. Returns the other company's voucher id, or null */
async function undoLandPaymentForDeletedVoucher(entryId) {
  const app = await LandPaymentApplication.findOne({ $or: [{ journalEntryId: entryId }, { payingJournalEntryId: entryId }] });
  if (!app || app.workflowStatus === 'cancelled') return null;
  const wasActive = ACTIVE.includes(app.workflowStatus);
  app.workflowStatus = 'cancelled';
  await app.save();
  if (wasActive) await restoreLandRecord(app);
  return String(app.journalEntryId) === String(entryId) ? app.payingJournalEntryId : app.journalEntryId;
}

const hasActiveLandPayment = (sourceId, extra = {}) =>
  LandPaymentApplication.exists({ sourceId, workflowStatus: { $in: ACTIVE }, ...extra });

/** Finance state of a land record's payments, newest first, for the land screens */
async function landPaymentsOf(sourceId) {
  const docs = await LandPaymentApplication.find({ sourceId, workflowStatus: { $ne: 'cancelled' } })
    .populate('journalEntryId', 'entryNumber')
    .populate('payingJournalEntryId', 'entryNumber')
    .sort({ createdAt: -1 })
    .lean();
  return docs.map((d) => {
    const signed = new Set((d.financeAuthorityApprovals || []).filter((a) => a.decision !== 'rejected').map((a) => a.authorityKey));
    const waitingFor = getRequiredFinanceAuthoritySlots(d).find((s) => !signed.has(s.key));
    return {
      _id: d._id,
      status: d.workflowStatus,
      waitingFor: d.workflowStatus === 'pending_authority' ? waitingFor?.label || '' : '',
      rejectionObservation: d.rejectionObservation,
      amount: d.amount,
      payingCompanyName: d.payingCompanyName,
      vouchers: [d.journalEntryId?.entryNumber, d.payingJournalEntryId?.entryNumber].filter(Boolean),
      rows: d.rows.map((r) => ({ kind: r.kind, rowId: r.rowId, amount: r.amount })),
      createdAt: d.createdAt
    };
  });
}

module.exports = {
  resolveSigners,
  landAccountOptions,
  createLandPayments,
  discardLandPayments,
  groupByPayer,
  approveLandPayment,
  rejectLandPayment,
  undoLandPaymentForDeletedVoucher,
  hasActiveLandPayment,
  landPaymentsOf
};

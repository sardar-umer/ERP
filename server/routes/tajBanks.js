const express = require('express');
const router = express.Router();
const asyncHandler = require('express-async-handler');
const mongoose = require('mongoose');
const TajBank = require('../models/tajResidencia/TajBank');
const { POSTING_TYPES } = require('../models/tajResidencia/TajBank');
const { getTajResidenciaCompanyId } = require('../utils/tajCompany');
const { hasFinanceAccess } = require('../utils/aiDocumentSearch');

const bankKey = (name) => String(name || '').trim().toLowerCase();

// Which Taj Residencia account types each posting type may use
const ACCOUNT_TYPES_FOR = {
  bank: ['Asset'],
  cash: ['Asset'],
  adjustment: ['Expense', 'Revenue'],
  refund: ['Asset', 'Liability', 'Expense', 'Revenue', 'Equity']
};

const deny = (res, message) => {
  res.status(403);
  throw new Error(message);
};

// GET /api/taj-utilities/banks
router.get('/', asyncHandler(async (req, res) => {
  const banks = await TajBank.find()
    .populate('financeAccount', 'accountNumber name type companyId isActive')
    .populate('mappingUpdatedBy', 'firstName lastName')
    .sort({ name: 1 })
    .lean();
  res.json({ success: true, data: banks, postingTypes: POSTING_TYPES });
}));

/**
 * GET /api/taj-utilities/banks/finance-mapping
 * Banks with their Finance mapping + what has gone through each (deposits are stored by bank NAME),
 * deposit bank names that are not in the list, and the Taj Residencia accounts that can be picked.
 */
router.get('/finance-mapping', asyncHandler(async (req, res) => {
  const TajTransaction = mongoose.model('TajTransaction');
  const Account = mongoose.model('Account');
  const tajCompanyId = await getTajResidenciaCompanyId();

  const [banks, usage, accounts] = await Promise.all([
    TajBank.find()
      .populate('financeAccount', 'accountNumber name type companyId isActive')
      .populate('mappingUpdatedBy', 'firstName lastName')
      .sort({ name: 1 })
      .lean(),
    TajTransaction.aggregate([
      { $match: { transactionType: 'deposit' } },
      {
        $group: {
          _id: { $toLower: { $trim: { input: { $ifNull: ['$bank', ''] } } } },
          name: { $first: '$bank' },
          deposits: { $sum: 1 },
          amount: { $sum: '$amount' },
          methods: { $addToSet: '$paymentMethod' },
          first: { $min: { $ifNull: ['$depositDate', '$createdAt'] } },
          last: { $max: { $ifNull: ['$depositDate', '$createdAt'] } }
        }
      }
    ]),
    tajCompanyId
      ? Account.find({ companyId: tajCompanyId, isActive: { $ne: false } })
        .select('accountNumber name description type category detailType')
        .sort({ accountNumber: 1 })
        .lean()
      : []
  ]);

  const usageByKey = new Map(usage.map((u) => [u._id, u]));
  const listed = new Set();
  const rows = banks.map((b) => {
    const key = bankKey(b.name);
    listed.add(key);
    const u = usageByKey.get(key);
    return {
      ...b,
      deposits: u?.deposits || 0,
      depositAmount: Math.round((u?.amount || 0) * 100) / 100,
      methods: (u?.methods || []).filter(Boolean),
      firstDeposit: u?.first || null,
      lastDeposit: u?.last || null,
      mapped: Boolean(b.postingType) && (b.postingType === 'none' || Boolean(b.financeAccount)),
      // The account the details point to, when Finance has not picked one yet
      suggestedAccount: !b.financeAccount ? suggestFinanceAccount(b, accounts) : null,
      // Details say Bank but Finance books it as Cash (etc.)
      kindMismatch: Boolean(b.kind && ['bank', 'cash', 'adjustment'].includes(b.postingType) && b.postingType !== b.kind)
    };
  });
  const unlisted = usage
    .filter((u) => !listed.has(u._id))
    .map((u) => ({
      name: u._id ? u.name : '',
      deposits: u.deposits,
      depositAmount: Math.round((u.amount || 0) * 100) / 100,
      methods: (u.methods || []).filter(Boolean)
    }));

  res.json({
    success: true,
    data: {
      banks: rows,
      unlisted,
      accounts,
      tajCompanyFound: Boolean(tajCompanyId),
      posting: await require('../utils/tajFinancePosting').postingSummary(),
      postingTypes: POSTING_TYPES,
      accountTypesFor: ACCOUNT_TYPES_FOR,
      canEdit: hasFinanceAccess(req.user)
    }
  });
}));

/**
 * PUT /api/taj-utilities/banks/:id/finance-mapping  { postingType, financeAccount, mappingNote }
 * Finance only. The account must be Taj Residencia's and fit the posting type.
 */
router.put('/:id/finance-mapping', asyncHandler(async (req, res) => {
  if (!hasFinanceAccess(req.user)) deny(res, 'Only Finance can set how a Taj bank is booked');
  const bank = await TajBank.findById(req.params.id);
  if (!bank) {
    res.status(404);
    throw new Error('Bank not found');
  }
  const postingType = req.body.postingType ? String(req.body.postingType) : null;
  if (postingType && !POSTING_TYPES.includes(postingType)) {
    res.status(400);
    throw new Error(`Posting type must be one of: ${POSTING_TYPES.join(', ')}`);
  }

  let financeAccount = null;
  if (postingType && postingType !== 'none') {
    const accountId = req.body.financeAccount;
    if (!accountId || !mongoose.Types.ObjectId.isValid(accountId)) {
      res.status(400);
      throw new Error('Pick the Taj Residencia account this bank is booked to');
    }
    const tajCompanyId = await getTajResidenciaCompanyId();
    const account = await mongoose.model('Account').findById(accountId).select('companyId type isActive accountNumber name').lean();
    if (!account || !tajCompanyId || String(account.companyId) !== String(tajCompanyId)) {
      res.status(400);
      throw new Error('The account must belong to Taj Residencia');
    }
    if (account.isActive === false) {
      res.status(400);
      throw new Error(`Account ${account.accountNumber} ${account.name} is inactive`);
    }
    if (!ACCOUNT_TYPES_FOR[postingType].includes(account.type)) {
      res.status(400);
      throw new Error(`A "${postingType}" bank must use an ${ACCOUNT_TYPES_FOR[postingType].join(' or ')} account — ${account.accountNumber} ${account.name} is ${account.type}`);
    }
    financeAccount = account._id;
  }

  bank.postingType = postingType;
  bank.financeAccount = financeAccount;
  bank.mappingNote = String(req.body.mappingNote || '').trim().slice(0, 300);
  bank.mappingUpdatedBy = req.user?._id || req.user?.id || null;
  bank.mappingUpdatedAt = new Date();
  await bank.save();

  const saved = await TajBank.findById(bank._id)
    .populate('financeAccount', 'accountNumber name type companyId isActive')
    .populate('mappingUpdatedBy', 'firstName lastName')
    .lean();
  res.json({ success: true, data: saved, message: `Finance mapping saved for "${bank.name}"` });
}));

// ── Bank details (Dec 2026): bank / cash / adjustment, and for a bank its branch, title, type and account no. ──
const { KINDS, ACCOUNT_TYPES } = require('../models/tajResidencia/TajBank');
const ACCOUNT_TYPE_LABEL = { current: 'Current', savings: 'Savings' };

/** Last digits both sides carry: the IBAN / account no. here, the Taj Residencia account name in Finance. */
const accountDigits = (v) => {
  const d = String(v || '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : d;
};

/**
 * The Taj Residencia account an entry most likely books to:
 *   bank — the Asset account whose name carries the same account number (last 10 digits, at least 8)
 *   cash — the only Taj Residencia cash account, if there is exactly one
 * Returns null when there is no single clear match.
 */
const suggestFinanceAccount = (bank, accounts) => {
  const assets = (accounts || []).filter((a) => a.type === 'Asset');
  if (bank.kind === 'bank' && bank.accountNumber) {
    const want = accountDigits(bank.accountNumber);
    if (want.length < 8) return null;
    const hits = assets.filter((a) => {
      const d = String(a.name || '').replace(/\D/g, '') + ' ' + String(a.description || '').replace(/\D/g, '');
      return d.includes(want);
    });
    return hits.length === 1 ? hits[0] : null;
  }
  if (bank.kind === 'cash') {
    // By account kind, not name: "Cash Advance to Staff" is not a cash account
    const cash = assets.filter((a) => /cash/i.test(a.detailType || '') && !/bank/i.test(`${a.name} ${a.detailType || ''}`));
    return cash.length === 1 ? cash[0] : null;
  }
  return null;
};

const tajAccounts = async () => {
  const tajCompanyId = await getTajResidenciaCompanyId();
  if (!tajCompanyId) return [];
  return mongoose.model('Account').find({ companyId: tajCompanyId, isActive: { $ne: false }, allowTransactions: { $ne: false } })
    .select('accountNumber name description type detailType').lean();
};

/**
 * Finance mapping from the details, only while Finance has not set one: Bank → bank, Cash → cash,
 * Non-cash adjustment → adjustment, plus the matching account when there is a single clear one.
 * Never changes a mapping Finance already set.
 */
const autoFillMapping = async (banks, userId) => {
  const todo = banks.filter((b) => b.kind && !b.postingType);
  if (!todo.length) return 0;
  const accounts = await tajAccounts();
  const now = new Date();
  await Promise.all(todo.map((b) => {
    const acc = suggestFinanceAccount(b, accounts);
    return TajBank.updateOne({ _id: b._id, postingType: null }, {
      $set: {
        postingType: b.kind,
        financeAccount: acc ? acc._id : null,
        mappingNote: acc
          ? `Set from the entry's details: ${acc.accountNumber} ${acc.name}`
          : 'Type set from the entry\'s details; Finance to choose the account',
        mappingUpdatedBy: userId || null,
        mappingUpdatedAt: now
      }
    });
  }));
  return todo.length;
};

const badRequest = (res, message) => {
  res.status(400);
  throw new Error(message);
};
const clean = (v) => String(v ?? '').trim().replace(/\s+/g, ' ');
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** "PK81 ABPA 0010-0000…" → "PK81ABPA00100000…" */
const normalizeAccountNumber = (v) => String(v ?? '').replace(/[\s-]/g, '').toUpperCase();

/** Checks one account and returns it cleaned, or a message. */
const checkAccount = (a, label) => {
  const out = {
    branch: clean(a.branch),
    branchCode: clean(a.branchCode),
    accountTitle: clean(a.accountTitle),
    accountType: ACCOUNT_TYPES.includes(a.accountType) ? a.accountType : null,
    accountNumber: normalizeAccountNumber(a.accountNumber)
  };
  if (!out.branch) return { error: `${label}: branch is required` };
  if (!out.accountTitle) return { error: `${label}: account title is required` };
  if (!out.accountType) return { error: `${label}: choose Current or Savings` };
  if (!out.accountNumber) return { error: `${label}: account number is required` };
  if (/^PK/.test(out.accountNumber)) {
    if (!/^PK\d{2}[A-Z]{4}\d{16}$/.test(out.accountNumber)) {
      return { error: `${label}: an IBAN has 24 characters, like PK81ABPA0010000076780246` };
    }
  } else if (!/^\d{6,20}$/.test(out.accountNumber)) {
    return { error: `${label}: account number should be 6 to 20 digits, or a 24-character IBAN starting with PK` };
  }
  return { value: out };
};

/** Name shown on deposits: "Allied Bank · Centaurus · Current · …0246" */
const bankEntryName = (bankName, a) =>
  [bankName, a.branch, ACCOUNT_TYPE_LABEL[a.accountType], `…${a.accountNumber.slice(-4)}`].filter(Boolean).join(' · ');

/** Deposits, receipts and invoice payments keep the bank by NAME: how many use this one. */
const nameUsage = async (name) => {
  const rx = new RegExp(`^\\s*${escapeRegex(String(name).trim())}\\s*$`, 'i');
  const M = (n) => (mongoose.models[n] ? mongoose.model(n) : null);
  const [tx, receipts, invoices] = await Promise.all([
    M('TajTransaction')?.countDocuments({ bank: rx }) || 0,
    M('PropertyReceipt')?.countDocuments({ bankName: rx }) || 0,
    M('PropertyInvoice')?.countDocuments({ 'payments.bankName': rx }) || 0
  ]);
  return tx + receipts + invoices;
};

const nameTaken = async (name, exceptId = null) => {
  const q = { name: { $regex: `^${escapeRegex(name)}$`, $options: 'i' } };
  if (exceptId) q._id = { $ne: exceptId };
  return TajBank.findOne(q).select('name').lean();
};
const accountTaken = async (accountNumber, exceptId = null) => {
  const q = { accountNumber };
  if (exceptId) q._id = { $ne: exceptId };
  return TajBank.findOne(q).select('name').lean();
};

/**
 * POST /api/taj-utilities/banks
 *   { kind: 'bank', bankName, accounts: [{ branch, branchCode, accountTitle, accountType, accountNumber }] }
 *     → one entry per account number
 *   { kind: 'cash' | 'adjustment', name }
 *   { name } (old form) still works and adds an entry with no details.
 */
router.post('/', asyncHandler(async (req, res) => {
  const kind = KINDS.includes(req.body.kind) ? req.body.kind : null;

  if (kind !== 'bank') {
    const name = clean(req.body.name);
    if (!name) badRequest(res, kind === 'cash' ? 'Cash name is required' : kind === 'adjustment' ? 'Adjustment name is required' : 'Bank name is required');
    const existing = await nameTaken(name);
    if (existing) {
      res.status(409);
      throw new Error(`"${existing.name}" already exists`);
    }
    const bank = await TajBank.create({ name, kind, createdBy: req.user?._id });
    await autoFillMapping([bank], req.user?._id);
    return res.status(201).json({ success: true, data: [await TajBank.findById(bank._id).lean()], message: `"${name}" added` });
  }

  const bankName = clean(req.body.bankName);
  if (!bankName) badRequest(res, 'Choose the bank');
  const accounts = Array.isArray(req.body.accounts) ? req.body.accounts : [];
  if (!accounts.length) badRequest(res, 'Add at least one account');

  const rows = [];
  const seen = new Set();
  for (let i = 0; i < accounts.length; i += 1) {
    const label = accounts.length > 1 ? `Account ${i + 1}` : 'Account';
    const checked = checkAccount(accounts[i] || {}, label);
    if (checked.error) badRequest(res, checked.error);
    const a = checked.value;
    if (seen.has(a.accountNumber)) badRequest(res, `${label}: account number ${a.accountNumber} is entered twice`);
    seen.add(a.accountNumber);
    const dup = await accountTaken(a.accountNumber);
    if (dup) {
      res.status(409);
      throw new Error(`${label}: account ${a.accountNumber} is already added as "${dup.name}"`);
    }
    const name = bankEntryName(bankName, a);
    const nameDup = await nameTaken(name);
    if (nameDup) {
      res.status(409);
      throw new Error(`${label}: "${name}" already exists`);
    }
    rows.push({ ...a, name, kind: 'bank', bankName, createdBy: req.user?._id });
  }

  const created = await TajBank.insertMany(rows);
  await autoFillMapping(created, req.user?._id);
  res.status(201).json({
    success: true,
    data: await TajBank.find({ _id: { $in: created.map((c) => c._id) } }).lean(),
    message: created.length === 1 ? `"${created[0].name}" added` : `${created.length} accounts of ${bankName} added`
  });
}));

/**
 * PUT /api/taj-utilities/banks/:id  — edit what the entry is and its bank details.
 * The name is what deposits store, so it changes only while nothing uses it yet.
 */
router.put('/:id', asyncHandler(async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) badRequest(res, 'Invalid bank');
  const bank = await TajBank.findById(req.params.id);
  if (!bank) {
    res.status(404);
    throw new Error('Bank not found');
  }
  const kind = KINDS.includes(req.body.kind) ? req.body.kind : null;
  if (!kind) badRequest(res, 'Choose Bank, Cash or Non-cash adjustment');
  const used = await nameUsage(bank.name);
  let newName = bank.name;

  if (kind === 'bank') {
    const bankName = clean(req.body.bankName);
    if (!bankName) badRequest(res, 'Choose the bank');
    const checked = checkAccount(req.body, 'Account');
    if (checked.error) badRequest(res, checked.error);
    const a = checked.value;
    const dup = await accountTaken(a.accountNumber, bank._id);
    if (dup) {
      res.status(409);
      throw new Error(`Account ${a.accountNumber} is already added as "${dup.name}"`);
    }
    if (!used) newName = bankEntryName(bankName, a);
    Object.assign(bank, { kind, bankName, ...a });
  } else {
    if (!used && clean(req.body.name)) newName = clean(req.body.name);
    Object.assign(bank, {
      kind, bankName: '', branch: '', branchCode: '', accountTitle: '', accountType: null, accountNumber: null
    });
  }

  if (newName !== bank.name) {
    const nameDup = await nameTaken(newName, bank._id);
    if (nameDup) {
      res.status(409);
      throw new Error(`"${newName}" already exists`);
    }
    bank.name = newName;
  }
  await bank.save();
  await autoFillMapping([bank], req.user?._id);
  res.json({
    success: true,
    data: await TajBank.findById(bank._id).lean(),
    message: used
      ? `Details saved. The name "${bank.name}" stays, because ${used} deposit(s) / payment(s) already use it.`
      : `"${bank.name}" saved`
  });
}));

// DELETE /api/taj-utilities/banks/:id
router.delete('/:id', asyncHandler(async (req, res) => {
  const bank = await TajBank.findByIdAndDelete(req.params.id);
  if (!bank) {
    res.status(404);
    throw new Error('Bank not found');
  }
  res.json({ success: true, message: `Bank "${bank.name}" deleted` });
}));

/**
 * GET /api/taj-utilities/banks/finance-posting/open
 * Deposits, bill payments, transfers and receipts waiting to be booked (pending / failed), with the reason.
 */
router.get('/finance-posting/open', asyncHandler(async (req, res) => {
  const match = { 'financePosting.status': { $in: ['pending', 'failed'] } };
  const [txs, rcs] = await Promise.all([
    mongoose.model('TajTransaction').find(match)
      .select('transactionType amount bank paymentMethod createdAt referenceNumberExternal resident financePosting')
      .populate('resident', 'name residentId')
      .sort({ createdAt: 1 })
      .limit(500)
      .lean(),
    mongoose.model('PropertyReceipt').find(match)
      .select('receiptNumber amount bankName paymentMethod receiptDate financePosting')
      .sort({ receiptDate: 1 })
      .limit(500)
      .lean()
  ]);
  const rows = [
    ...txs.map((t) => ({
      _id: t._id,
      kind: t.transactionType,
      date: t.createdAt,
      amount: t.amount,
      bank: t.bank || '',
      who: t.resident ? `${t.resident.name || ''}${t.resident.residentId ? ` (${t.resident.residentId})` : ''}` : '',
      reference: t.referenceNumberExternal || '',
      status: t.financePosting.status,
      reason: t.financePosting.reason
    })),
    ...rcs.map((r) => ({
      _id: r._id,
      kind: 'receipt',
      date: r.receiptDate,
      amount: r.amount,
      bank: r.bankName || '',
      who: '',
      reference: r.receiptNumber,
      status: r.financePosting.status,
      reason: r.financePosting.reason
    }))
  ];
  res.json({ success: true, data: rows });
}));

/** GET /api/taj-utilities/banks/finance-posting/check — Finance vs Taj receivable and resident advances */
router.get('/finance-posting/check', asyncHandler(async (req, res) => {
  res.json({ success: true, data: await require('../utils/tajFinancePosting').financeCheck() });
}));

/** GET /api/taj-utilities/banks/finance-posting/older — last preview / posting of older records, and progress */
router.get('/finance-posting/older', asyncHandler(async (req, res) => {
  res.json({ success: true, data: await require('../utils/tajFinanceBackfill').status() });
}));

/**
 * POST /api/taj-utilities/banks/finance-posting/older   { mode: 'preview' | 'post' }   (Finance)
 * Answers at once and works in the background; the screen asks the GET above.
 */
router.post('/finance-posting/older', asyncHandler(async (req, res) => {
  if (!hasFinanceAccess(req.user)) deny(res, 'Only Finance can post Taj records to Finance');
  try {
    const run = await require('../utils/tajFinanceBackfill').startRun({ mode: req.body?.mode, userId: req.user?._id || req.user?.id });
    run().catch((err) => console.error('Taj older records run failed:', err.message));
    res.status(202).json({ success: true, message: 'Started' });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, message: err.message });
    throw err;
  }
}));

/**
 * POST /api/taj-utilities/banks/finance-posting/post-pending   (Finance)
 * Retries every pending / failed booking — run after setting a bank's Finance account.
 */
router.post('/finance-posting/post-pending', asyncHandler(async (req, res) => {
  if (!hasFinanceAccess(req.user)) deny(res, 'Only Finance can post Taj money to Finance');
  const result = await require('../utils/tajFinancePosting').postPending({ userId: req.user?._id || req.user?.id });
  res.json({
    success: true,
    data: result,
    message: `${result.posted} booked${result.stillPending ? `, ${result.stillPending} still pending` : ''}${result.failed ? `, ${result.failed} failed` : ''}${result.skipped ? `, ${result.skipped} not booked` : ''}`
  });
}));

module.exports = router;

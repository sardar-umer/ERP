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
        .select('accountNumber name type category')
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
      mapped: Boolean(b.postingType) && (b.postingType === 'none' || Boolean(b.financeAccount))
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

// POST /api/taj-utilities/banks
router.post('/', asyncHandler(async (req, res) => {
  const { name } = req.body;
  if (!name || !String(name).trim()) {
    res.status(400);
    throw new Error('Bank name is required');
  }
  const trimmed = String(name).trim();
  const existing = await TajBank.findOne({ name: { $regex: `^${trimmed}$`, $options: 'i' } });
  if (existing) {
    res.status(409);
    throw new Error(`Bank "${existing.name}" already exists`);
  }
  const bank = await TajBank.create({ name: trimmed, createdBy: req.user?._id });
  res.status(201).json({ success: true, data: bank });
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

/**
 * Petty cash on the imprest system (mounted at /api/finance/petty-cash) — see models/finance/PettyCash.js.
 *
 * Finance users manage funds; a fund's custodian can work their own fund (slips, counts, view) without Finance access.
 *
 * GET    /mine                          how many active funds the user is custodian of (sidebar shows Petty Cash to custodians)
 * GET    /funds                         funds (Finance: the company's; custodian: own)
 * POST   /funds                         { name, code, cashAccountId, bankAccountId, custodian, floatAmount, slipLimit, costCenter }   Finance
 * PUT    /funds/:id                     { name, custodian, floatAmount, slipLimit, bankAccountId, costCenter, status }   Finance
 * GET    /funds/:id                     state (book balance, cash that should be in hand, open slips), slips, replenishments, counts
 * POST   /funds/:id/slips               { date, payee, description, expenseAccountId, costCenter, amount, receiptRef }
 * PUT    /slips/:id                     edit an open slip
 * POST   /slips/:id/cancel              { reason } — open slips only
 * POST   /funds/:id/replenish           { date, slipIds? (default: all open) } → draft BPV        Finance
 * POST   /replenishments/:id/cancel     { reason } — while its voucher is a draft; slips become open again   Finance
 * POST   /funds/:id/counts              { date, denominations: [{ value, count }], explanation, witnessName }
 */
const express = require('express');
const { authorize } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { financeScope } = require('../utils/financeRouteScope');
const Account = require('../models/finance/Account');
const JournalEntry = require('../models/finance/JournalEntry');
const GeneralLedger = require('../models/finance/GeneralLedger');
const { PettyCashFund, PettyCashSlip, PettyCashReplenishment } = require('../models/finance/PettyCash');
const CostCenter = require('../models/finance/CostCenter');
const { assertOwnedBy, costCenterOfCompany, companyMatch } = require('../utils/financeCompanyOwnership');

const router = express.Router();
const FINANCE_ROLES = ['super_admin', 'admin', 'finance_manager'];
const OBJECT_ID_RE = /^[0-9a-fA-F]{24}$/;
const DENOMINATIONS = [5000, 1000, 500, 100, 50, 20, 10, 5, 2, 1];
const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const pk = (n) => Number(n || 0).toLocaleString('en-PK');
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = (v) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return d.getMonth() === +m[2] - 1 && d.getDate() === +m[3] ? d : null;
};
const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };

/** Does the user pass the Finance role / module check? (same rule as authorize, without sending a 403) */
const isFinance = (req) => new Promise((resolve) => {
  const res = { status: () => ({ json: () => resolve(false) }) };
  authorize(...FINANCE_ROLES)(req, res, () => resolve(true));
});
const isCustodian = (req, fund) => String(fund.custodian?._id || fund.custodian) === String(req.user._id);

const FUND_POPULATE = [
  { path: 'cashAccount', select: 'name accountNumber' },
  { path: 'bankAccount', select: 'name accountNumber' },
  { path: 'custodian', select: 'firstName lastName email' },
  { path: 'counts.countedBy', select: 'firstName lastName' }
];

const loadFund = async (req, id, { financeOnly = false } = {}) => {
  if (!OBJECT_ID_RE.test(String(id || ''))) throw httpError(400, 'Invalid petty cash fund');
  const fund = await PettyCashFund.findById(id);
  if (!fund) throw httpError(404, 'Petty cash fund not found');
  const finance = await isFinance(req);
  if (!finance && (financeOnly || !isCustodian(req, fund))) throw httpError(403, 'Only Finance or the fund\'s custodian can do this');
  if (finance && !isCustodian(req, fund)) {
    const { companyId } = await financeScope(req);
    await assertOwnedBy(fund, companyId, 'petty cash fund');
  }
  return fund;
};

const companyAccount = async (companyId, id, label) => {
  if (!OBJECT_ID_RE.test(String(id || ''))) throw httpError(400, `Choose the ${label}`);
  const acc = await Account.findById(id).select('name accountNumber companyId type isActive').lean();
  if (!acc) throw httpError(400, `The ${label} was not found`);
  await assertOwnedBy(acc, companyId, label);
  return acc;
};

/** Ledger balance of the fund's cash account, slips not yet replenished, and the cash that should be in hand */
const fundState = async (fund) => {
  const [gl] = await GeneralLedger.aggregate([
    { $match: { account: fund.cashAccount._id || fund.cashAccount, status: 'posted' } },
    { $group: { _id: null, dr: { $sum: '$debit' }, cr: { $sum: '$credit' } } }
  ]);
  const bookBalance = r2((gl?.dr || 0) - (gl?.cr || 0));
  const slips = await PettyCashSlip.find({ fund: fund._id, status: { $in: ['open', 'claimed'] } }).select('status amount replenishment').lean();
  const reps = await PettyCashReplenishment.find({ fund: fund._id, status: 'active' }).populate('voucher', 'status').lean();
  const postedRep = new Set(reps.filter((r) => r.voucher?.status === 'posted').map((r) => String(r._id)));
  const notReplenished = slips.filter((s) => s.status === 'open' || !postedRep.has(String(s.replenishment)));
  const unreplenished = r2(notReplenished.reduce((t, s) => t + s.amount, 0));
  const open = slips.filter((s) => s.status === 'open');
  return {
    bookBalance,
    floatAmount: fund.floatAmount,
    floatDifference: r2(bookBalance - fund.floatAmount),
    openSlips: { count: open.length, amount: r2(open.reduce((t, s) => t + s.amount, 0)) },
    inReplenishment: r2(unreplenished - open.reduce((t, s) => t + s.amount, 0)),
    unreplenished,
    expectedCash: r2(bookBalance - unreplenished)
  };
};

router.get('/mine', asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const count = await PettyCashFund.countDocuments({ custodian: req.user._id, status: 'active' });
  res.json({ success: true, data: { count } });
}));

router.get('/funds', asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const finance = await isFinance(req);
  let q;
  if (finance) {
    const { companyId } = await financeScope(req);
    q = companyId ? { $or: [{ companyId }, { custodian: req.user._id }] } : {};
  } else q = { custodian: req.user._id };
  const funds = await PettyCashFund.find(q).select('-counts').populate(FUND_POPULATE.slice(0, 3)).sort({ status: 1, name: 1 }).lean();
  const out = [];
  for (const f of funds) out.push({ ...f, state: await fundState(f), isCustodian: isCustodian(req, f) });
  res.json({ success: true, data: { funds: out, isFinance: finance, denominations: DENOMINATIONS } });
}));

router.post('/funds', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const { companyId } = await financeScope(req);
  if (!companyId) throw httpError(400, 'Select one finance company first');
  const name = String(req.body.name || '').trim();
  const code = String(req.body.code || '').trim().toUpperCase();
  if (name.length < 3) throw httpError(400, 'Name the fund (e.g. Petty Cash — Head Office)');
  if (!/^[A-Z0-9]{2,8}$/.test(code)) throw httpError(400, 'Code: 2 to 8 letters or digits (used in slip numbers)');
  if (await PettyCashFund.exists({ companyId, code })) throw httpError(400, `Code ${code} is already used`);
  const cash = await companyAccount(companyId, req.body.cashAccountId, 'cash account');
  const bank = await companyAccount(companyId, req.body.bankAccountId, 'bank account');
  if (String(cash._id) === String(bank._id)) throw httpError(400, 'The cash and bank accounts must differ');
  if (await PettyCashFund.exists({ cashAccount: cash._id })) throw httpError(400, `${cash.accountNumber} ${cash.name} is already another fund's cash account`);
  if (!OBJECT_ID_RE.test(String(req.body.custodian || ''))) throw httpError(400, 'Choose the custodian');
  const floatAmount = r2(req.body.floatAmount);
  if (!(floatAmount > 0)) throw httpError(400, 'Float amount must be more than zero');
  const fund = await PettyCashFund.create({
    companyId, name, code, cashAccount: cash._id, bankAccount: bank._id, custodian: req.body.custodian, floatAmount,
    slipLimit: r2(req.body.slipLimit) || 0,
    costCenter: await costCenterOfCompany(req.body.costCenter, companyId),
    createdBy: req.user._id, history: [{ action: `opened with float ${pk(floatAmount)}`, by: req.user._id }]
  });
  const state = await fundState(fund);
  res.status(201).json({
    success: true,
    message: `${name} opened.${state.bookBalance < floatAmount ? ` Its cash account holds ${pk(state.bookBalance)}: fund the float of ${pk(floatAmount)} with a payment voucher (Dr ${cash.accountNumber}, Cr bank).` : ''}`,
    data: fund
  });
}));

router.put('/funds/:id', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const fund = await loadFund(req, req.params.id, { financeOnly: true });
  const changes = [];
  if (req.body.name !== undefined && String(req.body.name).trim().length >= 3) fund.name = String(req.body.name).trim();
  if (req.body.custodian && OBJECT_ID_RE.test(String(req.body.custodian)) && String(req.body.custodian) !== String(fund.custodian)) {
    changes.push('custodian changed'); fund.custodian = req.body.custodian;
  }
  if (req.body.floatAmount !== undefined && r2(req.body.floatAmount) !== fund.floatAmount) {
    if (!(r2(req.body.floatAmount) > 0)) throw httpError(400, 'Float amount must be more than zero');
    changes.push(`float ${pk(fund.floatAmount)} → ${pk(req.body.floatAmount)}`); fund.floatAmount = r2(req.body.floatAmount);
  }
  if (req.body.slipLimit !== undefined) fund.slipLimit = r2(req.body.slipLimit) || 0;
  if (req.body.bankAccountId) fund.bankAccount = (await companyAccount(fund.companyId, req.body.bankAccountId, 'bank account'))._id;
  if (req.body.costCenter !== undefined) fund.costCenter = await costCenterOfCompany(req.body.costCenter, fund.companyId);
  if (['active', 'closed'].includes(req.body.status) && req.body.status !== fund.status) {
    if (req.body.status === 'closed' && await PettyCashSlip.exists({ fund: fund._id, status: 'open' })) throw httpError(400, 'Replenish or cancel the open slips before closing the fund');
    changes.push(req.body.status === 'closed' ? 'closed' : 'reopened'); fund.status = req.body.status;
  }
  if (changes.length) fund.history.push({ action: changes.join('; '), by: req.user._id });
  await fund.save();
  res.json({ success: true, message: 'Fund saved', data: fund });
}));

/** Expense accounts of the fund's company, for slips (custodians have no access to Finance's account list) */
router.get('/funds/:id/accounts', asyncHandler(async (req, res) => {
  const fund = await loadFund(req, req.params.id);
  const search = String(req.query.search || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const q = { $and: [await companyMatch(fund.companyId), { isActive: { $ne: false } }, { type: 'Expense' }] };
  if (search) q.$and.push({ $or: [{ name: { $regex: search, $options: 'i' } }, { accountNumber: { $regex: `^${search}` } }] });
  const accounts = await Account.find(q).select('name accountNumber type').sort({ accountNumber: 1 }).limit(60).lean();
  res.json({ success: true, data: { accounts } });
}));

/** Cost centers of the fund's company */
router.get('/funds/:id/cost-centers', asyncHandler(async (req, res) => {
  const fund = await loadFund(req, req.params.id);
  const list = await CostCenter.find({ companyId: fund.companyId, isActive: { $ne: false } }).select('name code').sort({ code: 1, name: 1 }).lean();
  res.json({ success: true, data: list });
}));

router.get('/funds/:id', asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const fund = await loadFund(req, req.params.id);
  await fund.populate(FUND_POPULATE);
  const slips = await PettyCashSlip.find({ fund: fund._id }).populate('expenseAccount', 'name accountNumber').populate('createdBy', 'firstName lastName')
    .sort({ status: 1, date: -1, number: -1 }).limit(1000).lean();
  const replenishments = await PettyCashReplenishment.find({ fund: fund._id }).populate('voucher', 'entryNumber status date').sort({ date: -1 }).lean();
  res.json({
    success: true,
    data: {
      fund: { ...fund.toObject(), counts: (fund.counts || []).slice().reverse() },
      state: await fundState(fund),
      slips,
      replenishments,
      isFinance: await isFinance(req),
      isCustodian: isCustodian(req, fund),
      denominations: DENOMINATIONS
    }
  });
}));

const slipFields = async (fund, body, existing = null) => {
  const date = parseYmd(body.date) || existing?.date;
  if (!date) throw httpError(400, 'Date is required');
  if (date > today()) throw httpError(400, 'The slip date cannot be in the future');
  const payee = String(body.payee ?? existing?.payee ?? '').trim();
  const description = String(body.description ?? existing?.description ?? '').trim();
  if (payee.length < 2) throw httpError(400, 'Paid to is required');
  if (description.length < 3) throw httpError(400, 'What was it for?');
  const amount = r2(body.amount ?? existing?.amount);
  if (!(amount > 0)) throw httpError(400, 'Amount must be more than zero');
  if (fund.slipLimit && amount > fund.slipLimit) throw httpError(400, `A single slip can be at most ${pk(fund.slipLimit)} from this fund — larger payments go through a payment voucher`);
  const expenseAccount = body.expenseAccountId
    ? (await companyAccount(fund.companyId, body.expenseAccountId, 'expense account'))._id
    : existing?.expenseAccount;
  if (!expenseAccount) throw httpError(400, 'Choose the expense account');
  if (String(expenseAccount) === String(fund.cashAccount) || String(expenseAccount) === String(fund.bankAccount)) throw httpError(400, 'Choose an expense account, not the cash or bank account');
  const costCenter = body.costCenter !== undefined ? await costCenterOfCompany(body.costCenter, fund.companyId) : (existing?.costCenter ?? fund.costCenter ?? null);
  // Cash cannot go below zero: slips not yet replenished can never exceed the cash in the fund
  const state = await fundState(fund);
  const available = r2(state.expectedCash + (existing ? existing.amount : 0));
  if (amount > available + 0.009) throw httpError(400, `Only ${pk(available)} should be left in the fund — ask Finance to replenish it first`);
  return {
    date, payee, description, amount, expenseAccount,
    costCenter,
    receiptRef: String(body.receiptRef ?? existing?.receiptRef ?? '').trim()
  };
};

router.post('/funds/:id/slips', asyncHandler(async (req, res) => {
  const fund = await loadFund(req, req.params.id);
  if (fund.status !== 'active') throw httpError(400, 'This fund is closed');
  const f = await slipFields(fund, req.body);
  const seq = await PettyCashFund.findOneAndUpdate({ _id: fund._id }, { $inc: { nextSlipNo: 1 } }, { new: false }).select('nextSlipNo').lean();
  const slip = await PettyCashSlip.create({
    ...f, companyId: fund.companyId, fund: fund._id, number: `PC-${fund.code}-${String(seq.nextSlipNo || 1).padStart(4, '0')}`, createdBy: req.user._id
  });
  res.status(201).json({ success: true, message: `Slip ${slip.number} for ${pk(slip.amount)} recorded`, data: slip });
}));

const loadSlip = async (req) => {
  if (!OBJECT_ID_RE.test(String(req.params.id || ''))) throw httpError(400, 'Invalid slip');
  const slip = await PettyCashSlip.findById(req.params.id);
  if (!slip) throw httpError(404, 'Slip not found');
  const fund = await loadFund(req, slip.fund);
  return { slip, fund };
};

router.put('/slips/:id', asyncHandler(async (req, res) => {
  const { slip, fund } = await loadSlip(req);
  if (slip.status !== 'open') throw httpError(400, `Slip ${slip.number} is ${slip.status}; it can no longer be edited`);
  Object.assign(slip, await slipFields(fund, req.body, slip));
  await slip.save();
  res.json({ success: true, message: `Slip ${slip.number} saved`, data: slip });
}));

router.post('/slips/:id/cancel', asyncHandler(async (req, res) => {
  const { slip } = await loadSlip(req);
  if (slip.status !== 'open') throw httpError(400, `Slip ${slip.number} is ${slip.status}`);
  const reason = String(req.body.reason || '').trim();
  if (reason.length < 5) throw httpError(400, 'Write why (at least 5 characters)');
  slip.status = 'cancelled';
  slip.cancelReason = reason;
  await slip.save();
  res.json({ success: true, message: `Slip ${slip.number} cancelled`, data: slip });
}));

router.post('/funds/:id/replenish', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const fund = await loadFund(req, req.params.id, { financeOnly: true });
  const date = parseYmd(req.body.date) || today();
  if (date > today()) throw httpError(400, 'The date cannot be in the future');
  const q = { fund: fund._id, status: 'open' };
  if (Array.isArray(req.body.slipIds) && req.body.slipIds.length) q._id = { $in: req.body.slipIds.filter((x) => OBJECT_ID_RE.test(String(x))) };
  const slips = await PettyCashSlip.find(q).populate('expenseAccount', 'name accountNumber').sort({ date: 1, number: 1 });
  if (!slips.length) throw httpError(400, 'No open slips to replenish');
  const late = slips.find((s) => s.date > date);
  if (late) throw httpError(400, `Slip ${late.number} is dated after ${ymd(date)}`);
  const total = r2(slips.reduce((t, s) => t + s.amount, 0));
  const seq = await PettyCashFund.findOneAndUpdate({ _id: fund._id }, { $inc: { nextReplenishmentNo: 1 } }, { new: false }).select('nextReplenishmentNo').lean();
  const number = `PCR-${fund.code}-${String(seq.nextReplenishmentNo || 1).padStart(3, '0')}`;
  const description = `Petty cash replenishment ${number} — ${fund.name} — ${slips.length} slip(s) ${ymd(slips[0].date)} to ${ymd(slips[slips.length - 1].date)}`;
  const voucher = new JournalEntry({
    companyId: fund.companyId || null,
    date,
    description,
    reference: number,
    voucherSeries: 'BPV',
    referenceType: 'payment',
    department: 'finance',
    module: 'finance',
    costCenter: fund.costCenter || null,
    status: 'draft',
    lines: [
      ...slips.map((s) => ({
        account: s.expenseAccount._id, description: `${s.number} — ${s.payee}: ${s.description}`.slice(0, 480), reference: s.receiptRef || s.number,
        debit: s.amount, credit: 0, costCenter: s.costCenter || fund.costCenter || null, department: 'finance'
      })),
      { account: fund.bankAccount, description, reference: number, debit: 0, credit: total, costCenter: fund.costCenter || null, department: 'finance' }
    ],
    createdBy: req.user._id
  });
  await voucher.save();
  const rep = await PettyCashReplenishment.create({
    companyId: fund.companyId, fund: fund._id, number, date, slips: slips.map((s) => s._id), total, voucher: voucher._id, createdBy: req.user._id
  });
  await PettyCashSlip.updateMany({ _id: { $in: slips.map((s) => s._id) } }, { $set: { status: 'claimed', replenishment: rep._id } });
  res.status(201).json({
    success: true,
    message: `${number}: draft ${voucher.entryNumber} for ${pk(total)} (${slips.length} slip(s)). Once it is signed and posted, the expenses are booked and ${pk(total)} goes back to the custodian.`,
    data: rep
  });
}));

router.post('/replenishments/:id/cancel', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  if (!OBJECT_ID_RE.test(String(req.params.id || ''))) throw httpError(400, 'Invalid replenishment');
  const rep = await PettyCashReplenishment.findById(req.params.id);
  if (!rep) throw httpError(404, 'Replenishment not found');
  await loadFund(req, rep.fund, { financeOnly: true });
  if (rep.status !== 'active') throw httpError(400, 'Already cancelled');
  const reason = String(req.body.reason || '').trim();
  if (reason.length < 5) throw httpError(400, 'Write why (at least 5 characters)');
  const voucher = rep.voucher ? await JournalEntry.findById(rep.voucher).select('entryNumber status') : null;
  if (voucher?.status === 'posted') throw httpError(400, `${voucher.entryNumber} is posted — reverse it from Vouchers instead`);
  if (voucher?.status === 'draft') await JournalEntry.updateOne({ _id: voucher._id }, { $set: { status: 'cancelled' } });
  rep.status = 'cancelled';
  rep.cancelReason = reason;
  await rep.save();
  await PettyCashSlip.updateMany({ replenishment: rep._id, status: 'claimed' }, { $set: { status: 'open', replenishment: null } });
  res.json({ success: true, message: `${rep.number} cancelled${voucher ? ` with its draft ${voucher.entryNumber}` : ''}; its slips are open again` });
}));

router.post('/funds/:id/counts', asyncHandler(async (req, res) => {
  const fund = await loadFund(req, req.params.id);
  const date = parseYmd(req.body.date) || today();
  if (date > today()) throw httpError(400, 'The count date cannot be in the future');
  const denominations = (Array.isArray(req.body.denominations) ? req.body.denominations : [])
    .map((d) => ({ value: Number(d.value), count: Math.max(0, Math.floor(Number(d.count) || 0)) }))
    .filter((d) => DENOMINATIONS.includes(d.value) && d.count > 0);
  const counted = r2(denominations.reduce((t, d) => t + d.value * d.count, 0) + (Number(req.body.loose) || 0));
  const state = await fundState(fund);
  const variance = r2(counted - state.expectedCash);
  const explanation = String(req.body.explanation || '').trim();
  if (Math.abs(variance) >= 1 && explanation.length < 10) {
    throw httpError(400, `Counted ${pk(counted)} against ${pk(state.expectedCash)} that should be in hand — a difference of ${pk(variance)}. Explain it (at least 10 characters).`);
  }
  fund.counts.push({
    date, denominations, counted, expected: state.expectedCash, variance, explanation,
    witnessName: String(req.body.witnessName || '').trim(), countedBy: req.user._id
  });
  await fund.save();
  res.status(201).json({
    success: true,
    message: Math.abs(variance) < 1 ? `Cash count ${pk(counted)} agrees` : `Cash count recorded: ${pk(counted)}, difference ${pk(variance)}`,
    data: fund.counts[fund.counts.length - 1]
  });
}));

router.use((err, req, res, next) => {
  if (err?.statusCode && err.statusCode < 500) return res.status(err.statusCode).json({ success: false, message: err.message });
  return next(err);
});

module.exports = router;

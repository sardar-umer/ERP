/**
 * Tax registers (mounted at /api/finance/tax-registers) — see utils/taxRegister.js.
 *
 * GET    /accounts                                tax accounts of the selected company, by kind
 * GET    /wht?from&to&accountId                   withholding tax register: per account, per month, rows, by party
 * GET    /sales-tax?from&to                       sales tax output vs input by month
 * GET    /deposits?accountId                      treasury deposits (PSID / CPR)
 * POST   /deposits                                { taxAccountId, period, amount, depositDate, psid, cprNo, notes,
 *                                                   bankAccountId → draft BPV made  |  voucherNumber → existing voucher linked }
 * PUT    /deposits/:id                            { cprNo, psid, notes } — the CPR usually arrives after payment
 * POST   /deposits/:id/cancel                     { reason } — its draft voucher (if Tovus made it) is cancelled
 */
const express = require('express');
const { authorize } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { financeScope } = require('../utils/financeRouteScope');
const { taxAccountsOf, taxRegister, salesTaxByMonth, monthRange } = require('../utils/taxRegister');
const Account = require('../models/finance/Account');
const JournalEntry = require('../models/finance/JournalEntry');
const TaxDeposit = require('../models/finance/TaxDeposit');
const { assertOwnedBy } = require('../utils/financeCompanyOwnership');

const router = express.Router();
const FINANCE_ROLES = ['super_admin', 'admin', 'finance_manager'];
const OBJECT_ID_RE = /^[0-9a-fA-F]{24}$/;
const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const pk = (n) => Number(n || 0).toLocaleString('en-PK');

const parseYmd = (v, endOfDay = false) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
  if (!m) return null;
  const d = endOfDay ? new Date(+m[1], +m[2] - 1, +m[3], 23, 59, 59, 999) : new Date(+m[1], +m[2] - 1, +m[3]);
  return d.getMonth() === +m[2] - 1 && d.getDate() === +m[3] ? d : null;
};

const scope = async (req) => {
  const { companyId } = await financeScope(req);
  if (!companyId) throw httpError(400, 'Select one finance company first');
  return companyId;
};

const range = (req) => {
  const { currentFyStart } = require('../utils/fiscalYear');
  const from = req.query.from ? parseYmd(req.query.from) : currentFyStart();
  const to = req.query.to ? parseYmd(req.query.to, true) : new Date();
  if (!from || !to) throw httpError(400, 'Dates must be YYYY-MM-DD');
  if (from > to) throw httpError(400, 'From is after To');
  return { from, to };
};

router.get('/accounts', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await taxAccountsOf(await scope(req)) });
}));

router.get('/wht', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const companyId = await scope(req);
  const { from, to } = range(req);
  const accountId = OBJECT_ID_RE.test(String(req.query.accountId || '')) ? req.query.accountId : null;
  res.json({ success: true, data: { from, to, ...(await taxRegister({ companyId, kind: 'wht', from, to, accountId })) } });
}));

router.get('/sales-tax', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const companyId = await scope(req);
  const { from, to } = range(req);
  res.json({ success: true, data: { from, to, ...(await salesTaxByMonth({ companyId, from, to })) } });
}));

const DEP_POPULATE = [
  { path: 'taxAccount', select: 'name accountNumber' },
  { path: 'bankAccount', select: 'name accountNumber' },
  { path: 'voucher', select: 'entryNumber status date voucherSeries' }
];

router.get('/deposits', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const companyId = await scope(req);
  const q = { companyId };
  if (OBJECT_ID_RE.test(String(req.query.accountId || ''))) q.taxAccount = req.query.accountId;
  if (req.query.status !== 'all') q.status = 'active';
  const list = await TaxDeposit.find(q).populate(DEP_POPULATE).sort({ period: -1, depositDate: -1 }).limit(1000).lean();
  res.json({ success: true, data: list });
}));

router.post('/deposits', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const companyId = await scope(req);
  const taxAccounts = await taxAccountsOf(companyId);
  const taxAccount = taxAccounts.find((a) => String(a._id) === String(req.body.taxAccountId));
  if (!taxAccount) throw httpError(400, 'Choose the tax account');
  const period = String(req.body.period || '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw httpError(400, 'Choose the month the deductions belong to');
  const depositDate = parseYmd(req.body.depositDate);
  if (!depositDate) throw httpError(400, 'Deposit date is required');
  if (depositDate > new Date()) throw httpError(400, 'The deposit date cannot be in the future');
  if (depositDate < monthRange(period).from) throw httpError(400, 'The deposit date is before the month it settles');
  const psid = String(req.body.psid || '').trim();
  const cprNo = String(req.body.cprNo || '').trim();
  const notes = String(req.body.notes || '').trim();
  if (cprNo && await TaxDeposit.exists({ companyId, cprNo, status: 'active' })) throw httpError(400, `CPR ${cprNo} is already recorded`);

  let voucher;
  let amount;
  let bankAccount = null;
  let source;
  if (req.body.voucherNumber) {
    // Link a voucher already made (e.g. paid before Tovus, or made by hand)
    voucher = await JournalEntry.findOne({ entryNumber: String(req.body.voucherNumber).trim(), companyId, status: { $in: ['draft', 'posted'] } });
    if (!voucher) throw httpError(404, `Voucher ${req.body.voucherNumber} not found on this company`);
    const dr = r2(voucher.lines.filter((l) => String(l.account) === String(taxAccount._id)).reduce((t, l) => t + (l.debit || 0), 0));
    if (!dr) throw httpError(400, `${voucher.entryNumber} does not debit ${taxAccount.accountNumber} ${taxAccount.name}`);
    if (await TaxDeposit.exists({ voucher: voucher._id, taxAccount: taxAccount._id, status: 'active' })) throw httpError(400, `${voucher.entryNumber} is already recorded as a deposit`);
    amount = req.body.amount ? r2(req.body.amount) : dr;
    if (amount > dr + 0.01) throw httpError(400, `${voucher.entryNumber} debits only ${pk(dr)} to this tax account`);
    source = 'linked';
  } else {
    amount = r2(req.body.amount);
    if (!(amount > 0)) throw httpError(400, 'Amount must be more than zero');
    if (!OBJECT_ID_RE.test(String(req.body.bankAccountId || ''))) throw httpError(400, 'Choose the bank account it is paid from');
    bankAccount = await Account.findById(req.body.bankAccountId).select('name accountNumber companyId').lean();
    if (!bankAccount) throw httpError(400, 'Bank account not found');
    await assertOwnedBy(bankAccount, companyId, 'bank account');
    const description = `${taxAccount.name} for ${period} deposited${psid ? ` — PSID ${psid}` : ''}${cprNo ? ` — CPR ${cprNo}` : ''}${notes ? ` — ${notes}` : ''}`.slice(0, 480);
    voucher = new JournalEntry({
      companyId,
      date: depositDate,
      description,
      reference: cprNo || psid || `TAX-${period}`,
      voucherSeries: 'BPV',
      referenceType: 'payment',
      department: 'finance',
      module: 'finance',
      status: 'draft',
      lines: [
        { account: taxAccount._id, description, debit: amount, credit: 0, reference: cprNo || psid || '', department: 'finance' },
        { account: bankAccount._id, description, debit: 0, credit: amount, reference: cprNo || psid || '', department: 'finance' }
      ],
      createdBy: req.user._id
    });
    await voucher.save();
    source = 'made';
  }
  const dep = await TaxDeposit.create({
    companyId, taxAccount: taxAccount._id, period, amount, psid, cprNo, depositDate,
    bankAccount: bankAccount?._id || null, voucher: voucher._id, source, notes, createdBy: req.user._id,
    history: [{ action: source === 'made' ? `recorded — draft ${voucher.entryNumber} made` : `recorded — ${voucher.entryNumber} linked`, by: req.user._id }]
  });
  res.status(201).json({
    success: true,
    message: source === 'made'
      ? `Draft ${voucher.entryNumber} made for ${pk(amount)}. Get it signed and posted${cprNo ? '' : ', then add the CPR number'}.`
      : `${voucher.entryNumber} recorded as the ${period} deposit${cprNo ? '' : ' — add the CPR number when you have it'}.`,
    data: await TaxDeposit.findById(dep._id).populate(DEP_POPULATE).lean()
  });
}));

const loadDeposit = async (req) => {
  if (!OBJECT_ID_RE.test(String(req.params.id || ''))) throw httpError(400, 'Invalid deposit');
  const dep = await TaxDeposit.findById(req.params.id);
  if (!dep) throw httpError(404, 'Deposit not found');
  const companyId = await scope(req);
  await assertOwnedBy(dep, companyId, 'deposit');
  return dep;
};

router.put('/deposits/:id', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const dep = await loadDeposit(req);
  if (dep.status !== 'active') throw httpError(400, 'This deposit is cancelled');
  const changes = [];
  if (req.body.cprNo !== undefined) {
    const cpr = String(req.body.cprNo || '').trim();
    if (cpr && cpr !== dep.cprNo && await TaxDeposit.exists({ companyId: dep.companyId, cprNo: cpr, status: 'active', _id: { $ne: dep._id } })) {
      throw httpError(400, `CPR ${cpr} is already recorded`);
    }
    if (cpr !== dep.cprNo) { changes.push(`CPR ${dep.cprNo || '—'} → ${cpr || '—'}`); dep.cprNo = cpr; }
  }
  if (req.body.psid !== undefined && String(req.body.psid || '').trim() !== dep.psid) {
    changes.push(`PSID ${dep.psid || '—'} → ${String(req.body.psid || '').trim() || '—'}`);
    dep.psid = String(req.body.psid || '').trim();
  }
  if (req.body.notes !== undefined) dep.notes = String(req.body.notes || '').trim();
  if (changes.length) dep.history.push({ action: changes.join('; '), by: req.user._id });
  await dep.save();
  res.json({ success: true, message: 'Saved', data: await TaxDeposit.findById(dep._id).populate(DEP_POPULATE).lean() });
}));

router.post('/deposits/:id/cancel', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const dep = await loadDeposit(req);
  if (dep.status !== 'active') throw httpError(400, 'Already cancelled');
  const reason = String(req.body.reason || '').trim();
  if (reason.length < 5) throw httpError(400, 'Write why (at least 5 characters)');
  const voucher = dep.voucher ? await JournalEntry.findById(dep.voucher).select('entryNumber status') : null;
  if (dep.source === 'made' && voucher?.status === 'posted') {
    throw httpError(400, `${voucher.entryNumber} is posted. Reverse it from Vouchers first, then cancel this record.`);
  }
  if (dep.source === 'made' && voucher?.status === 'draft') {
    await JournalEntry.updateOne({ _id: voucher._id }, { $set: { status: 'cancelled' } });
  }
  dep.status = 'cancelled';
  dep.history.push({ action: `cancelled${dep.source === 'made' && voucher?.status === 'draft' ? ` — draft ${voucher.entryNumber} cancelled` : ''}`, by: req.user._id, note: reason });
  await dep.save();
  res.json({ success: true, message: 'Deposit record cancelled', data: dep });
}));

router.use((err, req, res, next) => {
  if (err?.statusCode && err.statusCode < 500) return res.status(err.statusCode).json({ success: false, message: err.message });
  return next(err);
});

module.exports = router;

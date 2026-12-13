/**
 * Tax registers (Finance → Tax Registers, month-end checklist).
 *
 * Tax accounts are found by name on each company's chart (numbers differ between companies):
 *   wht               liability named WHT / withholding (vendor payments, salaries, …): credits = deducted, debits = paid
 *   sales_tax_output  liability named sales tax / GST / SRB / PRA / KPRA / BRA / FED: credits = output tax
 *   sales_tax_input   asset named input tax / sales tax / GST: debits = input tax
 * Deposits into the treasury are TaxDeposit records (PSID, CPR) tied to the voucher that debits the tax account.
 */
const mongoose = require('mongoose');

const model = (name, path) => {
  try { return mongoose.model(name); } catch (_) { return require(path); }
};
const Account = () => model('Account', '../models/finance/Account');
const GeneralLedger = () => model('GeneralLedger', '../models/finance/GeneralLedger');
const JournalEntry = () => model('JournalEntry', '../models/finance/JournalEntry');
const TaxDeposit = () => model('TaxDeposit', '../models/finance/TaxDeposit');

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const toId = (v) => (v ? new mongoose.Types.ObjectId(String(v._id || v)) : null);
const pad = (n) => String(n).padStart(2, '0');
const ymOf = (d) => `${new Date(d).getFullYear()}-${pad(new Date(d).getMonth() + 1)}`;
const monthRange = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return { from: new Date(y, m - 1, 1), to: new Date(y, m, 0, 23, 59, 59, 999) };
};

const WHT_RE = /withholding|\bwht\b/i;
const SALES_TAX_RE = /sales\s*tax|\bgst\b|\bsrb\b|\bpra\b|\bkpra\b|\bbra\b|\bfed\b/i;
const INPUT_RE = /input\s*tax|sales\s*tax|\bgst\b/i;

const kindOf = (a) => {
  const n = a.name || '';
  if (a.type === 'Liability' && WHT_RE.test(n)) return 'wht';
  if (a.type === 'Liability' && SALES_TAX_RE.test(n)) return 'sales_tax_output';
  if (a.type === 'Asset' && INPUT_RE.test(n) && !/advance\s*tax/i.test(n)) return 'sales_tax_input';
  return null;
};

/** Tax accounts of a company → [{ _id, accountNumber, name, kind }] */
const taxAccountsOf = async (companyId) => {
  const list = await Account().find({
    ...(await require('./financeCompanyOwnership').companyMatch(companyId)),
    isActive: { $ne: false },
    type: { $in: ['Liability', 'Asset'] },
    name: { $regex: 'withholding|wht|sales\\s*tax|gst|srb|pra|kpra|bra|fed|input\\s*tax', $options: 'i' }
  }).select('name accountNumber type').sort({ accountNumber: 1 }).lean();
  return list.map((a) => ({ ...a, kind: kindOf(a) })).filter((a) => a.kind);
};

const balanceBefore = async (accountIds, date) => {
  const [row] = await GeneralLedger().aggregate([
    { $match: { account: { $in: accountIds.map(toId) }, status: 'posted', date: { $lt: date } } },
    { $group: { _id: null, dr: { $sum: '$debit' }, cr: { $sum: '$credit' } } }
  ]);
  return r2((row?.dr || 0) - (row?.cr || 0));
};

/** Party of each voucher: the vendor of the bills it paid (AP payments), else null */
const partiesOfVouchers = async (jeIds) => {
  if (!jeIds.length) return new Map();
  const ApPaymentApplication = model('ApPaymentApplication', '../models/finance/ApPaymentApplication');
  const AccountsPayable = model('AccountsPayable', '../models/finance/AccountsPayable');
  const apps = await ApPaymentApplication.find({ $or: [{ journalEntryId: { $in: jeIds } }, { payingJournalEntryId: { $in: jeIds } }] })
    .select('journalEntryId payingJournalEntryId accountsPayableId bills.billId amount paymentMeta.whtAmount').lean();
  const billIds = [...new Set(apps.flatMap((a) => [a.accountsPayableId, ...(a.bills || []).map((b) => b.billId)]).filter(Boolean).map(String))];
  const bills = new Map((await AccountsPayable.find({ _id: { $in: billIds } }).select('vendor.name billNumber').lean()).map((b) => [String(b._id), b]));
  const out = new Map();
  apps.forEach((a) => {
    const names = [...new Set([a.accountsPayableId, ...(a.bills || []).map((b) => b.billId)].filter(Boolean)
      .map((id) => bills.get(String(id))?.vendor?.name).filter(Boolean))];
    const info = { party: names.join(', '), gross: r2((a.amount || 0)), wht: r2(a.paymentMeta?.whtAmount || 0) };
    [a.journalEntryId, a.payingJournalEntryId].filter(Boolean).forEach((id) => out.set(String(id), info));
  });
  return out;
};

/**
 * Register of the tax accounts of one kind between from and to.
 * → { accounts: [{ ...account, opening, credits, debits, closing, months: [{ period, credits, debits, deposits, cprMissing }] }],
 *     rows: [...ledger rows], parties: [{ party, deducted, count }] }
 */
const taxRegister = async ({ companyId, kind = 'wht', from, to, accountId = null }) => {
  const accounts = (await taxAccountsOf(companyId)).filter((a) => a.kind === kind && (!accountId || String(a._id) === String(accountId)));
  if (!accounts.length) return { accounts: [], rows: [], parties: [] };
  const ids = accounts.map((a) => a._id);
  const gls = await GeneralLedger().find({ account: { $in: ids }, status: 'posted', date: { $gte: from, $lte: to } })
    .select('account journalEntry entryNumber date description debit credit reference').sort({ date: 1, entryNumber: 1 }).lean();
  const jeIds = [...new Set(gls.map((g) => String(g.journalEntry)).filter(Boolean))].map(toId);
  const jes = new Map((await JournalEntry().find({ _id: { $in: jeIds } }).select('entryNumber description voucherSeries').lean()).map((j) => [String(j._id), j]));
  const parties = await partiesOfVouchers(jeIds);
  const deposits = await TaxDeposit().find({ taxAccount: { $in: ids }, status: 'active' })
    .populate('voucher', 'entryNumber status date').lean();
  const depositByVoucher = new Map(deposits.filter((d) => d.voucher).map((d) => [String(d.voucher._id), d]));

  const rows = gls.map((g) => {
    const je = jes.get(String(g.journalEntry));
    const p = parties.get(String(g.journalEntry));
    const dep = depositByVoucher.get(String(g.journalEntry));
    return {
      _id: g._id,
      account: g.account,
      date: g.date,
      period: ymOf(g.date),
      voucherId: g.journalEntry,
      entryNumber: g.entryNumber || je?.entryNumber,
      voucherSeries: je?.voucherSeries || '',
      description: (g.description || je?.description || '').slice(0, 160),
      party: p?.party || '',
      grossPaid: p ? r2(p.gross + p.wht) : null,
      credit: r2(g.credit),
      debit: r2(g.debit),
      reference: g.reference || '',
      deposit: dep ? { _id: dep._id, cprNo: dep.cprNo, psid: dep.psid, period: dep.period } : null
    };
  });

  const out = [];
  for (const a of accounts) {
    const own = rows.filter((r) => String(r.account) === String(a._id));
    const opening = await balanceBefore([a._id], from);
    const credits = r2(own.reduce((t, r) => t + r.credit, 0));
    const debits = r2(own.reduce((t, r) => t + r.debit, 0));
    const months = {};
    own.forEach((r) => {
      months[r.period] = months[r.period] || { period: r.period, credits: 0, debits: 0 };
      months[r.period].credits = r2(months[r.period].credits + r.credit);
      months[r.period].debits = r2(months[r.period].debits + r.debit);
    });
    const accDeposits = deposits.filter((d) => String(d.taxAccount) === String(a._id));
    accDeposits.forEach((d) => {
      const { from: mf } = monthRange(d.period);
      if (mf < new Date(from.getFullYear(), from.getMonth(), 1) || mf > to) return;
      months[d.period] = months[d.period] || { period: d.period, credits: 0, debits: 0 };
    });
    const monthList = Object.values(months).sort((x, y) => x.period.localeCompare(y.period)).map((m) => {
      const deps = accDeposits.filter((d) => d.period === m.period);
      const deposited = r2(deps.filter((d) => d.voucher?.status === 'posted').reduce((t, d) => t + d.amount, 0));
      return {
        ...m,
        deposits: deps.map((d) => ({ _id: d._id, amount: d.amount, cprNo: d.cprNo, psid: d.psid, depositDate: d.depositDate, voucher: d.voucher })),
        deposited,
        // For WHT: tax deducted in the month less what is recorded as deposited for it
        outstanding: kind === 'wht' ? r2(m.credits - deposited) : null,
        cprMissing: deps.filter((d) => !d.cprNo).length
      };
    });
    // Liabilities shown as credit balances
    const sign = a.type === 'Liability' ? -1 : 1;
    out.push({
      ...a, opening: r2(opening * sign), credits, debits, closing: r2((opening + debits - credits) * sign), months: monthList
    });
  }

  const partyMap = new Map();
  rows.filter((r) => r.credit > 0).forEach((r) => {
    const k = r.party || '(not linked to a bill payment)';
    const cur = partyMap.get(k) || { party: k, deducted: 0, count: 0, grossPaid: 0 };
    cur.deducted = r2(cur.deducted + r.credit);
    cur.grossPaid = r2(cur.grossPaid + (r.grossPaid || 0));
    cur.count += 1;
    partyMap.set(k, cur);
  });

  return { accounts: out, rows, parties: [...partyMap.values()].sort((x, y) => y.deducted - x.deducted) };
};

/** Sales tax by month: output (credits − debits on output accounts) vs input (debits − credits on input accounts) */
const salesTaxByMonth = async ({ companyId, from, to }) => {
  const accounts = (await taxAccountsOf(companyId)).filter((a) => a.kind !== 'wht');
  if (!accounts.length) return { accounts: [], months: [] };
  const rows = await GeneralLedger().aggregate([
    { $match: { account: { $in: accounts.map((a) => a._id) }, status: 'posted', date: { $gte: from, $lte: to } } },
    { $group: { _id: { account: '$account', y: { $year: { date: '$date', timezone: 'Asia/Karachi' } }, m: { $month: { date: '$date', timezone: 'Asia/Karachi' } } }, dr: { $sum: '$debit' }, cr: { $sum: '$credit' } } }
  ]);
  const months = {};
  rows.forEach((r) => {
    const a = accounts.find((x) => String(x._id) === String(r._id.account));
    const k = `${r._id.y}-${pad(r._id.m)}`;
    months[k] = months[k] || { period: k, output: 0, input: 0 };
    if (a.kind === 'sales_tax_output') months[k].output = r2(months[k].output + r.cr - r.dr);
    else months[k].input = r2(months[k].input + r.dr - r.cr);
  });
  return {
    accounts,
    months: Object.values(months).sort((x, y) => x.period.localeCompare(y.period)).map((m) => ({ ...m, net: r2(m.output - m.input) }))
  };
};

module.exports = { taxAccountsOf, taxRegister, salesTaxByMonth, monthRange, ymOf, kindOf };

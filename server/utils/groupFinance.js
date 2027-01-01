/**
 * Finance figures of the whole group, or of one company, shown on the President Dashboard and the CEO dashboard, so both
 * always agree. One company is filtered as on the Finance dashboard.
 */
const JournalEntry = require('../models/finance/JournalEntry');
const Account = require('../models/finance/Account');
const PlacementCompany = require('../models/hr/Company');
const { payablePosition, openAmount } = require('./payablePosition');
const { receivablePosition, overdueAmount } = require('./receivablePosition');
const { companyQuery } = require('./financeCompanyContext');
const { PK_TZ, pkParts, pkDate, pkDayEnd, pkFyStart } = require('./pakistanDay');

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const sumOf = (list, f) => r2(list.reduce((t, x) => t + (Number(typeof f === 'function' ? f(x) : x[f]) || 0), 0));

const monthKey = (y, m) => `${y}-${String(m + 1).padStart(2, '0')}`;
/** Last `count` Pakistan months, oldest first, ending with the current one */
const lastMonths = (count) => {
  const { y, m } = pkParts();
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y, m - (count - 1) + i, 1));
    return {
      key: monthKey(d.getUTCFullYear(), d.getUTCMonth()),
      y: d.getUTCFullYear(),
      m: d.getUTCMonth(),
      label: d.toLocaleString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' })
    };
  });
};

// Year-end closing journals are left out of P&L, as on the Finance dashboard
const notClosingEntry = { reference: { $not: /^CLOSE-/ } };

/** Bank and cash GL accounts: the rule of the Finance dashboard, Cash Flow and Balance Sheet */
const CASH_ACCOUNT_FILTER = {
  type: 'Asset',
  $or: [
    { detailType: { $in: ['Bank', 'Cash and Cash Equivalents', 'Cash on hand'] } },
    { category: { $regex: /^cash/i } }
  ]
};

/** Group finance: cash & bank, P&L this month vs last, 12-month trend, receivables and payables — all companies, or the given one */
const groupFinance = async (company = null) => {
  const q = (filters) => companyQuery(filters, company);
  const jeMatch = (filters) => (company ? { ...filters, companyId: company._id } : filters);
  const months = lastMonths(12);
  const now = pkDayEnd(); // vouchers dated today count, as in the Finance reports
  const { y, m } = pkParts(now);
  const thisMonthStart = pkDate(y, m, 1);
  const lastMonthStart = pkDate(y, m - 1, 1);
  const first = pkDate(months[0].y, months[0].m, 1);

  const cashAccounts = await Account.find(q(CASH_ACCOUNT_FILTER)).select('name accountNumber').lean();
  const cashIds = cashAccounts.map((a) => a._id);

  // The days just before this month, as many as have passed in it: what the Finance dashboard compares "This month" with
  const previousTo = new Date(thisMonthStart.getTime() - 1);
  const previousFrom = new Date(previousTo.getTime() - (now.getTime() - thisMonthStart.getTime()));

  const [plMonthly, plPrevious, cashMonthly, cashSplit, payable, receivable, companies] = await Promise.all([
    JournalEntry.aggregate([
      { $match: jeMatch({ status: 'posted', ...notClosingEntry, date: { $gte: first, $lte: now } }) },
      { $unwind: '$lines' },
      { $lookup: { from: 'accounts', localField: 'lines.account', foreignField: '_id', as: 'acc' } },
      { $unwind: '$acc' },
      { $match: { 'acc.type': { $in: ['Revenue', 'Expense'] } } },
      {
        $group: {
          _id: { k: { $dateToString: { format: '%Y-%m', date: '$date', timezone: PK_TZ } }, t: '$acc.type' },
          debit: { $sum: '$lines.debit' },
          credit: { $sum: '$lines.credit' }
        }
      }
    ]),
    JournalEntry.aggregate([
      { $match: jeMatch({ status: 'posted', ...notClosingEntry, date: { $gte: previousFrom, $lte: previousTo } }) },
      { $unwind: '$lines' },
      { $lookup: { from: 'accounts', localField: 'lines.account', foreignField: '_id', as: 'acc' } },
      { $unwind: '$acc' },
      { $match: { 'acc.type': { $in: ['Revenue', 'Expense'] } } },
      { $group: { _id: '$acc.type', debit: { $sum: '$lines.debit' }, credit: { $sum: '$lines.credit' } } }
    ]),
    cashIds.length ? JournalEntry.aggregate([
      { $match: jeMatch({ status: 'posted', date: { $lte: now } }) },
      { $unwind: '$lines' },
      { $match: { 'lines.account': { $in: cashIds } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m', date: '$date', timezone: PK_TZ } },
          net: { $sum: { $subtract: ['$lines.debit', '$lines.credit'] } },
          cashIn: { $sum: '$lines.debit' },
          cashOut: { $sum: '$lines.credit' }
        }
      }
    ]) : [],
    cashIds.length ? JournalEntry.aggregate([
      { $match: jeMatch({ status: 'posted', date: { $lte: now } }) },
      { $unwind: '$lines' },
      { $match: { 'lines.account': { $in: cashIds } } },
      // One company: by bank and cash account instead
      { $group: { _id: company ? '$lines.account' : '$companyId', balance: { $sum: { $subtract: ['$lines.debit', '$lines.credit'] } } } }
    ]) : [],
    payablePosition({ q, jeMatch }, now),
    receivablePosition({ q, jeMatch }, now),
    PlacementCompany.find({}).select('name companyCode').lean()
  ]);

  const pick = (k, t) => plMonthly.find((x) => x._id.k === k && x._id.t === t) || { debit: 0, credit: 0 };
  const firstKey = months[0].key;
  let running = cashMonthly.filter((x) => x._id < firstKey).reduce((t, x) => t + x.net, 0);
  const trend = months.map(({ key, label }) => {
    const revenue = r2(pick(key, 'Revenue').credit - pick(key, 'Revenue').debit);
    const expenses = r2(pick(key, 'Expense').debit - pick(key, 'Expense').credit);
    const cash = cashMonthly.find((x) => x._id === key);
    running += cash?.net || 0;
    return {
      month: key,
      label,
      revenue,
      expenses,
      netProfit: r2(revenue - expenses),
      cashBalance: r2(running),
      cashIn: r2(cash?.cashIn),
      cashOut: r2(cash?.cashOut)
    };
  });
  const current = trend[trend.length - 1];
  const previous = trend[trend.length - 2];

  // Year to date = financial year, from 1 July, as in every Finance report
  const fy = pkParts(pkFyStart(now));
  const ytdStartMonth = monthKey(fy.y, fy.m);
  const ytd = trend.filter((t) => t.month >= ytdStartMonth);

  const previousOf = (t) => plPrevious.find((x) => x._id === t) || { debit: 0, credit: 0 };
  const previousRevenue = r2(previousOf('Revenue').credit - previousOf('Revenue').debit);
  const previousExpenses = r2(previousOf('Expense').debit - previousOf('Expense').credit);

  const companyName = new Map(companies.map((c) => [String(c._id), c.name]));
  const accountName = new Map(cashAccounts.map((a) => [String(a._id), a.name]));
  const cashRows = cashSplit
    .map((x) => (company
      ? { accountId: x._id, name: accountName.get(String(x._id)) || 'Unknown account', balance: r2(x.balance) }
      : { companyId: x._id || null, name: x._id ? (companyName.get(String(x._id)) || 'Unknown company') : 'No company set', balance: r2(x.balance) }))
    .filter((x) => Math.abs(x.balance) > 0.5)
    .sort((a, b) => b.balance - a.balance);

  // Totals = the payable and receivable accounts, as in the Trial Balance; the bills and invoices
  // give what is overdue, as in the Aged reports
  // Payables: a bill not posted yet is not in the account, so it is not in "overdue" either but given on its own, and
  // advances booked on the account lower both. Overdue can then never be more than the total beside it.
  const notPosted = new Set(payable.notPostedBills.map((b) => String(b._id)));
  const apPosted = payable.openBills.filter((b) => !notPosted.has(String(b._id)));
  const apUnpaid = apPosted.filter((b) => openAmount(b) > 0);
  const apOverdue = overdueAmount(apPosted.map((b) => ({ dueDate: b.dueDate, balance: openAmount(b) })), now);
  const apOverdueCount = apUnpaid.filter((b) => overdueAmount([{ dueDate: b.dueDate, balance: openAmount(b) }], now) > 0).length;
  return {
    company: company ? { _id: company._id, name: company.name } : null,
    cash: {
      total: current.cashBalance,
      previousMonthEnd: previous.cashBalance,
      byCompany: company ? [] : cashRows,
      byAccount: company ? cashRows : []
    },
    thisMonth: { revenue: current.revenue, expenses: current.expenses, netProfit: current.netProfit, cashIn: current.cashIn, cashOut: current.cashOut },
    lastMonth: { revenue: previous.revenue, expenses: previous.expenses, netProfit: previous.netProfit },
    previousPeriod: { revenue: previousRevenue, expenses: previousExpenses, netProfit: r2(previousRevenue - previousExpenses), from: previousFrom, to: previousTo },
    yearToDate: {
      from: pkFyStart(now),
      revenue: sumOf(ytd, 'revenue'),
      expenses: sumOf(ytd, 'expenses'),
      netProfit: sumOf(ytd, 'netProfit')
    },
    trend,
    payables: {
      total: payable.ledger,
      count: apUnpaid.length,
      overdue: Math.min(apOverdue, Math.max(0, payable.ledger)),
      overdueCount: apOverdueCount,
      notPosted: payable.notPosted,
      notPostedCount: payable.notPostedCount
    },
    // Old invoices without a company count for the historical company while their vouchers do not: never more than the account
    receivables: { total: receivable.ledger, count: receivable.count, overdue: Math.min(receivable.overdue, Math.max(0, receivable.ledger)), overdueCount: receivable.overdueCount },
    monthStart: thisMonthStart,
    lastMonthStart
  };
};

/** Companies for the dashboards' company selector: the active ones, as in Finance */
const selectableCompanies = () => PlacementCompany.find({ isActive: true }).select('name companyCode').sort({ name: 1 }).lean();

/** Finance figures for a ?companyId= value: empty = the whole group; an unknown company is a 404 */
const financeForCompany = async (companyId) => {
  const id = String(companyId || '');
  if (!id) return groupFinance();
  const company = /^[a-f\d]{24}$/i.test(id) ? await PlacementCompany.findById(id).select('name').lean() : null;
  if (!company) {
    const err = new Error('Company not found');
    err.statusCode = 404;
    throw err;
  }
  return groupFinance(company);
};

module.exports = { r2, sumOf, PK_TZ, pkParts, pkDate, lastMonths, CASH_ACCOUNT_FILTER, groupFinance, selectableCompanies, financeForCompany };

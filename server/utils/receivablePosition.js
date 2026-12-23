/**
 * What customers owe a company at a date, one figure for every page: the receivable accounts (Trial Balance,
 * Balance Sheet), the unpaid invoices, and what the accounts hold beyond them. Same idea as payablePosition.
 */
const Account = require('../models/finance/Account');
const AccountsReceivable = require('../models/finance/AccountsReceivable');
const JournalEntry = require('../models/finance/JournalEntry');
const { pkDayStart } = require('./pakistanDay');

const cents = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Past due at a date: the due day has ended. Overpaid documents count as credits. One rule for bills and invoices. */
const overdueAmount = (parts, asOf) => {
  const today = pkDayStart(asOf);
  return Math.max(0, cents(parts.filter((p) => p.dueDate && new Date(p.dueDate) < today).reduce((t, p) => t + p.balance, 0)));
};

/**
 * An invoice's unpaid balance by due date. With an instalment plan each unpaid instalment has its own due date;
 * what the plan does not cover stays on the invoice's due date.
 */
const receivableParts = (inv) => {
  const balance = cents((Number(inv.totalAmount) || 0) - (Number(inv.amountPaid) || 0));
  if (Math.abs(balance) <= 0.009) return [];
  let left = balance;
  const parts = [];
  if (balance > 0) {
    (inv.installments || [])
      .map((x, i) => ({ no: i + 1, status: x.status, dueDate: x.dueDate, total: Number(x.amount) || 0, paid: Number(x.paidAmount) || 0 }))
      .filter((x) => !['paid', 'cancelled'].includes(x.status) && x.total - x.paid > 0.009)
      .sort((a, b) => new Date(a.dueDate || 0) - new Date(b.dueDate || 0))
      .forEach((x) => {
        const part = Math.min(cents(x.total - x.paid), left);
        if (part <= 0.009) return;
        parts.push({ instalment: x.no, dueDate: x.dueDate || inv.dueDate, total: x.total, paid: cents(x.total - part), balance: part });
        left = cents(left - part);
      });
  }
  if (Math.abs(left) > 0.009) parts.push({ dueDate: inv.dueDate, total: parts.length ? left : inv.totalAmount, paid: parts.length ? 0 : inv.amountPaid, balance: left });
  return parts;
};

/** Invoices still open at a date, overpaid ones too */
const openInvoiceFilter = (asOf) => ({
  status: { $ne: 'cancelled' },
  invoiceDate: { $lte: asOf },
  $expr: { $gt: [{ $abs: { $subtract: [{ $ifNull: ['$totalAmount', 0] }, { $ifNull: ['$amountPaid', 0] }] } }, 0.009] }
});

// Customer receivable accounts in posted vouchers up to a date (employee loans and advances are not customers)
const receivableLedgerBalance = async (jeMatch, asOf) => {
  const accountIds = await Account.find({
    type: 'Asset',
    $or: [{ detailType: 'Accounts Receivable' }, { accountNumber: '1100', name: /receivable/i }]
  }).distinct('_id');
  const [row] = await JournalEntry.aggregate([
    { $match: jeMatch({ status: 'posted', date: { $lte: asOf }, 'lines.account': { $in: accountIds } }) },
    { $unwind: '$lines' },
    { $match: { 'lines.account': { $in: accountIds } } },
    { $group: { _id: null, debit: { $sum: '$lines.debit' }, credit: { $sum: '$lines.credit' } } }
  ]);
  return (row?.debit || 0) - (row?.credit || 0);
};

/** The company's receivable at a date: the ledger, the unpaid invoices, and what the ledger holds beyond them */
const receivablePosition = async ({ q, jeMatch }, asOf) => {
  const [ledger, open] = await Promise.all([
    receivableLedgerBalance(jeMatch, asOf),
    AccountsReceivable.find(q(openInvoiceFilter(asOf))).select('dueDate totalAmount amountPaid installments').lean()
  ]);
  const byInvoice = open.map(receivableParts);
  const parts = byInvoice.flat();
  const invoices = cents(parts.reduce((t, p) => t + p.balance, 0));
  return {
    asOf,
    ledger: cents(ledger),
    invoices,
    other: cents(ledger - invoices),
    overdue: overdueAmount(parts, asOf),
    count: byInvoice.filter((list) => list.some((p) => p.balance > 0)).length,
    overdueCount: byInvoice.filter((list) => overdueAmount(list, asOf) > 0).length
  };
};

module.exports = { receivableLedgerBalance, receivablePosition, receivableParts, openInvoiceFilter, overdueAmount };

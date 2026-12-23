/**
 * What a company owes its vendors at a date, one figure for every page: the Accounts Payable account (Trial Balance,
 * Balance Sheet), the open bills, and what makes the two differ.
 *
 * A bill stays payable until its payment is posted: a payment still waiting for signatures does not lower it. Late payment
 * charges are not in the ledger until they are paid. This is for reports only; how much of a bill can still be paid is
 * AccountsPayable.balanceDue / FinanceHelper.getAPOutstanding.
 */
const Account = require('../models/finance/Account');
const AccountsPayable = require('../models/finance/AccountsPayable');
const JournalEntry = require('../models/finance/JournalEntry');
const { overdueAmount } = require('./receivablePosition');

const cents = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** Bills that count: not drafts, not cancelled */
const OPEN_BILL = { status: { $nin: ['draft', 'cancelled'] }, voidedAt: null };
const openAmount = (bill) => cents((bill.totalAmount || 0) - (bill.amountPaid || 0) - (bill.advanceApplied || 0));
const awaitingSignature = (bill) => cents(Math.min(Math.max(0, openAmount(bill)), (bill.paymentPending || 0) + (bill.advancePending || 0)));
/** The same, inside an aggregation */
const openAmountExpr = {
  $subtract: [{ $ifNull: ['$totalAmount', 0] }, { $add: [{ $ifNull: ['$amountPaid', 0] }, { $ifNull: ['$advanceApplied', 0] }] }]
};

/** @param scope { q, jeMatch } of financeScope(req); for all companies pass functions that add nothing */
const payablePosition = async ({ q, jeMatch }, asOf, { populate = false } = {}) => {
  const accountIds = await Account.find({ type: 'Liability', name: /^\s*accounts payable\s*$/i }).distinct('_id');
  const inLedger = { status: 'posted', date: { $lte: asOf }, 'lines.account': { $in: accountIds } };
  const query = AccountsPayable.find(q({
    ...OPEN_BILL,
    $or: [{ billDate: { $lte: asOf } }, { billDate: null }],
    $expr: { $gt: [{ $abs: openAmountExpr }, 0.009] }
  })).select('billNumber vendorInvoiceNumber billDate dueDate vendor payeeEmployee totalAmount amountPaid advanceApplied advancePending paymentPending status');
  if (populate) query.populate('payeeEmployee', 'firstName lastName employeeId');

  const [[row], bills] = await Promise.all([
    JournalEntry.aggregate([
      { $match: jeMatch(inLedger) },
      { $unwind: '$lines' },
      { $match: { 'lines.account': { $in: accountIds } } },
      { $group: { _id: null, credit: { $sum: '$lines.credit' }, debit: { $sum: '$lines.debit' } } }
    ]),
    query.lean()
  ]);

  const numbers = bills.map((b) => b.billNumber).filter(Boolean);
  const posted = bills.length
    ? await JournalEntry.find(jeMatch({ ...inLedger, $or: [{ referenceId: { $in: bills.map((b) => b._id) } }, { reference: { $in: numbers } }] })).select('referenceId reference').lean()
    : [];
  const known = new Set(posted.flatMap((e) => [String(e.referenceId || ''), e.reference || '']).filter(Boolean));
  const notPosted = bills.filter((b) => !known.has(String(b._id)) && !known.has(b.billNumber));

  const sum = (list, f) => cents(list.reduce((t, b) => t + f(b), 0));
  const ledger = cents((row?.credit || 0) - (row?.debit || 0));
  const open = sum(bills, openAmount);
  const missing = sum(notPosted, openAmount);
  return {
    asOf,
    ledger,
    bills: open,
    awaitingSignatures: sum(bills, awaitingSignature),
    notPosted: missing,
    notPostedCount: notPosted.length,
    other: cents(ledger - open + missing), // advances, opening and manual vouchers booked on the account itself
    overdue: overdueAmount(bills.map((b) => ({ dueDate: b.dueDate, balance: openAmount(b) })), asOf),
    openBills: bills,
    notPostedBills: notPosted
  };
};

module.exports = { payablePosition, openAmount, awaitingSignature, openAmountExpr, OPEN_BILL };

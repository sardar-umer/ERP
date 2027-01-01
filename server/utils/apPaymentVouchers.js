const ApPaymentApplication = require('../models/finance/ApPaymentApplication');
const JournalEntry = require('../models/finance/JournalEntry');

const cents = (n) => Math.round((Number(n) || 0) * 100);
const text = (s) => String(s || '').trim();
const isSigned = (je) => je.signedDocumentStatus === 'signed' && Boolean(je.signedDocumentAt);

/**
 * The voucher behind each payment in AccountsPayable.payments. A payment row does not store its voucher, so it is
 * found through the settlement that made it: same bill, amount and reference (same date first). Each settlement is
 * used once per bill; a payment without a match gets no voucher rather than a guessed one.
 * @param bills lean bills with `payments`
 * @returns Map payment id → { amount, billCount, vouchers: [{ _id, entryNumber }], unsignedVouchers, signedAt, signedBy }
 */
async function findBillPaymentVouchers(bills) {
  const result = new Map();
  const billIds = (bills || []).map((b) => b._id);
  if (!billIds.length) return result;

  const apps = await ApPaymentApplication.find({
    sourceType: 'bank_payment',
    workflowStatus: 'fully_approved',
    $or: [{ accountsPayableId: { $in: billIds } }, { 'bills.billId': { $in: billIds } }]
  }).select('accountsPayableId bills amount paymentMeta.reference journalEntryId payingJournalEntryId').lean();
  if (!apps.length) return result;

  const entries = await JournalEntry.find({
    _id: { $in: apps.flatMap((a) => [a.journalEntryId, a.payingJournalEntryId]).filter(Boolean) }
  }).select('entryNumber date status signedDocumentStatus signedDocumentAt signedBySignatory').lean();
  const entryById = new Map(entries.map((e) => [String(e._id), e]));

  const byBill = new Map();
  for (const app of apps) {
    const items = app.bills?.length ? app.bills : [{ billId: app.accountsPayableId, amount: app.amount }];
    for (const item of items) {
      const key = String(item.billId);
      if (!byBill.has(key)) byBill.set(key, []);
      byBill.get(key).push({ app, billCount: items.length, amount: cents(item.amount), reference: text(app.paymentMeta?.reference) });
    }
  }

  for (const bill of bills) {
    const free = byBill.get(String(bill._id)) || [];
    for (const sameDate of [true, false]) {
      for (const payment of bill.payments || []) {
        if (result.has(String(payment._id))) continue;
        const at = free.findIndex((c) => c.amount === cents(payment.amount)
          && c.reference === text(payment.reference)
          && (!sameDate || +new Date(entryById.get(String(c.app.journalEntryId))?.date) === +new Date(payment.paymentDate)));
        if (at < 0) continue;
        const [{ app, billCount }] = free.splice(at, 1);
        const vouchers = [app.payingJournalEntryId, app.journalEntryId]
          .map((id) => id && entryById.get(String(id)))
          .filter((e) => e && !['reversed', 'cancelled'].includes(e.status));
        if (!vouchers.length) continue;
        const brief = (e) => ({ _id: e._id, entryNumber: e.entryNumber });
        result.set(String(payment._id), {
          amount: app.amount,
          billCount,
          vouchers: vouchers.map(brief),
          unsignedVouchers: vouchers.filter((e) => !isSigned(e)).map(brief),
          signedAt: vouchers[0].signedDocumentAt || null,
          signedBy: vouchers[0].signedBySignatory || ''
        });
      }
    }
  }
  return result;
}

module.exports = { findBillPaymentVouchers };

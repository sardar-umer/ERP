/**
 * Arrears, total due, paid and balance per fee voucher, as the school's own voucher report shows them.
 *
 * The API sends only what is left: a voucher's `arrears` drops to 0 once it is paid, and the paid amount is
 * on the receipts, not on the voucher. So:
 *   paid     receipts the school put on this voucher (reversed ones left out)
 *   arrears  the arrears still printed, or what was paid above the voucher's own fee, whichever is more
 *   balance  total due − paid. A voucher the school calls paid has its own fee settled even when the
 *            receipt is on another voucher (a later one that carried it as arrears).
 */
const { SOURCE } = require('./schoolErpSync');
const { isReversal } = require('./schoolErpPosting');
const { SchoolFeePayment, SchoolFeeAdjustment } = require('../models/finance/SchoolErp');

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
// The school adds "_PAID_<number>" when one transfer is saved for several months
const cleanRef = (ref) => String(ref || '').replace(/_PAID_\d+$/, '').trim();

/** vouchers: lean rows with voucherId, voucherNumber, amount, arrears, status → Map(voucherId → figures) */
async function voucherFigures(vouchers) {
  const byId = new Map(vouchers.map((v) => [v.voucherId, v]));
  const byNumber = new Map(vouchers.filter((v) => v.voucherNumber).map((v) => [v.voucherNumber, v]));
  const [payments, adjustments] = await Promise.all([
    SchoolFeePayment.find({
      source: SOURCE,
      status: { $nin: ['reversed', 'suspense'] },
      $or: [{ 'voucherNumbers.voucherId': { $in: [...byId.keys()] } }, { 'voucherNumbers.voucherNumber': { $in: [...byNumber.keys()] } }]
    }).select('paymentId voucherNumbers receivedDate mode bankName bankReference').sort({ receivedDate: 1 }).lean(),
    SchoolFeeAdjustment.find({ source: SOURCE, paymentId: { $ne: null }, status: { $nin: ['reversed', 'cancelled'] } }).select('paymentId type reason').lean()
  ]);
  const reversed = new Set(adjustments.filter(isReversal).map((a) => a.paymentId));

  const got = new Map(vouchers.map((v) => [v.voucherId, { paid: 0, paidOn: null, receipts: [] }]));
  payments.filter((p) => !reversed.has(p.paymentId)).forEach((p) => {
    p.voucherNumbers.forEach((ref) => {
      const v = ref.voucherId ? byId.get(ref.voucherId) : byNumber.get(ref.voucherNumber);
      if (!v) return;
      const g = got.get(v.voucherId);
      g.paid = r2(g.paid + ref.amount);
      g.paidOn = p.receivedDate || g.paidOn;
      const bank = p.mode === 'cash' ? 'Cash' : (p.bankName || '');
      const reference = cleanRef(p.bankReference);
      if (!g.receipts.some((x) => x.bank === bank && x.reference === reference)) g.receipts.push({ bank, reference });
    });
  });

  const result = new Map();
  vouchers.forEach((v) => {
    const g = got.get(v.voucherId);
    const fee = r2(v.amount);
    const arrears = r2(Math.max(v.arrears || 0, g.paid - fee, 0));
    const totalDue = r2(fee + arrears);
    const settled = v.status === 'paid' ? Math.max(g.paid, fee) : g.paid;
    result.set(v.voucherId, {
      ...g,
      arrears,
      totalDue,
      balance: v.status === 'cancelled' ? 0 : r2(Math.max(0, totalDue - settled)),
      paidElsewhere: v.status === 'paid' && g.paid < fee
    });
  });
  return result;
}

/** Grand total of a list, cancelled vouchers left out. */
function totalFigures(vouchers, figures) {
  const total = { count: 0, fee: 0, arrears: 0, totalDue: 0, paid: 0, balance: 0 };
  vouchers.filter((v) => v.status !== 'cancelled').forEach((v) => {
    const f = figures.get(v.voucherId);
    total.count += 1;
    total.fee = r2(total.fee + (v.amount || 0));
    ['arrears', 'totalDue', 'paid', 'balance'].forEach((k) => { total[k] = r2(total[k] + f[k]); });
  });
  return total;
}

module.exports = { voucherFigures, totalFigures };

/**
 * Withholding tax and SST withheld entered on a store bill must be deducted once in total, however many payments
 * settle it. Each payment records what it withheld per bill (paymentMeta.billDeductions); rejected and deleted
 * payments do not count.
 */
const mongoose = require('mongoose');

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const pkr = (n) => `PKR ${r2(n).toLocaleString('en-PK', { minimumFractionDigits: 2 })}`;
const KINDS = [
  { key: 'wht', field: 'withholdingTaxAmount', label: 'Withholding tax' },
  { key: 'sst', field: 'sstWithheldAmount', label: 'SST withheld' }
];

const hasDeductions = (bill) => KINDS.some(({ field }) => Number(bill?.[field]) > 0);

/** Map billId → { wht, sst } already withheld by payments waiting for signatures or approved */
const withheldByBill = async (billIds = []) => {
  const ids = billIds.filter(Boolean).map(String);
  const out = new Map(ids.map((id) => [id, { wht: 0, sst: 0 }]));
  if (!ids.length) return out;
  const ApPaymentApplication = mongoose.models.ApPaymentApplication || require('../models/finance/ApPaymentApplication');
  const apps = await ApPaymentApplication.find({
    workflowStatus: { $ne: 'rejected' },
    sourceType: 'bank_payment',
    $or: [{ accountsPayableId: { $in: ids } }, { 'bills.billId': { $in: ids } }]
  }).select('accountsPayableId bills amount paymentMeta').lean();
  apps.forEach((app) => {
    const meta = app.paymentMeta || {};
    // Payments made before the per-bill record existed: split by the amount paid on each bill
    const rows = meta.billDeductions?.length
      ? meta.billDeductions
      : (app.bills?.length ? app.bills : [{ billId: app.accountsPayableId, amount: app.amount }]).map((b) => {
        const share = Number(app.amount) > 0 ? b.amount / app.amount : 0;
        return { billId: b.billId, wht: r2((meta.whtAmount || 0) * share), sst: r2((meta.sstWithheldAmount || 0) * share) };
      });
    rows.forEach((row) => {
      const cur = out.get(String(row.billId));
      if (!cur) return;
      cur.wht = r2(cur.wht + (Number(row.wht) || 0));
      cur.sst = r2(cur.sst + (Number(row.sst) || 0));
    });
  });
  return out;
};

/** Split `total` over rows by weight; the last weighted row takes the rounding */
const splitByWeight = (total, weights) => {
  const sum = weights.reduce((s, w) => s + w, 0);
  if (!(total > 0) || !(sum > 0)) return weights.map(() => 0);
  const last = weights.reduce((at, w, i) => (w > 0 ? i : at), 0);
  let left = r2(total);
  return weights.map((w, i) => {
    if (i === last || !(w > 0)) return 0;
    const part = r2((total * w) / sum);
    left = r2(left - part);
    return part;
  }).map((part, i) => (i === last ? left : part));
};

/**
 * What this payment withholds on each bill. Bills get their own share of the outstanding deduction first; anything above that goes
 * to the bills that have none. Throws when a bill's tax was already withheld by an earlier payment.
 * @param {{ bill: object, amount: number }[]} rows
 */
const allocateBillDeductions = async (rows, { wht = 0, sst = 0 } = {}) => {
  if (!(wht > 0) && !(sst > 0)) return [];
  const already = await withheldByBill(rows.map((r) => r.bill._id));
  const out = rows.map((r) => ({ billId: r.bill._id, wht: 0, sst: 0 }));
  // A part payment carries its share of what is left — the same split the payment screens fill in
  const shareOf = ({ bill, amount }) => {
    const open = r2(['advanceApplied', 'advancePending', 'amountPaid', 'paymentPending']
      .reduce((left, f) => left - (Number(bill[f]) || 0), Number(bill.totalAmount) || 0));
    return open > 0 ? Math.min(1, amount / open) : 1;
  };

  KINDS.forEach(({ key, field, label }) => {
    const entered = r2(key === 'wht' ? wht : sst);
    if (!(entered > 0)) return;
    const due = rows.map((r) => r2(Math.max(0, (Number(r.bill[field]) || 0) - already.get(String(r.bill._id))[key]) * shareOf(r)));
    const dueTotal = r2(due.reduce((s, d) => s + d, 0));
    const own = splitByWeight(Math.min(entered, dueTotal), due);
    const extra = r2(entered - Math.min(entered, dueTotal));
    const others = rows.map((r) => (Number(r.bill[field]) > 0 ? 0 : r.amount));
    const extraSplit = splitByWeight(extra, others.some((w) => w > 0) ? others : rows.map((r) => r.amount));
    rows.forEach((r, i) => {
      const part = r2(own[i] + extraSplit[i]);
      const onBill = r2(r.bill[field]);
      const before = already.get(String(r.bill._id))[key];
      if (onBill > 0 && before > 0 && part > 0 && r2(before + part) > onBill + 0.05) {
        throw new Error(
          `${label} on bill ${r.bill.billNumber} is ${pkr(onBill)} and ${pkr(before)} of it was already withheld by an earlier payment — at most ${pkr(Math.max(0, onBill - before))} is left`
        );
      }
      out[i][key] = part;
    });
  });
  return out;
};

/** Add `withheldSoFar` { wht, sst } to the (lean) bills that carry deductions, for the payment screens */
const attachWithheldSoFar = async (bills = []) => {
  const withDeductions = bills.filter(hasDeductions);
  if (!withDeductions.length) return bills;
  const map = await withheldByBill(withDeductions.map((b) => b._id));
  withDeductions.forEach((b) => { b.withheldSoFar = map.get(String(b._id)); });
  return bills;
};

/**
 * Finance edited the lines of a store bill: work the tax inside each line and the percent deductions out again.
 * Returns why the bill cannot be saved, or null. The bill total is not changed by this.
 */
const resyncStoreBillTax = (bill, previousLines = []) => {
  const lines = Array.isArray(bill?.lineItems) ? bill.lineItems : [];
  if (!lines.length || !(hasDeductions(bill) || lines.some((l) => Number(l.includedTaxAmount) > 0))) return null;
  const amountOf = (l) => r2((Number(l.quantity) || 0) * (Number(l.unitPrice) || 0));
  const before = new Map(previousLines.map((l) => [String(l._id), l]));
  for (const line of lines) {
    const amount = amountOf(line);
    const percent = Number(line.includedTaxPercent) || 0;
    const old = before.get(String(line._id));
    // An unchanged line keeps the exact tax entered on the bill
    if (percent > 0 && !(old && amountOf(old) === amount)) line.includedTaxAmount = r2((amount * percent) / (100 + percent));
    if (Number(line.includedTaxAmount) > 0 && line.includedTaxAmount >= amount) {
      return `Tax of "${line.description}" (${pkr(line.includedTaxAmount)}) must be less than its amount — the unit price here includes the tax`;
    }
  }
  const { billDeductions, billDeductionsProblem } = require('./utilityBillLines');
  const plain = lines.map((l) => ({ amount: amountOf(l), includedTaxAmount: l.includedTaxAmount, noWithholding: l.noWithholding }));
  const { whtBase, taxTotal, ...deductions } = billDeductions(bill, plain);
  Object.assign(bill, deductions);
  return billDeductionsProblem({ ...deductions, billLines: plain, amount: plain.reduce((s, l) => s + l.amount, 0) });
};

module.exports = { withheldByBill, allocateBillDeductions, attachWithheldSoFar, resyncStoreBillTax };

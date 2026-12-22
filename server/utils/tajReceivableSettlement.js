/**
 * Which Taj receivable each booked payment settles (Finance's receivable records, module taj_utilities).
 *
 * The ledger only knows "paid from resident X". The records behind it (aged receivables, customer balances,
 * control account check) need the payment on bills. The split is always worked out again from the bookings
 * themselves, never added to what is there, so bills edited, deleted or booked after their payment cannot
 * leave one bill overpaid and another open:
 *
 *   1. the bill that was paid, up to its own charges (Taj marks this bill paid)
 *   2. then the older bills of the same property and charge type, oldest first (its arrears)
 *   3. what is left stays as a credit on the bill that was paid
 *      (a bill with arrears only has no receivable: the rest goes to the open bills, else the latest one)
 *
 * No journal entry is made here: the ledger total does not move.
 */
const mongoose = require('mongoose');

const MODULE = 'taj_utilities';
const NOTE = 'Taj Utilities payment';
const METHOD = { cash: 'cash', 'bank transfer': 'bank_transfer', cheque: 'cheque', online: 'bank_transfer', other: 'other' };
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const M = (name) => mongoose.model(name);
const sumOf = (list) => r2((list || []).reduce((t, p) => t + (Number(p.amount) || 0), 0));
const time = (d) => new Date(d || 0).getTime();
const byDate = (a, b) => time(a.invoiceDate) - time(b.invoiceDate) || String(a._id).localeCompare(String(b._id));
const groupBy = (list, keyOf) => {
  const map = new Map();
  list.forEach((x) => {
    const k = keyOf(x);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(x);
  });
  return map;
};

/** Status and ageing from the amounts (the model's pre-save rules, for updates that bypass it) */
const stateOf = (ar, total, paid) => {
  const balance = r2(total - paid);
  const aging = { current: 0, days_30: 0, days_60: 0, days_90: 0, days_90_plus: 0 };
  const days = Math.floor((Date.now() - time(ar.dueDate)) / 86400000);
  if (balance > 0) aging[days <= 0 ? 'current' : days <= 30 ? 'days_30' : days <= 60 ? 'days_60' : days <= 90 ? 'days_90' : 'days_90_plus'] = balance;
  let { status } = ar;
  if (balance <= 0 && paid > 0) status = 'paid';
  else if (balance > 0 && time(ar.dueDate) < Date.now()) status = 'overdue';
  else if (paid > 0) status = 'partial';
  else if (['paid', 'partial', 'overdue'].includes(status)) status = 'sent';
  return { status, aging };
};

/**
 * Pure: the payments each receivable of one property should carry.
 * bills [{ _id, invoiceDate, section }], ars (live records), money [{ billId, amount, journalEntry, date, at, … }].
 */
const planSettlement = ({ bills, ars, money }) => {
  const arOf = new Map(ars.map((a) => [String(a.referenceId), a]));
  const billById = new Map(bills.map((b) => [String(b._id), b]));
  const sections = groupBy([...bills].sort(byDate).filter((b) => arOf.has(String(b._id))), (b) => b.section);
  // Receipts Finance entered by hand on a record stay where they are
  const byHand = new Map(ars.map((a) => [String(a._id), (a.payments || []).filter((p) => p.notes !== NOTE)]));
  const due = new Map(ars.map((a) => [String(a._id), r2((a.totalAmount || 0) - sumOf(byHand.get(String(a._id))))]));
  const placed = new Map(ars.map((a) => [String(a._id), []]));
  const unplaced = [];

  const put = (ar, m, amount) => {
    const id = String(ar._id);
    due.set(id, r2(due.get(id) - amount));
    const same = placed.get(id).find((p) => String(p.journalEntry) === String(m.journalEntry));
    if (same) { same.amount = r2(same.amount + amount); return; }
    placed.get(id).push({
      paymentDate: m.date,
      amount: r2(amount),
      paymentMethod: METHOD[String(m.method || '').toLowerCase()] || 'other',
      reference: m.reference || '',
      notes: NOTE,
      journalEntry: m.journalEntry,
      createdBy: m.createdBy
    });
  };

  [...money].sort((a, b) => time(a.at) - time(b.at) || String(a.journalEntry).localeCompare(String(b.journalEntry))).forEach((m) => {
    const bill = billById.get(String(m.billId));
    const list = (bill && sections.get(bill.section)) || [];
    if (!list.length) { unplaced.push(m); return; }
    const own = arOf.get(String(bill._id));
    let left = r2(m.amount);
    const fill = (ar) => {
      const take = Math.min(left, Math.max(0, due.get(String(ar._id))));
      if (take <= 0) return;
      put(ar, m, take);
      left = r2(left - take);
    };
    if (own) fill(own);
    list.filter((b) => byDate(b, bill) < 0).forEach((b) => fill(arOf.get(String(b._id))));
    if (left > 0 && !own) list.forEach((b) => fill(arOf.get(String(b._id))));
    if (left > 0) put(own || arOf.get(String(list[list.length - 1]._id)), m, left);
  });

  const key = (p) => `${p.journalEntry}|${r2(p.amount)}`;
  const changes = [];
  ars.forEach((ar) => {
    const id = String(ar._id);
    const payments = [...byHand.get(id), ...placed.get(id)];
    const paid = sumOf(payments);
    const { status, aging } = stateOf(ar, r2(ar.totalAmount), paid);
    const samePayments = r2(ar.amountPaid) === paid
      && (ar.payments || []).map(key).sort().join() === payments.map(key).sort().join();
    const sameState = ar.status === status && Object.keys(aging).every((k) => r2(ar.aging?.[k]) === aging[k]);
    if (samePayments && sameState) return;
    changes.push({ ar, samePayments, set: { status, aging, ...(samePayments ? {} : { payments, amountPaid: paid }) } });
  });
  return { placed, changes, unplaced };
};

/** Payments booked on bills, read from the ledger entries: what each really took off the receivable account */
const bookedMoney = async (billIds) => {
  const all = !billIds;
  const [txs, receipts, ar] = await Promise.all([
    M('TajTransaction').find({ transactionType: 'bill_payment', referenceId: all ? { $ne: null } : { $in: billIds } })
      .select('referenceId resident amount createdAt paymentMethod referenceNumber referenceNumberExternal createdBy').lean(),
    M('PropertyReceipt').find(all ? {} : { 'allocations.invoice': { $in: billIds } })
      .select('receiptNumber receiptDate paymentMethod bankReference allocations createdBy createdAt').lean(),
    require('./tajFinancePosting').receivableAccount()
  ]);
  const entries = await M('JournalEntry').find({
    module: MODULE,
    status: 'posted',
    referenceType: { $in: ['payment', 'receipt', 'adjustment'] },
    'lines.account': ar._id,
    ...(all ? {} : { referenceId: { $in: [...txs, ...receipts].map((x) => x._id) } })
  }).select('referenceId date createdAt lines.account lines.debit lines.credit').sort({ createdAt: 1 }).lean();
  const booked = new Map();
  entries.forEach((e) => {
    const credit = (e.lines || []).filter((l) => String(l.account) === String(ar._id)).reduce((t, l) => t + (l.credit || 0) - (l.debit || 0), 0);
    const b = booked.get(String(e.referenceId)) || { amount: 0, entry: null };
    b.amount = r2(b.amount + credit);
    if (credit > 0) b.entry = e; // after a reversal and a new booking: the new one
    booked.set(String(e.referenceId), b);
  });
  const live = (id) => {
    const b = booked.get(String(id));
    return b && b.entry && b.amount > 0 ? b : null;
  };
  const money = [];
  txs.forEach((t) => {
    const b = live(t._id);
    if (!b) return;
    money.push({
      billId: t.referenceId, amount: b.amount, journalEntry: b.entry._id, date: b.entry.date, at: t.createdAt,
      method: t.paymentMethod, reference: t.referenceNumberExternal || t.referenceNumber, createdBy: t.createdBy, resident: t.resident
    });
  });
  receipts.forEach((rc) => {
    const b = live(rc._id);
    if (!b) return;
    (rc.allocations || []).filter((a) => a.invoice && r2(a.allocatedAmount) > 0).forEach((a) => money.push({
      billId: a.invoice, amount: r2(a.allocatedAmount), journalEntry: b.entry._id, date: b.entry.date, at: rc.createdAt,
      method: rc.paymentMethod, reference: rc.bankReference || rc.receiptNumber, createdBy: rc.createdBy
    }));
  });
  return money;
};

const write = async (changes) => {
  if (!changes.length) return;
  await M('AccountsReceivable').bulkWrite(changes.map((c) => ({ updateOne: { filter: { _id: c.ar._id }, update: { $set: c.set } } })));
};

const BILL_FIELDS = 'property invoiceDate chargeTypes';
const AR_FIELDS = 'referenceId invoiceNumber totalAmount amountPaid payments status dueDate aging';
const withSection = (b) => ({ ...b, section: require('./tajFinancePosting').sectionOf(b) });

/** Settle again every bill of this bill's property (an open invoice stands alone). Returns the plan written. */
const settleForBill = async (invoice) => {
  const property = invoice.property?._id || invoice.property;
  const bills = (await M('PropertyInvoice').find(property ? { property } : { _id: invoice._id }).select(BILL_FIELDS).lean()).map(withSection);
  if (!bills.length) return { placed: new Map(), changes: [], unplaced: [] };
  const ids = bills.map((b) => b._id);
  const [ars, money] = await Promise.all([
    M('AccountsReceivable').find({ referenceId: { $in: ids }, module: MODULE, status: { $ne: 'cancelled' } }).select(AR_FIELDS).lean(),
    bookedMoney(ids)
  ]);
  const plan = planSettlement({ bills, ars, money });
  await write(plan.changes);
  return plan;
};

/** Where one entry's money went: [{ receivable, amount }] */
const appliedBy = (plan, journalEntry) => [...plan.placed.entries()].flatMap(([receivable, list]) => list
  .filter((p) => String(p.journalEntry) === String(journalEntry))
  .map((p) => ({ receivable, amount: p.amount })));

/** Every Taj receivable at once. doWrite = false only reports. */
const settleAll = async ({ doWrite = false } = {}) => {
  const [bills, ars, money] = await Promise.all([
    M('PropertyInvoice').find({}).select(BILL_FIELDS).lean(),
    M('AccountsReceivable').find({ module: MODULE, status: { $ne: 'cancelled' } }).select(AR_FIELDS).lean(),
    bookedMoney()
  ]);
  const groupOf = new Map(bills.map((b) => [String(b._id), b.property ? String(b.property) : `open:${b._id}`]));
  const arGroups = groupBy(ars, (a) => groupOf.get(String(a.referenceId)));
  const moneyGroups = groupBy(money, (m) => groupOf.get(String(m.billId)));
  const balances = (list) => {
    const out = { open: 0, credits: 0, creditCount: 0 };
    list.forEach((b) => { if (b >= 0) out.open += b; else { out.credits += b; out.creditCount += 1; } });
    return { open: r2(out.open), credits: r2(out.credits), creditCount: out.creditCount, net: r2(out.open + out.credits) };
  };
  const changes = [];
  const unplaced = [...(moneyGroups.get(undefined) || [])]; // the bill no longer exists
  for (const [k, list] of groupBy(bills.map(withSection), (b) => groupOf.get(String(b._id)))) {
    const plan = planSettlement({ bills: list, ars: arGroups.get(k) || [], money: moneyGroups.get(k) || [] });
    changes.push(...plan.changes);
    unplaced.push(...plan.unplaced);
  }
  if (doWrite) for (let i = 0; i < changes.length; i += 500) await write(changes.slice(i, i + 500));
  const paidAfter = new Map(changes.filter((c) => !c.samePayments).map((c) => [String(c.ar._id), c.set.amountPaid]));
  return {
    records: ars.length,
    changed: changes.length,
    paymentsMoved: paidAfter.size,
    before: balances(ars.map((a) => r2((a.totalAmount || 0) - (a.amountPaid || 0)))),
    after: balances(ars.map((a) => r2((a.totalAmount || 0) - (paidAfter.has(String(a._id)) ? paidAfter.get(String(a._id)) : a.amountPaid || 0)))),
    unplaced
  };
};

/**
 * Payments booked on bills that no longer exist in Taj (deleted before live posting started, so never given back).
 * They lowered the receivable account but there is no bill to put them on.
 */
const paymentsWithoutBill = async () => {
  const rows = await M('TajTransaction').aggregate([
    { $match: { transactionType: 'bill_payment', 'financePosting.status': 'posted' } },
    { $lookup: { from: M('PropertyInvoice').collection.name, localField: 'referenceId', foreignField: '_id', as: 'bill', pipeline: [{ $project: { _id: 1 } }] } },
    { $match: { bill: { $size: 0 } } },
    { $lookup: { from: M('TajResident').collection.name, localField: 'resident', foreignField: '_id', as: 'who', pipeline: [{ $project: { name: 1 } }] } },
    { $project: { referenceNumber: 1, amount: 1, createdAt: 1, financePosting: 1, name: { $arrayElemAt: ['$who.name', 0] } } }
  ]);
  if (!rows.length) return [];
  const ar = await require('./tajFinancePosting').receivableAccount();
  const entries = await M('JournalEntry').find({ _id: { $in: rows.map((x) => x.financePosting.journalEntry) } }).select('entryNumber lines.account lines.credit').lean();
  const credit = new Map(entries.map((e) => [String(e._id), r2(e.lines.filter((l) => String(l.account) === String(ar._id)).reduce((t, l) => t + (l.credit || 0), 0))]));
  // Corrected since by a posted voucher (its lines carry the payment's entry number): no longer open
  const fixes = await M('JournalEntry').find({ status: 'posted', isReversed: { $ne: true }, reference: /^TAJ-CORR-/ }).select('lines.account lines.debit lines.reference').lean();
  const corrected = (number) => r2(fixes.flatMap((e) => e.lines).filter((l) => l.reference === number && String(l.account) === String(ar._id)).reduce((t, l) => t + (l.debit || 0), 0));
  const numberOf = new Map(entries.map((e) => [String(e._id), e.entryNumber]));
  return rows.map((x) => {
    const id = String(x.financePosting.journalEntry);
    return { billNumber: x.referenceNumber || '', resident: x.name || 'resident', amount: r2((credit.get(id) || 0) - corrected(numberOf.get(id))), date: x.createdAt };
  }).filter((x) => x.amount !== 0);
};

module.exports = { NOTE, planSettlement, settleForBill, settleAll, appliedBy, paymentsWithoutBill };

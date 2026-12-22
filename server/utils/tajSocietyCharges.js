/**
 * Charges (vouchers) of a society order: add, change, waive, delete; the account statement and the bank challan.
 * As in the Taj ERP (Sales Order → Finance tab), with checks it left out: a charge never goes below what is already
 * paid on it, a paid one is not deleted, two people never get the same voucher number, and each change says who and why.
 */
const Order = require('../models/tajResidencia/TajSocietyOrder');
const OrderDetail = require('../models/tajResidencia/TajSocietyOrderDetail');
const Customer = require('../models/tajResidencia/TajSocietyCustomer');
const Transfer = require('../models/tajResidencia/TajSocietyTransfer');
const Run = require('../models/tajResidencia/TajSocietySurchargeRun');
const change = require('./tajSocietyChange');
const nextNumbers = require('./tajSocietyNumbers');
const { addressOf } = require('./tajSocietyCustomers');
const { getOrderDetail } = require('./tajSocietyOrderDetail');
const { withFigures, openOf, nameOf } = require('./tajSocietyReceipts');
const { surchargeRows } = require('./tajSocietySurcharge');
const { forgetDues } = require('./tajSocietyDues');
const { paymentsInTovus } = require('./tajSocietyMaster');
const { CHARGE_TYPES, CLOSED } = require('./tajSocietyChargeTypes');

const MAX_AMOUNT = 9999999999; // the Taj ERP's own limit
const MAX_RUN_ORDERS = 2000;
const CUT_OFF_MS = 60 * 1000;
// These are paid by the purchaser of a transfer in progress, so the Taj ERP prints their challan in the purchaser's name
const PURCHASER_PAYS = ['Transfer Fee', 'File Opening Fee', 'Lumsum'];
// Where customers pay, as the Taj ERP prints it on every challan (ReportMasterController, UpdateReportObjects)
const CHALLAN_ACCOUNT = {
  title: 'TAJ Projects Pvt Limited', bank: 'Bank Islami Pakistan Limited, F-8 Markaz, Islamabad (3100)', number: 'PK03BKIP0310000221100206'
};

const refuse = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const money = (v) => Math.round((Number(v) || 0) * 100) / 100;
const rs = (v) => `Rs ${money(v).toLocaleString('en-PK')}`;
const word = (v, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const dayText = (d) => (d ? new Date(d).toISOString().slice(0, 10) : 'none');

const mustBeOn = () => {
  if (!paymentsInTovus()) throw refuse(409, 'Charges are still kept in the Taj ERP. Changing them in Tovus starts on the day of the switch-over.');
};
const readDay = (v) => {
  const d = new Date(`${word(v)}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(word(v)) || Number.isNaN(d.getTime()) || dayText(d) !== word(v)) throw refuse(400, 'Enter a correct due date');
  return d;
};
const readAmount = (v, label, min = 0) => {
  const n = typeof v === 'string' && !v.trim() ? NaN : Number(v);
  if (!Number.isFinite(n) || n < min || n > MAX_AMOUNT || money(n) !== n) throw refuse(400, `Enter a correct ${label}`);
  return n;
};
const readReason = (body) => {
  const reason = word(body?.reason);
  if (reason.length < 3) throw refuse(400, 'Write the reason');
  return reason;
};
const orderNumberOf = (v) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw refuse(400, 'This order number is not correct');
  return n;
};
const openOrder = async (v) => {
  const order = await Order.findOne({ orderNumber: orderNumberOf(v) }).lean();
  if (!order) throw refuse(404, 'Sales order not found');
  if (CLOSED.includes(order.status)) throw refuse(409, `Order ${order.orderNumber} is "${order.status}": its charges can no longer be changed`);
  return order;
};
const entry = (user, action, voucherCode, note, reason, run) => ({ at: new Date(), by: user._id, byName: nameOf(user), action, voucherCode, note, reason, ...(run ? { run } : {}) });

/** The next voucher codes: highest + 1, as in the Taj ERP, but never given twice */
const nextVoucherCodes = async (count) => (await nextNumbers('voucher', {
  count,
  highest: async () => (await OrderDetail.aggregate([
    { $unwind: '$installments' },
    { $group: { _id: null, max: { $max: { $convert: { input: '$installments.voucherCode', to: 'long', onError: 0, onNull: 0 } } } } }
  ]))[0]?.max,
  taken: (numbers) => OrderDetail.exists({ 'installments.voucherCode': { $in: numbers.map(String) } })
})).map(String);

const setup = () => ({ on: paymentsInTovus(), types: CHARGE_TYPES });

const add = async (orderNumber, body, user) => {
  mustBeOn();
  const type = CHARGE_TYPES.find((t) => t.code === Number(body?.typeCode));
  if (!type) throw refuse(400, 'Choose what the charge is for');
  const amount = readAmount(body.amount, 'amount', 1);
  const dueDate = readDay(body.dueDate);
  const narration = word(body.narration);
  if (narration.length < 3) throw refuse(400, 'Write a narration');
  const order = await openOrder(orderNumber);
  const [voucherCode] = await nextVoucherCodes(1);
  const saved = await change(OrderDetail, { orderNumber: order.orderNumber }, (d) => ({
    ...withFigures([...d.installments, {
      voucherCode, type: type.name, dueDate, amount, paid: 0, balance: amount, surcharge: 0, surchargeDiscount: 0, surchargePaid: 0, discount: 0, narration
    }], d.payments),
    chargeLog: [...(d.chargeLog || []), entry(user, 'Added', voucherCode, `${type.name}, ${rs(amount)}, due ${dayText(dueDate)}`, narration)]
  }));
  if (!saved) throw refuse(404, `The installments of order ${order.orderNumber} are not in Tovus`);
  forgetDues();
  return { voucherCode };
};

const FIELDS = [['amount', 'Amount'], ['discount', 'Discount'], ['surcharge', 'Surcharge'], ['surchargeDiscount', 'Surcharge waived']];

const findVoucher = (d, code) => {
  const i = d.installments.find((x) => x.voucherCode === code);
  if (!i) throw refuse(404, `Voucher ${code} is not on this order any more`);
  return i;
};

/** Amount, discount, surcharge, waiver and due date of one voucher */
const edit = async (orderNumber, voucherCode, body, user) => {
  mustBeOn();
  const reason = readReason(body);
  const next = Object.fromEntries(FIELDS.map(([key, label]) => [key, readAmount(body[key], label.toLowerCase())]));
  next.dueDate = readDay(body.dueDate);
  const order = await openOrder(orderNumber);
  const saved = await change(OrderDetail, { orderNumber: order.orderNumber }, (d) => {
    const old = findVoucher(d, voucherCode);
    const was = Object.fromEntries(FIELDS.map(([key]) => [key, money(old[key])]));
    const notes = FIELDS.filter(([key]) => was[key] !== next[key]).map(([key, label]) => `${label} ${rs(was[key])} → ${rs(next[key])}`);
    if (dayText(old.dueDate) !== dayText(next.dueDate)) notes.push(`Due date ${dayText(old.dueDate)} → ${dayText(next.dueDate)}`);
    if (!notes.length) throw refuse(400, 'Nothing was changed');
    // Old Taj records can break these rules already: only a change that makes it worse is refused
    const net = (x) => money(x.amount - x.discount);
    if (net(next) < money(old.paid) && net(next) < net(was)) throw refuse(409, `${rs(old.paid)} is already paid on this voucher: amount less discount cannot go below that`);
    const netSurcharge = (x) => money(x.surcharge - x.surchargeDiscount);
    if (netSurcharge(next) < money(old.surchargePaid) && netSurcharge(next) < netSurcharge(was)) {
      throw refuse(409, old.surchargePaid ? `${rs(old.surchargePaid)} of the surcharge is already paid: it cannot go below that` : 'More surcharge is waived than there is');
    }
    return {
      ...withFigures(d.installments.map((i) => (i === old ? { ...i, ...next, balance: money(next.amount - (i.paid || 0)) } : i)), d.payments),
      chargeLog: [...(d.chargeLog || []), entry(user, 'Changed', voucherCode, notes.join('; '), reason)]
    };
  });
  if (!saved) throw refuse(404, 'This order has no installments in Tovus');
  forgetDues();
  return { voucherCode };
};

const remove = async (orderNumber, voucherCode, body, user) => {
  mustBeOn();
  const reason = readReason(body);
  const order = await openOrder(orderNumber);
  const saved = await change(OrderDetail, { orderNumber: order.orderNumber }, (d) => {
    const old = findVoucher(d, voucherCode);
    if (old.paid || old.surchargePaid || d.payments.some((p) => p.voucherCode === voucherCode)) {
      throw refuse(409, 'Money was received on this voucher: take the payment back first, then delete it');
    }
    return {
      ...withFigures(d.installments.filter((i) => i !== old), d.payments),
      chargeLog: [...(d.chargeLog || []), entry(user, 'Deleted', voucherCode, `${old.type || 'No type'}, ${rs(old.amount)}, due ${dayText(old.dueDate)}`, reason)]
    };
  });
  if (!saved) throw refuse(404, 'This order has no installments in Tovus');
  forgetDues();
  return { voucherCode };
};

// ─── Printed papers ───

/** Two customers can have the same code; then the CNIC tells them apart */
const customerOf = (order) => Customer.findOne({ code: order.customerCode, cnicDigits: order.cnicDigits }).select('tajId code cnicDigits email mobile landline peopleAt addresses').lean();

// Parts of the plot's own price; everything else on an order is a charge on top of it
const PRICE_TYPES = [
  'Principal', 'Down Payment', 'Lumsum', 'Yearly Payment', 'Confirmation', 'On Posession', '3 Months After Posession', '6 Months After Possession', 'Annual Balloon Payment'
];
const near = (a, b) => Math.abs(a - b) <= 5;

/** The "Plot Financial Summary" of the statement: list price + charges + surcharge - adjustment - not scheduled = total due of its table */
const summaryOf = (detail, rows) => {
  const total = (key, list = rows) => money(list.reduce((s, r) => s + r[key], 0));
  const plain = total('amount', rows.filter((r) => PRICE_TYPES.includes(r.type)));
  const category = total('amount', rows.filter((r) => r.type === 'Feature Price'));
  const listPrice = detail.listPrice || money(plain + category);
  const lower = listPrice > detail.salePrice && detail.salePrice > 0 ? detail.salePrice : listPrice;
  // The charge for a plot's category is inside the list price of some orders and on top of it on others
  const price = category && (near(plain, listPrice) || near(plain, lower)) ? plain : money(plain + category);
  // The discount of an order is on its installments, or its installments were made from the lower price
  const alreadyLess = lower < listPrice && near(price, lower) ? money(listPrice - lower) : 0;
  return {
    listPrice,
    charges: money(total('amount') - Math.min(price, listPrice)),
    surcharge: money(total('surcharge') - total('surchargeDiscount')),
    adjustment: money(total('discount') + alreadyLess),
    notScheduled: Math.max(0, money(listPrice - price - alreadyLess)), // a part of the price that has no installments
    totalDue: total('due'), payments: total('paid'), netPayable: total('balance'),
    overdue: detail.payableNow ?? detail.dues.payable
  };
};

/** Customer account statement, the figures of the Taj ERP's SP_RPT_CustomerAccountStatement */
const statement = async (v) => {
  const orderNumber = orderNumberOf(v);
  const order = await Order.findOne({ orderNumber }).lean();
  if (!order) throw refuse(404, 'Sales order not found');
  const [{ detail }, customer] = await Promise.all([getOrderDetail(orderNumber), customerOf(order)]);
  const address = await addressOf(customer || { code: order.customerCode, cnicDigits: order.cnicDigits });
  const rows = detail.installments.filter((i) => i.inDues).map((i) => ({
    voucherCode: i.voucherCode, type: i.type, dueDate: i.dueDate, amount: i.amount, discount: i.discount || 0,
    surcharge: i.surcharge || 0, surchargeDiscount: i.surchargeDiscount || 0, paid: money((i.paid || 0) + (i.surchargePaid || 0)),
    due: money(i.amount + (i.surcharge || 0) - (i.surchargeDiscount || 0) - (i.discount || 0)),
    balance: money(i.balance - (i.discount || 0) + (i.surcharge || 0) - (i.surchargeDiscount || 0) - (i.surchargePaid || 0)),
    payments: detail.payments.filter((p) => p.voucherCode === i.voucherCode).map((p) => ({ instrument: p.instrument, paidOn: p.paidOn, amount: p.amount }))
  }));
  return {
    order: {
      orderNumber, orderCode: order.orderCode, status: order.status, orderDate: order.orderDate, customerName: order.customerName, customerCode: order.customerCode,
      cnic: order.cnic, block: order.block, plotSize: order.plotSize, plotNumber: order.plotNumber, orderType: order.orderType, paymentPlan: order.paymentPlan
    },
    customer: { address, email: customer?.email || '', mobile: detail.mobile || customer?.mobile || '' },
    plotCategory: detail.plotCategory,
    hasDetails: detail.hasDetails,
    summary: summaryOf(detail, rows),
    rows, printedOn: new Date()
  };
};

/** Bank challan of one voucher */
const challan = async (v, voucherCode) => {
  const orderNumber = orderNumberOf(v);
  const order = await Order.findOne({ orderNumber }).lean();
  if (!order) throw refuse(404, 'Sales order not found');
  if (CLOSED.includes(order.status)) throw refuse(409, `Order ${orderNumber} is "${order.status}": nothing can be received on it`);
  const { detail } = await getOrderDetail(orderNumber);
  const i = findVoucher(detail, voucherCode);
  const open = openOf(i);
  const amount = money(open.amount + open.surcharge);
  if (!(amount > 0)) throw refuse(409, 'Nothing is left to pay on this voucher');
  let payer = { name: order.customerName, cnic: order.cnic, mobile: detail.mobile || '' };
  if (PURCHASER_PAYS.includes(i.type)) {
    const transfer = await Transfer.findOne({ orderNumber, removedFromTajAt: null }).sort({ tajId: -1 }).select('purchaser').lean();
    if (transfer?.purchaser?.name) payer = { name: transfer.purchaser.name, cnic: transfer.purchaser.cnic || '', mobile: transfer.purchaser.mobile || '' };
  }
  return {
    number: `VR${voucherCode}`, type: i.type, amount, surcharge: open.surcharge, status: i.paid > 0 ? 'Partly paid' : 'Un-Paid', payer, account: CHALLAN_ACCOUNT,
    order: { orderCode: order.orderCode, orderType: order.orderType, plotSize: order.plotSize, plotNumber: order.plotNumber, block: order.block },
    printedOn: new Date()
  };
};

// ─── Surcharge on many installments at once ───

/** Do the run's rows on their orders. An order that has them already is left alone, so a cut-off run can be finished. */
const work = async (run, undo) => {
  const mark = `${run._id}${undo ? ':undo' : ''}`;
  const user = undo ? { _id: run.undoneBy, firstName: run.undoneByName } : { _id: run.by, firstName: run.byName };
  const action = undo ? 'Surcharge undone' : run.mode === 'add' ? 'Surcharge added' : 'Surcharge overwritten';
  // Installments skipped when it was saved were never changed by it
  const never = new Set(undo ? run.skipped.map((s) => s.voucherCode) : []);
  const groups = new Map();
  run.rows.filter((r) => !never.has(r.voucherCode)).forEach((r) => groups.set(r.orderNumber, [...(groups.get(r.orderNumber) || []), r]));
  const skipped = [];
  const queue = [...groups];
  let beat = Date.now();
  await Promise.all(Array.from({ length: 10 }, async () => {
    while (queue.length) {
      const [orderNumber, rows] = queue.shift();
      const order = await Order.findOne({ orderNumber }).select('status').lean();
      let left = [];
      const saved = await change(OrderDetail, { orderNumber }, (d) => {
        left = [];
        if ((d.chargeLog || []).some((l) => l.run === mark)) return null;
        const log = [];
        const byCode = new Map(rows.map((r) => [r.voucherCode, r]));
        const installments = d.installments.map((i) => {
          const r = byCode.get(i.voucherCode);
          if (!r) return i;
          byCode.delete(i.voucherCode);
          const now = money(i.surcharge);
          const [from, to] = undo ? [r.after, r.before] : [r.before, r.after];
          const why = CLOSED.includes(order?.status) ? `The order is "${order.status}"`
            : now !== from ? 'Its surcharge was changed meanwhile'
              : money(to - (i.surchargeDiscount || 0)) < money(i.surchargePaid) && to < now ? 'More of it is already paid or waived' : '';
          if (why) { left.push({ orderNumber, voucherCode: i.voucherCode, why }); return i; }
          log.push(entry(user, action, i.voucherCode, `Surcharge ${rs(now)} → ${rs(to)}`, undo ? run.undoReason : run.reason, mark));
          return { ...i, surcharge: to };
        });
        byCode.forEach((r) => left.push({ orderNumber, voucherCode: r.voucherCode, why: 'The voucher does not exist any more' }));
        return log.length ? { ...withFigures(installments, d.payments), chargeLog: [...(d.chargeLog || []), ...log] } : null;
      });
      if (!saved) left = rows.map((r) => ({ orderNumber, voucherCode: r.voucherCode, why: 'The order is not in Tovus any more' }));
      skipped.push(...left);
      if (Date.now() - beat > 5000) { beat = Date.now(); await Run.updateOne({ _id: run._id }, { $set: { beatAt: new Date() } }); }
    }
  }));
  forgetDues();
  return Run.findOneAndUpdate({ _id: run._id }, { $set: { state: undo ? 'undone' : 'done', ...(undo && !skipped.length ? {} : { skipped }) } }, { new: true }).lean();
};

const brief = ({ rows, ...run }) => ({ ...run, installments: rows.length });

/** Put the surcharge of a search on its installments. expected: what the page showed, so nothing else is ever saved */
const applySurcharge = async (body, user) => {
  mustBeOn();
  const mode = ['add', 'overwrite'].includes(body?.mode) ? body.mode : null;
  if (!mode) throw refuse(400, 'Choose whether to add or to overwrite');
  const reason = readReason(body);
  const { rows, search } = await surchargeRows(body.search);
  if (!rows.length) throw refuse(409, 'No overdue installment matches this search any more');
  const newTotal = money(rows.reduce((s, r) => s + r.newSurcharge, 0));
  if (rows.length !== Number(body.expected?.installments) || Math.abs(newTotal - Number(body.expected?.newSurcharge)) > 1) {
    throw refuse(409, 'The installments have changed since the search. Search again and check the new figures.');
  }
  const closed = new Map((await Order.find({ orderNumber: { $in: [...new Set(rows.map((r) => r.orderNumber))] }, status: { $in: CLOSED } }).select('orderNumber status').lean())
    .map((o) => [o.orderNumber, o.status]));
  const ready = rows.filter((r) => !closed.has(r.orderNumber))
    .map((r) => ({ orderNumber: r.orderNumber, voucherCode: r.voucherCode, before: money(r.surcharge), after: money(mode === 'add' ? r.surcharge + r.newSurcharge : r.newSurcharge) }))
    .filter((r) => r.before !== r.after);
  if (!ready.length) throw refuse(409, 'Nothing would change: these installments have this surcharge already, or their orders are closed');
  const orders = new Set(ready.map((r) => r.orderNumber)).size;
  if (orders > MAX_RUN_ORDERS) throw refuse(400, `This is ${orders.toLocaleString('en-PK')} orders at once; do at most ${MAX_RUN_ORDERS.toLocaleString('en-PK')}. Narrow the search by sector or size.`);
  const run = await Run.create({
    mode, reason, search, rows: ready, orders, total: money(ready.reduce((s, r) => s + r.after - r.before, 0)), by: user._id, byName: nameOf(user)
  });
  const done = await work(run.toObject(), false);
  return { ...brief(done), closedOrders: closed.size };
};

const undoSurcharge = async (id, body, user) => {
  mustBeOn();
  const undoReason = readReason(body);
  if (!/^[a-f\d]{24}$/i.test(String(id))) throw refuse(404, 'This surcharge run does not exist');
  const run = await Run.findOneAndUpdate(
    { _id: id, state: 'done' },
    { $set: { state: 'undoing', beatAt: new Date(), undoneAt: new Date(), undoneBy: user._id, undoneByName: nameOf(user), undoReason } },
    { new: true }
  ).lean();
  if (!run) throw refuse(409, 'This surcharge run is undone already, or still being saved');
  return brief(await work(run, true));
};

/** The last runs; one that a server restart cut off is finished first */
const surchargeRuns = async () => {
  if (paymentsInTovus()) {
    const old = await Run.find({ state: { $in: ['saving', 'undoing'] }, beatAt: { $lt: new Date(Date.now() - CUT_OFF_MS) } }).limit(5).lean();
    for (const run of old) {
      const mine = await Run.findOneAndUpdate({ _id: run._id, beatAt: run.beatAt }, { $set: { beatAt: new Date() } }).lean();
      if (mine) await work(run, run.state === 'undoing');
    }
  }
  return (await Run.aggregate([
    { $sort: { createdAt: -1 } }, { $limit: 20 },
    { $addFields: { installments: { $size: '$rows' } } }, { $project: { rows: 0, by: 0, undoneBy: 0, __v: 0 } }
  ]));
};

module.exports = { nextVoucherCodes, setup, add, edit, remove, statement, challan, applySurcharge, undoSurcharge, surchargeRuns };

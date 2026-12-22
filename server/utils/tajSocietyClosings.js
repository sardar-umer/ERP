/**
 * Buyback, cancellation and merger once Tovus keeps them. The request puts its order "in progress", goes through the
 * stages of its document type in the Approval Master (Internal Audit in Audit → Pre Audit), and the last approval
 * carries it out: the order is closed, its plot is free again, and money that stays with the society for a customer
 * becomes a receipt. Rejected or withdrawn: the order gets its old status back.
 *
 * Added to what the Taj ERP did: liens, open transfers and the amounts are checked again at the end, not only at the start.
 * The records are separate, so every step can be done again: one that was cut off is finished with "Finish", never done twice.
 */
const mongoose = require('mongoose');
const Request = require('../models/tajResidencia/TajSocietyOrderRequest');
const Merger = require('../models/tajResidencia/TajSocietyMerger');
const Order = require('../models/tajResidencia/TajSocietyOrder');
const OrderDetail = require('../models/tajResidencia/TajSocietyOrderDetail');
const Customer = require('../models/tajResidencia/TajSocietyCustomer');
const Transfer = require('../models/tajResidencia/TajSocietyTransfer');
const History = require('../models/tajResidencia/TajSocietyHistory');
const Lien = require('../models/tajResidencia/TajSocietyLien');
const Plot = require('../models/tajResidencia/TajSocietyPlot');
const Bank = require('../models/tajResidencia/TajSocietyBank');
const Receipt = require('../models/tajResidencia/TajSocietyReceipt');
const Doc = require('../models/tajResidencia/TajSocietyApprovalDocument');
const Setup = require('../models/tajResidencia/TajSocietyApprovalSetup');
const change = require('./tajSocietyChange');
const approvals = require('./tajSocietyApprovals');
const finance = require('./tajSocietyClosingFinance');
const { nameOf, nextNumber } = require('./tajSocietyReceipts');
const { forgetDues } = require('./tajSocietyDues');
const { paymentsInTovus } = require('./tajSocietyMaster');
const { todayInPakistan } = require('./tajSocietyOrderDetail');

const KINDS = {
  buyback: { word: 'buyback', prefix: 'BB', running: 'Buyback Inprogress', done: 'Buyback completed', plot: 'Active', bankId: 19, from: 'Buyback of' },
  cancellation: { word: 'cancellation', prefix: 'CN', running: 'Cancellation Inprogress', done: 'CANCELLED', plot: 'Active', bankId: 19, from: 'Cancellation of' },
  merger: { word: 'merger', prefix: 'TM', running: 'Merger In Progress', done: 'Merged', plot: 'Active', bankId: 17, from: 'Merged From' }
};
// As in the Taj ERP: no buyback or cancellation of an order in one of these
const NOT_NOW = [
  'TRANSFER PENDING', 'Buyback Inprogress', 'Buyback completed', 'Cancellation Inprogress', 'CANCELLED', 'Cancel/Refund', 'Upgrade Inprogress', 'Downgrade Inprogress',
  'Merged', 'Merger In Progress', 'NOT TRANSFERABLE', 'UNDER RESTRICTION'
];
const NO_PLOT = ['Merged', 'CANCELLED', 'Cancel/Refund', 'Buyback completed'];
const FINANCE = [39, 28, 29]; // approval authorities; the money cannot be changed after one of them approved it

const refuse = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const money = (v) => Math.round((Number(v) || 0) * 100) / 100;
const rs = (v) => `Rs ${money(v).toLocaleString('en-PK')}`;
const word = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isId = (v) => /^[a-f\d]{24}$/i.test(String(v));
const same = (a, b) => String(a || '') === String(b || '');
const line = (user, note) => ({ at: new Date(), byName: nameOf(user), note });

const mustBeOn = () => {
  if (!paymentsInTovus()) throw refuse(409, 'This is still done in the Taj ERP. Working on it in Tovus starts on the day of the switch-over.');
};
const isMerger = (kind) => kind === 'merger';
const modelOf = (kind) => (isMerger(kind) ? Merger : Request);
const openState = (kind) => (isMerger(kind) ? 'pending' : 'in_progress');
const labelOf = (kind, r) => `${KINDS[kind].prefix}-${isMerger(kind) ? r.requestNumber : r.orderCode}`;
const ordersOf = (kind, r) => (isMerger(kind) ? r.orders : [{ orderNumber: r.orderNumber, orderCode: r.orderCode, previousStatus: r.previousStatus }]);
const customerOf = (kind, r) => (isMerger(kind) ? r.client : { name: r.customerName, code: r.customerCode });

const load = async (kind, id) => {
  const r = isId(id) && Object.hasOwn(KINDS, kind) ? await modelOf(kind).findOne({ _id: id, ...(isMerger(kind) ? {} : { kind }) }).lean() : null;
  if (!r) throw refuse(404, 'This request does not exist');
  return r;
};
const BEING_DONE = 'This request is being carried out. Load the page again.';
const loadOpen = async (kind, id) => {
  const r = await load(kind, id);
  if (r.state !== openState(kind)) throw refuse(409, `This request is already ${r.state}`);
  return r;
};

// ─── The money ───

const paidOn = (detail) => money((detail?.installments || []).reduce((s, i) => s + (i.paid || 0), 0)); // with fees, as in the Taj ERP
const sum = (rows) => money((rows || []).reduce((s, r) => s + (r.amount || 0), 0));

/** Of a buyback or cancellation. due: what the society owes the customer; left: not kept for a plot and not on a cheque yet */
const figures = (r, paidNow) => {
  const paid = r.paid ?? paidNow;
  let due = money(paid + r.premiumAmount);
  if (r.kind === 'cancellation') due = r.refund ? money(paid - r.penalty) : 0;
  const kept = sum(r.kept);
  const cheques = sum(r.cheques);
  return { paid, due, keptTotal: kept, chequeTotal: cheques, left: money(due - kept - cheques) };
};
const readPaid = async (orderNumber) => paidOn(await OrderDetail.findOne({ orderNumber }).select('installments.paid').lean());

const refuseMoney = (r, f) => {
  if (r.kind === 'cancellation' && r.refund === null) throw refuse(409, 'Choose in Settlement whether the customer gets the money back');
  if (f.due < 0) throw refuse(409, r.kind === 'buyback' ? `The discount is more than the ${rs(f.paid)} paid` : `The penalty is more than the ${rs(f.paid)} paid`);
  if (f.left < 0) throw refuse(409, `${rs(f.keptTotal + f.chequeTotal)} is given out, but only ${rs(f.due)} is due to the customer. Correct the Settlement.`);
};

// ─── What stands in the way ───

const blockedBy = async (orderNumber) => {
  const now = new Date();
  const [lien, transfer, detail] = await Promise.all([
    Lien.findOne({ orderNumber, removedFromTajAt: null, $or: [{ dischargeDate: null }, { dischargeDate: { $gt: now } }] }).select('bank').lean(),
    Transfer.findOne({ orderNumber, removedFromTajAt: null }).select('tajId').lean(),
    OrderDetail.findOne({ orderNumber }).select('restrictedTill').lean()
  ]);
  if (lien) return `The plot is under lien: ${lien.bank || 'bank not recorded'}`;
  if (transfer) return `Transfer ${transfer.tajId} of this order is in progress`;
  if (detail?.restrictedTill > now) return `The order is restricted till ${detail.restrictedTill.toISOString().slice(0, 10)}`;
  return '';
};

/** Taj's own request for this order, from its database backup */
const tajRequest = (kind, orderCode) => History.findOne({ kind, orders: orderCode, deletedInTaj: false, status: isMerger(kind) ? 'Pending' : 'In progress' }).sort({ tajId: -1 }).lean();
const statusBefore = async (kind, order) => {
  const { running } = KINDS[kind];
  if (order.status !== running) return order.status;
  const before = (await tajRequest(kind, order.orderCode))?.more?.['Order status before'];
  return before && before !== running ? before : 'POSTED';
};

/** The order can go into this request; one that the Taj ERP left "in progress" is taken over */
const checkOrder = async (kind, order) => {
  const { running, word: name } = KINDS[kind];
  const allowed = order.status === running || (isMerger(kind) ? order.status === 'POSTED' : !NOT_NOW.includes(order.status));
  if (!allowed) throw refuse(409, `Order ${order.orderCode} is "${order.status || 'without status'}": a ${name} cannot be made`);
  const why = await blockedBy(order.orderNumber);
  if (why) throw refuse(409, `Order ${order.orderCode}: ${why}`);
};

// ─── Hold and release the orders ───

const hold = async (kind, r, user, orders = ordersOf(kind, r)) => {
  const { running, word: name } = KINDS[kind];
  for (const o of orders) {
    const saved = await change(Order, { orderNumber: o.orderNumber }, (order) => {
      if (order.status === running) return null;
      if (order.status !== o.previousStatus) throw refuse(409, `Order ${order.orderCode} is now "${order.status}"`);
      return { status: running, ownerLog: [...(order.ownerLog || []), { ...line(user, `${labelOf(kind, r)}: ${name} requested. The order was "${o.previousStatus}"`), request: r._id }] };
    });
    if (!saved) throw refuse(404, `Order ${o.orderCode} is not in Tovus`);
  }
};
const release = async (kind, r, user, note, orders = ordersOf(kind, r)) => {
  for (const o of orders) {
    await change(Order, { orderNumber: o.orderNumber }, (order) => (order.status === KINDS[kind].running ? {
      status: o.previousStatus || 'POSTED', ownerLog: [...(order.ownerLog || []), { ...line(user, `${labelOf(kind, r)}: ${note}`.slice(0, 500)), request: r._id }]
    } : null));
  }
  forgetDues();
};

// ─── Send for approval, withdraw ───

const titleOf = (kind, r) => {
  const orders = ordersOf(kind, r).map((o) => o.orderCode).join(', ');
  const customer = customerOf(kind, r).name || 'No name';
  const name = { buyback: 'Buyback', cancellation: 'Cancellation', merger: 'Merger' }[kind];
  return `${name} ${labelOf(kind, r)}, order ${orders}: ${customer}${isMerger(kind) ? ` to ${r.targets.map((t) => t.name).join(', ')}` : ''}`.slice(0, 200);
};

/** Holds the orders and sends the request to the first stage. Also for one that was cut off, or made before the switch-over */
const send = async (kind, id, user) => {
  mustBeOn();
  let r = await loadOpen(kind, id);
  if (r.finishing) throw refuse(409, BEING_DONE);
  if (await Doc.exists({ openRequest: r._id })) throw refuse(409, 'This request was already sent for approval. Load the page again.');
  await approvals.requestRoute(kind); // no stages: nothing is touched
  if (ordersOf(kind, r).some((o) => !o.previousStatus)) {
    const before = new Map();
    for (const o of ordersOf(kind, r)) {
      const order = await Order.findOne({ orderNumber: o.orderNumber }).lean();
      if (!order) throw refuse(404, `Order ${o.orderCode} is not in Tovus`);
      await checkOrder(kind, order);
      before.set(o.orderNumber, await statusBefore(kind, order));
    }
    const set = isMerger(kind) ? { orders: r.orders.map((o) => ({ ...o, previousStatus: before.get(o.orderNumber) })) } : { previousStatus: before.get(r.orderNumber) };
    r = await modelOf(kind).findOneAndUpdate({ _id: r._id }, { $set: set }, { new: true }).lean();
  }
  await hold(kind, r, user);
  await approvals.sendRequest({
    kind, id: r._id, label: labelOf(kind, r), orders: ordersOf(kind, r).map(({ orderNumber, orderCode }) => ({ orderNumber, orderCode })), customer: customerOf(kind, r)
  }, titleOf(kind, r), user);
  forgetDues();
};

/** Sends a new request; when its order was just taken by something else, the request goes away again */
const sendNew = async (kind, id, user) => {
  try {
    await send(kind, id, user);
  } catch (err) {
    if (await Doc.exists({ openRequest: id })) return;
    const r = await load(kind, id);
    await release(kind, r, user, 'the request could not be made');
    await modelOf(kind).deleteOne({ _id: id });
    throw err;
  }
};

const close = async (kind, r, user, { state, reason }) => {
  const now = new Date();
  const saved = await modelOf(kind).updateOne({ _id: r._id, state: openState(kind), finishing: { $ne: true } }, {
    $set: isMerger(kind)
      ? { state, holdsOrders: false, decidedBy: user._id, decidedByName: nameOf(user), decidedAt: now, decisionNote: reason }
      : { state, closedAt: now, deletedBy: user._id, deletedByName: nameOf(user), deleteReason: reason.slice(0, 500) }
  });
  if (!saved.modifiedCount) throw refuse(409, BEING_DONE);
};

/** Called by the Approval Master */
const rejected = async (kind, id, note, user) => {
  const r = await load(kind, id);
  if (r.state !== openState(kind)) return;
  await release(kind, r, user, `rejected: ${note}`);
  await close(kind, r, user, { state: 'rejected', reason: note });
};

const withdraw = async (kind, id, body, user) => {
  mustBeOn();
  const reason = word(body?.reason, 500);
  if (reason.length < 3) throw refuse(400, 'Write the reason');
  const r = await loadOpen(kind, id);
  if (r.finishing || await Doc.exists({ openRequest: r._id, state: 'approved' })) throw refuse(409, 'This request has all its approvals: it can only be finished');
  const stopped = await Doc.updateOne({ openRequest: r._id, state: 'pending' }, { $set: { state: 'deleted', waitingFor: null, openRequest: null, closedAt: new Date(), deletedByName: nameOf(user) } });
  if (!stopped.modifiedCount && await Doc.exists({ openRequest: r._id })) throw refuse(409, BEING_DONE);
  await release(kind, r, user, `withdrawn: ${reason}`);
  await close(kind, r, user, { state: 'deleted', reason });
};

// ─── Settlement and cheques ───

const amountIn = (v, label) => {
  const n = typeof v === 'string' ? Number(v.replace(/[,\s]/g, '') || NaN) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1e12 || Math.abs(n * 100 - Math.round(n * 100)) > 0.001) throw refuse(400, `Enter ${label} as an amount`);
  return money(n);
};

const authorityNumbers = async () => new Map((await Setup.find({ kind: 'authority' }).select('number').lean()).map((a) => [String(a._id), a.number]));
const financeApproved = (doc, numbers) => Boolean(doc) && doc.stages.some((s, i) => i < doc.stage && FINANCE.includes(numbers.get(String(s.authority))));

/** Penalty and refund (cancellation), and what is kept for a customer's other plot. Until Finance has approved */
const settle = async (kind, id, body, user) => {
  mustBeOn();
  if (isMerger(kind)) throw refuse(400, 'A merger has no settlement');
  const r = await loadOpen(kind, id);
  if (r.finishing) throw refuse(409, BEING_DONE);
  const doc = await Doc.findOne({ openRequest: r._id }).lean();
  if (doc?.state === 'approved' || financeApproved(doc, await authorityNumbers())) throw refuse(409, 'Finance has already approved this settlement. Reject the request to change it.');
  const next = { refund: r.refund, penalty: r.penalty || 0 };
  if (kind === 'cancellation') {
    if (typeof body?.refund !== 'boolean') throw refuse(400, 'Choose whether the customer gets the money back');
    next.refund = body.refund;
    next.penalty = next.refund ? amountIn(body.penalty === '' || body.penalty === undefined ? 0 : body.penalty, 'the penalty') : 0;
  }
  const rows = Array.isArray(body?.kept) ? body.kept.slice(0, 50) : [];
  if (new Set(rows.map((k) => k?.tajId)).size !== rows.length) throw refuse(400, 'A customer is there twice');
  next.kept = [];
  for (const k of rows) {
    const c = Number.isInteger(k?.tajId) ? await Customer.findOne({ tajId: k.tajId }).select('-_id tajId code name cnic').lean() : null;
    if (!c) throw refuse(400, 'A customer was not found');
    const amount = amountIn(k.amount, `the amount for ${c.name}`);
    if (!amount) throw refuse(400, `Enter the amount for ${c.name}`);
    next.kept.push({ ...c, amount });
  }
  refuseMoney({ ...r, ...next }, figures({ ...r, ...next }, await readPaid(r.orderNumber)));
  const note = [
    ...(kind === 'cancellation' ? [next.refund ? `Refund, penalty ${rs(next.penalty)}` : 'No refund'] : []),
    next.kept.length ? `kept for ${next.kept.map((k) => `${k.name} (code ${k.code}) ${rs(k.amount)}`).join(', ')}` : 'nothing kept for another plot'
  ].join('; ');
  const saved = await Request.updateOne({ _id: r._id, state: 'in_progress', finishing: { $ne: true }, updatedAt: r.updatedAt }, {
    $set: next, $inc: { revision: 1 }, $push: { log: line(user, `Settlement: ${note}`.slice(0, 1500)) }
  });
  if (!saved.modifiedCount) throw refuse(409, 'Somebody just changed this request. Load the page again.');
};

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Cheques given to the customer: a record, also after the request is completed. Their payment itself is made in Finance */
const saveCheques = async (kind, id, body, user) => {
  mustBeOn();
  if (isMerger(kind)) throw refuse(400, 'A merger has no cheques');
  const r = await load(kind, id);
  if (!['in_progress', 'completed'].includes(r.state)) throw refuse(409, `This request is ${r.state}`);
  const old = new Map((r.cheques || []).map((c) => [String(c._id), c]));
  const vouchers = await mongoose.model('JournalEntry').find({ _id: { $in: (r.cheques || []).map((c) => c.voucher).filter(Boolean) }, status: { $in: ['draft', 'posted'] }, isReversed: { $ne: true } }).select('entryNumber').lean();
  const voucherOf = (c) => vouchers.find((v) => String(v._id) === String(c?.voucher));
  const cheques = (Array.isArray(body?.cheques) ? body.cheques.slice(0, 50) : []).map((c) => {
    const title = word(c?.title, 150);
    const number = word(c?.number, 50);
    const issueDate = DAY.test(c?.issueDate) ? new Date(`${c.issueDate}T00:00:00.000Z`) : null;
    if (!title) throw refuse(400, 'Enter the name on each cheque');
    if (!number) throw refuse(400, `Enter the cheque number for ${title}`);
    if (!issueDate || Number.isNaN(issueDate.getTime())) throw refuse(400, `Enter the issue date of cheque ${number}`);
    const amount = amountIn(c.amount, `the amount of cheque ${number}`);
    if (!amount) throw refuse(400, `Enter the amount of cheque ${number}`);
    const before = old.get(String(c._id));
    return { _id: before?._id || new mongoose.Types.ObjectId(), title, number, amount, issueDate, at: before?.at || new Date(), byName: before?.byName || nameOf(user), ...(before?.voucher ? { voucher: before.voucher } : {}) };
  });
  (r.cheques || []).filter(voucherOf).forEach((c) => {
    const now = cheques.find((x) => String(x._id) === String(c._id));
    if (!now || now.number !== c.number || now.amount !== c.amount || now.title !== c.title || now.issueDate.getTime() !== new Date(c.issueDate).getTime()) throw refuse(409, `Cheque ${c.number} has payment voucher ${voucherOf(c).entryNumber}: cancel that voucher in Finance before changing it`);
  });
  if (new Set(cheques.map((c) => c.number.toLowerCase())).size !== cheques.length) throw refuse(400, 'A cheque number is there twice');
  const next = { ...r, cheques };
  refuseMoney(next, figures(next, await readPaid(r.orderNumber)));
  const text = cheques.map((c) => `${c.number} ${rs(c.amount)} to ${c.title}`).join(', ') || 'none';
  const saved = await Request.updateOne({ _id: r._id, updatedAt: r.updatedAt }, { $set: { cheques }, $push: { log: line(user, `Cheques: ${text}`.slice(0, 1500)) } });
  if (!saved.modifiedCount) throw refuse(409, 'Somebody just changed this request. Load the page again.');
};

// ─── Approve and carry out ───

const checkFinish = async (kind, r) => {
  const { running } = KINDS[kind];
  const customer = customerOf(kind, r);
  for (const o of ordersOf(kind, r)) {
    const order = await Order.findOne({ orderNumber: o.orderNumber }).select('orderCode status customerCode customerName').lean();
    if (order?.status !== running) throw refuse(409, `Order ${o.orderCode} is "${order?.status || 'missing'}", not "${running}"`);
    if (!same(order.customerCode, customer.code)) throw refuse(409, `Order ${o.orderCode} belongs to ${order.customerName} now, not to ${customer.name}`);
    const why = await blockedBy(o.orderNumber);
    if (why) throw refuse(409, `Order ${o.orderCode}: ${why}`);
  }
  if (isMerger(kind)) return require('./tajSocietyMergers').checkPaid(r);
  return refuseMoney(r, figures(r, await readPaid(r.orderNumber)));
};

/** Before an approval is saved. revision: of the money the approver saw, when the page sent it */
const checkApprove = async (kind, id, { authority, last, revision }) => {
  const r = await loadOpen(kind, id);
  if (r.finishing) throw refuse(409, BEING_DONE);
  if (revision !== undefined && revision !== '' && Number(revision) !== r.revision) throw refuse(409, 'The amounts of this request were changed after you opened it. Load the page again and check them.');
  if (last || FINANCE.includes(authority)) await checkFinish(kind, r);
};

/** The order is closed; it keeps a note of the plot that was taken off it */
const closeOrder = async (kind, r, o, user) => {
  const { running, done, word: name } = KINDS[kind];
  const status = kind === 'cancellation' && r.refund ? 'Cancel/Refund' : done;
  let plot = null;
  await change(Order, { orderNumber: o.orderNumber }, (order) => {
    plot = order.itemCode ? { itemCode: order.itemCode, plotNumber: order.plotNumber, sector: order.block } : null;
    if (order.status !== running) return null;
    return {
      status,
      // As in the Taj ERP: a merged order keeps its plot number, the others lose it
      ...(isMerger(kind) ? { comments: `${order.comments || ''}|Payments Merged to Customer:${r.targets.map((t) => t.code).join(', ')}` } : { itemCode: '', plotNumber: '' }),
      ownerLog: [...(order.ownerLog || []), { ...line(user, `${labelOf(kind, r)}: ${name} completed${plot ? `. Plot ${plot.plotNumber} (${plot.sector}) is free again` : ''}`), request: r._id }]
    };
  });
  return plot;
};

/** Free again, unless another open order has it too (24 pairs do in the Taj ERP's data) */
const freePlot = async (kind, r, plot, orderNumber) => {
  if (!plot?.itemCode) return;
  const other = await Order.exists({ itemCode: plot.itemCode, orderNumber: { $ne: orderNumber }, status: { $nin: NO_PLOT }, removedFromTajAt: null });
  if (other) return;
  const status = kind === 'cancellation' && r.refund ? 'Reserve' : KINDS[kind].plot;
  await Plot.updateMany({ itemCode: plot.itemCode, ...(plot.plotNumber ? { plotNumber: plot.plotNumber } : {}), status: 'Sold', bookingOrder: null }, { $set: { status } });
};

/** A locked receipt of the customer, on which the money can be applied to another order */
const makeReceipt = async (kind, r, to, bank, user) => {
  if (await Receipt.exists({ _id: to.receiptId })) return;
  const orders = ordersOf(kind, r).map((o) => o.orderCode).join(' ');
  const instrument = `${KINDS[kind].from} ${orders}`;
  const today = todayInPakistan();
  await nextNumber((number) => Receipt.create({
    _id: to.receiptId, number, customerTajId: to.tajId, customerCode: to.code, customerName: to.name, instrument, instrumentKey: instrument.replace(/\s+/g, '').toUpperCase(),
    amount: to.amount, left: to.amount, bankId: bank.tajId, bank: bank.name, type: 'Principal', typeCode: 1, depositDate: today, creditDate: today, bankReference: labelOf(kind, r),
    notes: isMerger(kind) ? `Payments Merged From Order:${orders}` : `${instrument}, kept for another plot`,
    isLocked: true, verifiedByFinance: true, verifiedAt: new Date(), verifiedByName: nameOf(user), finance: { status: 'none', reason: 'Not bank money', at: new Date(), entries: [] },
    enteredAt: new Date(), enteredBy: user._id, enteredByName: nameOf(user), history: [{ action: 'Received', at: new Date(), by: user._id, byName: nameOf(user), note: `${labelOf(kind, r)}: ${rs(to.amount)}` }]
  })).catch((err) => { if (err.code !== 11000) throw err; }); // made by the same step running twice
};

/** Runs after the last approval, and again when it was cut off */
const finish = async (kind, id, user) => {
  mustBeOn();
  let r = await loadOpen(kind, id);
  if (!await Doc.exists({ openRequest: r._id, state: 'approved' })) throw refuse(409, 'This request does not have all its approvals yet');
  const { bankId } = KINDS[kind];
  const bank = await Bank.findOne({ tajId: bankId }).lean();
  if (!bank) throw refuse(409, `The bank for these receipts (ID ${bankId}) is not in Tovus`);
  const key = isMerger(kind) ? 'targets' : 'kept';
  if (!r.finishing) {
    await checkFinish(kind, r);
    const set = { finishing: true, [key]: (r[key] || []).map((k) => ({ ...k, receiptId: new mongoose.Types.ObjectId() })) };
    if (!isMerger(kind)) {
      const order = await Order.findOne({ orderNumber: r.orderNumber }).select('itemCode plotNumber block').lean();
      set.paid = await readPaid(r.orderNumber);
      if (order.itemCode) set.plot = { itemCode: order.itemCode, plotNumber: order.plotNumber, sector: order.block };
    }
    const claimed = await modelOf(kind).findOneAndUpdate({ _id: r._id, state: openState(kind), finishing: { $ne: true }, updatedAt: r.updatedAt }, { $set: set }, { new: true }).lean();
    if (!claimed) throw refuse(409, BEING_DONE);
    r = claimed;
  }
  for (const o of ordersOf(kind, r)) {
    const onOrder = await closeOrder(kind, r, o, user);
    await freePlot(kind, r, r.plot || onOrder, o.orderNumber);
  }
  for (const to of r[key] || []) await makeReceipt(kind, r, to, bank, user);
  const now = new Date();
  await modelOf(kind).updateOne({ _id: r._id, state: openState(kind) }, {
    $set: { finishing: false, ...(isMerger(kind) ? { state: 'approved', decidedBy: user._id, decidedByName: nameOf(user), decidedAt: now } : { state: 'completed', closedAt: now }) },
    $push: { log: line(user, 'Completed') }
  });
  forgetDues();
  await finance.book(kind, r._id, user); // never stops the request: it waits in Finance when something is missing
};

// ─── For the pages ───

/** Requests as they are now, by id: what the approvers and the lists show */
const factsOf = async (list) => {
  const ids = (kinds) => list.filter((x) => kinds.includes(x.kind)).map((x) => x.id);
  const [requests, mergers] = await Promise.all([
    Request.find({ _id: { $in: ids(['buyback', 'cancellation']) } }).select('-createdBy -deletedBy -approvals').lean(),
    Merger.find({ _id: { $in: ids(['merger']) } }).select('-createdBy -decidedBy').lean()
  ]);
  const details = await OrderDetail.find({ orderNumber: { $in: requests.filter((r) => r.paid == null).map((r) => r.orderNumber) } }).select('orderNumber installments.paid').lean();
  const paid = new Map(details.map((d) => [d.orderNumber, paidOn(d)]));
  return new Map([
    ...requests.map((r) => [String(r._id), { ...r, label: labelOf(r.kind, r), ...figures(r, paid.get(r.orderNumber) || 0) }]),
    ...mergers.map((r) => [String(r._id), { ...r, kind: 'merger', label: labelOf('merger', r) }])
  ]);
};

const VIEWS = { 0: [34, 36, 37], 1: [39, 28], 2: [29] }; // the menu's step pages: authorities they show

/** Rows with their figures and approval; view 0-2 keeps those that wait at one of the page's authorities */
const withApproval = async (kind, rows, user, view = null) => {
  const [facts, docs, numbers] = await Promise.all([factsOf(rows.map((r) => ({ kind, id: r._id }))), approvals.ofRequests(rows.map((r) => r._id), user), authorityNumbers()]);
  const all = rows.map((r) => {
    const approval = docs.get(String(r._id)) || null;
    const isOpen = r.state === openState(kind);
    return {
      ...r, ...facts.get(String(r._id)), approval,
      canSend: isOpen && !r.finishing && (!approval || approval.state === 'rejected'), canFinish: isOpen && approval?.state === 'approved',
      canSettle: isOpen && !isMerger(kind) && approval?.state !== 'approved' && !financeApproved(approval, numbers)
    };
  });
  return VIEWS[view] ? all.filter((r) => r.approval?.state === 'pending' && VIEWS[view].includes(numbers.get(String(r.approval.stages[r.approval.stage].authority)))) : all;
};

/** What the Taj ERP had written on requests it left open, or finished: Map orderCode → narration, date, amounts */
const tajNotes = async (kind, orderCodes) => {
  const found = await History.find({ kind, orders: { $in: orderCodes }, deletedInTaj: false }).sort({ tajId: 1 }).lean();
  return new Map(found.flatMap((h) => h.orders.map((code) => [code, {
    narration: h.text, createdAt: h.date, createdByName: h.recordedBy, premiumAmount: kind === 'buyback' ? h.amount || 0 : 0, penalty: Number(h.more?.['Penalty Amount']) || 0,
    fee: Number(h.more?.['Merger fee']) || 0, lines: h.lines || [], orders: h.orders, client: h.customers[0] || ''
  }])));
};

module.exports = {
  KINDS, mustBeOn, checkOrder, statusBefore, blockedBy, amountIn, hold, release, send, sendNew, withdraw, rejected, settle, saveCheques, checkApprove, finish, factsOf, withApproval, tajNotes, titleOf
};

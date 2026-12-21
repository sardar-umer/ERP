/**
 * Bank deposits of society customers: money received, and applied to the installments of their orders.
 * Works as in the Taj ERP (Finance → Bank Deposits), with checks it left out: the same instrument is not taken twice,
 * and never more is applied than the receipt has left or the installment still owes.
 *
 * A receipt and an order are two records. The receipt is written first (it holds the money), then the order; each
 * payment on an order carries the ID of its line, so a step that was cut off can be finished without doing it twice.
 */
const Receipt = require('../models/tajResidencia/TajSocietyReceipt');
const Bank = require('../models/tajResidencia/TajSocietyBank');
const Payment = require('../models/tajResidencia/TajSocietyPayment');
const Customer = require('../models/tajResidencia/TajSocietyCustomer');
const Order = require('../models/tajResidencia/TajSocietyOrder');
const OrderDetail = require('../models/tajResidencia/TajSocietyOrderDetail');
const mongoose = require('mongoose');
const { duesOf, todayInPakistan } = require('./tajSocietyOrderDetail');
const { forgetDues } = require('./tajSocietyDues');
const { withFile, readFile } = require('./tajSocietyApprovals');
const { csvCell } = require('./tajSocietySurcharge');
const { paymentsInTovus } = require('./tajSocietyMaster');
const change = require('./tajSocietyChange');
const finance = require('./tajSocietyReceiptFinance');

const refuse = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const money = (v) => Math.round((Number(v) || 0) * 100) / 100;
const rs = (v) => `Rs ${money(v).toLocaleString('en-PK')}`;
const same = (a, b) => String(a) === String(b);
const nameOf = (user) => [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email || '';
const escapeRegex = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const word = (v, max = 100) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isId = (v) => typeof v === 'string' && /^[a-f\d]{24}$/i.test(v);

/** The Taj ERP's payment types that can be chosen on a deposit (MERPFMS.PaymentType, active ones) */
const TYPES = {
  1: 'Principal', 2: 'Development Charges', 3: 'Surcharge-Principal', 4: 'Surcharge-Development', 6: 'Processing Fee', 7: 'Discount-Principal',
  8: 'Discount-Development', 9: 'Down Payment', 10: 'Lumsum', 11: 'Arrears', 12: 'Possession Charges', 13: 'Transfer Fee', 14: 'Feature Price',
  15: 'Refund', 16: 'Suspense', 17: 'Surcharge Adjustment', 18: 'Additional Land Cost', 19: 'Premium', 22: 'Reduced Land Cost', 23: 'Merger Fee',
  24: 'Sales Tax', 25: 'Connection Charges - Water', 26: 'Connection Charges - Sewerage', 27: 'Connection Charges - Electricity (Single Phase)',
  28: 'Connection Charges - Electricity (Three Phase)', 29: 'Security Charges (Refundable)', 30: 'Design Approval Charges', 31: 'Relocation Charges',
  32: 'Extra Land Charges', 33: 'Advance Tax', 34: 'Reinstatement Charges', 35: 'Yearly Payment', 36: 'Confirmation',
  37: '6 Months After Possession', 38: 'On Posession', 39: '3 Months After Posession', 40: 'Annual Balloon Payment',
  41: 'Upgradation & Relocation Charges', 42: 'Second Possession Charges', 43: 'Non Utilization Charges Annually', 44: 'File Opening Fee',
  45: 'Registry Facilitation Charges', 46: 'Duplicate Letter Charges'
};
// Nothing can be received on these; the Taj ERP does not offer their vouchers either
const CLOSED = ['Merged', 'Cancel/Refund', 'CANCELLED', 'Buyback completed', 'DORMANT', 'Cancellation Inprogress'];
const NOT_POSTED = ['', 'Pending'];
const DOWN_PAYMENT = 'Down Payment';
// Left out of what an order owes, as on the Taj ERP's account statement
const NOT_IN_DUES = ['Transfer Fee', 'File Opening Fee'];

const mustBeOn = () => {
  if (!paymentsInTovus()) throw refuse(409, 'Payments are still received in the Taj ERP. Receiving in Tovus starts on the day of the switch-over.');
};

const logged = (receipt, action, user, note = '') => [...(receipt.history || []), { action, at: new Date(), by: user._id, byName: nameOf(user), note }];
const totalsOf = (receipt, lines) => {
  const applied = money(receipt.tajApplied + lines.reduce((s, l) => s + l.amount + l.surcharge, 0));
  return { lines, applied, left: money(receipt.amount - applied) };
};

// ─── The order's side ───

const openOf = (i) => ({
  amount: Math.max(0, money(i.amount - (i.discount || 0) - (i.paid || 0))),
  surcharge: Math.max(0, money((i.surcharge || 0) - (i.surchargeDiscount || 0) - (i.surchargePaid || 0)))
});

/** What the lines ask for must still be open on the order */
const checkLines = (order, installments, lines) => {
  if (!order) throw refuse(404, `Order ${lines[0].orderNumber} was not found`);
  if (CLOSED.includes(order.status)) throw refuse(409, `Order ${order.orderNumber} is "${order.status}": nothing can be received on it`);
  lines.forEach((l) => {
    const i = installments.find((x) => x.voucherCode === l.voucherCode);
    if (!i) throw refuse(404, `Voucher ${l.voucherCode} is not on order ${l.orderNumber}`);
    const open = openOf(i);
    if (l.amount > open.amount) throw refuse(409, `Voucher ${l.voucherCode} still owes ${rs(open.amount)}; ${rs(l.amount)} is too much`);
    if (l.surcharge > open.surcharge) throw refuse(409, `The surcharge left on voucher ${l.voucherCode} is ${rs(open.surcharge)}; ${rs(l.surcharge)} is too much`);
  });
};

const withFigures = (installments, payments) => ({
  installments, payments, payableNow: duesOf(installments.filter((i) => !NOT_IN_DUES.includes(i.type)), todayInPakistan()).payable
});
const addTo = (installments, line, sign) => installments.map((i) => (i.voucherCode === line.voucherCode ? {
  ...i,
  paid: money((i.paid || 0) + sign * line.amount),
  balance: money((i.balance || 0) - sign * line.amount),
  surchargePaid: money((i.surchargePaid || 0) + sign * line.surcharge)
} : i));
const hasLine = (detail, line) => detail.payments.some((p) => String(p.lineId) === String(line._id));

/** Put the lines on their order. Lines already there are not added again. */
const putOnOrder = async (receipt, orderNumber, lines) => {
  const order = await Order.findOne({ orderNumber }).select('orderNumber status').lean();
  const saved = await change(OrderDetail, { orderNumber }, (d) => {
    const add = lines.filter((l) => !hasLine(d, l));
    if (!add.length) return null;
    checkLines(order, d.installments, add);
    return withFigures(
      add.reduce((all, l) => addTo(all, l, 1), d.installments),
      [...d.payments, ...add.map((l) => ({
        voucherCode: l.voucherCode, instrument: receipt.instrument, amount: l.amount, lineId: l._id, paidOn: receipt.creditDate || receipt.depositDate, recordedOn: todayInPakistan()
      }))]
    );
  });
  if (!saved) throw refuse(404, `The installments of order ${orderNumber} are not in Tovus`);
  // As in the Taj ERP: a down payment makes the order a posted one
  if (lines.some((l) => l.type === DOWN_PAYMENT)) await Order.updateOne({ orderNumber, status: { $in: NOT_POSTED } }, { $set: { status: 'POSTED' } });
};

const takeOffOrder = async (orderNumber, lines) => {
  const saved = await change(OrderDetail, { orderNumber }, (d) => {
    const off = lines.filter((l) => hasLine(d, l));
    if (!off.length) return null;
    const ids = off.map((l) => String(l._id));
    return withFigures(off.reduce((all, l) => addTo(all, l, -1), d.installments), d.payments.filter((p) => !ids.includes(String(p.lineId))));
  });
  // As in the Taj ERP: a posted order on which nothing is paid any more goes back to pending
  if (saved && !saved.installments.some((i) => i.paid > 0)) await Order.updateOne({ orderNumber, status: 'POSTED' }, { $set: { status: 'Pending' } });
};

const byOrder = (lines) => {
  const map = new Map();
  lines.forEach((l) => map.set(l.orderNumber, [...(map.get(l.orderNumber) || []), l]));
  return [...map];
};
const dropLines = (id, lines) => {
  const ids = lines.map((l) => String(l._id));
  return change(Receipt, { _id: id }, (r) => totalsOf(r, r.lines.filter((l) => !ids.includes(String(l._id)))));
};
const markLines = (id, lines, state) => {
  const ids = lines.map((l) => String(l._id));
  return change(Receipt, { _id: id }, (r) => ({ lines: r.lines.map((l) => (ids.includes(String(l._id)) ? { ...l, state, at: state === 'removing' ? new Date() : l.at } : l)) }));
};

const CUT_OFF_MS = 60 * 1000;
/** Finish what a server restart cut off: a line that reached its order counts, one that did not is given back */
const finishCutOff = async (receipt) => {
  const old = (receipt?.lines || []).filter((l) => l.state !== 'applied' && Date.now() - new Date(l.at).getTime() > CUT_OFF_MS);
  if (!old.length) return receipt;
  let latest = receipt;
  for (const [orderNumber, lines] of byOrder(old)) {
    const detail = await OrderDetail.findOne({ orderNumber }).select('payments').lean();
    const saving = lines.filter((l) => l.state === 'saving');
    const arrived = saving.filter((l) => detail && hasLine(detail, l));
    const gone = lines.filter((l) => !arrived.includes(l));
    if (lines.some((l) => l.state === 'removing')) await takeOffOrder(orderNumber, lines.filter((l) => l.state === 'removing'));
    if (arrived.length) latest = await markLines(receipt._id, arrived, 'applied');
    if (gone.length) latest = await dropLines(receipt._id, gone);
  }
  forgetDues();
  return latest;
};

/** Receipts of the Suspense customers wait there until it is known whose money it is */
const isSuspense = (receipt) => /^\s*suspense\b/i.test(receipt.customerName || '');
const nextNumber = async (save) => {
  for (let tries = 0; tries < 5; tries += 1) {
    const last = await Receipt.findOne({ number: { $exists: true } }).sort({ number: -1 }).select('number').lean();
    try {
      return await save((last?.number || 0) + 1);
    } catch (err) {
      if (err.code !== 11000 || !Object.keys(err.keyPattern || {}).includes('number')) throw err;
    }
  }
  throw refuse(409, 'Several people are saving at once. Try again.');
};

/** Second half of a move: the new receipt, made from the old one. Its ID is known already, so it is never made twice */
const makeMoved = async (source, move) => {
  if (!await Receipt.exists({ _id: move._id })) {
    const { instrument, instrumentKey, bankId, bank, typeCode, type, depositDate, creditDate, draweeBank, bankReference, bankSequence, file, verifiedByFinance, verifiedAt, verifiedByName } = source;
    const booked = source.finance?.status;
    const by = { _id: move.by, firstName: move.byName };
    await nextNumber((number) => Receipt.create({
      _id: move._id, number, instrument, instrumentKey, bankId, bank, typeCode, type, depositDate, creditDate, draweeBank, bankReference, bankSequence, file,
      verifiedByFinance, verifiedAt, verifiedByName,
      notes: [source.notes, move.note].filter(Boolean).join(' | ').slice(0, 1000),
      customerTajId: move.customerTajId, customerCode: move.customerCode, customerName: move.customerName, amount: move.amount, left: move.amount,
      parentId: source._id, enteredAt: move.at, enteredBy: move.by, enteredByName: move.byName,
      ...(booked ? { finance: { status: ['posted', 'moved'].includes(booked) ? 'moved' : booked, reason: '', entries: [], at: move.at } } : {}),
      history: logged({}, 'Moved here', by, `${rs(move.amount)} from ${source.customerName} (code ${source.customerCode}). ${move.note}`)
    })).catch((err) => { if (err.code !== 11000 || !Object.keys(err.keyPattern || {}).includes('_id')) throw err; });
  }
  return change(Receipt, { _id: source._id }, (r) => ({ moves: r.moves.map((m) => (same(m._id, move._id) ? { ...m, state: 'done' } : m)) }));
};
const finishMoves = async (receipt) => {
  let latest = receipt;
  for (const m of (receipt?.moves || []).filter((x) => x.state === 'saving' && Date.now() - new Date(x.at).getTime() > CUT_OFF_MS)) latest = await makeMoved(latest, m);
  return latest;
};
let lastFinish = 0;
/** Once a minute, with the list: nothing that was cut off stays hidden until somebody opens it */
const finishAll = async () => {
  if (Date.now() - lastFinish < CUT_OFF_MS) return;
  lastFinish = Date.now();
  const rows = await Receipt.find({ $or: [{ 'moves.state': 'saving' }, { 'lines.state': { $in: ['saving', 'removing'] } }] }).limit(50).lean();
  for (const r of rows) await finishMoves(await finishCutOff(r));
};

const getActive = async (id) => {
  const receipt = isId(id) ? await finishMoves(await finishCutOff(await Receipt.findOne({ _id: id, deletedAt: null }).lean())) : null;
  if (!receipt) throw refuse(404, 'This receipt does not exist any more');
  return receipt;
};

/** The customer's orders. Two customers can have the same code; then the CNIC tells them apart */
const ordersOf = async (receipt) => {
  const customer = await Customer.findOne({ tajId: receipt.customerTajId }).select('code cnicDigits').lean();
  if (!customer?.code) return [];
  const sameCode = await Customer.countDocuments({ code: customer.code, removedFromTajAt: null });
  return Order.find({ customerCode: customer.code, ...(sameCode > 1 ? { cnicDigits: customer.cnicDigits } : {}) })
    .select('orderNumber orderCode status block plotSize plotNumber').sort({ orderNumber: 1 }).lean();
};

/** Vouchers this receipt can be applied to, by order and due date, as on the Taj ERP's "Apply" window */
const vouchers = async (id) => {
  const receipt = await getActive(id);
  const all = await ordersOf(receipt);
  const orders = all.filter((o) => !CLOSED.includes(o.status));
  const details = new Map((await OrderDetail.find({ orderNumber: { $in: orders.map((o) => o.orderNumber) } }).select('orderNumber installments').lean())
    .map((d) => [d.orderNumber, d]));
  return {
    receipt,
    closedOrders: all.filter((o) => CLOSED.includes(o.status)).map((o) => ({ orderNumber: o.orderNumber, status: o.status })),
    orders: orders.map(({ _id, ...o }) => ({
      ...o,
      vouchers: (details.get(o.orderNumber)?.installments || [])
        .map((i) => ({ ...i, surchargePaid: i.surchargePaid || 0, open: openOf(i) }))
        .sort((a, b) => (a.dueDate || 0) - (b.dueDate || 0))
    }))
  };
};

const readLines = (body) => {
  const asked = Array.isArray(body?.lines) ? body.lines.slice(0, 500) : [];
  const seen = new Set();
  const lines = asked.map((l) => {
    const amount = Number(l?.amount || 0);
    const surcharge = Number(l?.surcharge || 0);
    const voucherCode = word(String(l?.voucherCode ?? ''));
    const orderNumber = Number(l?.orderNumber);
    if (!voucherCode || !Number.isInteger(orderNumber)) throw refuse(400, 'Choose the vouchers to pay');
    if (![amount, surcharge].every((n) => Number.isFinite(n) && n >= 0 && money(n) === n)) throw refuse(400, `Enter a correct amount for voucher ${voucherCode}`);
    if (seen.has(voucherCode)) throw refuse(400, `Voucher ${voucherCode} is there twice`);
    seen.add(voucherCode);
    return { voucherCode, orderNumber, amount, surcharge };
  }).filter((l) => l.amount + l.surcharge > 0);
  if (!lines.length) throw refuse(400, 'Enter an amount for at least one voucher');
  return lines;
};

const apply = async (id, body, user) => {
  mustBeOn();
  const asked = readLines(body);
  const receipt = await getActive(id);
  // Both as in the Taj ERP, whose page then shows no Apply button
  if (isSuspense(receipt)) throw refuse(409, 'Money in Suspense is moved to its customer first, then applied');
  if (!receipt.creditDate) throw refuse(409, 'Enter the credit date first: the money must have reached the bank');
  const own = new Map((await ordersOf(receipt)).map((o) => [o.orderNumber, o]));
  const groups = byOrder(asked);
  // Everything is checked before anything is written
  const lines = [];
  for (const [orderNumber, rows] of groups) {
    const order = own.get(orderNumber);
    if (!order) throw refuse(400, `Order ${orderNumber} does not belong to ${receipt.customerName || 'this customer'}`);
    const detail = await OrderDetail.findOne({ orderNumber }).select('installments').lean();
    checkLines(order, detail?.installments || [], rows);
    const types = new Map(detail.installments.map((i) => [i.voucherCode, i.type]));
    rows.forEach((l) => lines.push({ _id: new mongoose.Types.ObjectId(), ...l, type: types.get(l.voucherCode) || '', state: 'saving', at: new Date(), byName: nameOf(user) }));
  }
  const total = money(lines.reduce((s, l) => s + l.amount + l.surcharge, 0));
  const held = await change(Receipt, { _id: receipt._id, deletedAt: null }, (r) => {
    if (total > r.left) throw refuse(409, `This receipt has ${rs(r.left)} left; ${rs(total)} is too much`);
    return {
      ...totalsOf(r, [...r.lines, ...lines]),
      history: logged(r, 'Applied', user, `${rs(total)} on ${lines.map((l) => `voucher ${l.voucherCode} (order ${l.orderNumber})`).join(', ')}`.slice(0, 1000))
    };
  });
  if (!held) throw refuse(404, 'This receipt does not exist any more');
  try {
    for (const [orderNumber, rows] of byOrder(lines)) await putOnOrder(held, orderNumber, rows);
  } catch (err) {
    // All or nothing: what already reached an order comes off again
    for (const [orderNumber, rows] of byOrder(lines)) await takeOffOrder(orderNumber, rows);
    await change(Receipt, { _id: receipt._id }, (r) => {
      const ids = lines.map((l) => String(l._id));
      return { ...totalsOf(r, r.lines.filter((l) => !ids.includes(String(l._id)))), history: logged(r, 'Apply failed, nothing saved', user, err.message) };
    });
    throw err;
  } finally {
    forgetDues();
  }
  return markLines(receipt._id, lines, 'applied');
};

const reasonOf = (body) => {
  const reason = word(body?.reason, 500);
  if (reason.length < 3) throw refuse(400, 'Write the reason');
  return reason;
};

/**
 * What was applied in the Taj ERP becomes lines of the receipt, as if applied here, so it can be taken back the same way.
 * On the order the payment is only marked with its line; no amount changes. Can be repeated after a cut-off.
 */
const takeOverFromTaj = async (receipt) => {
  if (!(receipt.tajApplied > 0)) return receipt;
  const payments = await Payment.find({ 'receipt.tajId': receipt.tajId }).lean();
  const total = money(payments.reduce((s, p) => s + p.amount + (p.surcharge || 0), 0));
  const unclear = () => refuse(409, 'What the Taj ERP applied from this receipt does not agree with its orders any more, so it cannot be taken back here');
  if (total !== receipt.tajApplied || payments.some((p) => !p.orderNumber)) throw unclear();
  const lines = payments.map((p) => ({
    _id: p._id, orderNumber: p.orderNumber, voucherCode: p.voucherCode, type: p.chargeType, amount: p.amount, surcharge: p.surcharge || 0,
    state: 'applied', at: p.recordedAt || new Date(), byName: p.recordedBy || 'Taj ERP'
  }));
  // Which payment on the order is which line; all orders are looked at before one is changed
  const mark = (d, rows) => {
    const marked = d.payments.map((p) => ({ ...p }));
    let installments = d.installments;
    rows.filter((l) => !hasLine(d, l)).forEach((l) => {
      const p = marked.find((x) => !x.lineId && x.voucherCode === l.voucherCode && (x.instrument || '(none)') === receipt.instrument && money(x.amount) === l.amount);
      if (!p || !d.installments.some((i) => i.voucherCode === l.voucherCode && money(i.paid) >= l.amount)) throw unclear();
      p.lineId = l._id;
      if (l.surcharge) installments = installments.map((i) => (i.voucherCode === l.voucherCode ? { ...i, surchargePaid: money((i.surchargePaid || 0) + l.surcharge) } : i));
    });
    return { payments: marked, installments };
  };
  for (const [orderNumber, rows] of byOrder(lines)) {
    const d = await OrderDetail.findOne({ orderNumber }).lean();
    if (!d) throw unclear();
    mark(d, rows);
  }
  for (const [orderNumber, rows] of byOrder(lines)) await change(OrderDetail, { orderNumber }, (d) => mark(d, rows));
  return change(Receipt, { _id: receipt._id }, (r) => {
    if (!(r.tajApplied > 0)) return null;
    const all = [...lines, ...r.lines];
    return { ...totalsOf({ ...r, tajApplied: 0 }, all), tajApplied: 0 };
  });
};

/** Take the money back from its vouchers: every line, or only the chosen ones (lineIds) */
const unapply = async (id, body, user) => {
  mustBeOn();
  const reason = reasonOf(body);
  let receipt = await getActive(id);
  if (receipt.isLocked) throw refuse(409, 'This receipt was made by a merger: it cannot be changed');
  const onClosed = async (numbers) => {
    const closed = await Order.findOne({ orderNumber: { $in: numbers }, status: { $in: CLOSED } }).select('orderNumber status').lean();
    if (closed) throw refuse(409, `Order ${closed.orderNumber} is "${closed.status}": its payments can no longer be taken back`);
  };
  const wanted = Array.isArray(body?.lineIds) && body.lineIds.length ? new Set(body.lineIds.map(String)) : null;
  if (receipt.tajApplied > 0) {
    const inTaj = await Payment.find({ 'receipt.tajId': receipt.tajId, ...(wanted ? { _id: { $in: [...wanted].filter(isId) } } : {}) }).select('orderNumber').lean();
    if (inTaj.length) {
      await onClosed(inTaj.map((p) => p.orderNumber));
      receipt = await takeOverFromTaj(receipt);
    }
  }
  const lines = receipt.lines.filter((l) => l.state === 'applied' && (!wanted || wanted.has(String(l._id))));
  if (!lines.length) throw refuse(409, 'Nothing of this receipt is applied');
  await onClosed(lines.map((l) => l.orderNumber));
  await markLines(receipt._id, lines, 'removing');
  for (const [orderNumber, rows] of byOrder(lines)) await takeOffOrder(orderNumber, rows);
  const ids = lines.map((l) => String(l._id));
  const saved = await change(Receipt, { _id: receipt._id }, (r) => ({
    ...totalsOf(r, r.lines.filter((l) => !ids.includes(String(l._id)))),
    history: logged(r, 'Un-applied', user, `${rs(lines.reduce((s, l) => s + l.amount + l.surcharge, 0))} from ${lines.map((l) => `voucher ${l.voucherCode} (order ${l.orderNumber})`).join(', ')}. Reason: ${reason}`.slice(0, 1500))
  }));
  forgetDues();
  return saved;
};

// ─── The receipt itself ───

const typedDay = (v, label, required) => {
  const t = word(v);
  if (!t && !required) return null;
  const d = /^\d{4}-\d{2}-\d{2}$/.test(t) ? new Date(`${t}T00:00:00.000Z`) : null;
  if (!d || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t || d.getUTCFullYear() < 2000) throw refuse(400, `Enter the ${label}`);
  if (d > todayInPakistan()) throw refuse(400, `The ${label} cannot be in the future`);
  return d;
};
const readReceipt = async (body, current) => {
  const instrument = word(body?.instrument, 80);
  const instrumentKey = instrument.replace(/\s+/g, '').toUpperCase();
  if (!instrumentKey) throw refuse(400, 'Enter the instrument number');
  const amount = Number(body.amount);
  if (!Number.isInteger(amount) || amount <= 0 || amount > 1e10) throw refuse(400, 'Enter the amount in whole rupees');
  const bank = await Bank.findOne({ tajId: Number(body.bankId) || 0 }).lean();
  if (!bank || (!bank.isActive && bank.tajId !== current?.bankId)) throw refuse(400, 'Choose the deposit bank');
  const typeCode = Number(body.typeCode);
  if (!TYPES[typeCode]) throw refuse(400, 'Choose the deposit type');
  const depositDate = typedDay(body.depositDate, 'deposit date', true);
  const creditDate = typedDay(body.creditDate, 'credit date', false);
  if (creditDate && creditDate < depositDate) throw refuse(400, 'The credit date cannot be before the deposit date');
  return {
    instrument, instrumentKey, amount, bankId: bank.tajId, bank: bank.name, typeCode, type: TYPES[typeCode], depositDate, creditDate,
    draweeBank: word(body.draweeBank), bankReference: word(body.bankReference), bankSequence: word(body.bankSequence), notes: word(body.notes, 1000)
  };
};

const SAME_INSTRUMENT = 'This instrument number is already entered for this customer and bank';
const refuseDuplicate = async (values, customerTajId, exceptId = null) => {
  const found = await Receipt.findOne({
    customerTajId, bankId: values.bankId, instrumentKey: values.instrumentKey, deletedAt: null, ...(exceptId ? { _id: { $ne: exceptId } } : {})
  }).select('amount').lean();
  if (found) throw refuse(409, `${SAME_INSTRUMENT} (${rs(found.amount)})`);
};
/** Other customers with the same instrument: allowed (one deposit for two people), but worth a look */
const sameElsewhere = async (values, customerTajId) => (await Receipt.find({
  instrumentKey: values.instrumentKey, bankId: values.bankId, customerTajId: { $ne: customerTajId }, deletedAt: null
}).select('customerName customerCode amount').limit(5).lean()).map(({ _id, ...r }) => r);

const add = async (body, upload, user) => {
  mustBeOn();
  const customer = await Customer.findOne({ tajId: Number(body?.customerTajId) || 0 }).select('tajId code name').lean();
  if (!customer) throw refuse(400, 'Choose the customer');
  const values = await readReceipt(body, null);
  await refuseDuplicate(values, customer.tajId);
  await Receipt.init(); // the index that keeps two people from saving the same instrument at once
  return withFile(upload, user, async (file) => {
    const saved = await nextNumber((number) => Receipt.create({
      ...values, number, customerTajId: customer.tajId, customerCode: customer.code, customerName: customer.name,
      left: values.amount, noDuplicate: true, file, enteredAt: new Date(), enteredBy: user._id, enteredByName: nameOf(user),
      history: logged({}, 'Received', user, `${rs(values.amount)}, ${values.bank}`)
    })).catch((err) => { throw err.code === 11000 ? refuse(409, SAME_INSTRUMENT) : err; });
    return { receipt: saved.toObject(), sameElsewhere: await sameElsewhere(values, customer.tajId) };
  });
};

const LABELS = {
  instrument: 'Instrument', amount: 'Amount', bank: 'Bank', type: 'Type', depositDate: 'Deposit date', creditDate: 'Credit date', draweeBank: 'Drawee bank',
  bankReference: 'Bank reference', bankSequence: 'Bank sequence', notes: 'Notes'
};
const shown = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : v || 'empty');

/** Part of one deposit, or a deposit parts were moved out of: its money and bank details belong to all of them */
const isSplit = async (r) => Boolean(r.parentId || r.parentTajId || r.moves?.length || (r.tajId && await Receipt.exists({ parentTajId: r.tajId })));

const edit = async (id, body, upload, user) => {
  mustBeOn();
  const before = await getActive(id);
  if (before.isLocked) throw refuse(409, 'This receipt was made by a merger: it cannot be changed');
  const values = await readReceipt(body, before);
  if ((values.amount !== before.amount || values.bankId !== before.bankId || values.instrumentKey !== before.instrumentKey) && await isSplit(before)) {
    throw refuse(409, 'This money was moved between customers: its amount, bank and instrument number can no longer be changed');
  }
  if (values.instrumentKey !== before.instrumentKey || values.bankId !== before.bankId) await refuseDuplicate(values, before.customerTajId, before._id);
  return withFile(upload, user, async (file) => {
    try {
      return await change(Receipt, { _id: before._id, deletedAt: null }, (r) => {
        if (r.verifiedByFinance) throw refuse(409, 'Finance has verified this receipt: it can no longer be changed here');
        if (values.amount < r.applied) throw refuse(409, `${rs(r.applied)} of this receipt is applied: the amount cannot be less`);
        const changes = Object.keys(LABELS).filter((k) => shown(r[k]) !== shown(values[k])).map((k) => `${LABELS[k]}: ${shown(r[k])} → ${shown(values[k])}`);
        if (file.id) changes.push(`File: ${file.name}`);
        if (!changes.length) return null;
        return { ...values, left: money(values.amount - r.applied), ...(file.id ? { file } : {}), history: logged(r, 'Changed', user, changes.join('; ').slice(0, 1500)) };
      });
    } catch (err) {
      if (err.code === 11000) throw refuse(409, SAME_INSTRUMENT);
      throw err;
    }
  });
};

/** Taken off the lists but kept, with who and why (the Taj ERP removes it altogether) */
const remove = async (id, body, user) => {
  mustBeOn();
  const reason = reasonOf(body);
  const receipt = await getActive(id);
  if (receipt.isLocked) throw refuse(409, 'This receipt was made by a merger: it cannot be deleted');
  if (receipt.amount > 0 && await isSplit(receipt)) throw refuse(409, 'This money was moved between customers. Move it to the right customer or to Suspense instead of deleting it');
  await change(Receipt, { _id: receipt._id, deletedAt: null }, (r) => {
    if (r.amount > 0 && r.verifiedByFinance) throw refuse(409, 'Finance has verified this receipt: it cannot be deleted');
    if (r.applied > 0) throw refuse(409, 'Un-apply this receipt first, then delete it');
    return { deletedAt: new Date(), noDuplicate: false, history: logged(r, 'Deleted', user, reason) };
  });
};

// ─── Moving money to another customer (mostly out of Suspense) ───

/** canCorrect: may also move money that is not in Suspense */
const move = async (id, body, user, canCorrect) => {
  mustBeOn();
  const amount = Number(body?.amount);
  if (!Number.isInteger(amount) || amount <= 0) throw refuse(400, 'Enter the amount in whole rupees');
  const note = word(body?.note, 500);
  if (note.length < 3) throw refuse(400, 'Write the narration');
  const customer = await Customer.findOne({ tajId: Number(body?.customerTajId) || 0, removedFromTajAt: null }).select('tajId code name').lean();
  if (!customer) throw refuse(400, 'Choose the customer');
  const receipt = await getActive(id);
  if (receipt.isLocked) throw refuse(409, 'This receipt was made by a merger: it cannot be moved');
  if (receipt.customerTajId === customer.tajId) throw refuse(400, 'The money is already with this customer');
  if (!canCorrect && !isSuspense(receipt)) throw refuse(403, 'Only somebody with the approve right can move money that is not in Suspense');
  const made = { _id: new mongoose.Types.ObjectId(), customerTajId: customer.tajId, customerCode: customer.code, customerName: customer.name, amount, note, state: 'saving', at: new Date(), by: user._id, byName: nameOf(user) };
  const held = await change(Receipt, { _id: receipt._id, deletedAt: null }, (r) => {
    if (amount > r.left) throw refuse(409, `This receipt has ${rs(r.left)} left; ${rs(amount)} is too much`);
    if (r.finance?.status === 'posting') throw refuse(409, 'This receipt is just being booked in Finance. Try again in a minute.');
    return {
      amount: money(r.amount - amount), left: money(r.left - amount), moves: [...(r.moves || []), made],
      history: logged(r, 'Moved', user, `${rs(amount)} to ${customer.name} (code ${customer.code}). ${note}`)
    };
  });
  if (!held) throw refuse(404, 'This receipt does not exist any more');
  await makeMoved(held, made);
  return Receipt.findById(made._id).lean();
};

// ─── Finance: did the money reach the bank? ───

/** The payments on the orders carry the day the money came in */
const redate = async (receipt) => {
  for (const [orderNumber, lines] of byOrder(receipt.lines)) {
    const ids = lines.map((l) => String(l._id));
    await change(OrderDetail, { orderNumber }, (d) => ({ payments: d.payments.map((p) => (ids.includes(String(p.lineId)) ? { ...p, paidOn: receipt.creditDate } : p)) }));
  }
};
const NO_SEQUENCE = /^x*$/i; // the Taj ERP's staff write xxx when there is none

/** Verify a receipt, or correct the credit date or bank sequence of a verified one */
const verify = async (id, body, user) => {
  mustBeOn();
  const creditDate = typedDay(body?.creditDate, 'credit date', true);
  const bankSequence = word(body?.bankSequence);
  const note = word(body?.note, 500);
  const before = await getActive(id);
  if (before.amount <= 0) throw refuse(409, 'All of this receipt was moved to other customers: nothing is left to verify');
  if (before.depositDate && creditDate < before.depositDate) throw refuse(400, `The credit date cannot be before the deposit date (${shown(before.depositDate)})`);
  const newDate = before.verifiedByFinance && shown(before.creditDate) !== shown(creditDate);
  if (newDate && before.finance?.status === 'moved') throw refuse(409, 'This money is booked in Finance with the receipt it came from: its credit date can no longer be changed');
  if (newDate && before.finance?.status === 'posted' && before.moves?.length) throw refuse(409, 'This receipt is booked in Finance and part of it was moved: its credit date can no longer be changed');
  if (newDate && before.finance?.status === 'posted') await finance.unbook(before, 'credit date corrected', user);
  const first = !before.verifiedByFinance;
  const bookAgain = first || (newDate && ['posted', 'none', 'pending', 'failed'].includes(before.finance?.status));
  const saved = await change(Receipt, { _id: before._id, deletedAt: null }, (r) => {
    if (r.verifiedByFinance !== before.verifiedByFinance || r.finance?.status === 'posting') throw refuse(409, 'Somebody else has just changed this receipt. Open it again.');
    const changes = [
      ...(shown(r.creditDate) !== shown(creditDate) ? [`Credit date: ${shown(r.creditDate)} → ${shown(creditDate)}`] : []),
      ...(bankSequence && r.bankSequence !== bankSequence ? [`Bank sequence: ${r.bankSequence || 'empty'} → ${bankSequence}`] : [])
    ];
    if (!first && !changes.length) return null;
    return {
      creditDate, ...(bankSequence ? { bankSequence } : {}), verifiedByFinance: true, verifiedAt: new Date(), verifiedByName: nameOf(user),
      ...(bookAgain ? { finance: { status: finance.isOn() ? 'waiting' : 'off', reason: '', entries: [], at: new Date() } } : {}),
      history: logged(r, first ? 'Verified' : 'Verification changed', user, [...changes, note].filter(Boolean).join('; '))
    };
  });
  if (shown(before.creditDate) !== shown(creditDate)) await redate(saved);
  if (bookAgain) await finance.book(saved._id, user);
  // One line of the bank statement cannot be two deposits (parts of the same deposit share it)
  const twins = bankSequence && !NO_SEQUENCE.test(bankSequence) ? await Receipt.find({
    bankId: saved.bankId, bankSequence, instrumentKey: { $ne: saved.instrumentKey }, deletedAt: null, amount: { $gt: 0 }
  }).select('customerName instrument amount').limit(5).lean() : [];
  return { sameSequence: twins.map(({ _id, ...t }) => t) };
};

const unverify = async (id, body, user) => {
  mustBeOn();
  const reason = reasonOf(body);
  const before = await getActive(id);
  if (!before.verifiedByFinance) throw refuse(409, 'This receipt is not verified');
  if (before.finance?.status === 'moved' || (before.finance?.status === 'posted' && before.moves?.length)) {
    throw refuse(409, 'This money is booked in Finance and was moved between customers: its verification can no longer be taken back');
  }
  if (before.finance?.status === 'posting') throw refuse(409, 'This receipt is just being booked in Finance. Try again in a minute.');
  await finance.unbook(before, reason, user);
  await change(Receipt, { _id: before._id, deletedAt: null }, (r) => {
    if (!r.verifiedByFinance) return null;
    if (r.moves?.length !== before.moves?.length) throw refuse(409, 'Somebody else has just changed this receipt. Open it again.');
    return { verifiedByFinance: false, verifiedAt: null, verifiedByName: '', finance: { status: 'none', reason: 'Not verified', entries: [], at: new Date() }, history: logged(r, 'Verification taken back', user, reason) };
  });
};

// ─── Lists ───

const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(word(v)) ? new Date(`${word(v)}T00:00:00.000Z`) : null);
const STATES = { left: { left: { $gt: 0 } }, applied: { left: { $lte: 0 } }, untouched: { applied: 0 }, over: { left: { $lt: 0 } } };
const receiptFilter = async (q) => {
  const and = [{ deletedAt: null }];
  const customer = Number(q.customer);
  if (customer) and.push({ customerTajId: customer });
  const instrument = word(q.instrument).replace(/\s+/g, '').toUpperCase();
  if (instrument) and.push({ instrumentKey: { $regex: escapeRegex(instrument) } });
  if (word(q.bank)) and.push({ bankId: { $in: word(q.bank).split(',').map(Number) } });
  if (word(q.type)) and.push({ typeCode: { $in: word(q.type).split(',').map(Number) } });
  if (word(q.enteredBy)) and.push({ enteredByName: word(q.enteredBy) });
  if (Object.hasOwn(STATES, word(q.state))) and.push(STATES[word(q.state)]);
  if (q.source === 'tovus') and.push({ number: { $exists: true } });
  if (q.verified === 'yes') and.push({ verifiedByFinance: true });
  // Buy Back, Merged, Rebate and Credit Notes never reach a bank: nothing to verify
  if (q.verified === 'no') and.push({ verifiedByFinance: { $ne: true }, amount: { $gt: 0 }, bankId: { $nin: await Bank.distinct('tajId', { noMoney: true }) } });
  if (q.suspense === '1') and.push({ customerName: { $regex: '^\\s*suspense\\b', $options: 'i' } });
  if (word(q.code)) and.push({ customerCode: word(q.code) });
  const from = day(q.from); const to = day(q.to);
  if (from || to) and.push({ [q.dateBy === 'credit' ? 'creditDate' : 'depositDate']: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } });
  return { $and: and };
};
const HIDDEN = '-__v -rev -noDuplicate -instrumentKey -history -lines -moves -enteredBy -createdAt -updatedAt';
const NEWEST = { enteredAt: -1, _id: -1 };
const MAX_MS = 20000;

const list = async (q, { page, limit }) => {
  if (paymentsInTovus()) await finishAll().catch((err) => console.error('Society receipts:', err.message));
  const filter = await receiptFilter(q);
  const [rows, [sum]] = await Promise.all([
    Receipt.find(filter).select(HIDDEN).sort(NEWEST).skip((page - 1) * limit).limit(limit).maxTimeMS(MAX_MS).lean(),
    Receipt.aggregate([
      { $match: filter },
      { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: '$amount' }, applied: { $sum: '$applied' }, left: { $sum: '$left' } } }
    ]).option({ maxTimeMS: MAX_MS })
  ]);
  return { rows, total: sum?.count || 0, page, limit, totals: { amount: money(sum?.amount), applied: money(sum?.applied), left: money(sum?.left) } };
};

const setup = async () => ({
  isOn: paymentsInTovus(),
  banks: (await Bank.find().select('-_id tajId name accountNumber isActive noMoney').sort({ name: 1 }).lean()),
  types: Object.entries(TYPES).map(([code, name]) => ({ code: Number(code), name })),
  financeIsOn: finance.isOn(),
  suspense: await Customer.find({ name: /^\s*suspense\b/i }).select('-_id tajId code name').sort({ codeNumber: 1 }).lean(),
  people: (await Receipt.distinct('enteredByName', { deletedAt: null })).filter(Boolean).sort((a, b) => a.localeCompare(b))
});

/** One receipt with every voucher it was applied to, in the Taj ERP and in Tovus */
const details = async (id) => {
  const { lines, __v, rev, noDuplicate, instrumentKey, ...receipt } = await getActive(id);
  const taj = receipt.tajApplied > 0 ? await Payment.find({ 'receipt.tajId': receipt.tajId }).select('orderNumber voucherCode chargeType amount surcharge recordedAt recordedBy').sort({ tajId: 1 }).lean() : [];
  // The rest of the same deposit: where it came from, where parts went
  const parent = receipt.parentId || receipt.parentTajId
    ? await Receipt.findOne(receipt.parentId ? { _id: receipt.parentId } : { tajId: receipt.parentTajId }).select('customerName customerCode').lean() : null;
  const parts = await Receipt.find({ deletedAt: null, $or: [{ parentId: receipt._id }, ...(receipt.tajId ? [{ parentTajId: receipt.tajId }] : [])] })
    .select('number tajId customerName customerCode amount left enteredAt enteredByName').sort({ enteredAt: 1 }).limit(200).lean();
  return {
    ...receipt,
    parent,
    parts,
    isSuspense: isSuspense(receipt),
    booking: await finance.preview(receipt),
    moves: undefined,
    history: (receipt.history || []).map(({ by, ...h }) => h),
    lines: [
      ...taj.map((p) => ({ id: String(p._id), inTaj: true, orderNumber: p.orderNumber, voucherCode: p.voucherCode, type: p.chargeType, amount: p.amount, surcharge: p.surcharge || 0, at: p.recordedAt, byName: p.recordedBy })),
      ...lines.map(({ _id, ...l }) => ({ id: String(_id), ...l }))
    ]
  };
};

const fileOf = async (id) => {
  const receipt = await getActive(id);
  if (!receipt.file?.id) throw refuse(404, 'This receipt has no file');
  return readFile(String(receipt.file.id));
};

const MAX_EXPORT = 200000;
const COLUMNS = ['Receipt', 'Customer Code', 'Customer', 'Bank', 'Bank Sequence', 'Bank Reference', 'Instrument', 'Type', 'Drawee Bank', 'Deposit Date', 'Credit Date', 'Amount', 'Applied', 'Remaining', 'Verified', 'Narration', 'Entered By', 'Entered On'];
/** Writes the list as CSV, row by row: it can be all 160,000 */
const exportCsv = async (q, res) => {
  const cursor = Receipt.find(await receiptFilter(q)).select(HIDDEN).sort(NEWEST).limit(MAX_EXPORT).allowDiskUse(true).lean().cursor();
  const line = (cells) => `${cells.map(csvCell).join(',')}\r\n`;
  const isoDay = (d) => (d ? d.toISOString().slice(0, 10) : '');
  let chunk = `\uFEFF${line(COLUMNS)}`;
  for await (const r of cursor) {
    chunk += line([
      r.number ? `T-${r.number}` : r.tajId, r.customerCode, r.customerName, r.bank, r.bankSequence, r.bankReference, r.instrument, r.type, r.draweeBank, isoDay(r.depositDate), isoDay(r.creditDate),
      r.amount, r.applied, r.left, r.verifiedByFinance ? 'Yes' : 'No', r.notes, r.enteredByName, r.enteredAt ? r.enteredAt.toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' }) : ''
    ]);
    if (chunk.length > 64 * 1024) {
      if (res.destroyed) return;
      if (!res.write(chunk)) await new Promise((resolve) => { res.once('drain', resolve); res.once('close', resolve); });
      chunk = '';
    }
  }
  res.end(chunk);
};

module.exports = { setup, list, details, vouchers, add, edit, remove, apply, unapply, move, verify, unverify, fileOf, exportCsv, nameOf };

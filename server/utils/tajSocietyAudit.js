/**
 * Audit → Society Audit: Audit checks the charges of society orders and the changes made to them (the Taj ERP's Audit Master →
 * Sales Order). As there, it is a check afterwards and stops nothing. Different from the Taj ERP: what is not cleared becomes an
 * audit finding with a responsible person and a day, a charge changed after it was cleared has to be checked again, and nobody
 * clears their own change. Only Audit's own records are written here, never the order.
 *
 * Keys:  charge:<order>:<voucher>    change:<order>:<time>:<voucher or "order">:<number, when several were saved at the same time>
 */
const Order = require('../models/tajResidencia/TajSocietyOrder');
const OrderDetail = require('../models/tajResidencia/TajSocietyOrderDetail');
const History = require('../models/tajResidencia/TajSocietyHistory');
const Review = require('../models/tajResidencia/TajSocietyAuditReview');
const Finding = require('../models/audit/AuditFinding');
const User = require('../models/User');
const { todayInPakistan } = require('./tajSocietyOrderDetail');
const { paymentsInTovus } = require('./tajSocietyMaster');
const { refuse, money, rs, words, longText, isId, isoDay, escapeRegex, readDay, pageOf, nameOf } = require('./tajSocietyCommon');

const SEVERITIES = ['low', 'medium', 'high', 'critical'];
const MAX_AT_ONCE = 200;
const FIGURES = ['amount', 'discount', 'surcharge', 'surchargeDiscount'];
const OPEN_FINDING = { isActive: true, status: { $nin: ['closed', 'rejected'] } };

// ─── What there is to check ───

const figuresOf = (i) => ({ ...Object.fromEntries(FIGURES.map((k) => [k, money(i[k])])), dueDate: isoDay(i.dueDate) });
const sameFigures = (a, b) => Boolean(a) && [...FIGURES, 'dueDate'].every((k) => (a[k] ?? '') === (b[k] ?? ''));
const chargeKey = (orderNumber, voucherCode) => `charge:${orderNumber}:${voucherCode}`;

/** Lower price, waiver, discount, deleted charge, other owner, plot or status: checked first */
const isRisky = (action, note) => action === 'Deleted' || action === 'Surcharge undone' || action === 'Surcharge overwritten'
  || /(^|; )(Amount|Discount|Surcharge|Surcharge waived) Rs/.test(note) || /(^|; )(List price|Category charges|Discount|Sale price|Payment plan|Customer|Status|Plot)\b/.test(note);

/** The changes of one order, from its charges and from Order Master */
const changesOfOrder = (order, chargeLog = []) => {
  const seen = new Map();
  return [
    ...chargeLog.map((l) => ({ at: l.at, by: l.by, byName: l.byName, action: l.action, voucherCode: l.voucherCode || '', note: l.note || '', reason: l.reason || '' })),
    ...(order.editLog || []).map((l) => ({ at: l.at, byName: l.byName, action: 'Order changed', voucherCode: '', note: l.note || '', reason: l.reason || '' }))
  ].map((c) => {
    const base = `change:${order.orderNumber}:${new Date(c.at).getTime()}:${c.voucherCode || 'order'}`;
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    return {
      ...c, key: n ? `${base}:${n}` : base, kind: 'change', orderNumber: order.orderNumber, orderCode: order.orderCode, customerName: order.customerName,
      title: `${c.action}: ${c.note}`, risky: isRisky(c.action, c.note)
    };
  });
};
const ORDER = 'orderNumber orderCode customerName customerCode status block plotSize plotNumber editLog';

const chargeItem = (order, i) => ({
  key: chargeKey(order.orderNumber, i.voucherCode), kind: 'charge', orderNumber: order.orderNumber, orderCode: order.orderCode, customerName: order.customerName,
  voucherCode: i.voucherCode, title: `${i.type || 'No type'}, ${rs(i.amount)}, due ${isoDay(i.dueDate) || 'none'}`, type: i.type || '', dueDate: i.dueDate, figures: figuresOf(i)
});

/** The charge or change of a key, as it is now */
const findItem = async (key) => {
  const [kind, number] = String(key || '').split(':');
  const orderNumber = Number(number);
  if (!['charge', 'change'].includes(kind) || !Number.isInteger(orderNumber)) throw refuse(400, 'Choose what to check');
  const [order, detail] = await Promise.all([
    Order.findOne({ orderNumber }).select(ORDER).lean(), OrderDetail.findOne({ orderNumber }).select('installments chargeLog').lean()
  ]);
  if (!order) throw refuse(404, 'This sales order does not exist');
  const changes = changesOfOrder(order, detail?.chargeLog);
  if (kind === 'change') {
    const item = changes.find((c) => c.key === key);
    if (!item) throw refuse(404, 'This change does not exist');
    return { item, touched: [item] };
  }
  const i = (detail?.installments || []).find((x) => chargeKey(orderNumber, x.voucherCode) === key);
  if (!i) throw refuse(404, 'This charge is not on the order any more');
  return { item: chargeItem(order, i), touched: changes.filter((c) => c.voucherCode === i.voucherCode) };
};

// ─── What Audit decided ───

/** Audit's state of an item: ours, else (for a charge) what the Taj ERP had */
const stateOf = (item, review, old, lastChange) => {
  if (review) {
    const changed = review.state === 'cleared' && item.figures && !sameFigures(review.figures, item.figures);
    return { state: changed ? 'changed' : review.state, remark: review.remark, byName: review.byName, at: review.at, rev: review.rev, log: review.log, finding: review.finding };
  }
  if (old) return { state: old.status !== 'Cleared' ? 'not_cleared' : lastChange > old.date ? 'changed' : 'cleared', remark: old.text, byName: old.recordedBy || 'Taj ERP', at: old.date, inTaj: true };
  return { state: 'open' };
};
/** When a charge was last changed in Tovus: the Taj ERP kept no figures of what it cleared */
const lastChangeOf = (log, voucherCode) => (log || []).filter((l) => l.voucherCode === voucherCode).pop()?.at;
const reviewsOf = async (filter) => new Map((await Review.find(filter).lean()).map((r) => [r.key, r]));
/** The Taj ERP's last remark on each voucher */
const oldRemarks = async (filter = {}) => new Map((await History.find({ kind: 'audit_remark', deletedInTaj: { $ne: true }, number: { $ne: '' }, ...filter })
  .sort({ date: 1, tajId: 1 }).select('number status text date recordedBy').lean()).map((r) => [r.number, r]));

const presentFinding = (f) => f && ({
  id: String(f._id), number: f.findingNumber, severity: f.severity, status: f.status, dueDate: f.targetResolutionDate,
  person: f.assignedTo ? { _id: f.assignedTo._id, name: nameOf(f.assignedTo) } : null,
  overdue: !['closed', 'rejected'].includes(f.status) && Boolean(f.targetResolutionDate) && f.targetResolutionDate < todayInPakistan()
});
const withFindings = async (rows, read = (r) => r.audit) => {
  const ids = rows.map((r) => read(r).finding).filter(Boolean);
  const found = ids.length ? await Finding.find({ _id: { $in: ids }, isActive: true }).select('findingNumber severity status targetResolutionDate assignedTo').populate('assignedTo', 'firstName lastName email').lean() : [];
  const byId = new Map(found.map((f) => [String(f._id), presentFinding(f)]));
  rows.forEach((r) => { const a = read(r); a.finding = byId.get(String(a.finding)) || null; });
  return rows;
};

// ─── Lists ───

const STATES = ['open', 'cleared', 'not_cleared', 'changed'];
/** "To check" = nobody looked at it yet, or it was changed since */
const wantState = (q) => (q.state === 'all' ? () => true : STATES.includes(q.state) ? (s) => s === q.state : (s) => s === 'open' || s === 'changed');
const wantText = (q) => {
  const typed = words(q.search).toLowerCase().split(' ').filter(Boolean);
  return (r) => typed.every((w) => r.orderCode === w || r.voucherCode === w || String(r.customerName).toLowerCase().includes(w) || String(r.byName || '').toLowerCase().includes(w));
};

/** Changes made in Tovus: the ones that lower what a customer owes first */
const changes = async (q) => {
  const from = words(q.from) ? readDay(q.from, 'first date').getTime() - 5 * 36e5 : -Infinity; // a day in Pakistan starts five hours before UTC
  const to = words(q.to) ? readDay(q.to, 'last date').getTime() + 19 * 36e5 : Infinity;
  const [details, edited, reviews] = await Promise.all([
    OrderDetail.find({ 'chargeLog.0': { $exists: true } }).select('orderNumber chargeLog').lean(),
    Order.find({ 'editLog.0': { $exists: true } }).select(ORDER).lean(), reviewsOf({})
  ]);
  const orders = new Map(edited.map((o) => [o.orderNumber, o]));
  const missing = details.map((d) => d.orderNumber).filter((n) => !orders.has(n));
  (await Order.find({ orderNumber: { $in: missing } }).select(ORDER).lean()).forEach((o) => orders.set(o.orderNumber, o));
  const logs = new Map(details.map((d) => [d.orderNumber, d.chargeLog]));
  const fits = wantText(q);
  const state = wantState(q);
  const rows = [...orders.values()].flatMap((o) => changesOfOrder(o, logs.get(o.orderNumber)))
    .filter((c) => { const at = new Date(c.at).getTime(); return at >= from && at < to && (q.risk !== 'risky' || c.risky) && fits(c); })
    .map((c) => {
      const mine = reviews.get(c.key);
      // Clearing the charge clears what was done to it before
      const whole = !mine && c.voucherCode ? reviews.get(chargeKey(c.orderNumber, c.voucherCode)) : null;
      const covered = whole?.state === 'cleared' && whole.at >= c.at;
      return { ...c, by: undefined, audit: covered ? { ...stateOf({}, whole), rev: undefined, withCharge: true } : stateOf(c, mine) };
    })
    .filter((c) => state(c.audit.state))
    .sort((a, b) => b.risky - a.risky || new Date(b.at) - new Date(a.at));
  const { page, limit } = pageOf(q);
  return { rows: await withFindings(rows.slice((page - 1) * limit, page * limit)), total: rows.length, page, limit, risky: rows.filter((r) => r.risky).length };
};

/** Charges with a discount or a waived surcharge, the highest first: most were given in the Taj ERP */
const waivers = async (q) => {
  const [found, reviews, old] = await Promise.all([
    OrderDetail.aggregate([
      { $match: { installments: { $elemMatch: { $or: [{ discount: { $gt: 0 } }, { surchargeDiscount: { $gt: 0 } }] } } } },
      { $project: { orderNumber: 1, chargeLog: 1, i: { $filter: { input: '$installments', cond: { $or: [{ $gt: ['$$this.discount', 0] }, { $gt: ['$$this.surchargeDiscount', 0] }] } } } } },
      { $unwind: '$i' },
      { $project: { orderNumber: 1, chargeLog: { at: 1, voucherCode: 1 }, i: { voucherCode: 1, type: 1, dueDate: 1, amount: 1, discount: 1, surcharge: 1, surchargeDiscount: 1 } } }
    ]), reviewsOf({ kind: 'charge' }), oldRemarks()
  ]);
  const orders = new Map((await Order.find({ orderNumber: { $in: [...new Set(found.map((x) => x.orderNumber))] } }).select('orderNumber orderCode customerName block').lean()).map((o) => [o.orderNumber, o]));
  const fits = wantText(q);
  const state = wantState(q);
  const min = Number(q.min) || 0;
  const rows = found.filter((x) => orders.has(x.orderNumber)).map(({ orderNumber, i, chargeLog }) => {
    const o = orders.get(orderNumber);
    const item = chargeItem(o, i);
    return { ...item, block: o.block, given: money(item.figures.discount + item.figures.surchargeDiscount), audit: stateOf(item, reviews.get(item.key), old.get(i.voucherCode), lastChangeOf(chargeLog, i.voucherCode)) };
  }).filter((r) => r.given >= min && fits(r) && state(r.audit.state)).sort((a, b) => b.given - a.given || b.orderNumber - a.orderNumber);
  const { page, limit } = pageOf(q);
  return { rows: await withFindings(rows.slice((page - 1) * limit, page * limit)), total: rows.length, page, limit, given: money(rows.reduce((s, r) => s + r.given, 0)) };
};

/** One order: every charge with its payments, and every change */
const orderToCheck = async (code) => {
  const typed = words(String(code ?? ''));
  const order = await Order.findOne(/^\d+$/.test(typed) ? { orderNumber: Number(typed) } : { orderCode: typed || '-' }).select(ORDER).lean();
  if (!order) throw refuse(404, `Order ${typed || '(empty)'} is not in Tovus`);
  const { orderNumber } = order;
  const detail = await OrderDetail.findOne({ orderNumber }).select('installments payments chargeLog salePrice').lean();
  const installments = detail?.installments || [];
  const [reviews, old] = await Promise.all([reviewsOf({ orderNumber }), oldRemarks({ number: { $in: installments.map((i) => i.voucherCode) } })]);
  const charges = installments.map((i) => {
    const item = chargeItem(order, i);
    return {
      ...item, narration: i.narration || '', paid: money((i.paid || 0) + (i.surchargePaid || 0)),
      left: money(i.amount - (i.discount || 0) - (i.paid || 0) + (i.surcharge || 0) - (i.surchargeDiscount || 0) - (i.surchargePaid || 0)),
      payments: (detail.payments || []).filter((p) => p.voucherCode === i.voucherCode).map((p) => ({ instrument: p.instrument, amount: p.amount, paidOn: p.paidOn })),
      audit: stateOf(item, reviews.get(item.key), old.get(i.voucherCode), lastChangeOf(detail.chargeLog, i.voucherCode))
    };
  });
  const made = changesOfOrder(order, detail?.chargeLog).reverse().map((c) => ({ ...c, by: undefined, audit: stateOf(c, reviews.get(c.key)) }));
  await withFindings([...charges, ...made]);
  const { editLog, ...facts } = order;
  return { order: { ...facts, salePrice: money(detail?.salePrice) }, charges, changes: made };
};

/** Everything Audit decided in Tovus */
const decisions = async (q) => {
  const and = [{}];
  if (['cleared', 'not_cleared'].includes(q.state)) and.push({ state: q.state });
  words(q.search).split(' ').filter(Boolean).forEach((w) => {
    const match = { $regex: escapeRegex(w), $options: 'i' };
    and.push({ $or: [{ orderCode: w }, { voucherCode: w }, { customerName: match }, { byName: match }, { remark: match }] });
  });
  if (q.finding === 'open' || q.finding === 'overdue') {
    const open = await Finding.find({ ...OPEN_FINDING, 'society.orderNumber': { $exists: true }, ...(q.finding === 'overdue' ? { targetResolutionDate: { $lt: todayInPakistan() } } : {}) }).distinct('_id');
    and.push({ state: 'not_cleared', finding: { $in: open } });
  }
  const { page, limit } = pageOf(q);
  const [rows, total] = await Promise.all([Review.find({ $and: and }).sort({ at: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(), Review.countDocuments({ $and: and })]);
  return { rows: (await withFindings(rows, (r) => r)).map(({ by, log, __v, ...r }) => r), total, page, limit };
};

const summary = async () => {
  const mine = { ...OPEN_FINDING, 'society.orderNumber': { $exists: true } };
  const [cleared, notCleared, findings, overdue] = await Promise.all([
    Review.countDocuments({ state: 'cleared' }), Review.countDocuments({ state: 'not_cleared' }),
    Finding.countDocuments(mine), Finding.countDocuments({ ...mine, targetResolutionDate: { $lt: todayInPakistan() } })
  ]);
  return { on: paymentsInTovus(), cleared, notCleared, findings, overdue, today: isoDay(todayInPakistan()) };
};

// ─── Decide ───

const sameId = (a, b) => Boolean(a) && String(a) === String(b);

const tell = async (finding, item, user) => {
  if (!finding.assignedTo) return;
  try {
    await require('../services/realtimeNotificationService').createAndEmitNotification({
      recipientIds: [finding.assignedTo], title: `Audit finding ${finding.findingNumber}`,
      message: `Order ${item.orderCode}${item.voucherCode ? `, voucher ${item.voucherCode}` : ''}: ${finding.evidence}`.slice(0, 500), type: 'warning', category: 'other',
      priority: ['high', 'critical'].includes(finding.severity) ? 'high' : 'medium', actionUrl: `/taj-residencia/society-management/ops/sales-ops?order=${item.orderNumber}`,
      createdBy: user._id, metadata: { module: 'audit', entityId: finding._id, entityType: 'AuditFinding' }
    });
  } catch (err) {
    console.error('Society audit notification failed:', err.message);
  }
};

const readFinding = async (body) => {
  if (!SEVERITIES.includes(body?.severity)) throw refuse(400, 'Choose how serious it is');
  const person = isId(body.assignedTo) ? await User.findOne({ _id: body.assignedTo, isActive: true }).select('_id').lean() : null;
  if (!person) throw refuse(400, 'Choose who has to correct it');
  const day = readDay(body.dueDate, 'day to correct it by');
  if (day < todayInPakistan()) throw refuse(400, 'The day to correct it by has passed already');
  return { severity: body.severity, assignedTo: person._id, targetResolutionDate: day };
};

/** The finding of an item that is not cleared: a new one, or the open one with the new remark */
const report = async (item, body, remark, current, user) => {
  const values = { ...await readFinding(body), assignedBy: user._id, assignedAt: new Date(), evidence: remark };
  const open = current?.finding ? await Finding.findOne({ _id: current.finding, ...OPEN_FINDING }) : null;
  if (open) return { finding: open.set({ ...values, updatedBy: user._id }), isNew: false };
  const finding = new Finding({
    ...values, title: `Order ${item.orderCode}${item.voucherCode ? `, voucher ${item.voucherCode}` : ''}: ${item.title}`.slice(0, 200),
    description: `${item.kind === 'charge' ? 'Charge' : 'Change'} on Taj Residencia sales order ${item.orderCode} (${item.customerName || 'no name'}): ${item.title}`,
    category: 'financial', impact: values.severity, process: 'Society Management', criteria: 'Charges of a sales order, and changes to them, are correct, approved and supported by documents',
    society: { orderNumber: item.orderNumber, orderCode: item.orderCode, voucherCode: item.voucherCode, key: item.key }, createdBy: user._id
  });
  return { finding, isNew: true };
};

const saveFinding = async (finding) => {
  for (let tries = 0; ; tries += 1) {
    try {
      return await finding.save();
    } catch (err) {
      // Two findings were made at the same moment: take the next number
      if (err.code !== 11000 || !finding.isNew || tries >= 5) throw err;
      finding.findingNumber = undefined;
    }
  }
};

const review = async (body, user) => {
  if (!['cleared', 'not_cleared'].includes(body?.state)) throw refuse(400, 'Choose whether it is cleared');
  const cleared = body.state === 'cleared';
  const remark = longText(body.remark);
  if (!cleared && remark.length < 3) throw refuse(400, 'Write what is wrong');
  const { item, touched } = await findItem(body.key);
  const current = await Review.findOne({ key: item.key }).lean();
  if (body.rev !== undefined && (body.rev || 0) !== (current?.rev || 0)) throw refuse(409, 'Somebody else has just checked this. Load it again.');
  // Order Master keeps only the name of who changed something
  if (cleared && touched.some((c) => (c.by ? sameId(c.by, user._id) : c.byName === nameOf(user)) && !(current?.state === 'cleared' && current.at >= c.at))) {
    throw refuse(403, 'You made or changed this yourself: another auditor has to clear it');
  }
  const reported = cleared ? null : await report(item, body, remark, current, user);
  if (reported?.isNew) await saveFinding(reported.finding);

  const now = new Date();
  const set = {
    kind: item.kind, orderNumber: item.orderNumber, orderCode: item.orderCode, customerName: item.customerName || '', voucherCode: item.voucherCode, title: item.title.slice(0, 1000),
    ...(item.figures ? { figures: item.figures } : {}), state: body.state, remark, finding: reported ? reported.finding._id : current?.finding || null, by: user._id, byName: nameOf(user), at: now
  };
  const entry = { at: now, by: user._id, byName: nameOf(user), state: body.state, remark };
  let saved;
  try {
    saved = current
      ? await Review.findOneAndUpdate({ _id: current._id, rev: current.rev }, { $set: set, $inc: { rev: 1 }, $push: { log: entry } }, { new: true }).lean()
      : (await Review.create({ key: item.key, ...set, log: [entry], rev: 1 })).toObject();
  } catch (err) {
    if (err.code !== 11000) { if (reported?.isNew) await Finding.deleteOne({ _id: reported.finding._id }); throw err; }
  }
  if (!saved) {
    if (reported?.isNew) await Finding.deleteOne({ _id: reported.finding._id });
    throw refuse(409, 'Somebody else has just checked this. Load it again.');
  }
  if (reported) {
    if (!reported.isNew) await reported.finding.save();
    await tell(reported.finding, item, user);
  } else if (current?.finding) {
    await Finding.updateOne({ _id: current.finding, ...OPEN_FINDING }, {
      $set: { status: 'closed', actualResolutionDate: now, reviewedBy: user._id, reviewedAt: now, reviewComments: remark || 'Cleared in Society Audit', updatedBy: user._id }
    });
  }
  return { key: saved.key, state: saved.state, finding: reported ? reported.finding.findingNumber : null };
};

/** Clear several at once; those that cannot be cleared are told */
const clearMany = async (body, user) => {
  const keys = [...new Set(Array.isArray(body?.keys) ? body.keys.map(String) : [])];
  if (!keys.length) throw refuse(400, 'Tick what to clear');
  if (keys.length > MAX_AT_ONCE) throw refuse(400, `Clear up to ${MAX_AT_ONCE} at once`);
  const failed = [];
  for (const key of keys) {
    try {
      // One by one: each is checked on its own
      // eslint-disable-next-line no-await-in-loop
      await review({ key, state: 'cleared', remark: body.remark }, user);
    } catch (err) {
      if (!err.statusCode) throw err;
      failed.push({ key, why: err.message });
    }
  }
  return { cleared: keys.length - failed.length, failed };
};

module.exports = { changes, waivers, orderToCheck, decisions, summary, review, clearMany, SEVERITIES };

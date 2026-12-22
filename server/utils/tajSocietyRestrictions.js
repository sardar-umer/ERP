/** Plot restrictions: the order becomes NOT TRANSFERABLE or UNDER RESTRICTION until the restriction is lifted; then it gets its old status back. */
const Restriction = require('../models/tajResidencia/TajSocietyRestriction');
const Order = require('../models/tajResidencia/TajSocietyOrder');
const change = require('./tajSocietyChange');
const nextNumbers = require('./tajSocietyNumbers');
const { withFile, readFile } = require('./tajSocietyApprovals');
const { paymentsInTovus } = require('./tajSocietyMaster');
const { todayInPakistan } = require('./tajSocietyOrderDetail');
const { refuseBusy } = require('./tajSocietyBusy');
const { takeOver, rowsOf, timeOf, dayOf, textOf } = require('./tajSocietyTakeOver');
const { refuse, words, isoDay, line, escapeRegex, mustBeOn, readDay, readReason, pageOf } = require('./tajSocietyCommon');

const STATUSES = { 18: 'NOT TRANSFERABLE', 19: 'UNDER RESTRICTION' };
const NAMES = Object.values(STATUSES);
const AUTHORITIES = ['NAB', 'Court', 'Other'];
// Closed, or a request is running that has the order's status
const NOT_NOW = [
  'Merged', 'CANCELLED', 'Cancel/Refund', 'Buyback completed', 'TRANSFER PENDING', 'Buyback Inprogress', 'Cancellation Inprogress', 'Merger In Progress', 'Upgrade Inprogress', 'Downgrade Inprogress'
];

const prepare = () => takeOver('restrictions', {
  table: 'TBL_CRM_PlotRestriction', Model: Restriction,
  make: async () => (await rowsOf('TBL_CRM_PlotRestriction')).map((r) => ({
    filter: { tajId: r.ID },
    set: {
      orderNumber: Number(r.OrderCode), status: STATUSES[r.StatusID], previousStatus: r.PreviousStatusID === 1 ? 'POSTED' : STATUSES[r.PreviousStatusID] || '', date: dayOf(r.DateOfRestriction),
      reason: textOf(r.ReasonOfRestriction), authority: textOf(r.IssuingAuthority), isActive: r.IsActive === true, liftedOn: dayOf(r.DateOfRemoval), liftReason: textOf(r.RemovalReason), createdAt: timeOf(r.CreatedDate)
    }
  }))
});

const list = async (q) => {
  await prepare();
  const { page, limit } = pageOf(q);
  const and = [{ isActive: q.state !== 'lifted' }];
  const search = words(q.search);
  if (search) {
    const match = { $regex: escapeRegex(search), $options: 'i' };
    const orders = await Order.find({ $or: [{ orderCode: search }, { customerName: match }, { plotNumber: match }] }).select('orderNumber').limit(2000).lean();
    and.push({ $or: [{ orderNumber: { $in: orders.map((o) => o.orderNumber) } }, { reason: match }, { authority: match }] });
  }
  const filter = { $and: and };
  const [rows, total] = await Promise.all([Restriction.find(filter).sort({ date: -1, tajId: -1 }).skip((page - 1) * limit).limit(limit).lean(), Restriction.countDocuments(filter)]);
  const orders = new Map((await Order.find({ orderNumber: { $in: rows.map((r) => r.orderNumber) } })
    .select('orderNumber orderCode status customerName customerCode cnic block plotSize plotNumber').lean()).map((o) => [o.orderNumber, o]));
  return { on: paymentsInTovus(), authorities: AUTHORITIES, statuses: NAMES, today: isoDay(todayInPakistan()), rows: rows.map((r) => ({ ...r, order: orders.get(r.orderNumber) || null })), total, page, limit };
};

/** The order takes the status, if it still has the one we expect */
const setOrder = async (orderNumber, status, note, user, allowed) => {
  const saved = await change(Order, { orderNumber }, (order) => {
    if (order.status === status) return null;
    if (!allowed(order.status)) throw refuse(409, `Order ${order.orderCode} is now "${order.status || 'without status'}"`);
    return { status, ownerLog: [...(order.ownerLog || []), line(user, note)] };
  });
  if (!saved) throw refuse(404, 'This sales order is not in Tovus');
};

const add = async (body, upload, user) => {
  mustBeOn('Plot restrictions are');
  await prepare();
  const orderNumber = Number(body?.orderNumber) || 0;
  const order = await Order.findOne({ orderNumber, removedFromTajAt: null }).lean();
  if (!order) throw refuse(404, 'This sales order is not in Tovus');
  if (!NAMES.includes(body.status)) throw refuse(400, 'Choose what the order becomes');
  if (!AUTHORITIES.includes(body.authority)) throw refuse(400, 'Choose who issued the restriction');
  const date = readDay(body.date, 'date of the restriction');
  if (date > todayInPakistan()) throw refuse(400, 'The date cannot be in the future');
  const reason = readReason(body.reason);
  if (NOT_NOW.includes(order.status)) throw refuse(409, `Order ${order.orderCode} is "${order.status}": finish or withdraw that first`);
  await refuseBusy(orderNumber);
  const other = await Restriction.exists({ orderNumber, isActive: true });
  if (other) throw refuse(409, `Order ${order.orderCode} is already restricted. Lift that restriction first.`);
  const [tajId] = await nextNumbers('restriction', {
    highest: async () => (await Restriction.findOne().sort({ tajId: -1 }).select('tajId').lean())?.tajId, taken: (n) => Restriction.exists({ tajId: { $in: n } })
  });
  return withFile(upload, user, async (file) => {
    const made = await Restriction.create({
      tajId, orderNumber, status: body.status, previousStatus: order.status, date, reason, authority: body.authority, ...(file.id ? { file } : {}), rev: 1, log: [line(user, `Restricted. The order was "${order.status}"`)]
    }).catch((err) => { throw err.code === 11000 ? refuse(409, `Order ${order.orderCode} was just restricted by somebody else`) : err; });
    try {
      await setOrder(orderNumber, body.status, `${body.status} (${body.authority}): ${reason}`, user, (now) => now === order.status);
    } catch (err) {
      await Restriction.deleteOne({ _id: made._id });
      throw err;
    }
    return { tajId };
  });
};

const lift = async (tajId, body, user) => {
  mustBeOn('Plot restrictions are');
  await prepare();
  const reason = readReason(body?.reason);
  const r = await Restriction.findOne({ tajId: Number(tajId) || 0 }).lean();
  if (!r) throw refuse(404, 'This restriction does not exist');
  if (!r.isActive) throw refuse(409, 'This restriction was already lifted');
  const liftedOn = readDay(body.date, 'date');
  if (liftedOn < r.date || liftedOn > todayInPakistan()) throw refuse(400, 'The date must be between the date of the restriction and today');
  // A restriction put on a restricted order, or one without a status before: POSTED, as in the Taj ERP
  const back = !r.previousStatus || NAMES.includes(r.previousStatus) ? 'POSTED' : r.previousStatus;
  // The order first: if this is cut off, lifting again finishes it
  await setOrder(r.orderNumber, back, `Restriction lifted: ${reason}`, user, (now) => NAMES.includes(now));
  await change(Restriction, { _id: r._id }, (now) => (now.isActive ? { isActive: false, liftedOn, liftReason: reason, log: [...(now.log || []), line(user, `Lifted. The order is "${back}" again`)] } : null));
  return { tajId: r.tajId, status: back };
};
const fileOf = async (tajId) => {
  const r = await Restriction.findOne({ tajId: Number(tajId) || 0 }).select('file').lean();
  if (!r?.file?.id) throw refuse(404, 'This restriction has no file in Tovus');
  return readFile(String(r.file.id));
};

module.exports = { list, add, lift, fileOf, prepare, NAMES };

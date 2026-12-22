/**
 * Order Master: changes to a sales order itself (OrderEditController and SalesOrderController of the Taj ERP), and giving
 * a plot to an order. The Taj ERP changed anything at any time; here nothing is changed while a transfer, buyback,
 * cancellation, merger or restriction runs, every change needs a reason, and the old value stays on record.
 */
const Order = require('../models/tajResidencia/TajSocietyOrder');
const OrderDetail = require('../models/tajResidencia/TajSocietyOrderDetail');
const Customer = require('../models/tajResidencia/TajSocietyCustomer');
const Plot = require('../models/tajResidencia/TajSocietyPlot');
const Plan = require('../models/tajResidencia/TajSocietyPaymentPlan');
const Request = require('../models/tajResidencia/TajSocietyOrderRequest');
const Restriction = require('../models/tajResidencia/TajSocietyRestriction');
const History = require('../models/tajResidencia/TajSocietyHistory');
const change = require('./tajSocietyChange');
const bookings = require('./tajSocietyBookings');
const forms = require('./tajSocietyForms');
const restrictions = require('./tajSocietyRestrictions');
const inventory = require('./tajSocietyInventory');
const { prepare: prepareInventory } = require('./tajSocietyInventoryEdit');
const { agents } = require('./tajSocietyAgents');
const { list: listPlans } = require('./tajSocietyPaymentPlans');
const { busyWith } = require('./tajSocietyBusy');
const { forgetDues } = require('./tajSocietyDues');
const { paymentsInTovus } = require('./tajSocietyMaster');
const { todayInPakistan } = require('./tajSocietyOrderDetail');
const { refuse, money, rs, words, longText, isoDay, line, mustBeOn, readDay, readNumber, readReason, changesOf } = require('./tajSocietyCommon');

const CLOSED = ['Merged', 'CANCELLED', 'Cancel/Refund', 'Buyback completed'];
const RUNNING = ['TRANSFER PENDING', 'Buyback Inprogress', 'Cancellation Inprogress', 'Merger In Progress', 'Upgrade Inprogress', 'Downgrade Inprogress'];
// The others are given by a transfer, buyback, cancellation, merger or restriction
const CHOICES = ['Pending', 'POSTED', 'RE-INSTATE', 'TRANSFERED', 'DORMANT'];
const REINSTATE_ONLY = ['CANCELLED', 'Cancel/Refund'];

const findOrder = async (v) => {
  const order = await Order.findOne({ orderNumber: Number(v) || 0 }).lean();
  if (!order) throw refuse(404, 'This sales order is not in Tovus');
  return order;
};
const restrictionOf = (orderNumber) => Restriction.findOne({ orderNumber, isActive: true }).lean();

/** The statuses staff may choose for this order now, or why there are none */
const statusChoices = async (order, busy) => {
  if (busy) return { choices: [], why: busy };
  await restrictions.prepare();
  if (await restrictionOf(order.orderNumber)) return { choices: [], why: 'The plot is restricted. Lift the restriction on the Plot Restriction page' };
  if (['Merged', 'Buyback completed'].includes(order.status)) return { choices: [], why: `The order is "${order.status}": its money has gone elsewhere` };
  if (REINSTATE_ONLY.includes(order.status)) {
    const done = await Request.findOne({ orderNumber: order.orderNumber, kind: 'cancellation', state: 'completed' }).select('_id').lean();
    return done ? { choices: [], why: 'The cancellation was completed in Tovus' } : { choices: ['RE-INSTATE'], why: '' };
  }
  return { choices: CHOICES.filter((s) => s !== order.status), why: '' };
};
const refuseClosed = (order) => { if (CLOSED.includes(order.status)) throw refuse(409, `Order ${order.orderCode} is "${order.status}": it can no longer be changed`); };

const priceOf = (rows) => money(rows.filter((r) => bookings.PRICE_TYPES.includes(r.type)).reduce((s, r) => s + (r.amount || 0), 0));

const setup = async (orderNumber) => {
  if (!paymentsInTovus()) return { on: false };
  const order = await findOrder(orderNumber);
  const [detail, people, plans, busy, tajLog] = await Promise.all([
    OrderDetail.findOne({ orderNumber: order.orderNumber }).lean(), agents(), listPlans(), busyWith(order.orderNumber),
    History.find({ kind: 'order_change', orders: order.orderCode }).sort({ date: -1 }).limit(50).select('-_id date text type recordedBy').lean()
  ]);
  const own = (list) => (list || []).map((l) => ({ at: l.at, byName: l.byName, note: l.note, reason: l.reason || '' }));
  return {
    on: true, busy, isClosed: CLOSED.includes(order.status), isHidden: Boolean(order.hiddenAt), status: await statusChoices(order, busy), today: isoDay(todayInPakistan()),
    agents: people.map(({ id, name }) => ({ id, name })), agentId: detail?.tajAgentId ?? null,
    plans: plans.filter((p) => p.isActive && (!order.block || p.catalogue === order.block)).map((p) => ({ code: p.code, name: bookings.planName(p), years: p.years, installments: p.installments, advancePercent: p.advancePercent })),
    price: {
      listPrice: money(detail?.listPrice), categoryCharges: money(detail?.categoryCharges), discount: money(detail?.discount), salePrice: money(detail?.salePrice),
      installments: priceOf(detail?.installments || []), categoryPercent: bookings.percentOf(detail?.plotCategory)
    },
    log: [...own(order.editLog), ...own(order.ownerLog), ...tajLog.map((l) => ({ at: l.date, byName: l.recordedBy || 'Taj ERP', note: l.text || l.type, reason: '' }))].sort((a, b) => new Date(b.at) - new Date(a.at))
  };
};

/** Change the order, with the reason on record. work(order) → { note, ...fields } */
const editOrder = async (orderNumber, user, reason, work, { closedToo = false, busyToo = false } = {}) => {
  mustBeOn('Sales orders are');
  const { orderNumber: number } = await findOrder(orderNumber);
  const busy = busyToo ? '' : await busyWith(number);
  if (busy) throw refuse(409, `${busy}. Finish or withdraw it first.`);
  const saved = await change(Order, { orderNumber: number }, async (order) => {
    if (!closedToo) refuseClosed(order);
    const { note, ...set } = await work(order);
    return { ...set, editLog: [...(order.editLog || []), { ...line(user, note), reason }] };
  });
  inventory.forget();
  forgetDues();
  return { orderNumber: number, status: saved.status };
};

// ─── Sales information, customer, price, plan ───

const LABELS = { formNumber: 'Form number', referenceNumber: 'Note number', agentName: 'Agent', referralEmployeeCode: 'Referral employee', comments: 'Comments' };
const editInfo = async (orderNumber, body, user) => {
  mustBeOn('Sales orders are');
  const order = await findOrder(orderNumber);
  const detail = await OrderDetail.findOne({ orderNumber: order.orderNumber }).lean();
  if (!detail) throw refuse(409, 'The details of this order are not in Tovus');
  const agent = body?.agentId ? (await agents()).find((a) => a.id === Number(body.agentId)) || (Number(body.agentId) === detail.tajAgentId ? { id: detail.tajAgentId, name: order.agentName, shortName: detail.agentShortName } : undefined) : null;
  if (agent === undefined) throw refuse(400, 'Choose the agent from the list');
  const before = { formNumber: detail.formNumber, referenceNumber: detail.referenceNumber, agentName: order.agentName, referralEmployeeCode: detail.referralEmployeeCode, comments: detail.comments || order.comments };
  const values = {
    formNumber: words(body?.formNumber, 50), referenceNumber: words(body?.referenceNumber, 50), referralEmployeeCode: words(body?.referralEmployeeCode, 50), comments: longText(body?.comments),
    // An old agent that is no longer on the list stays when nobody else is chosen
    agentName: agent ? agent.name : detail.tajAgentId === null && body?.agentId === null && before.agentName ? before.agentName : ''
  };
  const newNumbers = values.formNumber !== before.formNumber || values.referenceNumber !== before.referenceNumber;
  if (newNumbers) {
    await bookings.refuseUsedNumbers({ formNumber: values.formNumber !== before.formNumber ? values.formNumber : '', referenceNumber: values.referenceNumber !== before.referenceNumber ? values.referenceNumber : '' }, order.orderNumber);
    await forms.checkForOrder(values, order.orderNumber);
  }
  const note = changesOf(LABELS, before, values);
  if (!note) throw refuse(400, 'Nothing was changed');
  const { agentName, ...onDetail } = values;
  await editOrder(order.orderNumber, user, words(body?.reason, 500), async (now) => {
    await change(OrderDetail, { orderNumber: now.orderNumber }, () => ({ ...onDetail, tajAgentId: agent?.id ?? null, agentShortName: agent?.shortName || '' }));
    return { agentName, comments: values.comments, note };
  }, { closedToo: true, busyToo: true });
  if (newNumbers) await forms.useForOrder(values.formNumber, order, user);
  return { orderNumber: order.orderNumber };
};

const editCustomer = async (orderNumber, body, user) => {
  const reason = readReason(body?.reason);
  const c = await Customer.findOne({ tajId: Number(body.customerTajId) || 0, removedFromTajAt: null }).lean();
  if (!c) throw refuse(400, 'Choose the customer');
  if (!c.code || !c.cnicDigits) throw refuse(409, 'This customer has no code or CNIC. Correct the customer first.');
  if (/^\s*suspense\b/i.test(c.name)) throw refuse(409, 'An order cannot belong to a Suspense customer');
  return editOrder(orderNumber, user, reason, async (order) => {
    if (order.customerCode === c.code && order.cnicDigits === c.cnicDigits) throw refuse(400, `The order already belongs to ${c.name}`);
    await restrictions.prepare();
    if (await restrictionOf(order.orderNumber)) throw refuse(409, 'The plot is restricted: its owner cannot be changed');
    await change(OrderDetail, { orderNumber: order.orderNumber }, () => ({ mobile: c.mobile }));
    return {
      customerName: c.name, customerCode: c.code, cnic: c.cnic, cnicDigits: c.cnicDigits, note: `Customer: ${order.customerName || 'none'} (code ${order.customerCode || '—'}) → ${c.name} (code ${c.code})`
    };
  });
};

const PRICES = { listPrice: 'List price', categoryCharges: 'Category charges', discount: 'Discount', salePrice: 'Sale price' };
/** Only the price: what the customer pays and when are the installments, changed in the Finance tab */
const editPrice = async (orderNumber, body, user) => {
  const reason = readReason(body?.reason);
  const listPrice = readNumber(body.listPrice, 'list price', { min: 1 });
  const categoryCharges = readNumber(body.categoryCharges, 'category charges');
  const discount = readNumber(body.discount, 'discount');
  const salePrice = money(listPrice + categoryCharges - discount);
  if (salePrice <= 0) throw refuse(400, 'The discount is more than the price');
  let installments = 0;
  const saved = await editOrder(orderNumber, user, reason, async (order) => {
    let note = '';
    const detail = await change(OrderDetail, { orderNumber: order.orderNumber }, (d) => {
      note = changesOf(PRICES, { listPrice: money(d.listPrice), categoryCharges: money(d.categoryCharges), discount: money(d.discount), salePrice: money(d.salePrice) }, { listPrice, categoryCharges, discount, salePrice }, rs);
      return note ? { listPrice, categoryCharges, discount, discountValue: discount, discountPercent: 0, salePrice, hasDetails: true } : null;
    });
    if (!detail) throw refuse(409, 'The details of this order are not in Tovus');
    if (!note) throw refuse(400, 'Nothing was changed');
    installments = priceOf(detail.installments || []);
    return { note };
  });
  return { ...saved, salePrice, installments };
};

const editPlan = async (orderNumber, body, user) => {
  const reason = readReason(body?.reason);
  await listPlans();
  const plan = await Plan.findOne({ code: Number(body.planCode) || 0, removedAt: null, isActive: true }).lean();
  if (!plan) throw refuse(400, 'Choose the payment plan');
  return editOrder(orderNumber, user, reason, (order) => {
    if (plan.catalogue !== order.block) throw refuse(400, `Choose a payment plan of ${order.block}`);
    if (order.planCode === plan.code) throw refuse(400, 'The order already has this plan');
    return { planCode: plan.code, paymentPlan: bookings.planName(plan), note: `Payment plan: ${order.paymentPlan || 'none'} (plan ${order.planCode ?? '—'}) → ${bookings.planName(plan)} (plan ${plan.code})` };
  });
};

const editStatus = async (orderNumber, body, user) => {
  const reason = readReason(body?.reason);
  return editOrder(orderNumber, user, reason, async (order) => {
    const { choices, why } = await statusChoices(order, '');
    if (!choices.includes(body.status)) throw refuse(409, why || 'Choose one of the statuses offered');
    return { status: body.status, note: `Status: ${order.status || 'none'} → ${body.status}` };
  }, { closedToo: true });
};

/** Hidden orders are left out of every list and report, as orders switched off in the Taj ERP are */
const setHidden = async (orderNumber, body, user) => {
  const reason = readReason(body?.reason);
  const hide = body.hidden === true;
  return editOrder(orderNumber, user, reason, (order) => {
    if (hide === Boolean(order.hiddenAt)) throw refuse(409, hide ? 'This order is already hidden' : 'This order is not hidden');
    if (hide && order.removedFromTajAt) throw refuse(409, 'This order is no longer in the Taj ERP and is not on any list');
    const at = hide ? new Date() : null;
    return { hiddenAt: at, removedFromTajAt: at, note: hide ? 'Hidden' : 'Shown again' };
  }, { closedToo: true });
};
const hiddenOrders = async () => (paymentsInTovus() ? Order.find({ hiddenAt: { $ne: null } }).select('-_id orderNumber orderCode customerName status block plotNumber hiddenAt').sort({ hiddenAt: -1 }).limit(200).lean() : []);

/** "Restricted till" of the Taj ERP's order page: no transfer, buyback or merger before that day */
const restrictTill = async (orderNumber, body, user) => {
  const reason = readReason(body?.reason);
  const date = words(body.date) ? readDay(body.date, 'date') : null;
  if (date && date <= todayInPakistan()) throw refuse(400, 'Choose a day after today, or leave it empty to end the restriction');
  return editOrder(orderNumber, user, reason, async (order) => {
    const detail = await OrderDetail.findOne({ orderNumber: order.orderNumber }).select('restrictedTill').lean();
    if (!detail) throw refuse(409, 'The details of this order are not in Tovus');
    if (isoDay(detail.restrictedTill) === isoDay(date)) throw refuse(400, 'Nothing was changed');
    await change(OrderDetail, { orderNumber: order.orderNumber }, () => ({ restrictedTill: date }));
    return { note: `Restricted till: ${isoDay(detail.restrictedTill) || 'none'} → ${isoDay(date) || 'none'}` };
  });
};

// ─── The plot of an order ───

const sortPlots = (a, b) => a.plotNumber.localeCompare(b.plotNumber, 'en', { numeric: true });

/** Free plots of the order's size and type; sector = another sector than the order's */
const freePlots = async (orderNumber, sectorName) => {
  const order = await findOrder(orderNumber);
  await prepareInventory();
  await bookings.freeCutOff();
  const free = { status: 'Active', isActive: true, bookingOrder: null, size: order.plotSize, type: order.orderType };
  const sectors = (await Plot.distinct('sector', free)).filter(Boolean).sort();
  const sector = words(sectorName) || order.block;
  const found = await Plot.find({ ...free, sector }).select('-_id tajId plotNumber street category map').lean();
  const seen = await bookings.takenIn(sector);
  const rows = found.filter((p) => { const key = bookings.numberKey(p.plotNumber); return key && !seen.has(key) && seen.add(key); });
  return { sector, sectors, size: order.plotSize, type: order.orderType, plots: rows.map((p) => ({ ...p, percent: bookings.percentOf(p.category) })).sort(sortPlots) };
};

/** The plot record of an order. Codes repeat in the Taj ERP: the number has to be the same too */
const plotOf = (order) => (order.itemCode && order.plotNumber ? Plot.findOne({ itemCode: order.itemCode, plotNumber: order.plotNumber }).sort({ isActive: -1 }).lean() : null);
const giveBack = async (order, user) => {
  const plot = await plotOf(order);
  if (!plot || plot.status !== 'Sold') return;
  // Two orders on one plot happen in the Taj ERP's data: it stays sold for the other one
  const other = await Order.exists({ itemCode: order.itemCode, plotNumber: order.plotNumber, orderNumber: { $ne: order.orderNumber }, status: { $nin: CLOSED }, removedFromTajAt: null });
  if (other) return;
  await change(Plot, { _id: plot._id }, (p) => (p.status === 'Sold' ? { status: 'Active', log: [...(p.log || []), line(user, `Taken off order ${order.orderNumber}: free`)] } : null));
};

const allot = async (orderNumber, body, user, may) => {
  mustBeOn('Plots are');
  const order = await findOrder(orderNumber);
  if (order.plotNumber && !may.change) throw refuse(403, 'Your role needs the "approve" right on Society Management to change the plot of an order');
  const reason = order.plotNumber ? readReason(body?.reason) : words(body?.reason, 500);
  const plot = await Plot.findOne({ tajId: Number(body?.plotId) || 0 }).lean();
  if (!plot) throw refuse(400, 'Choose the plot');
  if (plot.size !== order.plotSize || plot.type !== order.orderType) throw refuse(409, `Plot ${plot.plotNumber} is ${plot.size} ${plot.type}, the order is for ${order.plotSize} ${order.orderType}. Use UP/Downgrade for another size.`);
  if (RUNNING.includes(order.status)) throw refuse(409, `Order ${order.orderCode} is "${order.status}": it cannot be given a plot`);
  if ((await bookings.takenIn(plot.sector)).has(bookings.numberKey(plot.plotNumber))) throw refuse(409, `Plot ${plot.plotNumber} of ${plot.sector} is not free: another order has it`);
  const claimed = await Plot.updateOne(
    { _id: plot._id, status: 'Active', isActive: true, bookingOrder: null }, { $set: { status: 'Sold', bookingOrder: order.orderNumber, bookingAt: new Date() }, $inc: { rev: 1 } }
  );
  if (!claimed.modifiedCount) throw refuse(409, `Plot ${plot.plotNumber} is not free any more`);
  const mine = { _id: plot._id, bookingOrder: order.orderNumber };
  let before;
  try {
    await editOrder(order.orderNumber, user, reason, (now) => {
      if (now.itemCode !== order.itemCode || now.plotNumber !== order.plotNumber) throw refuse(409, 'Somebody else has just changed the plot of this order');
      before = now;
      return {
        itemCode: plot.itemCode, plotNumber: plot.plotNumber, block: plot.sector, blockCode: plot.sectorCode || now.blockCode,
        note: `Plot: ${now.plotNumber ? `${now.plotNumber}, ${now.block}` : 'none'} → ${plot.plotNumber}, ${plot.sector}`
      };
    });
  } catch (err) {
    if (!before || !await Order.exists({ orderNumber: order.orderNumber, itemCode: plot.itemCode, plotNumber: plot.plotNumber })) {
      await Plot.updateOne(mine, { $set: { status: 'Active', bookingOrder: null, bookingAt: null } });
    }
    throw err;
  }
  await change(OrderDetail, { orderNumber: order.orderNumber }, () => ({ plotStreet: plot.street, plotCategory: plot.category, tajPlotId: plot.tajId, itemCode: plot.itemCode }));
  await giveBack(before, user);
  await Plot.updateOne(mine, { $set: { bookingOrder: null, bookingAt: null }, $push: { log: line(user, `Given to order ${order.orderNumber}`) } });
  inventory.forget();
  return { orderNumber: order.orderNumber, plotNumber: plot.plotNumber, percent: bookings.percentOf(plot.category), category: plot.category };
};

const takeOff = async (orderNumber, body, user) => {
  const reason = readReason(body?.reason);
  let before;
  const saved = await editOrder(orderNumber, user, reason, (order) => {
    if (!order.plotNumber) throw refuse(409, 'This order has no plot');
    if (RUNNING.includes(order.status)) throw refuse(409, `Order ${order.orderCode} is "${order.status}": its plot stays until that is finished`);
    before = order;
    return { itemCode: '', plotNumber: '', note: `Plot ${order.plotNumber}, ${order.block} taken off` };
  });
  await change(OrderDetail, { orderNumber: before.orderNumber }, () => ({ plotStreet: '', plotCategory: '', tajPlotId: null, itemCode: '' }));
  await giveBack(before, user);
  inventory.forget();
  return saved;
};

module.exports = { setup, editInfo, editCustomer, editPrice, editPlan, editStatus, setHidden, hiddenOrders, restrictTill, freePlots, allot, takeOff };

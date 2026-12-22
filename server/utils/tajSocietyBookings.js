/**
 * New bookings (sales orders), as SalesOrderController.CreateSalesOrder and SP_CRM_AddNewOrder of the Taj ERP:
 * price from the price list + what the plot's category adds - discount; the plot becomes "Sold", the order "Pending"
 * until its down payment is applied. The Taj ERP let staff type the installments one by one afterwards, so some orders
 * there do not add up to their sale price. Here the schedule is made from the plan, can be changed, and must add up.
 */
const Order = require('../models/tajResidencia/TajSocietyOrder');
const OrderDetail = require('../models/tajResidencia/TajSocietyOrderDetail');
const Customer = require('../models/tajResidencia/TajSocietyCustomer');
const Plot = require('../models/tajResidencia/TajSocietyPlot');
const Price = require('../models/tajResidencia/TajSocietyPlotPrice');
const Plan = require('../models/tajResidencia/TajSocietyPaymentPlan');
const History = require('../models/tajResidencia/TajSocietyHistory');
const change = require('./tajSocietyChange');
const nextNumbers = require('./tajSocietyNumbers');
const { preparePlots } = require('./tajSocietyPlots');
const { list: listPlans } = require('./tajSocietyPaymentPlans');
const { peopleOf } = require('./tajSocietyCustomers');
const { nextVoucherCodes } = require('./tajSocietyCharges');
const { withFigures, nameOf } = require('./tajSocietyReceipts');
const { todayInPakistan } = require('./tajSocietyOrderDetail');
const { forgetDues } = require('./tajSocietyDues');
const { paymentsInTovus } = require('./tajSocietyMaster');
const { CHARGE_TYPES, CLOSED } = require('./tajSocietyChargeTypes');
const PRICE_ROWS = require('./tajSocietyPlotPriceData');

// What a plot's category adds to its price (%), as in the Taj ERP. A plot can have several: "Corner, Park Face"
const CATEGORY_PERCENT = { corner: 10, boulevard: 10, 'park face': 10, 'golf view': 10, 'boulevard >100feet': 15 };
// Together these are the sale price; every other type (processing fee, possession charges, tax) comes on top of it
const PRICE_TYPES = ['Principal', 'Down Payment', 'Lumsum', 'On Posession', '6 Months After Possession', '3 Months After Posession', 'Feature Price',
  'Annual Balloon Payment', 'Yearly Payment', 'Confirmation'];
const DAY = 24 * 60 * 60 * 1000;
const STALE_MS = 2 * 60 * 1000;
const MAX_AMOUNT = 9999999999;
const MAX_ROWS = 400;
const NO_CASE = { locale: 'en', strength: 2 };

const refuse = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const money = (v) => Math.round((Number(v) || 0) * 100) / 100;
const rs = (v) => `Rs ${money(v).toLocaleString('en-PK')}`;
const words = (v, max = 100) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const isoDay = (d) => d.toISOString().slice(0, 10);

const mustBeOn = () => {
  if (!paymentsInTovus()) throw refuse(409, 'Bookings are still made in the Taj ERP. Making them in Tovus starts on the day of the switch-over.');
};
const readDay = (v, label) => {
  const d = new Date(`${words(v)}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(words(v)) || Number.isNaN(d.getTime()) || isoDay(d) !== words(v)) throw refuse(400, `Enter a correct ${label}`);
  return d;
};
const readMoney = (v, label, min = 0) => {
  const n = v === '' || v === null || v === undefined ? 0 : Number(v);
  if (!Number.isFinite(n) || n < min || n > MAX_AMOUNT || money(n) !== n) throw refuse(400, `Enter a correct ${label}`);
  return n;
};
/** The same day some months later; 31 Jan + 1 month = 28 Feb */
const addMonths = (day, months) => {
  const d = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + months, 1));
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day.getUTCDate(), last));
  return d;
};
const addDays = (day, days) => new Date(day.getTime() + days * DAY);

// ─── Price list and plots ───

let ready = null;
const prepare = () => {
  ready = ready || (async () => {
    await Price.init();
    // Only what is not here yet: a price changed in Tovus stays
    await Price.bulkWrite(PRICE_ROWS.map(([code, sector, sectorCode, type, size, price, processingFee, isActive]) => ({
      updateOne: { filter: { code }, update: { $setOnInsert: { sector, sectorCode, type, size, price, processingFee, isActive } }, upsert: true }
    })), { ordered: false });
    await preparePlots();
  })().catch((err) => { ready = null; throw err; });
  return ready;
};

/** A booking that was cut off half way (e.g. by a restart) gives its plot back */
const freeCutOff = async () => {
  const held = await Plot.find({ bookingOrder: { $ne: null }, bookingAt: { $lt: new Date(Date.now() - STALE_MS) } }).select('bookingOrder').lean();
  for (const p of held) {
    const booked = await Order.exists({ orderNumber: p.bookingOrder });
    if (!booked) await OrderDetail.deleteOne({ orderNumber: p.bookingOrder });
    await Plot.updateOne({ _id: p._id, bookingOrder: p.bookingOrder }, { $set: { bookingOrder: null, bookingAt: null, ...(booked ? {} : { status: 'Active' }) } });
  }
};

const agents = async () => {
  const rows = await History.find({ kind: 'agent', status: 'Active', deletedInTaj: { $ne: true } }).select('tajId people more').lean();
  const seen = new Set();
  // Written on orders as in the Taj ERP: "Kashif Khan - Counter Sales"
  return rows.map((r) => ({ id: r.tajId, name: [r.people[0]?.name, r.more?.Under].filter(Boolean).join(' - '), shortName: r.people[0]?.name || '' }))
    .filter((a) => a.name && !seen.has(a.name) && seen.add(a.name)).sort((a, b) => a.name.localeCompare(b.name));
};

const setup = async () => {
  if (!paymentsInTovus()) return { on: false };
  await prepare();
  const [prices, plans, people] = await Promise.all([
    Price.find({ isActive: true, price: { $gt: 0 } }).select('-_id code sector type size price processingFee').sort({ sector: 1, type: 1, size: 1 }).lean(), listPlans(), agents()
  ]);
  return {
    on: true, sizes: prices, agents: people, today: isoDay(todayInPakistan()),
    plans: plans.filter((p) => p.isActive).map(({ code, catalogue, years, advancePercent, installments, gapMonths, downPaymentSplit, daysToStart }) => ({
      code, catalogue, years, advancePercent, installments, gapMonths, downPaymentSplit, daysToStart
    })),
    types: CHARGE_TYPES.map((t) => t.name).sort((a, b) => PRICE_TYPES.includes(b) - PRICE_TYPES.includes(a)), priceTypes: PRICE_TYPES
  };
};

/**
 * Plot numbers of a sector that an order still has. The Taj ERP has plots marked free that are on a posted order, and
 * some plots twice under the same number: neither may be sold (again).
 */
const numberKey = (v) => String(v || '').toLowerCase().replace(/\s/g, '');
const takenIn = async (sector) => new Set((await Order.find({
  block: sector, plotNumber: { $ne: '' }, status: { $nin: CLOSED.filter((s) => s !== 'Cancellation Inprogress') }, removedFromTajAt: null
}).select('plotNumber').lean()).map((o) => numberKey(o.plotNumber)));

/** Free plots of one size */
const plots = async (sizeCode) => {
  await prepare();
  await freeCutOff();
  const found = await Plot.find({ sizeCode: words(sizeCode) || '-', status: 'Active', isActive: true, bookingOrder: null }).select('-_id tajId sector plotNumber street category').lean();
  const seen = found.length ? await takenIn(found[0].sector) : null;
  const rows = found.filter((p) => !seen.has(numberKey(p.plotNumber)) && seen.add(numberKey(p.plotNumber)));
  return rows.map((p) => ({ ...p, percent: percentOf(p.category) })).sort((a, b) => a.plotNumber.localeCompare(b.plotNumber, 'en', { numeric: true }));
};

const percentOf = (category) => String(category || '').split(',').reduce((s, c) => s + (CATEGORY_PERCENT[c.trim().toLowerCase()] || 0), 0);

const prices = async () => {
  await prepare();
  const [list, free] = await Promise.all([
    Price.find().select('-_id -__v').sort({ sector: 1, type: 1, size: 1 }).lean(),
    Plot.aggregate([{ $match: { status: 'Active', isActive: true } }, { $group: { _id: '$sizeCode', n: { $sum: 1 } } }])
  ]);
  const counts = new Map(free.map((f) => [f._id, f.n]));
  return list.map((p) => ({ ...p, rev: p.rev ?? 0, freePlots: counts.get(p.code) || 0 }));
};

const editPrice = async (code, body, user) => {
  mustBeOn();
  await prepare();
  const price = readMoney(body?.price, 'price', 1);
  const processingFee = readMoney(body?.processingFee, 'processing fee');
  const isActive = body?.isActive !== false;
  const saved = await change(Price, { code: words(code) || '-' }, (old) => {
    if (body.rev !== (old.rev ?? 0)) throw refuse(409, 'Somebody else has just changed this price. Open the list again.');
    const notes = [
      old.price !== price && `Price ${rs(old.price)} → ${rs(price)}`,
      old.processingFee !== processingFee && `Processing fee ${rs(old.processingFee)} → ${rs(processingFee)}`,
      old.isActive !== isActive && (isActive ? 'Offered again' : 'No longer offered')
    ].filter(Boolean);
    if (!notes.length) throw refuse(400, 'Nothing was changed');
    return { price, processingFee, isActive, log: [...(old.log || []), { at: new Date(), byName: nameOf(user), note: notes.join('; ') }] };
  });
  if (!saved) throw refuse(404, 'This size is not on the price list');
};

// ─── Price and schedule of one booking ───

/** What was chosen, checked, with its price */
const readChoice = async (body) => {
  await prepare();
  const size = await Price.findOne({ code: words(body?.sizeCode) || '-' }).lean();
  if (!size?.isActive || !(size.price > 0)) throw refuse(400, 'Choose a plot size that is on the price list');
  let plot = null;
  if (body.plotId) {
    plot = await Plot.findOne({ tajId: Number(body.plotId) || 0, sizeCode: size.code }).lean();
    if (!plot) throw refuse(404, 'This plot was not found');
    if (plot.status !== 'Active' || !plot.isActive || plot.bookingOrder) throw refuse(409, `Plot ${plot.plotNumber} is not free any more`);
    if ((await takenIn(plot.sector)).has(numberKey(plot.plotNumber))) throw refuse(409, `Plot ${plot.plotNumber} of ${plot.sector} is not free: another order has it`);
  }
  await listPlans(); // the Taj ERP's plans are here
  const plan = await Plan.findOne({ code: Number(body.planCode) || 0, removedAt: null, isActive: true, catalogue: size.sector }).lean();
  if (!plan) throw refuse(400, `Choose a payment plan of ${size.sector}`);
  const orderDate = readDay(body.orderDate, 'booking date');
  if (orderDate > todayInPakistan()) throw refuse(400, 'The booking date cannot be in the future');
  if (orderDate < new Date('2000-01-01')) throw refuse(400, 'Enter a correct booking date');
  const startDate = readDay(body.startDate, 'installment start date');
  if (startDate < orderDate) throw refuse(400, 'The installments cannot start before the booking date');
  const discount = readMoney(body.discount, 'discount');
  const categoryCharges = Math.round((size.price * percentOf(plot?.category)) / 100);
  const salePrice = money(size.price + categoryCharges - discount);
  if (salePrice <= 0) throw refuse(400, 'The discount is more than the price');
  return { size, plot, plan, orderDate, startDate, discount, categoryCharges, salePrice };
};

const planName = (plan) => (plan.years ? `${plan.years}-Year` : 'Lump Sum-Year'); // as on the Taj ERP's orders

/** The installments the plan gives. Rounded to whole rupees; the last installment takes what is left over */
const makeSchedule = ({ size, plan, orderDate, startDate, categoryCharges, salePrice }, body) => {
  const rows = [];
  const put = (type, dueDate, amount) => { if (amount > 0) rows.push({ type, dueDate: isoDay(dueDate), amount: money(amount) }); };
  const fee = body.processingFee === undefined || body.processingFee === null || body.processingFee === '' ? size.processingFee : readMoney(body.processingFee, 'processing fee');
  const given = body.downPayment === undefined || body.downPayment === null || body.downPayment === '' ? null : readMoney(body.downPayment, 'down payment');
  const lumpSum = !plan.years || !plan.installments;
  const downPayment = lumpSum ? salePrice : given ?? Math.round((salePrice * plan.advancePercent) / 100);
  const possession = lumpSum ? 0 : readMoney(body.possession, 'amount on possession');
  const feature = lumpSum || body.categoryAtEnd !== true ? 0 : Math.min(categoryCharges, salePrice);
  const left = money(salePrice - downPayment - possession - feature);
  if (left < 0) throw refuse(400, 'The down payment and the amounts at the end are more than the sale price');

  if (plan.downPaymentSplit > 0 && !lumpSum && downPayment > 1) {
    // Two halves, as in the Taj ERP; it leaves the second date to the staff, here it starts one month later
    const half = Math.round(downPayment / 2);
    put('Down Payment', orderDate, half);
    put('Down Payment', addMonths(orderDate, 1), downPayment - half);
  } else {
    put(lumpSum ? 'Lumsum' : 'Down Payment', orderDate, downPayment);
  }
  put('Processing Fee', addDays(orderDate, 1), fee);
  const gap = plan.gapMonths || 3; // some of the Taj ERP's plans have no gap; those orders are paid every 3 months
  const each = Math.floor(left / (plan.installments || 1));
  const count = lumpSum || !left ? 0 : plan.installments;
  for (let k = 0; k < count; k += 1) put('Principal', addMonths(startDate, k * gap), k === count - 1 ? left - each * (count - 1) : each);
  let end = count ? (count - 1) * gap : -gap;
  if (feature) put('Feature Price', addMonths(startDate, end += gap), feature);
  if (possession) put('On Posession', addMonths(startDate, end += gap), possession);
  return rows;
};

const preview = async (body) => {
  mustBeOn();
  const c = await readChoice(body);
  return {
    listPrice: c.size.price, categoryPercent: percentOf(c.plot?.category), categoryCharges: c.categoryCharges, discount: c.discount, salePrice: c.salePrice,
    processingFee: c.size.processingFee, rows: makeSchedule(c, body)
  };
};

/** The schedule to save: whatever the staff made of it, but the sale price has to come out */
const readRows = (list, { salePrice, orderDate }) => {
  if (!Array.isArray(list) || !list.length || list.length > MAX_ROWS) throw refuse(400, 'The installments are missing');
  const types = CHARGE_TYPES.map((t) => t.name);
  const rows = list.map((r, k) => {
    if (!types.includes(r?.type)) throw refuse(400, `Row ${k + 1}: choose what the payment is for`);
    const amount = readMoney(r.amount, `amount in row ${k + 1}`, 1);
    const dueDate = readDay(r.dueDate, `due date in row ${k + 1}`);
    if (dueDate < orderDate) throw refuse(400, `Row ${k + 1}: the due date is before the booking date`);
    return { type: r.type, amount, dueDate };
  });
  const total = money(rows.filter((r) => PRICE_TYPES.includes(r.type)).reduce((s, r) => s + r.amount, 0));
  if (total !== salePrice) {
    throw refuse(400, `The installments add up to ${rs(total)} but the sale price is ${rs(salePrice)}: ${rs(Math.abs(money(salePrice - total)))} ${total < salePrice ? 'is missing' : 'is too much'}`);
  }
  return rows.sort((a, b) => a.dueDate - b.dueDate);
};

/** Form and note numbers are used once. notOrder = the booking just being saved */
const refuseUsedNumbers = async ({ formNumber, referenceNumber }, notOrder = 0) => {
  const usedOn = (field, value) => (value
    ? OrderDetail.findOne({ [field]: value, orderNumber: { $ne: notOrder } }).collation(NO_CASE).select('orderNumber').lean() : null);
  const [form, note] = await Promise.all([usedOn('formNumber', formNumber), usedOn('referenceNumber', referenceNumber)]);
  if (form) throw refuse(409, `Form number ${formNumber} is already used on order ${form.orderNumber}`);
  if (note) throw refuse(409, `Note number ${referenceNumber} is already used on order ${note.orderNumber}`);
};

const create = async (body, user) => {
  mustBeOn();
  const c = await readChoice(body);
  if (body.salePrice !== c.salePrice) throw refuse(409, `The price has changed meanwhile: the sale price is now ${rs(c.salePrice)}. Make the installments again.`);
  const customer = await Customer.findOne({ tajId: Number(body.customerTajId) || 0, removedFromTajAt: null }).lean();
  if (!customer) throw refuse(400, 'Choose the customer');
  if (!customer.code || !customer.cnicDigits) throw refuse(409, 'This customer has no code or CNIC. Correct the customer first.');
  if (/^\s*suspense\b/i.test(customer.name)) throw refuse(409, 'A plot cannot be booked for a Suspense customer');
  const formNumber = words(body.formNumber, 50);
  const referenceNumber = words(body.referenceNumber, 50);
  const comments = words(body.comments, 1000);
  if (!formNumber) throw refuse(400, 'Write the form number');
  if (comments.length < 3) throw refuse(400, 'Write the comments');
  const agent = body.agentId === null || body.agentId === undefined || body.agentId === '' ? null : (await agents()).find((a) => a.id === Number(body.agentId));
  if (agent === undefined) throw refuse(400, 'Choose the agent from the list');
  const kin = body.nextOfKinId ? (await peopleOf(customer)).contacts.find((k) => k.id === body.nextOfKinId) : null;
  if (kin === undefined) throw refuse(400, 'Choose the next of kin from the customer\'s list');
  const rows = readRows(body.rows, c);
  await refuseUsedNumbers({ formNumber, referenceNumber });

  const [orderNumber] = await nextNumbers('order', {
    highest: async () => (await Order.findOne().sort({ orderNumber: -1 }).select('orderNumber').lean())?.orderNumber,
    taken: async (n) => Boolean(await Order.exists({ orderNumber: { $in: n } }) || await OrderDetail.exists({ orderNumber: { $in: n } }))
  });
  const codes = await nextVoucherCodes(rows.length);
  const { size, plot, plan } = c;
  if (plot) {
    const claimed = await Plot.updateOne(
      { tajId: plot.tajId, status: 'Active', isActive: true, bookingOrder: null }, { $set: { status: 'Sold', bookingOrder: orderNumber, bookingAt: new Date() } }
    );
    if (!claimed.modifiedCount) throw refuse(409, `Plot ${plot.plotNumber} was just booked by somebody else`);
  }
  const now = new Date();
  const total = (type) => money(rows.filter((r) => type.includes(r.type)).reduce((s, r) => s + r.amount, 0));
  const principal = rows.filter((r) => r.type === 'Principal');
  const installments = rows.map((r, k) => ({
    voucherCode: codes[k], type: r.type, dueDate: r.dueDate, amount: r.amount, paid: 0, balance: r.amount, surcharge: 0, surchargeDiscount: 0, surchargePaid: 0, discount: 0, narration: ''
  }));
  try {
    await OrderDetail.create({
      orderNumber, hasDetails: true, listPrice: size.price, categoryCharges: c.categoryCharges, discount: c.discount, discountValue: c.discount, salePrice: c.salePrice,
      downPayment: total(['Down Payment', 'Lumsum']), processingFee: total(['Processing Fee']), numberOfInstallments: principal.length, installmentAmount: principal[0]?.amount || 0,
      installmentStartDate: c.startDate, mobile: customer.mobile, plotStreet: plot?.street || '', plotCategory: plot?.category || '', formNumber, referenceNumber,
      agentShortName: agent?.shortName || '', tajAgentId: agent?.id ?? null, referralEmployeeCode: words(body.employeeCode, 50), tajPlotId: plot?.tajId ?? null, itemCode: plot?.itemCode || '',
      enteredBy: nameOf(user), comments, ...(kin ? { nextOfKin: { relation: kin.relation, name: kin.name, cnic: kin.cnic, mobile: kin.mobile } } : {}),
      ...withFigures(installments, []), installmentsAt: now, fetchedAt: now
    });
    await refuseUsedNumbers({ formNumber, referenceNumber }, orderNumber); // somebody saved the same number at the same moment
    const twin = plot && ((await takenIn(plot.sector)).has(numberKey(plot.plotNumber))
      || await Plot.exists({ sector: plot.sector, plotNumber: plot.plotNumber, tajId: { $ne: plot.tajId }, bookingOrder: { $ne: null } }));
    if (twin) throw refuse(409, `Plot ${plot.plotNumber} was just booked by somebody else`);
    await Order.create({
      orderNumber, orderCode: String(orderNumber), status: 'Pending', orderDate: c.orderDate, createdDate: now, customerName: customer.name, customerCode: customer.code,
      cnic: customer.cnic, cnicDigits: customer.cnicDigits, block: size.sector, blockCode: size.sectorCode, itemCode: plot?.itemCode || '', orderType: size.type, plotSize: size.size,
      plotNumber: plot?.plotNumber || '', paymentPlan: planName(plan), planCode: plan.code, installmentCount: rows.length, agentName: agent?.name || '', comments,
      checkedAt: now, detailAt: now, installmentsAt: now, plotAt: now
    });
  } catch (err) {
    // Nothing of it stays; if this is cut off too, freeCutOff does it later
    if (!await Order.exists({ orderNumber })) {
      await OrderDetail.deleteOne({ orderNumber });
      if (plot) await Plot.updateOne({ tajId: plot.tajId, bookingOrder: orderNumber }, { $set: { status: 'Active', bookingOrder: null, bookingAt: null } });
    }
    throw err;
  }
  if (plot) await Plot.updateOne({ tajId: plot.tajId, bookingOrder: orderNumber }, { $set: { bookingOrder: null, bookingAt: null } });
  forgetDues();
  return { orderNumber };
};

// ─── Joint owners ───

const findOrder = async (v) => {
  const order = await Order.findOne({ orderNumber: Number(v) || 0 }).lean();
  if (!order) throw refuse(404, 'Sales order not found');
  return order;
};

/** As saved in Tovus, or else the Taj ERP's */
const jointOwnersOf = async (order) => {
  if (order.jointOwners) return order.jointOwners;
  const rows = await History.find({ kind: 'order_owner', type: 'Joint owner', orders: order.orderCode, deletedInTaj: { $ne: true } }).sort({ tajId: 1 }).lean();
  const people = rows.map((r) => r.people.find((p) => p.role === 'Owner') || r.people[0]).filter(Boolean);
  const known = people.length ? await Customer.find({ code: { $in: people.map((p) => p.code) } }).select('tajId code cnicDigits').lean() : [];
  return people.map((p) => {
    const cnicDigits = String(p.cnic || '').replace(/\D/g, '');
    return { tajId: known.find((k) => k.code === p.code && k.cnicDigits === cnicDigits)?.tajId ?? null, code: p.code || '', name: p.name || '', cnic: p.cnic || '', mobile: p.mobile || '' };
  });
};
const owners = async (orderNumber) => {
  const order = await findOrder(orderNumber);
  return { owners: await jointOwnersOf(order), log: order.ownerLog || [], isOpen: !CLOSED.includes(order.status) };
};

const changeOwners = async (orderNumber, user, work) => {
  mustBeOn();
  const { _id } = await findOrder(orderNumber);
  const saved = await change(Order, { _id }, async (order) => {
    if (CLOSED.includes(order.status)) throw refuse(409, `Order ${order.orderNumber} is "${order.status}": its owners can no longer be changed`);
    const { list, note } = work(order, await jointOwnersOf(order));
    return { jointOwners: list, ownerLog: [...(order.ownerLog || []), { at: new Date(), byName: nameOf(user), note }] };
  });
  return { owners: saved.jointOwners, log: saved.ownerLog, isOpen: true };
};

const addOwner = async (orderNumber, body, user) => {
  const c = await Customer.findOne({ tajId: Number(body?.customerTajId) || 0, removedFromTajAt: null }).select('tajId code name cnic cnicDigits mobile').lean();
  if (!c) throw refuse(400, 'Choose the customer');
  return changeOwners(orderNumber, user, (order, now) => {
    if (order.customerCode === c.code && order.cnicDigits === c.cnicDigits) throw refuse(409, `${c.name} is already the owner of this order`);
    if (now.some((o) => o.code === c.code && o.cnic.replace(/\D/g, '') === c.cnicDigits)) throw refuse(409, `${c.name} is already a joint owner of this order`);
    return { list: [...now, { tajId: c.tajId, code: c.code, name: c.name, cnic: c.cnic, mobile: c.mobile }], note: `Joint owner added: ${c.name}, code ${c.code}` };
  });
};

const removeOwner = async (orderNumber, body, user) => {
  const reason = words(body?.reason, 500);
  if (reason.length < 3) throw refuse(400, 'Write the reason');
  return changeOwners(orderNumber, user, (order, now) => {
    const k = now.findIndex((o) => o.code === words(body.code) && o.cnic === body.cnic);
    if (k < 0) throw refuse(404, 'This joint owner is not on the order any more');
    return { list: now.filter((_, i) => i !== k), note: `Joint owner taken off: ${now[k].name}, code ${now[k].code}. ${reason}` };
  });
};

module.exports = { setup, plots, prices, editPrice, preview, create, owners, addOwner, removeOwner, makeSchedule, percentOf, PRICE_TYPES };

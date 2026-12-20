/** Statement of Dues & Taxes Payable – Plot Transfer: what the sheet starts with, and its tax and DC rates. */
const TajSocietyOrder = require('../models/tajResidencia/TajSocietyOrder');
const TajSocietyOrderDetail = require('../models/tajResidencia/TajSocietyOrderDetail');
const TajSocietyTransfer = require('../models/tajResidencia/TajSocietyTransfer');
const TajSocietyDuesSettings = require('../models/tajResidencia/TajSocietyDuesSettings');
const { getOrderDetail } = require('./tajSocietyOrderDetail');
const { fetchMissingOrders } = require('./tajSocietyOrderSync');
const { feesForOrder } = require('./tajSocietyTransferFees');

const refuse = (statusCode, message) => Object.assign(new Error(message), { statusCode });

/**
 * Used until Finance saves its own. Non-filer rates and the DC rate are those on the Taj ERP's sheet (Dec 2026);
 * the filer rates and the higher non-filer steps are the published ones for 2026-27 and still to be confirmed.
 */
const DEFAULTS = {
  rates: {
    seller: { filer: [2.75, 2.75, 2.75], nonFiler: [11.5, 11.5, 11.5] },
    purchaser: { filer: [1.25, 1.25, 1.25], nonFiler: [10.5, 14.5, 18.5] }
  },
  defaultDcRate: 406.59,
  dcRates: [],
  validDays: 15
};

const getSettings = async () => {
  const saved = await TajSocietyDuesSettings.findOne({ key: 'main' }).select('-_id -__v -key -updatedBy').lean();
  return saved ? { ...saved, isSaved: true } : { ...DEFAULTS, isSaved: false };
};

const numberIn = (v, label, max) => {
  const n = typeof v === 'string' && !v.trim() ? NaN : Number(v);
  if (!Number.isFinite(n) || n < 0 || n > max) throw refuse(400, `${label} must be a number from 0 to ${max.toLocaleString('en-PK')}`);
  return n;
};

const saveSettings = async (body, user) => {
  const percents = (party, status) => {
    const list = body?.rates?.[party]?.[status];
    if (!Array.isArray(list) || list.length !== 3) throw refuse(400, 'Enter all tax rates');
    return list.map((v) => numberIn(v, 'A tax rate', 100));
  };
  const rows = Array.isArray(body?.dcRates) ? body.dcRates : [];
  if (rows.length > 200) throw refuse(400, 'Up to 200 DC rates can be saved');
  const dcRates = rows.map((r) => {
    const name = typeof r?.name === 'string' ? r.name.trim().slice(0, 100) : '';
    if (!name) throw refuse(400, 'Every DC rate needs a name');
    return { name, rate: numberIn(r.rate, `The DC rate of ${name}`, 10000000) };
  });
  if (new Set(dcRates.map((r) => r.name.toLowerCase())).size !== dcRates.length) throw refuse(400, 'Two DC rates have the same name');
  const validDays = numberIn(body?.validDays, 'The days until expiry', 365);
  if (!Number.isInteger(validDays)) throw refuse(400, 'The days until expiry must be a whole number');
  await TajSocietyDuesSettings.updateOne({ key: 'main' }, {
    $set: {
      rates: {
        seller: { filer: percents('seller', 'filer'), nonFiler: percents('seller', 'nonFiler') },
        purchaser: { filer: percents('purchaser', 'filer'), nonFiler: percents('purchaser', 'nonFiler') }
      },
      defaultDcRate: numberIn(body?.defaultDcRate, 'The default DC rate', 10000000),
      dcRates,
      validDays,
      updatedBy: user._id,
      updatedByName: [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email || ''
    }
  }, { upsert: true });
  return getSettings();
};

/** Plot area in sq ft from the Taj ERP's size text ("25x50", "2500.19 Sq.Yds", "935.39 Sft"); 0 = not clear */
const areaOf = (size) => {
  const s = String(size || '').replace(/(\d),(?=\d{3})/g, '$1');
  const feet = /([\d.]+)\s*(?:sq\.?\s*ft|sft)/i.exec(s);
  if (feet) return Number(feet[1]) || 0;
  const sides = /(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)/i.exec(s);
  if (sides) return Number(sides[1]) * Number(sides[2]);
  const yards = /([\d.]+)\s*sq\.?\s*yd/i.exec(s);
  return yards ? Math.round(Number(yards[1]) * 9 * 100) / 100 || 0 : 0;
};

const ORDER_FIELDS = 'orderNumber orderCode status customerName customerCode cnic block orderType plotSize plotNumber paymentPlan orderDate removedFromTajAt';

/** The orders an order, form or transfer number can mean. `order` skips the other two. */
const findOrders = async ({ search, order }) => {
  const typed = order || search;
  const isNumber = /^\d{1,9}$/.test(typed);
  const found = new Map();
  const add = async (orderNumber, foundBy) => {
    if (!orderNumber || found.has(orderNumber)) return;
    let o = await TajSocietyOrder.findOne({ orderNumber }).select(ORDER_FIELDS).lean();
    if (!o && /^\d{4,9}$/.test(String(orderNumber)) && await fetchMissingOrders({ order: String(orderNumber) })) {
      o = await TajSocietyOrder.findOne({ orderNumber }).select(ORDER_FIELDS).lean();
    }
    if (o) found.set(orderNumber, { ...o, foundBy });
  };
  let transfer = null;
  if (!order) {
    if (isNumber) transfer = await TajSocietyTransfer.findOne({ tajId: Number(typed) }).select('orderNumber').lean();
    const forms = await TajSocietyOrderDetail.find({ formNumber: typed }).select('orderNumber').limit(20).lean();
    for (const f of forms) await add(f.orderNumber, 'Form number');
    if (transfer) await add(transfer.orderNumber, 'Transfer number');
  }
  if (isNumber) {
    // Already found another way: the Taj ERP being away must not hide that
    try { await add(Number(typed), 'Order number'); } catch (err) { if (!found.size) throw err; }
  }
  return [...found.values()];
};

async function loadSheet({ search = '', order = '' }) {
  const orders = await findOrders({ search, order });
  if (!orders.length) throw refuse(404, `No order, form or transfer has the number ${order || search}`);
  if (orders.length > 1) {
    return { choices: orders.map(({ orderNumber, orderCode, customerName, foundBy }) => ({ orderNumber, orderCode, customerName, foundBy })) };
  }
  const { _id, foundBy, ...found } = orders[0];
  let detail = null;
  let stale = false;
  let detailError = null;
  try {
    ({ detail, stale } = await getOrderDetail(found.orderNumber));
  } catch (err) {
    detailError = err.message;
  }
  let fees = [];
  let feesError = null;
  try {
    const list = await feesForOrder({ size: found.plotSize, orderType: found.orderType });
    // The Taj ERP has some types twice with different fees: the amount tells them apart
    fees = list.map(({ typeName, fee }) => ({
      typeName: list.filter((f) => f.typeName === typeName).length > 1 ? `${typeName} (Rs ${fee.toLocaleString('en-PK')})` : typeName, fee
    }));
  } catch (err) {
    feesError = err.message;
  }
  const transfer = await TajSocietyTransfer.findOne({ orderNumber: found.orderNumber, removedFromTajAt: null }).sort({ tajId: -1 })
    .select('-_id tajId typeName seller purchaser fee feeDiscount feePaid taxNote').lean();
  return { order: found, detail, stale, detailError, transfer, fees, feesError, area: areaOf(found.plotSize) };
}

module.exports = { loadSheet, getSettings, saveSettings, areaOf, DEFAULTS };

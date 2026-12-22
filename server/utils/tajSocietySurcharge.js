/**
 * Surcharge on overdue installments, calculated from the Tovus copy (the Taj ERP has no API for it, nor for saving one).
 * The Taj ERP's own rule, checked in Dec 2026 against over 1,000 of its surcharges:
 *   full installment amount x days from the due date to the end date x daily rate, on any installment not fully paid.
 * An installment settled by a discount is paid: the copied balance still has the discount in it, so it is taken off here.
 * It charges the full amount also when part of it is paid; basis 'balance' charges the unpaid part only.
 */
const TajSocietyOrder = require('../models/tajResidencia/TajSocietyOrder');
const TajSocietyOrderDetail = require('../models/tajResidencia/TajSocietyOrderDetail');
const { copyInstallments } = require('./tajSocietyOrderDetail');
const { fetchMissingOrders } = require('./tajSocietyOrderSync');

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_CODES = 1000;
const MAX_LIVE_ORDERS = 50; // orders asked by number are read from the Taj ERP first, up to this many
const MIN_BALANCE = 1; // one rupee left is rounding, not a debt
const PAGE_SIZES = [25, 50, 100, 200];
const SORTS = {
  order: 'orderNumber', dueDate: 'dueDate', days: 'days', amount: 'amount', balance: 'balance', current: 'surcharge', new: 'newSurcharge', difference: 'difference'
};

const badRequest = (message) => Object.assign(new Error(message), { statusCode: 400 });
const word = (v) => (typeof v === 'string' ? v.trim().slice(0, 120) : '');

const codesOf = (v, label) => {
  const codes = [...new Set(String(v ?? '').split(/[\s,;]+/).filter(Boolean))];
  if (codes.length > MAX_CODES) throw badRequest(`Enter at most ${MAX_CODES} ${label} codes`);
  const wrong = codes.filter((c) => !/^\d{1,9}$/.test(c));
  if (wrong.length) throw badRequest(`These ${label} codes are not numbers: ${wrong.slice(0, 5).join(', ')}`);
  return codes;
};

/** Checks what the page sent */
const parseQuery = (body = {}) => {
  const orderCodes = codesOf(body.orderCodes, 'order');
  const voucherCodes = codesOf(body.voucherCodes, 'voucher');
  const type = word(body.type);
  if (!type && !orderCodes.length && !voucherCodes.length) throw badRequest('Select a type, or enter order or voucher codes');
  const endDate = new Date(`${word(body.endDate)}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(word(body.endDate)) || Number.isNaN(endDate.getTime())
    || endDate.toISOString().slice(0, 10) !== word(body.endDate)) throw badRequest('Enter a valid end date');
  const rate = Number(body.rate);
  if (body.rate === '' || !(rate > 0 && rate <= 10)) throw badRequest('Enter a surcharge rate above 0, up to 10 (% per day)');
  return {
    sectors: (Array.isArray(body.sectors) ? body.sectors : []).map(word).filter(Boolean).slice(0, 100),
    type,
    size: word(body.size),
    installmentType: word(body.installmentType),
    endDate,
    rate,
    basis: body.basis === 'balance' ? 'balance' : 'amount',
    orderCodes,
    voucherCodes,
    page: Math.max(1, Math.floor(Number(body.page)) || 1),
    limit: PAGE_SIZES.includes(Number(body.limit)) ? Number(body.limit) : 50,
    sortBy: Object.hasOwn(SORTS, body.sortBy) ? body.sortBy : 'order',
    sortDir: body.sortDir === 'asc' ? 'asc' : 'desc'
  };
};

/** Orders asked for by number (or by voucher): read their installments now, so the balances are today's */
const readNow = async (q) => {
  const byVoucher = q.voucherCodes.length
    ? await TajSocietyOrderDetail.distinct('orderNumber', { 'installments.voucherCode': { $in: q.voucherCodes } })
    : [];
  const numbers = [...new Set([...q.orderCodes.map(Number), ...byVoucher])];
  const queue = numbers.slice(0, MAX_LIVE_ORDERS);
  const failed = [];
  await Promise.all([0, 1].map(async () => {
    while (queue.length) {
      const n = queue.shift();
      try {
        if (!await TajSocietyOrder.exists({ orderNumber: n }) && !await fetchMissingOrders({ order: String(n) })) continue;
        await copyInstallments(n);
      } catch {
        failed.push(n);
      }
    }
  }));
  return { failed, notRefreshed: Math.max(0, numbers.length - MAX_LIVE_ORDERS) };
};

const rowsPipeline = async (q) => {
  const filter = { removedFromTajAt: null };
  if (q.sectors.length) filter.block = { $in: q.sectors };
  if (q.type) filter.orderType = q.type;
  if (q.size) filter.plotSize = q.size;
  if (q.orderCodes.length) filter.orderNumber = { $in: q.orderCodes.map(Number) };
  const numbers = (await TajSocietyOrder.find(filter).select('orderNumber -_id').lean()).map((o) => o.orderNumber);
  const overdue = { dueDate: { $lt: q.endDate }, balance: { $gt: MIN_BALANCE } };
  if (q.installmentType) overdue.type = q.installmentType;
  if (q.voucherCodes.length) overdue.voucherCode = { $in: q.voucherCodes };
  return [
    { $match: { orderNumber: { $in: numbers }, installments: { $elemMatch: overdue } } },
    { $project: { _id: 0, orderNumber: 1, installmentsAt: { $ifNull: ['$installmentsAt', '$fetchedAt'] }, i: '$installments' } },
    { $unwind: '$i' },
    { $match: Object.fromEntries(Object.entries(overdue).map(([k, v]) => [`i.${k}`, v])) },
    {
      $project: {
        orderNumber: 1,
        installmentsAt: 1,
        voucherCode: '$i.voucherCode',
        type: '$i.type',
        dueDate: '$i.dueDate',
        amount: '$i.amount',
        paid: '$i.paid',
        balance: { $subtract: ['$i.balance', { $ifNull: ['$i.discount', 0] }] },
        surcharge: { $ifNull: ['$i.surcharge', 0] },
        surchargeDiscount: { $ifNull: ['$i.surchargeDiscount', 0] },
        days: { $round: [{ $divide: [{ $subtract: [q.endDate, '$i.dueDate'] }, DAY_MS] }, 0] }
      }
    },
    { $match: { balance: { $gt: MIN_BALANCE } } },
    { $addFields: { newSurcharge: { $round: [{ $divide: [{ $multiply: [`$${q.basis}`, '$days', q.rate] }, 100] }, 2] } } },
    { $addFields: { difference: { $round: [{ $subtract: ['$newSurcharge', '$surcharge'] }, 2] } } }
  ];
};

const withOrders = async (rows) => {
  const orders = await TajSocietyOrder.find({ orderNumber: { $in: [...new Set(rows.map((r) => r.orderNumber))] } })
    .select('orderNumber orderCode status customerName customerCode block orderType plotSize plotNumber -_id').lean();
  const byNumber = new Map(orders.map((o) => [o.orderNumber, o]));
  return rows.map((r) => ({ ...byNumber.get(r.orderNumber), ...r }));
};

const sortOf = (q) => {
  const dir = q.sortDir === 'asc' ? 1 : -1;
  const field = SORTS[q.sortBy];
  return field === 'orderNumber' ? { orderNumber: dir, dueDate: 1, voucherCode: 1 } : { [field]: dir, orderNumber: -1, dueDate: 1, voucherCode: 1 };
};

/** One page of overdue installments with the surcharge they would get, and the totals of all of them */
async function searchOverdue(body) {
  const q = parseQuery(body);
  const asked = q.orderCodes.length + q.voucherCodes.length > 0;
  // Turning pages or sorting does not read the Taj ERP again
  const live = asked && q.page === 1 && body.readNow !== false ? await readNow(q) : { failed: [], notRefreshed: 0 };
  const sum = (f) => ({ $sum: `$${f}` });
  const [result] = await TajSocietyOrderDetail.aggregate([
    ...await rowsPipeline(q),
    {
      $facet: {
        totals: [
          {
            $group: {
              _id: '$orderNumber', installments: { $sum: 1 }, amount: sum('amount'), balance: sum('balance'), surcharge: sum('surcharge'),
              newSurcharge: sum('newSurcharge'), difference: sum('difference'), readAt: { $min: '$installmentsAt' }
            }
          },
          {
            $group: {
              _id: null, orders: { $sum: 1 }, installments: sum('installments'), amount: sum('amount'), balance: sum('balance'),
              surcharge: sum('surcharge'), newSurcharge: sum('newSurcharge'), difference: sum('difference'), oldestReadAt: { $min: '$readAt' }
            }
          }
        ],
        rows: [{ $sort: sortOf(q) }, { $skip: (q.page - 1) * q.limit }, { $limit: q.limit }]
      }
    }
  ]).allowDiskUse(true);
  const { _id, ...totals } = result.totals[0] || {
    orders: 0, installments: 0, amount: 0, balance: 0, surcharge: 0, newSurcharge: 0, difference: 0, oldestReadAt: null
  };
  const [knownOrders, knownVouchers] = await Promise.all([
    q.orderCodes.length ? TajSocietyOrder.distinct('orderNumber', { orderNumber: { $in: q.orderCodes.map(Number) }, removedFromTajAt: null }) : [],
    q.voucherCodes.length ? TajSocietyOrderDetail.distinct('installments.voucherCode', { 'installments.voucherCode': { $in: q.voucherCodes } }) : []
  ]);
  return {
    rows: await withOrders(result.rows),
    totals,
    page: q.page,
    limit: q.limit,
    ordersNotFound: q.orderCodes.filter((c) => !knownOrders.includes(Number(c))),
    vouchersNotFound: q.voucherCodes.filter((c) => !knownVouchers.includes(c)),
    notReadNow: live.failed,
    notRefreshed: live.notRefreshed
  };
}

// Text that a spreadsheet would run as a formula is made plain text
const csvCell = (v) => {
  const t = v === null || v === undefined ? '' : String(v);
  const safe = typeof v === 'string' && /^[=+\-@\t\r]/.test(t) ? `'${t}` : t;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');

/** All rows of a search as CSV (same filters and order as the page) */
async function exportOverdue(body) {
  const q = parseQuery(body);
  const rows = await withOrders(await TajSocietyOrderDetail.aggregate([...await rowsPipeline(q), { $sort: sortOf(q) }]).allowDiskUse(true));
  const lines = [[
    'Order', 'Order Status', 'Customer', 'Customer Code', 'Sector', 'Type', 'Size', 'Plot Number', 'Voucher', 'Installment Type', 'Due Date',
    'End Date', 'Days Overdue', 'Amount', 'Paid', 'Balance', 'Rate % Per Day', 'Calculated On', 'Current Surcharge', 'Surcharge Discount',
    'New Surcharge', 'Difference', 'Read From Taj ERP'
  ]];
  rows.forEach((r) => lines.push([
    r.orderNumber, r.status, r.customerName, r.customerCode, r.block, r.orderType, r.plotSize, r.plotNumber, r.voucherCode, r.type, day(r.dueDate),
    day(q.endDate), r.days, r.amount, r.paid, r.balance, q.rate, q.basis === 'amount' ? 'Full amount' : 'Unpaid balance', r.surcharge,
    r.surchargeDiscount, r.newSurcharge, r.difference, day(r.installmentsAt)
  ]));
  return `\uFEFF${lines.map((l) => l.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

/** Every row of a search, for saving the surcharge, with the search as it was understood */
async function surchargeRows(body) {
  const { page, limit, sortBy, sortDir, ...search } = parseQuery(body);
  return { rows: await TajSocietyOrderDetail.aggregate(await rowsPipeline({ ...search, page, limit })).allowDiskUse(true), search };
}

/** Choices for the dropdowns */
async function surchargeOptions() {
  const here = { removedFromTajAt: null };
  const [sectors, types, sizes, installmentTypes] = await Promise.all([
    TajSocietyOrder.distinct('block', here),
    TajSocietyOrder.distinct('orderType', here),
    TajSocietyOrder.distinct('plotSize', here),
    TajSocietyOrderDetail.distinct('installments.type')
  ]);
  const tidy = (list) => list.filter(Boolean).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return { sectors: tidy(sectors), types: tidy(types), sizes: tidy(sizes), installmentTypes: tidy([...new Set([...installmentTypes, 'Principal'])]) };
}

module.exports = { csvCell, surchargeRows, searchOverdue, exportOverdue, surchargeOptions, parseQuery };

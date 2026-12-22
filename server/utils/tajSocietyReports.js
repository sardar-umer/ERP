/**
 * Reports of Society Management. Each one gives { columns, rows, totals, note }; the list, its pages and the Excel file
 * are the same for all. columns: [{ key, label, kind: 'money' | 'number' | 'date', total }]
 */
const ExcelJS = require('exceljs');
const Order = require('../models/tajResidencia/TajSocietyOrder');
const OrderDetail = require('../models/tajResidencia/TajSocietyOrderDetail');
const Plot = require('../models/tajResidencia/TajSocietyPlot');
const Bank = require('../models/tajResidencia/TajSocietyBank');
const Receipt = require('../models/tajResidencia/TajSocietyReceipt');
const Payment = require('../models/tajResidencia/TajSocietyPayment');
const Transfer = require('../models/tajResidencia/TajSocietyTransfer');
const History = require('../models/tajResidencia/TajSocietyHistory');
const OrderRequest = require('../models/tajResidencia/TajSocietyOrderRequest');
const Merger = require('../models/tajResidencia/TajSocietyMerger');
const { TajSocietyArchiveTable: Table, TajSocietyArchiveRow: Row } = require('../models/tajResidencia/TajSocietyArchive');
const { todayInPakistan } = require('./tajSocietyOrderDetail');
const { NOT_IN_DUES, CLOSED } = require('./tajSocietyChargeTypes');
const { paymentsInTovus } = require('./tajSocietyMaster');
const letters = require('./tajSocietyLetters');
const { refuse, money, words, readDay, isoDay, pageOf, escapeRegex } = require('./tajSocietyCommon');

const KEEP_MS = 2 * 60 * 1000;
const MAX_EXCEL_ROWS = 100000;
const DAY = 864e5;
// Fees and taxes are not part of what a sector has sold, as in the Taj ERP's financial summary
const NOT_SALES = [...NOT_IN_DUES, 'Sales Tax', 'Processing Fee', 'Merger Fee'];

const col = (key, label, kind, total) => ({ key, label, ...(kind ? { kind } : {}), ...(total ? { total: true } : {}) });
const cash = (key, label) => col(key, label, 'money', true);
const count = (key, label) => col(key, label, 'number', true);
const day = (key, label) => col(key, label, 'date');

/** From and to, both days included. Longest: `years` */
const period = (q, { required = true, years = 5 } = {}) => {
  if (!required && !words(q.from) && !words(q.to)) return null;
  const from = readDay(q.from, 'first day'); const to = readDay(q.to, 'last day');
  if (from > to) throw refuse(400, 'The first day is after the last day');
  if (to - from > years * 366 * DAY) throw refuse(400, `Choose at most ${years} years`);
  // `days` for calendar days (UTC midnight), `times` for moments: a day in Pakistan starts five hours before UTC
  return { days: { $gte: from, $lte: to }, times: { $gte: new Date(from - 5 * 36e5), $lt: new Date(to.getTime() + DAY - 5 * 36e5) } };
};
const ORDER_FIELDS = 'orderNumber orderCode status orderDate customerName customerCode cnic block orderType plotSize plotNumber paymentPlan agentName';
/** Orders by the usual filters */
const orderFilter = (q) => ({
  removedFromTajAt: null, ...(words(q.sector) ? { block: words(q.sector) } : {}), ...(words(q.size) ? { plotSize: words(q.size) } : {}), ...(words(q.status) ? { status: words(q.status) } : {}),
  ...(words(q.agent) ? { agentName: words(q.agent) } : {})
});
/** Merged, cancelled and bought-back orders keep their old balances: nobody owes those. Only shown when asked for */
const openOnly = (q) => (words(q.status) ? {} : { status: { $nin: CLOSED } });
const ordersOf = async (filter) => new Map((await Order.find(filter).select(`-_id ${ORDER_FIELDS}`).lean()).map((o) => [o.orderNumber, o]));

/** Every order's installments, one order after the other: together they would fill the memory */
const eachDetail = async (orders, work, more = '') => {
  const few = orders.size <= 2000 ? { orderNumber: { $in: [...orders.keys()] } } : {};
  const fields = ['type', 'dueDate', 'amount', 'paid', 'balance', 'surcharge', 'surchargeDiscount', 'surchargePaid', 'discount'].map((f) => `installments.${f}`).join(' ');
  for await (const d of OrderDetail.find(few).select(`-_id orderNumber ${fields} ${more}`).lean().cursor({ batchSize: 500 })) {
    const order = orders.get(d.orderNumber);
    if (order) work(order, d);
  }
};
const charged = (i) => (i.amount || 0) - (i.discount || 0) + (i.surcharge || 0) - (i.surchargeDiscount || 0);
const got = (i) => (i.paid || 0) + (i.surchargePaid || 0);
const owed = (i) => (i.balance || 0) - (i.discount || 0) + (i.surcharge || 0) - (i.surchargeDiscount || 0) - (i.surchargePaid || 0);

const byText = (key) => (a, b) => String(a[key]).localeCompare(String(b[key]), 'en', { numeric: true });
const group = (map, key, make) => { if (!map.has(key)) map.set(key, make()); return map.get(key); };
const monthOf = (d) => new Date(d).toISOString().slice(0, 7);
const monthName = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

// ─── Sales and plots ───

const sales = async (q) => {
  const p = period(q);
  const orders = await ordersOf({ ...orderFilter(q), orderDate: p.days });
  const rows = new Map([...orders.values()].map((o) => [o.orderNumber, { ...o, price: 0, received: 0, balance: 0 }]));
  await eachDetail(orders, (o, d) => {
    const mine = d.installments.filter((i) => !NOT_SALES.includes(i.type));
    const row = rows.get(o.orderNumber);
    row.price = d.salePrice || 0;
    row.mobile = d.mobile;
    row.received = money(mine.reduce((s, i) => s + got(i), 0));
    row.balance = money(mine.reduce((s, i) => s + owed(i), 0));
  }, 'salePrice mobile');
  return {
    columns: [
      col('orderNumber', 'Order', 'order'), day('orderDate', 'Booked on'), col('customerName', 'Customer'), col('cnic', 'CNIC'), col('mobile', 'Mobile'), col('block', 'Sector'), col('plotSize', 'Size'),
      col('plotNumber', 'Plot'), col('orderType', 'Type'), col('paymentPlan', 'Plan'), col('agentName', 'Agent'), col('status', 'Status'), cash('price', 'Sale price'), cash('received', 'Received'), cash('balance', 'Balance')
    ],
    rows: [...rows.values()].sort((a, b) => b.orderDate - a.orderDate || b.orderNumber - a.orderNumber)
  };
};

const inventoryByStatus = async (q) => {
  const STATUSES = ['Sold', 'Active', 'Hold', 'Reserve', 'Generated', 'InActive'];
  const by = { sector: 'sector', size: 'size', type: 'type' };
  const parts = q.by === 'size' ? ['sector', 'size'] : q.by === 'type' ? ['sector', 'type'] : ['sector'];
  const found = await Plot.aggregate([
    { $match: words(q.sector) ? { sector: words(q.sector) } : {} },
    { $group: { _id: { ...Object.fromEntries(parts.map((k) => [k, `$${by[k]}`])), status: '$status' }, n: { $sum: 1 } } }
  ]);
  const rows = new Map();
  found.forEach(({ _id, n }) => {
    const row = group(rows, parts.map((k) => _id[k]).join('|'), () => ({ ...Object.fromEntries(parts.map((k) => [k, _id[k] || 'Not set'])), ...Object.fromEntries(STATUSES.map((s) => [s, 0])), other: 0, all: 0 }));
    row[STATUSES.includes(_id.status) ? _id.status : 'other'] += n;
    row.all += n;
  });
  const labels = { sector: 'Sector', size: 'Size', type: 'Plot type' };
  return {
    columns: [...parts.map((k) => col(k, labels[k])), count('Sold', 'Sold'), count('Active', 'Free'), count('Hold', 'On hold'), count('Reserve', 'Reserved'), count('Generated', 'Generated'), count('InActive', 'Switched off'), count('other', 'No status'), count('all', 'All plots')],
    rows: [...rows.values()].sort((a, b) => parts.reduce((r, k) => r || byText(k)(a, b), 0))
  };
};

const builtHouses = async (q) => {
  const plots = await Plot.find({ possession: words(q.possession) || { $nin: ['', null] }, ...(words(q.sector) ? { sector: words(q.sector) } : {}) })
    .select('-_id itemCode plotNumber sector street size type possession possessionDate').lean();
  const orders = new Map();
  (await Order.find({ itemCode: { $in: plots.map((p) => p.itemCode).filter(Boolean) }, removedFromTajAt: null }).select(`-_id itemCode ${ORDER_FIELDS}`).sort({ orderNumber: 1 }).lean())
    .forEach((o) => orders.set(`${o.itemCode}|${o.plotNumber}`, o));
  return {
    columns: [
      col('sector', 'Sector'), col('street', 'Street'), col('plotNumber', 'Plot'), col('size', 'Size'), col('type', 'Type'), col('possession', 'Possession'), day('possessionDate', 'Since'),
      col('orderNumber', 'Order', 'order'), col('customerName', 'Owner'), col('cnic', 'CNIC')
    ],
    rows: plots.map(({ itemCode, ...p }) => {
      const o = orders.get(`${itemCode}|${p.plotNumber}`);
      return { ...p, orderNumber: o?.orderNumber ?? '', customerName: o?.customerName || '', cnic: o?.cnic || '' };
    }).sort((a, b) => byText('sector')(a, b) || byText('plotNumber')(a, b))
  };
};

/** Booking, every transfer, and who has it now: of one order, or of the orders a plot was on */
const ownership = async (q) => {
  const wanted = words(q.order); const plot = words(q.plot);
  if (!wanted && !plot) throw refuse(400, 'Write an order number or a plot number');
  const numbers = wanted ? [Number(wanted) || 0] : (await Order.find({ plotNumber: { $regex: `^${escapeRegex(plot)}$`, $options: 'i' }, ...(words(q.sector) ? { block: words(q.sector) } : {}) }).select('orderNumber').limit(200).lean()).map((o) => o.orderNumber);
  const orders = await ordersOf({ orderNumber: { $in: numbers } });
  const keys = [...orders.keys()].map(String);
  const [history, own] = await Promise.all([
    History.find({ orders: { $in: keys }, kind: { $in: ['order_owner', 'transfer'] }, deletedInTaj: { $ne: true } }).lean(),
    Transfer.find({ orderNumber: { $in: [...orders.keys()] }, state: 'finished' }).lean()
  ]);
  const rows = [];
  const add = (orderNumber, at, event, from, to, note, rank) => {
    const o = orders.get(orderNumber);
    if (o) rows.push({ orderNumber, block: o.block, plotNumber: o.plotNumber, plotSize: o.plotSize, at, event, from: from?.name || '', to: to?.name || '', toCnic: to?.cnic || '', note, rank });
  };
  history.forEach((h) => {
    const role = (r) => h.people.find((p) => p.role === r);
    if (h.kind === 'transfer') add(Number(h.orders[0]), h.date, `Transfer ${h.tajId}`, role('Seller'), role('Purchaser'), [h.type, h.status === 'Completed' ? '' : h.status].filter(Boolean).join(', '), 1);
    else if (h.type === 'First owner') add(Number(h.orders[0]), h.date, 'Booking', null, h.people[0], '', 0);
  });
  const inTaj = new Set(history.filter((h) => h.kind === 'transfer' && h.status === 'Completed').map((h) => h.tajId));
  own.filter((t) => !inTaj.has(t.tajId)).forEach((t) => add(t.orderNumber, t.removedFromTajAt, `Transfer ${t.tajId}`, t.seller, t.purchaser, t.typeName, 1));
  orders.forEach((o) => add(o.orderNumber, null, 'Owner now', null, { name: o.customerName, cnic: o.cnic }, o.status, 2));
  return {
    columns: [
      col('orderNumber', 'Order', 'order'), col('block', 'Sector'), col('plotNumber', 'Plot'), col('plotSize', 'Size'), day('at', 'Date'), col('event', 'What'), col('from', 'From'), col('to', 'To'), col('toCnic', 'CNIC'), col('note', 'Remarks')
    ],
    rows: rows.sort((a, b) => a.orderNumber - b.orderNumber || a.rank - b.rank || (a.at || 0) - (b.at || 0))
  };
};

const plotChanges = async (q) => {
  const wanted = Number(words(q.order)) || 0;
  const p = wanted ? null : period(q);
  const table = await letters.tagTable();
  const all = table ? (await Row.find({ t: table.name, run: table.run, ...(wanted ? { refs: `o:${wanted}` } : {}) }).select('-_id data').lean()).map((r) => r.data) : [];
  // The Taj ERP's times are stored five hours ahead
  const mine = p ? all.filter((r) => { const at = new Date(r.CreatedDateTime) - 5 * 36e5; return at >= p.times.$gte && at < p.times.$lt; }) : all;
  const changed = await Order.find({ ...(wanted ? { orderNumber: wanted } : {}), 'editLog.note': /^Plot[ :]/ }).select('orderNumber editLog').lean();
  const own = changed.flatMap(letters.ownPlotChanges).filter((c) => !p || (c.at >= p.times.$gte && c.at < p.times.$lt));
  const rows = [...await letters.tagChanges(mine), ...own];
  const orders = await ordersOf({ orderNumber: { $in: [...new Set(rows.map((r) => r.orderNumber))] } });
  return {
    columns: [
      day('at', 'Date'), col('orderNumber', 'Order', 'order'), col('customerName', 'Customer now'), col('oldPlot', 'Old plot'), col('oldSector', 'Old sector'), col('oldCategory', 'Old category'),
      col('newPlot', 'New plot'), col('newSector', 'New sector'), col('newCategory', 'New category'), col('byName', 'By'), col('note', 'Reason')
    ],
    rows: rows.map((r) => ({
      at: r.at, orderNumber: r.orderNumber, customerName: orders.get(r.orderNumber)?.customerName || '', oldPlot: r.before.plot, oldSector: r.before.sector, oldCategory: r.before.category,
      newPlot: r.after.plot, newSector: r.after.sector, newCategory: r.after.category, byName: r.byName, note: r.note
    })).sort((a, b) => b.at - a.at)
  };
};

// ─── Transfers, buybacks, cancellations, mergers ───

const transfers = async (q) => {
  const p = period(q);
  const special = q.kind === 'special'; const refused = q.kind === 'rejected';
  const [taj, own] = await Promise.all([
    History.find({ kind: 'transfer', date: p.times, deletedInTaj: { $ne: true }, ...(special ? { type: / \(special\)$/ } : {}), ...(refused ? { status: 'Rejected' } : {}) }).lean(),
    // Until the switch-over the Taj ERP's records have them all
    paymentsInTovus() ? Transfer.find({ createdAt: p.times, state: refused ? 'cancelled' : { $ne: 'cancelling' }, createdByName: { $nin: ['', null] }, ...(special ? { isSpecial: true } : {}) }).lean() : []
  ]);
  const seen = new Set(own.map((t) => t.tajId));
  const rows = [
    ...taj.filter((h) => !seen.has(h.tajId)).map((h) => {
      const role = (r) => h.people.find((x) => x.role === r) || {};
      return { id: h.tajId, at: h.date, orderNumber: Number(h.orders[0]) || '', seller: role('Seller').name || '', purchaser: role('Purchaser').name || '', purchaserCnic: role('Purchaser').cnic || '', type: h.type, fee: h.amount || 0, status: h.status };
    }),
    ...own.map((t) => ({
      id: t.tajId, at: t.createdAt, orderNumber: t.orderNumber, seller: t.seller.name, purchaser: t.purchaser.name, purchaserCnic: t.purchaser.cnic, type: `${t.typeName}${t.isSpecial ? ' (special)' : ''}`, fee: t.fee || 0,
      status: t.state ? t.state[0].toUpperCase() + t.state.slice(1) : 'In progress'
    }))
  ].sort((a, b) => b.at - a.at);
  return {
    columns: [col('id', 'Transfer'), day('at', 'Entered on'), col('orderNumber', 'Order', 'order'), col('seller', 'Seller'), col('purchaser', 'Purchaser'), col('purchaserCnic', 'Purchaser CNIC'), col('type', 'Type'), cash('fee', 'Fee'), col('status', 'Status')],
    rows
  };
};

const closings = (kind) => async (q) => {
  const p = period(q);
  const [taj, own] = await Promise.all([
    History.find({ kind, date: p.times, deletedInTaj: { $ne: true } }).lean(), OrderRequest.find({ kind, createdAt: p.times, state: { $ne: 'deleted' } }).lean()
  ]);
  const rows = [
    ...taj.map((h) => ({ id: h.tajId, at: h.date, orderNumber: Number(h.orders[0]) || '', customer: h.people[0]?.name || '', cnic: h.people[0]?.cnic || '', amount: kind === 'buyback' ? h.amount || 0 : Number(h.more?.['Penalty Amount']) || 0, note: h.text, status: h.status, byName: h.recordedBy })),
    ...own.map((r) => ({
      id: 'Tovus', at: r.createdAt, orderNumber: r.orderNumber, customer: r.customerName, cnic: '', amount: kind === 'buyback' ? r.premiumAmount : r.penalty, note: r.narration,
      status: { in_progress: 'In progress', completed: 'Completed', rejected: 'Rejected' }[r.state], byName: r.createdByName
    }))
  ].sort((a, b) => b.at - a.at);
  return {
    columns: [col('id', 'Request'), day('at', 'Entered on'), col('orderNumber', 'Order', 'order'), col('customer', 'Customer'), col('cnic', 'CNIC'), cash('amount', kind === 'buyback' ? 'Premium' : 'Penalty'), col('note', 'Narration'), col('status', 'Status'), col('byName', 'Entered by')],
    rows
  };
};

const mergers = async (q) => {
  const p = period(q);
  const [taj, own] = await Promise.all([History.find({ kind: 'merger', date: p.times, deletedInTaj: { $ne: true } }).lean(), Merger.find({ createdAt: p.times, state: { $ne: 'deleted' } }).lean()]);
  const rows = [
    ...taj.map((h) => ({
      id: h.tajId, at: h.date, orders: h.orders.join(', '), client: h.people.find((x) => x.role === 'Client')?.name || '', fee: Number(h.more?.['Merger fee']) || 0, amount: h.amount || 0,
      targets: (h.lines || []).map((l) => `${l.name || l.customer || ''} ${Math.round(l.amount || 0).toLocaleString('en-PK')}`).join('; '), status: h.status, byName: h.recordedBy
    })),
    ...own.map((m) => ({
      id: `TM-${m.requestNumber}`, at: m.createdAt, orders: m.orders.map((o) => o.orderNumber).join(', '), client: m.client.name, fee: m.fee, amount: m.amount,
      targets: m.targets.map((t) => `${t.name} ${Math.round(t.amount).toLocaleString('en-PK')}`).join('; '), status: m.state[0].toUpperCase() + m.state.slice(1), byName: m.createdByName
    }))
  ].sort((a, b) => b.at - a.at);
  return {
    columns: [col('id', 'Merger'), day('at', 'Date'), col('orders', 'Merged orders'), col('client', 'Client'), cash('fee', 'Fee'), cash('amount', 'Amount given'), col('targets', 'Given to'), col('status', 'Status'), col('byName', 'Entered by')],
    rows
  };
};

// ─── Money ───

/** Mergers, buybacks, credit notes and rebates are receipts too, in "banks" without money: only counted when asked for */
const receiptFilter = async (q, p) => ({
  deletedAt: null, [q.dateBy === 'deposit' ? 'depositDate' : 'creditDate']: p.days,
  ...(words(q.bank) ? { bankId: Number(q.bank) } : q.money === 'all' ? {} : { bankId: { $nin: await Bank.distinct('tajId', { noMoney: true }) } })
});
/** What each receipt paid: [{ orderNumber, voucherCode, type, amount }] with the surcharge in the amount */
const appliedOf = async (receipts) => {
  const map = new Map(receipts.map((r) => [String(r._id), r.lines.filter((l) => l.state === 'applied').map((l) => ({ orderNumber: l.orderNumber, voucherCode: l.voucherCode, type: l.type, amount: l.amount + (l.surcharge || 0) }))]));
  // tajApplied is 0 once its lines were taken over into the receipt
  const taj = new Map(receipts.filter((r) => r.tajApplied > 0).map((r) => [r.tajId, String(r._id)]));
  const ids = [...taj.keys()];
  for (let i = 0; i < ids.length; i += 5000) {
    // eslint-disable-next-line no-await-in-loop
    (await Payment.find({ 'receipt.tajId': { $in: ids.slice(i, i + 5000) } }).select('-_id receipt.tajId orderNumber voucherCode chargeType amount surcharge').lean())
      .forEach((x) => map.get(taj.get(x.receipt.tajId)).push({ orderNumber: x.orderNumber, voucherCode: x.voucherCode, type: x.chargeType, amount: x.amount + (x.surcharge || 0) }));
  }
  return map;
};
const RECEIPT_FIELDS = 'tajId number customerName customerCode instrument amount bankId bank type depositDate creditDate draweeBank bankReference bankSequence notes lines tajApplied applied left verifiedByFinance';

const bankCollection = async (q) => {
  const p = period(q, { years: 2 });
  const key = q.dateBy === 'deposit' ? 'depositDate' : 'creditDate';
  const receipts = await Receipt.find(await receiptFilter(q, p)).select(RECEIPT_FIELDS).sort({ [key]: 1, bankSequence: 1, _id: 1 }).lean();
  const applied = await appliedOf(receipts);
  let opening = 0;
  if (words(q.bank)) {
    opening = money((await Receipt.aggregate([{ $match: { deletedAt: null, bankId: Number(q.bank), [key]: { $lt: p.days.$gte } } }, { $group: { _id: null, s: { $sum: '$amount' } } }]))[0]?.s);
  }
  let running = opening;
  return {
    note: words(q.bank) ? `Received in this bank before ${isoDay(p.days.$gte)}: Rs ${opening.toLocaleString('en-PK')}. "Running total" goes on from there.` : 'Choose a bank to get a running total.',
    columns: [
      day('creditDate', 'Credited'), day('depositDate', 'Deposited'), col('bank', 'Bank'), col('bankSequence', 'Seq. no.'), col('customerName', 'Customer'), col('instrument', 'Instrument'), col('bankReference', 'Bank reference'), col('draweeBank', 'Drawee bank'),
      cash('amount', 'Amount'), cash('applied', 'Applied'), col('orders', 'Orders'), ...(words(q.bank) ? [col('running', 'Running total', 'money')] : []), col('verified', 'Verified'), col('notes', 'Narration')
    ],
    rows: receipts.map((r) => {
      running = money(running + r.amount);
      const per = new Map();
      applied.get(String(r._id)).forEach((l) => per.set(l.orderNumber, (per.get(l.orderNumber) || 0) + l.amount));
      return {
        creditDate: r.creditDate, depositDate: r.depositDate, bank: r.bank, bankSequence: r.bankSequence, customerName: r.customerName, instrument: r.instrument, bankReference: r.bankReference, draweeBank: r.draweeBank,
        amount: r.amount, applied: r.applied, orders: [...per].map(([o, a]) => `${o || '?'}: ${Math.round(a).toLocaleString('en-PK')}`).join(', '), running, verified: r.verifiedByFinance ? 'Yes' : 'No', notes: r.notes
      };
    })
  };
};

/** Rows down, months across */
const pivot = ({ cells, first, monthTotal = 'Total' }) => {
  const months = [...new Set(cells.map((c) => c.month))].sort();
  const rows = new Map();
  cells.forEach((c) => {
    const row = group(rows, c.name, () => ({ name: c.name || 'Not set', ...(c.more || {}), ...Object.fromEntries(months.map((m) => [m, 0])), total: 0 }));
    row[c.month] = money(row[c.month] + c.amount);
    row.total = money(row.total + c.amount);
  });
  return { columns: [...first, ...months.map((m) => cash(m, monthName(m))), cash('total', monthTotal)], rows: [...rows.values()].sort(byText('name')) };
};

const bankByMonth = async (q) => {
  const p = period(q, { years: 3 });
  const key = q.dateBy === 'deposit' ? 'depositDate' : 'creditDate';
  const found = await Receipt.aggregate([
    { $match: await receiptFilter(q, p) }, { $group: { _id: { bank: '$bank', month: { $dateToString: { format: '%Y-%m', date: `$${key}` } } }, amount: { $sum: '$amount' } } }
  ]);
  return pivot({ cells: found.map((f) => ({ name: f._id.bank, month: f._id.month, amount: f.amount })), first: [col('name', 'Bank')] });
};

const receiptsApplied = async (q) => {
  const p = period(q, { years: 1 });
  const receipts = await Receipt.find(await receiptFilter(q, p)).select(RECEIPT_FIELDS).sort({ creditDate: 1, _id: 1 }).lean();
  const applied = await appliedOf(receipts);
  const orders = await ordersOf({ orderNumber: { $in: [...new Set([...applied.values()].flat().map((l) => l.orderNumber))] } });
  const rows = receipts.flatMap((r) => {
    const base = { creditDate: r.creditDate, customerCode: r.customerCode, customerName: r.customerName, instrument: r.instrument, bank: r.bank, bankSequence: r.bankSequence };
    // The receipt's amount only on its first line, so the column adds up
    const lines = applied.get(String(r._id)).map((l) => ({ ...base, amount: 0, applied: money(l.amount), left: 0, type: l.type || 'Not known', orderNumber: l.orderNumber || '', block: orders.get(l.orderNumber)?.block || '', plotSize: orders.get(l.orderNumber)?.plotSize || '' }));
    if (r.left > 0 || !lines.length) lines.push({ ...base, amount: 0, applied: 0, left: r.left, type: 'Not applied', orderNumber: '', block: '', plotSize: '' });
    lines[0].amount = r.amount;
    return lines;
  });
  return {
    note: 'The amount of a receipt stands on its first line only.',
    columns: [
      day('creditDate', 'Credited'), col('customerCode', 'Customer code'), col('customerName', 'Customer'), col('instrument', 'Instrument'), col('bank', 'Bank'), col('bankSequence', 'Seq. no.'), cash('amount', 'Receipt'),
      col('type', 'Paid for'), col('orderNumber', 'Order', 'order'), col('block', 'Sector'), col('plotSize', 'Size'), cash('applied', 'Applied'), cash('left', 'Not applied')
    ],
    rows
  };
};

const sectorCollection = async (q) => {
  const p = period(q, { years: 3 });
  const receipts = await Receipt.find(await receiptFilter(q, p)).select('tajId creditDate depositDate amount left lines tajApplied').lean();
  const applied = await appliedOf(receipts);
  const orders = new Map((await Order.find().select('-_id orderNumber block').lean()).map((o) => [o.orderNumber, o.block]));
  const key = q.dateBy === 'deposit' ? 'depositDate' : 'creditDate';
  const cells = receipts.flatMap((r) => {
    const month = monthOf(r[key]);
    return [...applied.get(String(r._id)).map((l) => ({ name: orders.get(l.orderNumber) || 'Order not known', month, amount: l.amount })), ...(r.left > 0 ? [{ name: 'Not applied to an order', month, amount: r.left }] : [])];
  });
  return pivot({ cells, first: [col('name', 'Sector')] });
};

const GROUPS = { sector: ['block', 'Sector'], status: ['status', 'Order status'], size: ['plotSize', 'Plot size'], agent: ['agentName', 'Agent'], plan: ['paymentPlan', 'Payment plan'], type: ['orderType', 'Plot type'] };
const financialSummary = async (q) => {
  const today = todayInPakistan();
  const orders = await ordersOf({ ...(q.by === 'status' ? {} : openOnly(q)), ...orderFilter(q) });
  const [field, label] = GROUPS[q.by] || GROUPS.sector;
  const perOrder = q.by === 'order';
  const rows = new Map();
  const empty = () => ({ orders: 0, sales: 0, invoiced: 0, received: 0, balance: 0, later: 0 });
  await eachDetail(orders, (o, d) => {
    const row = group(rows, perOrder ? o.orderNumber : o[field] || 'Not set', () => ({ ...(perOrder ? o : { name: o[field] || 'Not set' }), ...empty() }));
    row.orders += 1;
    d.installments.filter((i) => !NOT_SALES.includes(i.type)).forEach((i) => {
      const value = charged(i);
      row.sales += value;
      row.received += got(i);
      if (i.dueDate && i.dueDate <= today) row.invoiced += value;
    });
  });
  return {
    note: 'Without transfer, file opening, processing and merger fees and sales tax. Invoiced = due up to today; the balance is invoiced less received. Closed orders (merged, bought back, cancelled or being cancelled) are only in it by status.',
    columns: [
      ...(perOrder ? [col('orderNumber', 'Order', 'order'), col('customerName', 'Customer'), col('cnic', 'CNIC'), col('block', 'Sector'), col('plotSize', 'Size'), col('plotNumber', 'Plot'), day('orderDate', 'Booked on'), col('agentName', 'Agent'), col('status', 'Status')] : [col('name', label), count('orders', 'Orders')]),
      cash('sales', 'Sales value'), cash('invoiced', 'Invoiced'), cash('received', 'Received'), cash('balance', 'Balance'), cash('later', 'Still to come')
    ],
    rows: [...rows.values()].map((r) => ({ ...r, sales: money(r.sales), invoiced: money(r.invoiced), received: money(r.received), balance: money(r.invoiced - r.received), later: money(r.sales - r.invoiced) }))
      .sort(byText(perOrder ? 'orderNumber' : 'name'))
  };
};

const AGES = [[30, '1–30 days'], [60, '31–60 days'], [90, '61–90 days'], [180, '91–180 days'], [365, '181–365 days'], [Infinity, 'Over a year']];
const aging = async (q) => {
  const today = todayInPakistan();
  const orders = await ordersOf({ ...openOnly(q), ...orderFilter(q) });
  const rows = [];
  await eachDetail(orders, (o, d) => {
    const row = { ...o, mobile: d.mobile, notDue: 0, late: 0, ...Object.fromEntries(AGES.map((a, k) => [`a${k}`, 0])) };
    d.installments.filter((i) => !NOT_IN_DUES.includes(i.type)).forEach((i) => {
      const left = owed(i);
      if (Math.abs(left) < 1) return;
      const days = i.dueDate ? Math.round((today - i.dueDate) / DAY) : 0;
      if (days < 1) { row.notDue += left; return; }
      row[`a${AGES.findIndex(([max]) => days <= max)}`] += left;
      row.late += left;
    });
    if (row.late >= 1 || (q.show === 'all' && row.notDue >= 1)) rows.push({ ...row, all: money(row.late + row.notDue) });
  }, 'mobile');
  return {
    note: 'Open balances with surcharge, by how long they are late today. Transfer and file opening fees are not in it, nor closed orders unless their status is chosen.',
    columns: [
      col('orderNumber', 'Order', 'order'), col('customerName', 'Customer'), col('cnic', 'CNIC'), col('mobile', 'Mobile'), col('block', 'Sector'), col('plotSize', 'Size'), col('plotNumber', 'Plot'), col('status', 'Status'), col('agentName', 'Agent'),
      ...AGES.map(([, label], k) => cash(`a${k}`, label)), cash('late', 'Late'), cash('notDue', 'Not due yet'), cash('all', 'All')
    ],
    rows: rows.sort((a, b) => b.late - a.late)
  };
};

const futureDues = async (q) => {
  const today = todayInPakistan();
  const months = { 3: 3, 6: 6, 12: 12, 24: 24, 36: 36 }[q.months] || 12;
  const end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + months, 1));
  const orders = await ordersOf({ ...openOnly(q), ...orderFilter(q) });
  const cells = new Map();
  await eachDetail(orders, (o, d) => d.installments.forEach((i) => {
    if (NOT_IN_DUES.includes(i.type) || !i.dueDate || i.dueDate < today || i.dueDate >= end) return;
    const left = owed(i);
    if (left < 1) return;
    group(cells, `${o.block}|${monthOf(i.dueDate)}`, () => ({ name: o.block, month: monthOf(i.dueDate), amount: 0 })).amount += left;
  }));
  return { note: 'What is still to be paid on installments that fall due from today on. Closed orders are left out.', ...pivot({ cells: [...cells.values()], first: [col('name', 'Sector')] }) };
};

const byInstallment = async (q) => {
  const orders = await ordersOf({ ...openOnly(q), ...orderFilter(q) });
  const rows = new Map();
  await eachDetail(orders, (o, d) => d.installments.filter((i) => i.type === 'Principal').sort((a, b) => (a.dueDate || 0) - (b.dueDate || 0)).forEach((i, k) => {
    const row = group(rows, k + 1, () => ({ number: k + 1, orders: 0, due: 0, discount: 0, received: 0 }));
    row.orders += 1; row.due += i.amount || 0; row.discount += i.discount || 0; row.received += i.paid || 0;
  }));
  return {
    note: 'Without closed orders, unless their status is chosen.',
    columns: [col('number', 'Installment', 'number'), count('orders', 'Orders'), cash('due', 'Amount'), cash('discount', 'Discount'), cash('received', 'Received'), cash('balance', 'Balance')],
    rows: [...rows.values()].sort((a, b) => a.number - b.number).map((r) => ({ ...r, balance: money(r.due - r.discount - r.received) }))
  };
};

/** The bank's own list as it was read into the Taj ERP: of an order (through its receipts), or of a period */
const bankMis = async (q) => {
  const table = await Table.findOne({ name: 'IERP.TBL_BankMIS' }).select('name run asOf').lean();
  if (!table) return { columns: [col('reference', 'Reference')], rows: [] };
  const wanted = Number(words(q.order)) || 0;
  const base = { t: table.name, run: table.run };
  let match;
  if (wanted) {
    const [paid, own] = await Promise.all([Payment.distinct('receipt.tajId', { orderNumber: wanted }), Receipt.find({ 'lines.orderNumber': wanted }).select('bankReference').lean()]);
    const taj = await Receipt.find({ tajId: { $in: paid.filter(Boolean) } }).select('bankReference').lean();
    match = { 'data.ReferenceNo': { $in: [...taj, ...own].map((r) => r.bankReference).filter((v) => v && !/^x+$/i.test(v)) } };
  } else match = { 'data.CreditDate': period(q, { years: 1 }).days };
  const rows = (await Row.find({ ...base, ...match }).select('-_id data').lean()).map(({ data: d }) => {
    const t = (v) => String(v ?? '').trim();
    return { date: d.CreditDate, amount: Number(d.Amount) || 0, reference: t(d.ReferenceNo), cheque: t(d.ChqNo).replace(/^0+$/, ''), account: t(d.AccountNo), branch: t(d.BranchCode), challan: t(d.ChallanNo), customer: t(d.CustomerName), cnic: t(d.CNIC), type: t(d.TypeOfPayment), description: t(d.Description) };
  }).sort((a, b) => new Date(a.date) - new Date(b.date));
  const [last] = await Row.find({ ...base, 'data.CreditDate': { $ne: null } }).select('data.CreditDate').sort({ 'data.CreditDate': -1 }).limit(1).lean();
  return {
    note: `As read into the Taj ERP, whose list ends on ${isoDay(last?.data.CreditDate) || 'an unknown day'}. Later receipts are in Bank collection.`,
    columns: [
      day('date', 'Credited'), cash('amount', 'Amount'), col('reference', 'Reference'), col('cheque', 'Cheque'), col('account', 'Account'), col('branch', 'Branch'), col('challan', 'Challan'), col('customer', 'Customer'), col('cnic', 'CNIC'), col('type', 'Paid by'), col('description', 'Description')
    ],
    rows
  };
};

// ─── All of them ───

const PERIOD = ['from', 'to'];
const DATE_BY = { key: 'dateBy', label: 'Date', noAll: true, choices: [{ value: 'credit', label: 'Credit date' }, { value: 'deposit', label: 'Deposit date' }] };
const MONEY = { key: 'money', label: 'Receipts', noAll: true, choices: [{ value: 'real', label: 'Money received' }, { value: 'all', label: 'With mergers, buybacks, credit notes' }] };
const REPORTS = {
  sales: { group: 'Sales and plots', name: 'Sales', about: 'Bookings of a period with price, received and balance', filters: [...PERIOD, 'sector', 'size', 'status', 'agent'], run: sales },
  inventory: {
    group: 'Sales and plots', name: 'Inventory by status', about: 'How many plots are sold, free, on hold or reserved',
    filters: ['sector', { key: 'by', label: 'Rows', noAll: true, choices: [{ value: 'sector', label: 'Sector' }, { value: 'size', label: 'Sector and size' }, { value: 'type', label: 'Sector and type' }] }], run: inventoryByStatus
  },
  houses: { group: 'Sales and plots', name: 'Built houses and possession', about: 'Plots with possession, under construction or lived in', filters: ['sector', 'possession'], run: builtHouses },
  ownership: { group: 'Sales and plots', name: 'Plot ownership', about: 'Booking and every transfer of an order or a plot', filters: [{ key: 'order', label: 'Order number' }, { key: 'plot', label: 'or plot number' }, 'sector'], needs: ['order', 'plot'], run: ownership },
  plots: { group: 'Sales and plots', name: 'Plot changes', about: 'Orders that got another plot: old and new', filters: [...PERIOD, { key: 'order', label: 'or one order' }], run: plotChanges },
  transfers: {
    group: 'Transfers and closings', name: 'Transfers', about: 'Transfers entered in a period',
    filters: [...PERIOD, { key: 'kind', label: 'Show', choices: [{ value: 'special', label: 'Special transfers' }, { value: 'rejected', label: 'Rejected or cancelled' }] }], run: transfers
  },
  buybacks: { group: 'Transfers and closings', name: 'Buybacks', about: 'Buyback requests of a period', filters: PERIOD, run: closings('buyback') },
  cancellations: { group: 'Transfers and closings', name: 'Cancellations', about: 'Cancellation requests of a period', filters: PERIOD, run: closings('cancellation') },
  mergers: { group: 'Transfers and closings', name: 'Mergers', about: 'Merged orders and who got the money', filters: PERIOD, run: mergers },
  'bank-collection': { group: 'Finance', name: 'Bank collection', about: 'Every receipt with its bank, and what it paid', filters: [...PERIOD, 'bank', DATE_BY, MONEY], run: bankCollection },
  'bank-months': { group: 'Finance', name: 'Bank collection by month', about: 'Received in each bank, month by month', filters: [...PERIOD, 'bank', DATE_BY, MONEY], run: bankByMonth },
  'receipts-applied': { group: 'Finance', name: 'Receipts and what they paid', about: 'Received, applied and not applied yet', filters: [...PERIOD, 'bank', DATE_BY, MONEY], run: receiptsApplied },
  'sector-collection': { group: 'Finance', name: 'Collection by sector', about: 'Received for each sector, month by month', filters: [...PERIOD, 'bank', DATE_BY, MONEY], run: sectorCollection },
  summary: {
    group: 'Finance', name: 'Financial summary', about: 'Sales value, invoiced, received and balance',
    filters: [{ key: 'by', label: 'Rows', noAll: true, choices: [...Object.entries(GROUPS).map(([value, [, label]]) => ({ value, label })), { value: 'order', label: 'Every order' }] }, 'sector', 'size', 'status'], run: financialSummary
  },
  aging: { group: 'Finance', name: 'Customer aging', about: 'Late balances by age', filters: ['sector', 'size', 'status', { key: 'show', label: 'Orders', noAll: true, choices: [{ value: 'late', label: 'With late balances' }, { value: 'all', label: 'With any balance' }] }], run: aging },
  'future-dues': {
    group: 'Finance', name: 'Future dues', about: 'What falls due in the coming months, by sector',
    filters: [{ key: 'months', label: 'Months', noAll: true, choices: ['3', '6', '12', '24', '36'].map((value) => ({ value, label: `Next ${value} months` })) }, 'sector', 'size'], defaults: { months: '12' }, run: futureDues
  },
  installments: { group: 'Finance', name: 'By installment number', about: 'Amount and received for the 1st, 2nd, 3rd… installment', filters: ['sector', 'size', 'status'], run: byInstallment },
  'bank-mis': { group: 'Finance', name: 'Bank MIS', about: 'The bank\'s own list of credits', filters: [...PERIOD, { key: 'order', label: 'or one order' }], run: bankMis }
};

/** The reports with their filter boxes and choices */
const setup = async () => {
  const names = (list) => list.filter(Boolean).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const live = { removedFromTajAt: null };
  const [sectors, sizes, statuses, agents, possessions, banks] = await Promise.all([
    Order.distinct('block', live), Order.distinct('plotSize', live), Order.distinct('status', live), Order.distinct('agentName', live), Plot.distinct('possession'), Bank.find().select('-_id tajId name').sort({ name: 1 }).lean()
  ]);
  const usual = {
    from: { key: 'from', label: 'From', type: 'date' }, to: { key: 'to', label: 'To', type: 'date' }, sector: { key: 'sector', label: 'Sector', choices: names(sectors) }, size: { key: 'size', label: 'Plot size', choices: names(sizes) },
    status: { key: 'status', label: 'Order status', choices: names(statuses) }, agent: { key: 'agent', label: 'Agent', choices: names(agents) }, possession: { key: 'possession', label: 'Possession', choices: names(possessions) },
    bank: { key: 'bank', label: 'Bank', choices: banks.map((b) => ({ value: String(b.tajId), label: b.name })) }
  };
  const today = todayInPakistan();
  const month = { from: isoDay(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1))), to: isoDay(today) };
  return {
    reports: Object.entries(REPORTS).map(([key, r]) => {
      const filters = r.filters.map((f) => usual[f] || f);
      return { key, name: r.name, group: r.group, about: r.about, needs: r.needs || null, filters, defaults: { ...(r.filters.includes('from') ? month : {}), ...Object.fromEntries(filters.filter((f) => f.noAll).map((f) => [f.key, f.choices[0].value])), ...r.defaults } };
    })
  };
};

/** Turning pages must not add everything up again: the last results stay for 2 minutes */
const kept = new Map();
const result = (key, q) => {
  if (!Object.hasOwn(REPORTS, key)) throw refuse(404, 'This report does not exist');
  const report = REPORTS[key];
  const known = report.filters.map((f) => f.key || f).sort();
  const id = JSON.stringify([key, ...known.map((k) => words(q[k]))]);
  const old = kept.get(id);
  if (old && Date.now() - old.at < KEEP_MS && q.fresh !== '1') return old.work;
  const work = report.run(q).then((r) => ({ ...r, at: new Date(), totals: Object.fromEntries(r.columns.filter((c) => c.total).map((c) => [c.key, money(r.rows.reduce((s, x) => s + (Number(x[c.key]) || 0), 0))])) }));
  const mine = { at: Date.now(), work };
  kept.delete(id);
  kept.set(id, mine);
  while (kept.size > 6) kept.delete(kept.keys().next().value);
  setTimeout(() => { if (kept.get(id) === mine) kept.delete(id); }, KEEP_MS).unref();
  work.catch(() => { if (kept.get(id) === mine) kept.delete(id); }); // a failed one is not kept
  return work;
};

const read = async (key, q) => {
  const { page, limit } = pageOf(q);
  const { rows, ...rest } = await result(key, q);
  return { ...rest, rows: rows.slice((page - 1) * limit, page * limit), total: rows.length, page, limit };
};

const exportExcel = async (key, q) => {
  const { rows, columns, totals, note } = await result(key, q);
  if (rows.length > MAX_EXCEL_ROWS) throw refuse(400, `This report has ${rows.length.toLocaleString('en-PK')} rows. Choose a shorter period for Excel.`);
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet(REPORTS[key].name.slice(0, 31), { views: [{ state: 'frozen', ySplit: 4 }] });
  const used = REPORTS[key].filters.map((f) => f.key || f).filter((k) => words(q[k])).map((k) => `${k}: ${words(q[k])}`).join(', ');
  const sums = Object.keys(totals).length > 0;
  sheet.getCell('A1').value = `Taj Residencia: ${REPORTS[key].name}`;
  sheet.getCell('A1').font = { bold: true, size: 14 };
  sheet.getCell('A2').value = [used, `Printed ${new Date().toLocaleString('en-GB', { timeZone: 'Asia/Karachi' })}`, note].filter(Boolean).join('. ');
  sheet.getRow(4).values = columns.map((c) => c.label);
  sheet.getRow(4).font = { bold: true };
  const FORMATS = { money: '#,##0.##', number: '#,##0', date: 'dd mmm yyyy' };
  columns.forEach((c, k) => {
    const longest = rows.slice(0, 300).reduce((m, r) => Math.max(m, String(r[c.key] ?? '').length), c.label.length);
    const column = sheet.getColumn(k + 1);
    column.width = c.kind === 'date' ? 13 : c.kind === 'money' ? 17 : Math.min(45, Math.max(9, longest + 2));
    if (FORMATS[c.kind]) column.numFmt = FORMATS[c.kind];
  });
  rows.forEach((r) => sheet.addRow(columns.map((c) => (c.kind === 'date' ? (r[c.key] ? new Date(new Date(r[c.key]).getTime() + (new Date(r[c.key]).getUTCHours() ? 5 * 36e5 : 0)) : null) : r[c.key] ?? ''))));
  if (sums && rows.length) {
    // Formulas, so the total follows when rows are taken out or filtered in Excel
    const last = 4 + rows.length;
    const row = sheet.addRow(columns.map((c, k) => (c.total ? { formula: `SUBTOTAL(9,${sheet.getColumn(k + 1).letter}5:${sheet.getColumn(k + 1).letter}${last})`, result: totals[c.key] } : k === 0 ? 'Total' : '')));
    row.font = { bold: true };
  }
  if (rows.length) sheet.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4 + rows.length, column: columns.length } };
  return Buffer.from(await book.xlsx.writeBuffer());
};

module.exports = { setup, read, exportExcel, appliedOf, REPORTS };

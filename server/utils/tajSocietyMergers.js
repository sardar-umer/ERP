/**
 * Order Merger: requests are made and approved in Tovus; nothing is written to the Taj ERP.
 * Orders the Taj ERP itself has merged are listed with them: it gives their status and the customers' codes, not the fee.
 */
const mongoose = require('mongoose');
const TajSocietyMerger = require('../models/tajResidencia/TajSocietyMerger');
const TajSocietyOrder = require('../models/tajResidencia/TajSocietyOrder');
const TajSocietyOrderDetail = require('../models/tajResidencia/TajSocietyOrderDetail');
const TajSocietyOrderRequest = require('../models/tajResidencia/TajSocietyOrderRequest');
const TajSocietyCustomer = require('../models/tajResidencia/TajSocietyCustomer');
const TajSocietyLien = require('../models/tajResidencia/TajSocietyLien');
const { copyInstallments } = require('./tajSocietyOrderDetail');
const { fetchMissingOrders, ordersByStatus, saveOrders } = require('./tajSocietyOrderSync');
const backgroundCopy = require('./tajBackgroundCopy');

const IN_PROGRESS = 'Merger In Progress'; // StatusID 17
const MERGED = 'Merged';
const MAX_ORDERS = 20;
const MAX_TARGETS = 50;
const HIDDEN = '-__v -createdBy -decidedBy -holdsOrders';

const refuse = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const nameOf = (user) => [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email || '';
const money = (v) => Math.round((Number(v) || 0) * 100) / 100;
const rs = (n) => `Rs ${n.toLocaleString('en-PK')}`;

/**
 * Money that can move to another customer. Fees for handling stay with the society.
 * (Checked on 20 Dec 2026 against 10 requests of the Taj ERP: paid on these = its amount + merger fee, to the rupee.)
 */
const NOT_MOVED = /^(transfer fee|file opening fee|processing fee|merger fee)$/i;
const paidOf = (installments = []) => money(installments.filter((i) => !NOT_MOVED.test(i.type || '')).reduce((s, i) => s + (i.paid || 0), 0));

// Orders that are finished, or tied up in something else
const CLOSED = /^(merged|cancel|buyback|not transferable|under restriction|payments transfered)/i;

/**
 * Orders being merged in the Taj ERP are read as a list. One that is no longer on it was approved or rejected, so it is
 * asked for by itself: that also finds the newly merged ones without reading all of them (4,000) again.
 */
const tajSource = { inProgress: () => ordersByStatus(17), byNumber: (n) => fetchMissingOrders({ order: String(n) }) };
const { refreshIfOld } = backgroundCopy({
  list: 'society_mergers',
  freshMs: 60 * 60 * 1000,
  read: async (source = tajSource) => {
    const orders = await source.inProgress();
    if (orders.some((o) => o.status !== IN_PROGRESS)) throw new Error(`The Taj ERP did not give the "${IN_PROGRESS}" orders`);
    await saveOrders(orders);
    const left = await TajSocietyOrder.distinct('orderNumber', {
      status: IN_PROGRESS, removedFromTajAt: null, orderNumber: { $nin: orders.map((o) => o.orderNumber) }
    });
    for (const n of left) await source.byNumber(n);
    return orders.length;
  }
});

// ─── The customers a Taj ERP merger went to ───

const codesText = (comments) => /Merged to Customer:\s*(\d+)/i.exec(comments || '')?.[1] || '';

/**
 * The Taj ERP writes the codes one after the other without a space ("1886226141" = 18862 and 26141), always from low
 * to high. Returns them only when there is exactly one way to read it.
 */
const splitCodes = (digits, exists) => {
  const ways = [];
  const walk = (from, last, codes) => {
    if (ways.length > 1) return;
    if (from === digits.length) {
      ways.push(codes);
      return;
    }
    if (digits[from] === '0') return;
    for (let len = 1; len <= 6 && from + len <= digits.length; len += 1) {
      const code = digits.slice(from, from + len);
      if (Number(code) > last && exists(code)) walk(from + len, Number(code), [...codes, code]);
    }
  };
  walk(0, 0, []);
  return ways.length === 1 ? ways[0] : null;
};

const withTajTargets = async (orders) => {
  const pieces = new Set();
  orders.forEach((o) => {
    const digits = codesText(o.comments);
    for (let i = 0; i < digits.length; i += 1) for (let len = 1; len <= 6 && i + len <= digits.length; len += 1) pieces.add(digits.slice(i, i + len));
  });
  const customers = pieces.size ? await TajSocietyCustomer.find({ code: { $in: [...pieces] } }).select('code name').lean() : [];
  const names = new Map();
  customers.forEach((c) => names.set(c.code, names.has(c.code) ? '' : c.name)); // a code used twice: no name
  return orders.map(({ comments, ...o }) => {
    const digits = codesText(comments);
    const codes = digits ? splitCodes(digits, (c) => names.has(c)) : null;
    return { ...o, targets: (codes || []).map((code) => ({ code, name: names.get(code) })), targetsUnclear: digits && !codes ? digits : '' };
  });
};

// ─── List ───

const listRequests = async ({ search = '', state = '', page, limit }) => {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const number = /^\d+$/.test(search) ? search : '';
  const own = /^tm-?\s*(\d+)$/i.exec(search);
  const matches = (codes, names) => !words.length || (number ? codes.some((c) => String(c).startsWith(number)) : words.every((w) => names.join(' ').toLowerCase().includes(w)));

  const statuses = { pending: [IN_PROGRESS], approved: [MERGED], rejected: [] }[state] || [IN_PROGRESS, MERGED];
  const [mine, taj, taken] = await Promise.all([
    TajSocietyMerger.find(state ? { state } : {}).select(HIDDEN).sort({ requestNumber: -1 }).lean(),
    statuses.length
      ? TajSocietyOrder.find({ status: { $in: statuses }, removedFromTajAt: null }).select('orderNumber orderCode customerName customerCode status comments')
        .sort({ orderNumber: -1 }).lean()
      : [],
    TajSocietyMerger.distinct('orders.orderNumber', { holdsOrders: true })
  ]);
  const inTovus = new Set(taken);
  const mineFound = mine.filter((r) => (own ? r.requestNumber === Number(own[1])
    : matches(r.orders.map((o) => o.orderCode), [r.client.name, ...r.targets.map((t) => t.name)])));
  const tajFound = own ? [] : taj.filter((o) => !inTovus.has(o.orderNumber) && matches([o.orderCode], [o.customerName]));
  const rows = [
    ...mineFound.map((r) => ({ ...r, source: 'tovus' })),
    ...tajFound.filter((o) => o.status === IN_PROGRESS),
    ...tajFound.filter((o) => o.status === MERGED)
  ];
  const shown = rows.slice((page - 1) * limit, page * limit);

  const tajShown = shown.filter((r) => r.source !== 'tovus');
  const details = await TajSocietyOrderDetail.find({ orderNumber: { $in: tajShown.map((o) => o.orderNumber) } })
    .select('orderNumber installments.type installments.paid').lean();
  const paid = new Map(details.map((d) => [d.orderNumber, paidOf(d.installments)]));
  const ready = new Map((await withTajTargets(tajShown)).map((o) => [o.orderNumber, {
    _id: String(o._id),
    source: 'taj',
    state: o.status === MERGED ? 'approved' : 'pending',
    client: { name: o.customerName, code: o.customerCode },
    orders: [{ orderNumber: o.orderNumber, orderCode: o.orderCode }],
    paid: paid.has(o.orderNumber) ? paid.get(o.orderNumber) : null,
    targets: o.targets,
    targetsUnclear: o.targetsUnclear
  }]));
  return {
    requests: shown.map((r) => (r.source === 'tovus' ? r : ready.get(r.orderNumber))),
    total: rows.length,
    inTovus: mineFound.length
  };
};

// ─── Create, edit, decide ───

const customerBy = async (tajId, label) => {
  const c = Number.isInteger(tajId) ? await TajSocietyCustomer.findOne({ tajId }).select('tajId code name cnic cnicDigits').lean() : null;
  if (!c) throw refuse(400, `${label} was not found`);
  return c;
};
const person = ({ tajId, code, name, cnic }) => ({ tajId, code, name, cnic });

/** The client's orders with what was paid on them (Tovus copy). requestId: the request being edited, whose orders stay free */
const clientOrders = async (tajId, requestId = null) => {
  const client = await customerBy(tajId, 'The client');
  const orders = await TajSocietyOrder.find({ customerCode: client.code, cnicDigits: client.cnicDigits, removedFromTajAt: null })
    .select('orderNumber orderCode status block plotSize plotNumber').sort({ orderNumber: -1 }).lean();
  const numbers = orders.map((o) => o.orderNumber);
  const [details, mergers, requests, liens] = await Promise.all([
    TajSocietyOrderDetail.find({ orderNumber: { $in: numbers } }).select('orderNumber installments.type installments.paid').lean(),
    TajSocietyMerger.find({ 'orders.orderNumber': { $in: numbers }, holdsOrders: true }).select('requestNumber state orders.orderNumber').lean(),
    TajSocietyOrderRequest.find({ orderNumber: { $in: numbers }, state: 'in_progress' }).select('orderNumber kind').lean(),
    TajSocietyLien.find({ orderNumber: { $in: numbers } }).lean()
  ]);
  const paid = new Map(details.map((d) => [d.orderNumber, paidOf(d.installments)]));
  return {
    client: person(client),
    orders: orders.map(({ _id, ...o }) => {
      const merger = mergers.find((m) => String(m._id) !== String(requestId) && m.orders.some((x) => x.orderNumber === o.orderNumber));
      const request = requests.find((r) => r.orderNumber === o.orderNumber);
      const lien = liens.find((l) => l.orderNumber === o.orderNumber && !l.removedFromTajAt && (!l.dischargeDate || l.dischargeDate > new Date()));
      let blocked = '';
      if (merger) blocked = `In merger request TM-${merger.requestNumber} (${merger.state})`;
      else if (request) blocked = `Has an open ${request.kind} request`;
      else if (CLOSED.test(o.status)) blocked = `The order is "${o.status}"`;
      return { ...o, paid: paid.get(o.orderNumber) ?? null, blocked, lien: lien ? lien.bank || 'Under lien' : '' };
    })
  };
};

/** Read what was paid from the Taj ERP now: money must not be decided on an old copy */
const readPaidNow = async (orderNumber) => {
  try {
    await copyInstallments(orderNumber);
  } catch (err) {
    throw refuse(502, `The payments of order ${orderNumber} could not be read from the Taj ERP, so nothing was saved. Try again. ${err.message}`);
  }
  const detail = await TajSocietyOrderDetail.findOne({ orderNumber }).select('installments').lean();
  return paidOf(detail?.installments);
};

const amountIn = (v, label) => {
  const n = typeof v === 'string' ? Number(v.trim() || NaN) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 1e12 || Math.abs(n * 100 - Math.round(n * 100)) > 0.001) throw refuse(400, `Enter ${label} as an amount`);
  return money(n);
};

/** Checks everything typed in the window against the data and returns what is saved */
const prepare = async (body, requestId = null) => {
  const numbers = Array.isArray(body?.orders) ? body.orders : [];
  const typedTargets = Array.isArray(body?.targets) ? body.targets : [];
  if (!numbers.length) throw refuse(400, 'Select at least one order to merge');
  if (numbers.length > MAX_ORDERS) throw refuse(400, `Up to ${MAX_ORDERS} orders can be merged in one request`);
  if (new Set(numbers).size !== numbers.length) throw refuse(400, 'An order is selected twice');
  if (!typedTargets.length) throw refuse(400, 'Select at least one customer to merge into');
  if (typedTargets.length > MAX_TARGETS) throw refuse(400, `Up to ${MAX_TARGETS} customers can be merged into in one request`);
  if (new Set(typedTargets.map((t) => t?.tajId)).size !== typedTargets.length) throw refuse(400, 'A customer is selected twice');
  const fee = amountIn(body?.fee === '' || body?.fee === undefined ? 0 : body.fee, 'the merger fee');
  const seenPaid = amountIn(body?.paid, 'the amount paid');

  const { client, orders } = await clientOrders(body?.client, requestId);
  const chosen = [];
  for (const n of numbers) {
    const o = orders.find((x) => x.orderNumber === n);
    if (!o) throw refuse(400, `Order ${n} does not belong to ${client.name}`);
    if (o.blocked) throw refuse(409, `Order ${o.orderCode} cannot be merged: ${o.blocked}`);
    chosen.push({ orderNumber: n, orderCode: o.orderCode, block: o.block, plotSize: o.plotSize, plotNumber: o.plotNumber, paid: await readPaidNow(n) });
  }
  const paid = money(chosen.reduce((s, o) => s + o.paid, 0));
  if (paid !== seenPaid) throw Object.assign(refuse(409, `The amount paid is now ${rs(paid)}, not ${rs(seenPaid)}. Check the amounts and save again.`), { code: 'PAID_CHANGED' });
  const amount = money(paid - fee);
  if (amount <= 0) throw refuse(400, 'Nothing is left to move after the merger fee');

  const targets = [];
  for (const t of typedTargets) {
    const c = await customerBy(t?.tajId, 'A customer to merge into');
    const value = amountIn(t.amount, `the amount for ${c.name}`);
    if (!value) throw refuse(400, `Enter the amount for ${c.name}`);
    targets.push({ ...person(c), amount: value });
  }
  const given = money(targets.reduce((s, t) => s + t.amount, 0));
  if (given !== amount) throw refuse(400, `The customers get ${rs(given)}, but ${rs(amount)} has to be adjusted`);
  return { client, orders: chosen, paid, fee, amount, targets };
};

const isRepeated = (err, field) => err.code === 11000 && Object.keys(err.keyPattern || {}).includes(field);
const ORDER_TAKEN = 'One of these orders was just put in another merger request. Load the page again.';

const create = async (body, user) => {
  const data = await prepare(body);
  for (let tries = 0; tries < 5; tries += 1) {
    const last = await TajSocietyMerger.findOne().sort({ requestNumber: -1 }).select('requestNumber').lean();
    try {
      const { _id, requestNumber } = await TajSocietyMerger.create({
        ...data, requestNumber: (last?.requestNumber || 0) + 1, createdBy: user._id, createdByName: nameOf(user)
      });
      return { _id, requestNumber };
    } catch (err) {
      if (isRepeated(err, 'orders.orderNumber')) throw refuse(409, ORDER_TAKEN);
      if (!isRepeated(err, 'requestNumber')) throw err; // somebody took this number: use the next one
    }
  }
  throw refuse(409, 'Several requests are being made at once. Try again.');
};

/** The request as the person saw it: still pending, and not edited since */
const openRequest = async (id, revision) => {
  const found = mongoose.isValidObjectId(id) ? await TajSocietyMerger.findById(id).lean() : null;
  if (!found) throw refuse(404, 'This merger request does not exist');
  if (found.state !== 'pending') throw refuse(409, `This merger request is already ${found.state}`);
  if (found.revision !== revision) throw refuse(409, 'This merger request was changed by somebody else. Load the page again.');
  return found;
};
const CHANGED = 'This merger request was just changed or decided. Load the page again.';

const edit = async (id, body, user) => {
  const { _id, revision } = await openRequest(id, body?.revision);
  const data = await prepare(body, _id);
  try {
    const done = await TajSocietyMerger.updateOne(
      { _id, state: 'pending', revision },
      { $set: { ...data, editedByName: nameOf(user), editedAt: new Date() }, $inc: { revision: 1 } }
    );
    if (!done.modifiedCount) throw refuse(409, CHANGED);
  } catch (err) {
    if (isRepeated(err, 'orders.orderNumber')) throw refuse(409, ORDER_TAKEN);
    throw err;
  }
};

const decide = async (id, body, user, state) => {
  const note = typeof body?.note === 'string' ? body.note.trim().slice(0, 500) : '';
  const found = await openRequest(id, body?.revision);
  if (state === 'rejected' && !note) throw refuse(400, 'Enter why the request is rejected');
  if (state === 'approved') {
    const { orders } = await clientOrders(found.client.tajId, found._id);
    for (const o of found.orders) {
      const now = orders.find((x) => x.orderNumber === o.orderNumber);
      if (!now) throw refuse(409, `Order ${o.orderCode} no longer belongs to ${found.client.name}`);
      if (now.blocked) throw refuse(409, `Order ${o.orderCode} cannot be merged: ${now.blocked}`);
      const paid = await readPaidNow(o.orderNumber);
      if (paid !== o.paid) throw refuse(409, `The amount paid on order ${o.orderCode} is now ${rs(paid)}, not ${rs(o.paid)}. Edit the request first.`);
    }
  }
  const done = await TajSocietyMerger.updateOne(
    { _id: found._id, state: 'pending', revision: found.revision },
    { $set: { state, holdsOrders: state === 'approved', decidedBy: user._id, decidedByName: nameOf(user), decidedAt: new Date(), decisionNote: note } }
  );
  if (!done.modifiedCount) throw refuse(409, CHANGED);
};

module.exports = { refreshIfOld, listRequests, clientOrders, create, edit, decide, splitCodes, codesText, paidOf };

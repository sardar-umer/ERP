/**
 * Requests on sales orders that go through approvals: buyback, cancellation, and upgrade or downgrade.
 * Created and approved in Tovus; nothing is written to the Taj ERP. Orders the Taj ERP itself has in that state are
 * listed with them, but its API gives only their status: no narration, date or approval step.
 */
const mongoose = require('mongoose');
const TajSocietyOrderRequest = require('../models/tajResidencia/TajSocietyOrderRequest');
const TajSocietyOrder = require('../models/tajResidencia/TajSocietyOrder');
const TajSocietyMerger = require('../models/tajResidencia/TajSocietyMerger');
const { fetchMissingOrders, ordersByStatus, saveOrders } = require('./tajSocietyOrderSync');
const backgroundCopy = require('./tajBackgroundCopy');
const { changeOf } = require('./tajSocietyUpgrades');

const HIDDEN = '-__v -createdBy -deletedBy -approvals.by';
const tajSource = { byStatus: ordersByStatus, byNumber: (n) => fetchMissingOrders({ order: String(n) }) };

const refuse = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const nameOf = (user) => [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email || '';
const typed = (v, label, max) => {
  const t = typeof v === 'string' ? v.trim() : '';
  if (t.length > max) throw refuse(400, `The ${label} can have up to ${max} characters`);
  return t;
};

/**
 * kind: 'buyback' or 'cancellation'; steps: who approves, in order; hasAmount: with a premium or discount.
 * prepare(body, order): what else is saved with the request, or an error; rare: the Taj ERP may have no such order at all
 * inProgress, completed: the Taj ERP's order statuses { name: StatusID } (SP_CRM_GetOrderStatusListing)
 */
const orderRequests = ({ kind, list, steps, hasAmount = false, prepare = async () => ({}), rare = false, inProgress, completed }) => {
  const tajStatuses = { ...inProgress, ...completed };
  const namesOf = {
    in_progress: Object.keys(inProgress), completed: Object.keys(completed), deleted: [], '': Object.keys(tajStatuses)
  };

  /** Every order the Taj ERP has in these statuses, also the old ones the night job has not reached yet */
  const readTajOrders = async (source = tajSource) => {
    const found = new Map();
    for (const [status, id] of Object.entries(tajStatuses)) {
      const orders = await source.byStatus(id);
      // An empty or wrong answer must not change anything: it is far more likely a Taj ERP problem
      if ((!orders.length && !rare) || orders.some((o) => o.status !== status)) throw new Error(`The Taj ERP did not give the "${status}" orders`);
      orders.forEach((o) => found.set(o.orderNumber, o)); // completed while reading: the later list wins
    }
    await saveOrders([...found.values()]);
    // In one of these statuses here but no longer there: ask for their status now
    const left = await TajSocietyOrder.distinct('orderNumber', {
      status: { $in: namesOf[''] }, removedFromTajAt: null, orderNumber: { $nin: [...found.keys()] }
    });
    for (const n of left) await source.byNumber(n);
    return found.size;
  };
  const { run: read, refreshIfOld } = backgroundCopy({ list, freshMs: 60 * 60 * 1000, read: readTajOrders });

  /** view: 'all' (in progress), 'history' (every request, as in the Taj ERP; state narrows it), or a step number 0-2 (waiting at that step) */
  const listRequests = async ({ view, state = '', order = '', customer = '', page, limit }) => {
    const own = { all: { state: 'in_progress' }, history: state ? { state } : {} }[view] || { state: 'in_progress', stage: view };
    const statuses = { all: namesOf.in_progress, history: namesOf[state] }[view] || []; // the step pages: Taj does not say the step
    const [mine, tajOrders, known] = await Promise.all([
      TajSocietyOrderRequest.find({ kind, ...own }).select(HIDDEN).sort({ createdAt: -1 }).lean(),
      statuses.length
        ? TajSocietyOrder.find({ status: { $in: statuses }, removedFromTajAt: null }).select('orderNumber orderCode customerName status')
          .sort({ orderNumber: -1 }).lean()
        : [],
      statuses.length ? TajSocietyOrderRequest.distinct('orderNumber', { kind, state: { $ne: 'deleted' } }) : []
    ]);
    // An order with a request in Tovus is shown once, with that request
    const inTovus = new Set(known);
    const fromTaj = tajOrders.filter((o) => !inTovus.has(o.orderNumber)).map(({ status, ...o }) => ({
      ...o, source: 'taj', tajStatus: status, state: status in completed ? 'completed' : 'in_progress'
    }));
    const words = customer.toLowerCase().split(/\s+/).filter(Boolean);
    const rows = [
      ...mine.map((b) => ({ ...b, source: 'tovus' })),
      ...fromTaj.filter((r) => r.state === 'in_progress'),
      ...fromTaj.filter((r) => r.state === 'completed')
    ].filter((r) => (!order || r.orderCode.includes(order)) && words.every((w) => (r.customerName || '').toLowerCase().includes(w)));
    return {
      requests: rows.slice((page - 1) * limit, page * limit),
      total: rows.length,
      inTovus: rows.filter((r) => r.source === 'tovus').length,
      steps
    };
  };

  const create = async (body, user) => {
    const code = typed(body?.order, 'order code', 20);
    if (!/^\d{1,9}$/.test(code)) throw refuse(400, 'Enter the order code');
    const narration = typed(body?.narration, 'notes', 2000);
    if (!narration) throw refuse(400, 'Enter the notes');
    const amount = (hasAmount && typed(body?.amount, 'amount', 20)) || '0';
    if (!/^-?\d{1,12}(\.\d{1,2})?$/.test(amount)) throw refuse(400, 'Enter the premium or discount as an amount');

    const orderNumber = Number(code);
    const find = () => TajSocietyOrder.findOne({ orderNumber }).lean();
    let order = await find();
    if (!order && await fetchMissingOrders({ order: code })) order = await find();
    if (!order) throw refuse(404, 'Sales order not found');
    if (order.status in completed || await TajSocietyOrderRequest.exists({ kind, orderNumber, state: 'completed' })) {
      throw refuse(409, `The ${kind} of order ${order.orderCode} is already completed`);
    }
    const merger = await TajSocietyMerger.findOne({ 'orders.orderNumber': orderNumber, holdsOrders: true }).select('requestNumber state').lean();
    if (merger) throw refuse(409, `Order ${order.orderCode} is in merger request TM-${merger.requestNumber} (${merger.state})`);
    const extra = await prepare(body, order);
    try {
      return await TajSocietyOrderRequest.create({
        ...extra,
        kind,
        orderNumber,
        orderCode: order.orderCode || code,
        customerName: order.customerName,
        customerCode: order.customerCode,
        premiumAmount: Number(amount) || 0,
        narration,
        createdBy: user._id,
        createdByName: nameOf(user)
      });
    } catch (err) {
      if (err.code !== 11000) throw err;
      const open = await TajSocietyOrderRequest.findOne({ orderNumber, state: 'in_progress' }).select('kind').lean();
      throw refuse(409, `Order ${order.orderCode} already has a ${open?.kind || kind} request in progress`);
    }
  };

  const openRequest = async (id) => {
    const found = mongoose.isValidObjectId(id) ? await TajSocietyOrderRequest.findOne({ _id: id, kind }).lean() : null;
    if (!found) throw refuse(404, `This ${kind} request does not exist`);
    if (found.state !== 'in_progress') throw refuse(409, `This ${kind} request is already ${found.state}`);
    return found;
  };

  /** step = the step the person approved on their screen, so a double click or an old page cannot approve the next one */
  const approve = async (id, body, user) => {
    const step = body?.step;
    if (!Number.isInteger(step) || !steps[step]) throw refuse(400, 'The approval step is missing');
    const note = typed(body.note, 'note', 500);
    const now = new Date();
    const last = step === steps.length - 1;
    await openRequest(id);
    const saved = await TajSocietyOrderRequest.findOneAndUpdate(
      { _id: id, kind, state: 'in_progress', stage: step },
      {
        $set: { stage: step + 1, ...(last ? { state: 'completed', closedAt: now } : {}) },
        $push: { approvals: { by: user._id, byName: nameOf(user), at: now, note } }
      },
      { new: true }
    ).select(HIDDEN).lean();
    if (!saved) throw refuse(409, `This request is no longer waiting for ${steps[step]}. Load the page again.`);
    return saved;
  };

  /** Stays in the history */
  const remove = async (id, body, user) => {
    const deleteReason = typed(body?.reason, 'reason', 500);
    await openRequest(id);
    const done = await TajSocietyOrderRequest.updateOne(
      { _id: id, kind, state: 'in_progress' },
      { $set: { state: 'deleted', closedAt: new Date(), deletedBy: user._id, deletedByName: nameOf(user), deleteReason } }
    );
    if (!done.modifiedCount) throw refuse(409, `This ${kind} request was just completed or deleted. Load the page again.`);
  };

  return { read, refreshIfOld, list: listRequests, create, approve, remove };
};

module.exports = {
  buybacks: orderRequests({
    kind: 'buyback',
    list: 'society_buybacks',
    steps: ['Transfer Manager', 'Finance', 'Finance Manager'],
    hasAmount: true,
    inProgress: { 'Buyback Inprogress': 8 },
    completed: { 'Buyback completed': 9 }
  }),
  cancellations: orderRequests({
    kind: 'cancellation',
    list: 'society_cancellations',
    steps: ['Transfer Supervisor', 'Finance', 'Finance Supervisor'],
    inProgress: { 'Cancellation Inprogress': 10 },
    completed: { CANCELLED: 4, 'Cancel/Refund': 14 }
  }),
  // Not seen in use in the Taj ERP (no order had these statuses on 20 Dec 2026), and it has none for a finished one
  upgrades: orderRequests({
    kind: 'upgrade',
    list: 'society_upgrades',
    steps: ['Transfer Supervisor', 'Finance'],
    prepare: async (body, order) => ({ change: await changeOf(body, order) }),
    rare: true,
    inProgress: { 'Upgrade Inprogress': 11, 'Downgrade Inprogress': 12 },
    completed: {}
  })
};

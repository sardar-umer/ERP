/**
 * Requests on sales orders that go through approvals: buyback, cancellation, and upgrade or downgrade.
 * Created and approved in Tovus; nothing is written to the Taj ERP. Orders the Taj ERP itself has in that state are
 * listed with them, but its API gives only their status: no narration, date or approval step.
 * Once society payments are kept in Tovus, a buyback or cancellation is carried out here too (tajSocietyClosings.js), and
 * nothing is read from the Taj ERP any more.
 */
const mongoose = require('mongoose');
const TajSocietyOrderRequest = require('../models/tajResidencia/TajSocietyOrderRequest');
const TajSocietyOrder = require('../models/tajResidencia/TajSocietyOrder');
const TajSocietyMerger = require('../models/tajResidencia/TajSocietyMerger');
const { fetchMissingOrders, ordersByStatus, saveOrders } = require('./tajSocietyOrderSync');
const backgroundCopy = require('./tajBackgroundCopy');
const { changeOf } = require('./tajSocietyUpgrades');
const { paymentsInTovus } = require('./tajSocietyMaster');
const closings = require('./tajSocietyClosings');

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
  const isOn = () => paymentsInTovus() && Object.hasOwn(closings.KINDS, kind);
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
  const listRequests = async ({ view, state = '', order = '', customer = '', page, limit, user }) => {
    const on = isOn();
    const own = on && typeof view === 'number' ? { state: 'in_progress' } : { all: { state: 'in_progress' }, history: state ? { state } : {} }[view] || { state: 'in_progress', stage: view };
    const statuses = { all: namesOf.in_progress, history: namesOf[state] }[view] || []; // the step pages: Taj does not say the step
    const [mine, tajOrders, known] = await Promise.all([
      TajSocietyOrderRequest.find({ kind, ...own }).select(HIDDEN).sort({ createdAt: -1 }).lean(),
      statuses.length
        ? TajSocietyOrder.find({ status: { $in: statuses }, removedFromTajAt: null }).select('orderNumber orderCode customerName status')
          .sort({ orderNumber: -1 }).lean()
        : [],
      statuses.length ? TajSocietyOrderRequest.distinct('orderNumber', { kind, state: { $ne: 'deleted' } }) : []
    ]);
    const shownOwn = on && typeof view === 'number' ? await closings.withApproval(kind, mine, user, view) : mine;
    // An order with a request in Tovus is shown once, with that request
    const inTovus = new Set(known);
    const fromTaj = tajOrders.filter((o) => !inTovus.has(o.orderNumber)).map(({ status, ...o }) => ({
      ...o, source: 'taj', tajStatus: status, state: status in completed ? 'completed' : 'in_progress'
    }));
    const words = customer.toLowerCase().split(/\s+/).filter(Boolean);
    const rows = [
      ...shownOwn.map((b) => ({ ...b, source: 'tovus' })),
      ...fromTaj.filter((r) => r.state === 'in_progress'),
      ...fromTaj.filter((r) => r.state === 'completed')
    ].filter((r) => (!order || r.orderCode.includes(order)) && words.every((w) => (r.customerName || '').toLowerCase().includes(w)));
    let requests = rows.slice((page - 1) * limit, page * limit);
    if (on) {
      const taj = requests.filter((r) => r.source === 'taj');
      const [full, notes] = await Promise.all([
        typeof view === 'number' ? shownOwn : closings.withApproval(kind, requests.filter((r) => r.source === 'tovus'), user),
        closings.tajNotes(kind, taj.map((r) => r.orderCode))
      ]);
      const byId = new Map(full.map((r) => [String(r._id), r]));
      requests = requests.map((r) => (r.source === 'taj' ? { ...r, taj: notes.get(r.orderCode) || null } : { ...byId.get(String(r._id)), source: 'tovus' }));
    }
    return {
      on,
      requests,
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
    const amount = (hasAmount && typed(typeof body?.amount === 'number' ? String(body.amount) : body?.amount, 'amount', 20)) || '0';
    if (!/^-?\d{1,12}(\.\d{1,2})?$/.test(amount)) throw refuse(400, 'Enter the premium or discount as an amount');

    const orderNumber = Number(code);
    const find = () => TajSocietyOrder.findOne({ orderNumber }).lean();
    let order = await find();
    if (!order && !paymentsInTovus() && await fetchMissingOrders({ order: code })) order = await find();
    if (!order) throw refuse(404, 'Sales order not found');
    if (order.status in completed || (!isOn() && await TajSocietyOrderRequest.exists({ kind, orderNumber, state: 'completed' }))) {
      throw refuse(409, `The ${kind} of order ${order.orderCode} is already completed`);
    }
    const merger = await TajSocietyMerger.findOne({ 'orders.orderNumber': orderNumber, holdsOrders: true, ...(isOn() ? { state: 'pending' } : {}) }).select('requestNumber state').lean();
    if (merger) throw refuse(409, `Order ${order.orderCode} is in merger request TM-${merger.requestNumber} (${merger.state})`);
    const extra = await prepare(body, order);
    if (isOn()) {
      await closings.checkOrder(kind, order);
      if (Number(amount) < -1e11) throw refuse(400, 'Enter the premium or discount as an amount');
      extra.previousStatus = await closings.statusBefore(kind, order);
      if (kind === 'cancellation') {
        if (typeof body?.refund !== 'boolean') throw refuse(400, 'Choose whether the customer gets the money back');
        extra.refund = body.refund;
        extra.penalty = body.refund ? closings.amountIn(body.penalty === '' || body.penalty === undefined ? 0 : body.penalty, 'the penalty') : 0;
      }
    }
    try {
      const saved = await TajSocietyOrderRequest.create({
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
      if (isOn()) await closings.sendNew(kind, saved._id, user);
      return saved;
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
    if (isOn()) throw refuse(409, 'This is approved in the Approval Master now. Load the page again.');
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
    if (isOn()) { await closings.withdraw(kind, id, body, user); return; }
    const deleteReason = typed(body?.reason, 'reason', 500);
    await openRequest(id);
    const done = await TajSocietyOrderRequest.updateOne(
      { _id: id, kind, state: 'in_progress' },
      { $set: { state: 'deleted', closedAt: new Date(), deletedBy: user._id, deletedByName: nameOf(user), deleteReason } }
    );
    if (!done.modifiedCount) throw refuse(409, `This ${kind} request was just completed or deleted. Load the page again.`);
  };

  const act = (work) => async (id, body, user) => {
    closings.mustBeOn();
    await openOrDone(id);
    await work(kind, id, body, user);
  };
  const openOrDone = async (id) => {
    if (!Object.hasOwn(closings.KINDS, kind) || !mongoose.isValidObjectId(id) || !await TajSocietyOrderRequest.exists({ _id: id, kind })) throw refuse(404, `This ${kind} request does not exist`);
  };

  return {
    send: act((k, id, body, user) => closings.send(k, id, user)),
    finish: act((k, id, body, user) => closings.finish(k, id, user)),
    settle: act(closings.settle),
    cheques: act(closings.saveCheques),
    read,
    refreshIfOld: (options) => (paymentsInTovus() ? null : refreshIfOld(options)),
    list: listRequests,
    create,
    approve,
    remove
  };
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

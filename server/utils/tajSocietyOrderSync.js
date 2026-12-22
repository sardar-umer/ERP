/**
 * Society Management sales orders: Taj ERP → Tovus (read only on the Taj ERP side).
 *
 * The Taj ERP's order list is slow (100 orders take up to 15 seconds, all of them never answer), but one order
 * by its number is quick. So there are two jobs, each with its own lock:
 *  - new orders: the newest few from the list, then any number skipped in between
 *  - reading: one order at a time, in this order
 *      1. first read of the main range (100000 and up), newest first
 *      2. re-check of orders already here, longest ago first (status changes)
 *      3. price, installments and payments of orders that have no copy yet, newest first
 *      4. one scan of the numbers below 100000, where only a few old orders exist
 *      5. price, installments and payments again, longest ago first (new payments)
 * Reading keeps its place, so it goes on where it stopped after a restart.
 */
const crypto = require('crypto');
const TajSocietyOrder = require('../models/tajResidencia/TajSocietyOrder');
const TajErpSyncState = require('../models/tajResidencia/TajErpSyncState');
const { callTajProcedure } = require('./tajErpApi');
const { tajOrderCode, text, parseDay } = require('./tajErpValues');
const { copyOrderDetail } = require('./tajSocietyOrderDetail');
const { paymentsInTovus, refuseTajCopy } = require('./tajSocietyMaster');
const { planCodeOf } = require('./tajSocietyOrderPlans');

const PROCEDURE = 'SP_CRM_GetOrdersList';
const NEW_LIST = 'society_orders_new';
const READ_LIST = 'society_orders_read';
const MAIN_FROM = 100000;
const FIRST_ROWS = 100;
const NEW_ROWS = 10;
const BATCH = 25;
const STALE_MS = 15 * 60 * 1000; // longer than the slowest batch with retries
const RECHECK_AFTER_MS = 18 * 60 * 60 * 1000;
const MAX_FAILS_IN_A_ROW = 5;
const MAX_MISSES_IN_A_ROW = 25;
const MISSES_TO_REMOVE = 2;
const MAX_EMPTY_DETAILS_IN_A_ROW = 25;
const DETAIL_BATCH = 10;
const RETRY_FIRST = new Date(0); // detailAt of an order whose copy failed: first in line at the next refresh

const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const mapOrder = (r) => {
  const orderNumber = Number(text(r?.OrderCode));
  if (!Number.isInteger(orderNumber) || orderNumber <= 0) return null;
  const doc = {
    orderNumber,
    orderCode: text(r.OrderCode),
    status: text(r.StatusName),
    orderDate: parseDay(r.OrderDate),
    createdDate: parseDay(r.CreatedDate),
    customerName: text(r.CustomerFullName),
    customerCode: text(r.CustomerCode),
    cnic: text(r.CNIC),
    cnicDigits: text(r.CNIC).replace(/\D/g, ''),
    block: text(r.CatalogueTitle),
    blockCode: text(r.CatalogueCode),
    itemCode: text(r.ItemCode),
    orderType: text(r.OrderType),
    plotSize: text(r.PlotSize),
    plotNumber: text(r.PlotNumber),
    paymentPlan: text(r.PaymentPlan),
    installmentCount: Number(r.InstCount) || 0,
    agentName: text(r.AgentName),
    isAssociate: r.IsAssociate === true,
    comments: text(r.Comments)
  };
  doc.sourceHash = crypto.createHash('sha1').update(JSON.stringify(doc)).digest('hex');
  return doc;
};

const callOrders = async (parameters, timeout) => {
  const { rows } = await callTajProcedure(PROCEDURE, {
    OrderCode: '', CustomerName: '', CNIC: '', CustomerID: 0, PlotCode: '', StatusID: 0, AgentID: 0, NoOfReccords: 100, MyUserID: 1, ...parameters
  }, { timeout });
  return rows;
};

/** Where the orders come from; tests replace it */
const tajSource = {
  newest: (count) => callOrders({ NoOfReccords: count }, 120000),
  byCustomer: (name) => callOrders({ CustomerName: name }, 45000),
  byNumber: (number) => callOrders({ OrderCode: tajOrderCode(number) }, 20000),
  detail: (number) => copyOrderDetail(number),
  pauseMs: 50,
  retryMs: 2000
};

/** One order by number: mapped order, or null when the Taj ERP has no such order */
const readOrder = async (source, number) => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const rows = await source.byNumber(number);
      const row = rows.find((r) => Number(text(r.OrderCode)) === number);
      if (rows.length && !row) throw new Error(`Taj ERP answered order ${number} with another order`);
      return row ? mapOrder(row) : null;
    } catch (err) {
      if (attempt >= 3) throw err;
      await sleep(source.retryMs * attempt);
    }
  }
};

/** Save orders that were read. Returns { added, updated }. */
const saveOrders = async (docs) => {
  if (!docs.length || paymentsInTovus()) return { added: 0, updated: 0 };
  const existing = await TajSocietyOrder.find({ orderNumber: { $in: docs.map((d) => d.orderNumber) } })
    .select('orderNumber sourceHash').lean();
  const known = new Map(existing.map((e) => [e.orderNumber, e.sourceHash]));
  const now = new Date();
  await TajSocietyOrder.bulkWrite(docs.map((doc) => ({
    updateOne: {
      filter: { orderNumber: doc.orderNumber },
      update: {
        $set: { ...doc, checkedAt: now, missCount: 0, removedFromTajAt: null },
        $setOnInsert: { planCode: planCodeOf(doc.orderNumber) } // orders already here: linkOrderPlans
      },
      upsert: true
    }
  })), { ordered: false });
  return {
    added: docs.filter((d) => !known.has(d.orderNumber)).length,
    updated: docs.filter((d) => known.has(d.orderNumber) && known.get(d.orderNumber) !== d.sourceHash).length
  };
};

/** An order that was here is not in the Taj ERP: hidden only after it was missing twice in separate checks */
const markMissing = async (number) => {
  const now = new Date();
  await TajSocietyOrder.updateOne({ orderNumber: number }, [{
    $set: {
      checkedAt: now,
      missCount: { $add: [{ $ifNull: ['$missCount', 0] }, 1] },
      removedFromTajAt: {
        $cond: [
          { $gte: [{ $add: [{ $ifNull: ['$missCount', 0] }, 1] }, MISSES_TO_REMOVE] },
          { $ifNull: ['$removedFromTajAt', now] },
          null
        ]
      }
    }
  }]);
};

/** staleMs: a job that shows life more often is known to be dead sooner */
const isAlive = (s, staleMs = STALE_MS) => Boolean(s?.running && s.heartbeatAt && Date.now() - s.heartbeatAt.getTime() < staleMs);

const lock = async (list, staleMs = STALE_MS) => {
  await TajErpSyncState.updateOne({ list }, { $setOnInsert: { list } }, { upsert: true });
  const runId = crypto.randomUUID();
  const now = new Date();
  const state = await TajErpSyncState.findOneAndUpdate(
    { list, $or: [{ running: { $ne: true } }, { heartbeatAt: { $lt: new Date(Date.now() - staleMs) } }, { heartbeatAt: null }] },
    { $set: { running: true, runningSince: now, heartbeatAt: now, runId } },
    { new: true }
  );
  if (!state) return null;
  const update = async (set) => {
    const r = await TajErpSyncState.updateOne({ list, runId }, { $set: { heartbeatAt: new Date(), ...set } });
    if (!r.matchedCount) throw new Error('Another order sync took over');
  };
  return { state, startedAt: now, update, release: (set) => update({ running: false, runningSince: null, ...set }) };
};

/** New orders: newest few, then the numbers between them and the highest one already here. onLocked: called once it has started */
async function runNewOrders({ trigger = 'manual', source = tajSource, onLocked = () => {} } = {}) {
  refuseTajCopy();
  const run = await lock(NEW_LIST);
  if (!run) throw httpError(409, 'New orders are already being read. Try again in a minute.');
  onLocked();
  try {
    const highest = run.state.cursor?.highest || 0;
    const docs = (await source.newest(highest ? NEW_ROWS : FIRST_ROWS)).map(mapOrder).filter(Boolean);
    if (!docs.length) throw httpError(502, 'The Taj ERP returned no orders; nothing was changed');
    const totals = await saveOrders(docs);
    const numbers = docs.map((d) => d.orderNumber);
    const newest = Math.max(...numbers);
    if (highest) {
      const got = new Set(numbers);
      for (let n = highest + 1; n < newest; n += 1) {
        if (!got.has(n)) {
          const doc = await readOrder(source, n);
          const saved = await saveOrders(doc ? [doc] : []);
          totals.added += saved.added;
          totals.updated += saved.updated;
          if (n % BATCH === 0) await run.update({ 'cursor.highest': n });
          await sleep(source.pauseMs);
        }
      }
    }
    const finishedAt = new Date();
    const lastRun = { trigger, startedAt: run.startedAt, finishedAt, ...totals };
    await run.release({ cursor: { highest: Math.max(highest, newest) }, lastSuccessAt: finishedAt, lastError: null, lastRun });
    return lastRun;
  } catch (err) {
    await run.release({ lastError: err.message }).catch(() => {});
    throw err;
  }
}

/**
 * Read orders one at a time until done or `until` (Date).
 * firstReadOnly: stop after the main range (what "Sync now" does); otherwise also re-check and scan old numbers.
 */
async function runOrderReading({ trigger = 'manual', until = null, firstReadOnly = false, source = tajSource } = {}) {
  refuseTajCopy();
  const highest = (await TajErpSyncState.findOne({ list: NEW_LIST }).lean())?.cursor?.highest;
  if (!highest) throw httpError(400, 'Read the newest orders first');
  const run = await lock(READ_LIST);
  if (!run) throw httpError(409, 'Orders are already being read.');

  const cursor = {
    mainNext: highest, mainDoneAt: null, oldNext: MAIN_FROM - 1, oldDoneAt: null, failed: [], ...(run.state.cursor || {})
  };
  const totals = { read: 0, added: 0, updated: 0, missing: 0, details: 0, detailsFailed: 0 };
  const inTime = () => !until || Date.now() < until.getTime();
  let failsInRow = 0;
  let missesInRow = 0;

  /** Read a batch; known = these orders are already here, so a missing one counts as removed */
  const readBatch = async (numbers, { known = false } = {}) => {
    const docs = [];
    const missing = [];
    const failed = [];
    for (const n of numbers) {
      try {
        const doc = await readOrder(source, n);
        failsInRow = 0;
        if (doc) {
          docs.push(doc);
          missesInRow = 0;
        } else if (known) {
          missing.push(n);
          missesInRow += 1;
          if (missesInRow >= MAX_MISSES_IN_A_ROW) throw httpError(502, 'The Taj ERP stopped returning orders that exist; reading stopped');
        }
      } catch (err) {
        if (err.statusCode === 502 && missesInRow >= MAX_MISSES_IN_A_ROW) throw err;
        failed.push(n);
        failsInRow += 1;
        // The place is kept at the start of this batch, so nothing is skipped
        if (failsInRow >= MAX_FAILS_IN_A_ROW) throw httpError(502, `Reading stopped, it goes on later. ${err.message}`);
      }
      await sleep(source.pauseMs);
    }
    const saved = await saveOrders(docs);
    for (const n of missing) await markMissing(n);
    cursor.failed = [...new Set([...cursor.failed.filter((n) => !numbers.includes(n)), ...failed])].slice(-500);
    totals.read += docs.length;
    totals.added += saved.added;
    totals.updated += saved.updated;
    totals.missing += missing.length;
  };
  const save = (progress) => run.update({ cursor, progress });

  /** Copy price, installments and payments of the orders in `filter`, until none is left or time is up */
  const copyDetails = async (stage, filter, sort, failedAt) => {
    const total = await TajSocietyOrder.countDocuments(filter);
    let done = 0;
    let emptyInRow = 0;
    failsInRow = 0;
    while (inTime()) {
      const batch = await TajSocietyOrder.find(filter).sort(sort).limit(DETAIL_BATCH).select('orderNumber').lean();
      if (!batch.length) break;
      for (const { orderNumber } of batch) {
        if (!inTime()) break;
        try {
          const { empty } = await source.detail(orderNumber); // also sets the order's detailAt
          failsInRow = 0;
          emptyInRow = empty ? emptyInRow + 1 : 0;
          totals.details += 1;
        } catch (err) {
          failsInRow += 1;
          if (failsInRow >= MAX_FAILS_IN_A_ROW) throw httpError(502, `Copying installments stopped, it goes on the next night. ${err.message}`);
          totals.detailsFailed += 1;
          await TajSocietyOrder.updateOne({ orderNumber }, { $set: { detailAt: failedAt() } });
          await sleep(source.retryMs);
        }
        if (emptyInRow >= MAX_EMPTY_DETAILS_IN_A_ROW) throw httpError(502, 'The Taj ERP stopped returning installments; copying stopped');
        done += 1;
        await sleep(source.pauseMs);
      }
      await save({ stage, done, total });
    }
  };

  try {
    // 1. Main range, newest first; orders already here are skipped
    const mainTotal = highest - MAIN_FROM + 1;
    while (!cursor.mainDoneAt && inTime()) {
      const from = Math.max(MAIN_FROM, cursor.mainNext - BATCH + 1);
      const numbers = [];
      for (let n = cursor.mainNext; n >= from; n -= 1) numbers.push(n);
      const here = new Set(await TajSocietyOrder.distinct('orderNumber', { orderNumber: { $gte: from, $lte: cursor.mainNext } }));
      await readBatch(numbers.filter((n) => !here.has(n)));
      cursor.mainNext = from - 1;
      if (cursor.mainNext < MAIN_FROM) cursor.mainDoneAt = new Date();
      await save({ stage: 'first', done: highest - cursor.mainNext, total: mainTotal });
    }

    if (cursor.mainDoneAt && !firstReadOnly) {
      // Numbers that failed earlier
      if (cursor.failed.length && inTime()) await readBatch([...cursor.failed]);

      // 2. Re-check, longest ago first
      const due = { checkedAt: { $lt: new Date(Date.now() - RECHECK_AFTER_MS) }, removedFromTajAt: null };
      const dueTotal = await TajSocietyOrder.countDocuments(due);
      let checked = 0;
      while (inTime()) {
        const batch = await TajSocietyOrder.find(due).sort({ checkedAt: 1 }).limit(BATCH).select('orderNumber').lean();
        if (!batch.length) break;
        const numbers = batch.map((o) => o.orderNumber);
        await readBatch(numbers, { known: true });
        // Failed ones wait in cursor.failed; they must not come back in this loop
        const still = numbers.filter((n) => cursor.failed.includes(n));
        if (still.length) await TajSocietyOrder.updateMany({ orderNumber: { $in: still } }, { $set: { checkedAt: new Date() } });
        checked += numbers.length;
        await save({ stage: 'recheck', done: checked, total: dueTotal });
      }

      // 3. Installments and payments of orders without a copy
      await copyDetails('details', { detailAt: null, removedFromTajAt: null }, { orderNumber: -1 }, () => RETRY_FIRST);

      // 4. Old numbers, once
      while (!cursor.oldDoneAt && inTime()) {
        const from = Math.max(1, cursor.oldNext - BATCH + 1);
        const numbers = [];
        for (let n = cursor.oldNext; n >= from; n -= 1) numbers.push(n);
        await readBatch(numbers);
        cursor.oldNext = from - 1;
        if (cursor.oldNext < 1) cursor.oldDoneAt = new Date();
        await save({ stage: 'old', done: MAIN_FROM - 1 - cursor.oldNext, total: MAIN_FROM - 1 });
      }

      // 5. Copies read longest ago (a failed one waits for the next night)
      const staleBefore = new Date(Date.now() - RECHECK_AFTER_MS);
      await copyDetails('details_refresh', { detailAt: { $lt: staleBefore }, removedFromTajAt: null }, { detailAt: 1 }, () => new Date());
    }

    const finishedAt = new Date();
    const lastRun = { trigger, startedAt: run.startedAt, finishedAt, ...totals };
    await run.release({ cursor, progress: null, lastSuccessAt: finishedAt, lastError: null, lastRun });
    return lastRun;
  } catch (err) {
    await run.release({ cursor, progress: null, lastError: err.message }).catch(() => {});
    throw err;
  }
}

const readByStatus = async (statusId) => {
  const limit = 10000;
  const rows = await callOrders({ StatusID: statusId, NoOfReccords: limit }, 10 * 60 * 1000);
  if (rows.length >= limit) throw new Error('The Taj ERP has more orders with this status than can be read at once');
  return rows.map(mapOrder).filter(Boolean);
};

let lastStatusRead = Promise.resolve();
/** All orders of one status (Taj ERP's StatusID). Slow: about 80 seconds for 800 orders; one at a time, calls together are much slower */
const ordersByStatus = (statusId) => {
  const read = lastStatusRead.then(() => readByStatus(statusId));
  lastStatusRead = read.catch(() => {});
  return read;
};

/**
 * After a server restart: a first read that was started and not finished goes on at once.
 * This server is the only one that reads (one process), so a lock left by the old process is freed; if that process
 * is still alive it notices that its run was taken over and stops.
 */
async function resumeFirstRead({ source = tajSource } = {}) {
  const state = await TajErpSyncState.findOne({ list: READ_LIST }).lean();
  if (!state || state.cursor?.mainDoneAt) return null;
  await TajErpSyncState.updateOne({ list: READ_LIST }, { $set: { heartbeatAt: null } });
  return runOrderReading({ trigger: 'restart', firstReadOnly: true, source });
}

/**
 * Orders that are not in Tovus yet, asked from the Taj ERP directly and saved: one by its number, or by customer name.
 * Returns how many were found.
 */
async function fetchMissingOrders({ order = '', customer = '' }, { source = tajSource } = {}) {
  if (paymentsInTovus()) return 0;
  let docs = [];
  if (/^\d{1,9}$/.test(order)) {
    const doc = await readOrder(source, Number(order));
    docs = doc ? [doc] : [];
  } else if (customer) {
    docs = (await source.byCustomer(customer)).map(mapOrder).filter(Boolean);
  }
  try {
    await saveOrders(docs);
  } catch (err) {
    if (err.code !== 11000) throw err; // the same order was saved by another request a moment ago
  }
  return docs.length;
}

async function getOrderSyncStatus() {
  const [rows, ordersTotal, detailsCopied] = await Promise.all([
    TajErpSyncState.find({ list: { $in: [NEW_LIST, READ_LIST] } }).lean(),
    TajSocietyOrder.countDocuments({ removedFromTajAt: null }),
    TajSocietyOrder.countDocuments({ removedFromTajAt: null, detailAt: { $gt: RETRY_FIRST } })
  ]);
  const n = rows.find((r) => r.list === NEW_LIST);
  const r = rows.find((x) => x.list === READ_LIST);
  return {
    checkingNew: isAlive(n),
    reading: isAlive(r),
    progress: isAlive(r) ? r.progress : null,
    firstReadStarted: Boolean(r),
    firstReadDone: paymentsInTovus() || Boolean(r?.cursor?.mainDoneAt), // the Tovus master has nothing left to copy
    ordersTotal,
    detailsCopied, // orders whose price, installments and payments are in Tovus
    lastSuccessAt: n?.lastSuccessAt || null,
    lastRun: n?.lastRun || null,
    lastError: n?.lastError || r?.lastError || null
  };
}

module.exports = {
  runNewOrders, runOrderReading, resumeFirstRead, fetchMissingOrders, getOrderSyncStatus, ordersByStatus, saveOrders, mapOrder, lock, isAlive, NEW_LIST, READ_LIST
};

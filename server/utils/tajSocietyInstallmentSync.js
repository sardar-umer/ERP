/**
 * Installments of every society order, Taj ERP → Tovus, for the surcharge page.
 * Much quicker than the full copy of an order (one call instead of four): 1 to 3 hours for all orders.
 * Reads the orders without a copy first, then the ones read longest ago, so a run that is cut off goes on where it was.
 */
const TajSocietyOrder = require('../models/tajResidencia/TajSocietyOrder');
const TajErpSyncState = require('../models/tajResidencia/TajErpSyncState');
const { copyInstallments } = require('./tajSocietyOrderDetail');
const { refuseTajCopy } = require('./tajSocietyMaster');
const { lock, isAlive, getOrderSyncStatus } = require('./tajSocietyOrderSync');

const LIST = 'society_installments_read';
const BATCH = 25;
const MAX_FAILS_IN_A_ROW = 5;
const MAX_EMPTY_IN_A_ROW = 40;
const CONTINUE_WITHIN_MS = 12 * 60 * 60 * 1000;

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const tajSource = {
  installments: (orderNumber) => copyInstallments(orderNumber),
  // While the first read of the orders runs, more orders are on their way
  moreComing: async () => {
    const s = await getOrderSyncStatus();
    return s.reading && !s.firstReadDone;
  },
  pauseMs: 30,
  retryMs: 2000,
  waitMs: 20000
};

/** Read until every order has a copy newer than the start of this round, or `until`. onLocked: called once it has started */
async function runInstallmentReading({ trigger = 'manual', until = null, fresh = false, source = tajSource, onLocked = () => {} } = {}) {
  refuseTajCopy();
  const run = await lock(LIST);
  if (!run) throw Object.assign(new Error('Installments are already being read.'), { statusCode: 409 });
  onLocked();
  // An unfinished round goes on; otherwise everything is read again
  const open = run.state.cursor?.before;
  const before = !fresh && open && Date.now() - open.getTime() < CONTINUE_WITHIN_MS ? open : run.startedAt;
  const failed = [];
  const left = () => ({
    removedFromTajAt: null,
    orderNumber: { $nin: failed },
    $or: [{ installmentsAt: null }, { installmentsAt: { $lt: before } }]
  });
  let read = 0;
  let failsInRow = 0;
  let emptyInRow = 0;
  try {
    await run.update({ cursor: { before } });
    while (!until || Date.now() < until.getTime()) {
      const batch = await TajSocietyOrder.find(left()).sort({ installmentsAt: 1, orderNumber: -1 }).limit(BATCH).select('orderNumber').lean();
      if (!batch.length) {
        if (!await source.moreComing()) break;
        await run.update({});
        await sleep(source.waitMs);
      }
      for (const { orderNumber } of batch) {
        try {
          const { empty } = await source.installments(orderNumber);
          failsInRow = 0;
          emptyInRow = empty ? emptyInRow + 1 : 0;
          read += 1;
        } catch (err) {
          failsInRow += 1;
          failed.push(orderNumber);
          if (failsInRow >= MAX_FAILS_IN_A_ROW) throw new Error(`Reading installments stopped. ${err.message}`);
          await sleep(source.retryMs);
        }
        if (emptyInRow >= MAX_EMPTY_IN_A_ROW) throw new Error('The Taj ERP stopped returning installments; reading stopped');
        await sleep(source.pauseMs);
      }
      const remaining = await TajSocietyOrder.countDocuments(left());
      await run.update({ progress: { done: read, total: read + remaining } });
    }
    const finishedAt = new Date();
    const done = !failed.length && !await TajSocietyOrder.exists(left()); // failed ones are tried again next time
    const lastRun = { trigger, startedAt: run.startedAt, finishedAt, read, failed: failed.length };
    await run.release({ cursor: done ? null : { before }, progress: null, lastSuccessAt: finishedAt, lastError: null, lastRun });
    return lastRun;
  } catch (err) {
    await run.release({ progress: null, lastError: err.message }).catch(() => {});
    throw err;
  }
}

/** After a server restart: a round that was cut off goes on */
async function resumeInstallmentReading({ source = tajSource } = {}) {
  const state = await TajErpSyncState.findOne({ list: LIST }).lean();
  if (!state?.cursor?.before) return null;
  await TajErpSyncState.updateOne({ list: LIST }, { $set: { heartbeatAt: null } });
  return runInstallmentReading({ trigger: 'restart', source });
}

async function getInstallmentStatus() {
  const [state, ordersTotal, ordersCopied] = await Promise.all([
    TajErpSyncState.findOne({ list: LIST }).lean(),
    TajSocietyOrder.countDocuments({ removedFromTajAt: null }),
    TajSocietyOrder.countDocuments({ removedFromTajAt: null, installmentsAt: { $ne: null } })
  ]);
  const reading = isAlive(state);
  return {
    reading,
    progress: reading ? state.progress : null,
    ordersTotal,
    ordersCopied,
    lastSuccessAt: state?.lastSuccessAt || null,
    lastError: reading ? null : state?.lastError || null
  };
}

module.exports = { runInstallmentReading, resumeInstallmentReading, getInstallmentStatus, LIST };

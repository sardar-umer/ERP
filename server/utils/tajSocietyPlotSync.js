/**
 * Street, category, list price and plot ID of every order that has a plot number, Taj ERP → Tovus, for the Inventory pages.
 * One call per order (the night job's full copy of an order takes four and reaches these orders later).
 * Only orders not read yet are read, so a run that is cut off goes on where it was.
 */
const TajSocietyOrder = require('../models/tajResidencia/TajSocietyOrder');
const TajErpSyncState = require('../models/tajResidencia/TajErpSyncState');
const { copyPlotDetails } = require('./tajSocietyOrderDetail');
const { refuseTajCopy } = require('./tajSocietyMaster');
const { lock, isAlive } = require('./tajSocietyOrderSync');

const LIST = 'society_plot_details';
const BATCH = 20;
const MAX_FAILS_IN_A_ROW = 5;
const MAX_EMPTY_IN_A_ROW = 40;

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const tajSource = { details: (orderNumber) => copyPlotDetails(orderNumber), pauseMs: 30, retryMs: 2000 };

const WITH_PLOT = { removedFromTajAt: null, plotNumber: { $nin: ['', null] } };
// detailAt is 1970 for an order whose full copy failed
const NOT_READ = { ...WITH_PLOT, plotAt: null, $or: [{ detailAt: null }, { detailAt: { $lte: new Date(0) } }] };

async function runPlotReading({ source = tajSource, onLocked = () => {} } = {}) {
  refuseTajCopy();
  const run = await lock(LIST);
  if (!run) throw Object.assign(new Error('The plot details are already being read.'), { statusCode: 409 });
  onLocked();
  const failed = [];
  let failsInRow = 0;
  let emptyInRow = 0;
  try {
    await run.update({ cursor: { started: run.startedAt } });
    for (;;) {
      const batch = await TajSocietyOrder.find({ ...NOT_READ, orderNumber: { $nin: failed } }).sort({ orderNumber: -1 }).limit(BATCH).select('orderNumber').lean();
      if (!batch.length) break;
      for (const { orderNumber } of batch) {
        try {
          const { empty } = await source.details(orderNumber);
          failsInRow = 0;
          emptyInRow = empty ? emptyInRow + 1 : 0;
        } catch (err) {
          failsInRow += 1;
          failed.push(orderNumber); // tried again the next time
          if (failsInRow >= MAX_FAILS_IN_A_ROW) throw new Error(`Reading the plot details stopped. ${err.message}`);
          await sleep(source.retryMs);
        }
        if (emptyInRow >= MAX_EMPTY_IN_A_ROW) throw new Error('The Taj ERP stopped returning order details; reading stopped');
        await sleep(source.pauseMs);
      }
      await run.update({});
    }
    await run.release({ cursor: null, lastSuccessAt: new Date(), lastError: failed.length ? `The Taj ERP did not give the plot details of ${failed.length} order${failed.length > 1 ? 's' : ''}.` : null });
  } catch (err) {
    await run.release({ cursor: null, lastError: err.message }).catch(() => {});
    throw err;
  }
}

/** After a server restart: a reading that was cut off goes on */
async function resumePlotReading(options) {
  const state = await TajErpSyncState.findOne({ list: LIST }).lean();
  if (!state?.cursor) return;
  await TajErpSyncState.updateOne({ list: LIST }, { $set: { heartbeatAt: null } });
  await runPlotReading(options);
}

async function getPlotReadingStatus() {
  const [state, total, left] = await Promise.all([
    TajErpSyncState.findOne({ list: LIST }).lean(), TajSocietyOrder.countDocuments(WITH_PLOT), TajSocietyOrder.countDocuments(NOT_READ)
  ]);
  const reading = isAlive(state);
  return { reading, total, read: total - left, lastError: reading ? null : state?.lastError || null };
}

module.exports = { runPlotReading, resumePlotReading, getPlotReadingStatus };

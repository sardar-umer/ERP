/**
 * A short Taj ERP list that is slow to read: pages show the Tovus copy at once, and it is read again in the background
 * when it is old. One read at a time, also with several people on the page.
 */
const TajErpSyncState = require('../models/tajResidencia/TajErpSyncState');
const { lock, isAlive } = require('./tajSocietyOrderSync');

const RETRY_AFTER_ERROR_MS = 60 * 1000;
// A read shows every 15 seconds that it is alive; one cut off by a server restart is known to be dead after a minute
const BEAT_MS = 15 * 1000;
const DEAD_AFTER_MS = 60 * 1000;

/** read(source): reads the list, saves it and returns how many there are; it throws when the answer is not to be trusted */
module.exports = ({ list, freshMs, read }) => {
  /** Returns null when another read is running. onLocked: called once it has started (or was refused) */
  const run = async ({ source, onLocked = () => {} } = {}) => {
    const held = await lock(list, DEAD_AFTER_MS);
    onLocked();
    if (!held) return null;
    const beat = setInterval(() => { held.update({}).catch(() => {}); }, BEAT_MS);
    try {
      const count = await read(source);
      await held.release({ lastSuccessAt: new Date(), lastError: null, cursor: null });
      return count;
    } catch (err) {
      await held.release({ lastError: err.message, cursor: { failedAt: new Date() } }).catch(() => {});
      throw err;
    } finally {
      clearInterval(beat);
    }
  };

  /** Starts a read when the copy is old (or `force`); returns the state of the copy */
  const refreshIfOld = async ({ force = false, source } = {}) => {
    const state = await TajErpSyncState.findOne({ list }).lean();
    const age = (d) => (d ? Date.now() - new Date(d).getTime() : Infinity);
    const old = age(state?.lastSuccessAt) > freshMs && age(state?.cursor?.failedAt) > RETRY_AFTER_ERROR_MS;
    const alive = isAlive(state, DEAD_AFTER_MS);
    const start = !alive && (force || old);
    if (start) {
      await new Promise((resolve) => {
        run({ source, onLocked: resolve }).catch((err) => {
          console.error(`${list}:`, err.message);
          resolve();
        });
      });
    }
    const refreshing = start || alive;
    return { refreshing, lastSuccessAt: state?.lastSuccessAt || null, lastError: refreshing ? null : state?.lastError || null };
  };

  return { run, refreshIfOld };
};

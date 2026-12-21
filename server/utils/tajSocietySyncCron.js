/**
 * Society Management from the Taj ERP (Asia/Karachi):
 *  - customers: newest every 15 minutes, everyone each night at 02:10
 *  - sales orders: new ones every 15 minutes; read one by one from 22:00 to 06:30 (see tajSocietyOrderSync)
 *  - installments of all orders from 19:00, 3 hours at most; what is left goes first the next day (surcharge page)
 * Runs on production by default; elsewhere only when TAJ_SOCIETY_SYNC_ENABLED=true.
 * TAJ_SOCIETY_SYNC_ENABLED=false turns it off everywhere. "Sync now" on the page works either way.
 */
const cron = require('node-cron');
const { runCustomerSync } = require('./tajSocietyCustomerSync');
const { runNewOrders, runOrderReading, resumeFirstRead, getOrderSyncStatus } = require('./tajSocietyOrderSync');
const { runInstallmentReading, resumeInstallmentReading } = require('./tajSocietyInstallmentSync');
const { resumePlotReading } = require('./tajSocietyPlotSync');
const { linkOrderPlans } = require('./tajSocietyOrderPlans');

const NIGHT_READ_MS = 8.5 * 60 * 60 * 1000;
const INSTALLMENT_READ_MS = 3 * 60 * 60 * 1000; // over before the night reading starts

const cronEnabled = () => {
  const flag = String(process.env.TAJ_SOCIETY_SYNC_ENABLED || '').toLowerCase();
  if (flag === 'false') return false;
  if (flag === 'true') return true;
  return process.env.NODE_ENV === 'production';
};

const run = (full) => async () => {
  try {
    await runCustomerSync({ full, trigger: 'cron' });
  } catch (err) {
    if (err.statusCode !== 409) console.error('Society customer sync failed:', err.message);
  }
};

const logOrders = (err) => {
  if (err.statusCode !== 409) console.error('Society order sync failed:', err.message);
};

const newOrders = async () => {
  try {
    await runNewOrders({ trigger: 'cron' });
    // A first read that was started and cut off (e.g. by a restart) goes on
    const s = await getOrderSyncStatus();
    if (s.firstReadStarted && !s.firstReadDone && !s.reading) runOrderReading({ trigger: 'cron', firstReadOnly: true }).catch(logOrders);
  } catch (err) {
    logOrders(err);
  }
};

const nightReading = () => runOrderReading({ trigger: 'cron', until: new Date(Date.now() + NIGHT_READ_MS) }).catch(logOrders);

const installments = () => runInstallmentReading({ trigger: 'cron', fresh: true, until: new Date(Date.now() + INSTALLMENT_READ_MS) }).catch(logOrders);

function startTajSocietySyncCron() {
  // Also where the schedule is off: someone pressed "Sync now" and the restart cut the reading off
  setTimeout(() => { resumeFirstRead().catch(logOrders); }, 15000);
  setTimeout(() => { resumeInstallmentReading().catch(logOrders); }, 20000);
  setTimeout(() => { resumePlotReading().catch(logOrders); }, 25000);
  setTimeout(() => { linkOrderPlans().catch(logOrders); }, 30000);
  if (!cronEnabled()) {
    console.log('ℹ️ Society sync cron not started (disabled here)');
    return;
  }
  cron.schedule('*/15 * * * *', run(false), { timezone: 'Asia/Karachi' });
  cron.schedule('10 2 * * *', run(true), { timezone: 'Asia/Karachi' });
  cron.schedule('7,22,37,52 * * * *', newOrders, { timezone: 'Asia/Karachi' });
  cron.schedule('0 19 * * *', installments, { timezone: 'Asia/Karachi' });
  cron.schedule('0 22 * * *', nightReading, { timezone: 'Asia/Karachi' });
  console.log('✅ Society sync cron started (customers and new orders every 15 minutes, full reads at night)');
}

module.exports = { startTajSocietySyncCron };

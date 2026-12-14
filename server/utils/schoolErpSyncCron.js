/**
 * Hourly pull from the school ERP (TIGES) at minute 20, Asia/Karachi.
 * Runs on production by default; elsewhere only when SCHOOL_ERP_SYNC_ENABLED=true.
 * SCHOOL_ERP_SYNC_ENABLED=false turns it off everywhere. "Sync now" on the screen works either way.
 */
const cron = require('node-cron');
const { isConfigured, runSchoolErpSync } = require('./schoolErpSync');

function cronEnabled() {
  const flag = String(process.env.SCHOOL_ERP_SYNC_ENABLED || '').toLowerCase();
  if (flag === 'false') return false;
  if (flag === 'true') return true;
  return process.env.NODE_ENV === 'production';
}

function startSchoolErpSyncCron() {
  if (!isConfigured() || !cronEnabled()) {
    console.log('ℹ️ School ERP sync cron not started (not configured or disabled)');
    return;
  }
  cron.schedule('20 * * * *', async () => {
    try {
      const r = await runSchoolErpSync({ trigger: 'cron' });
      if (r.errors.length) console.error('School ERP sync finished with errors:', r.errors.join(' | '));
    } catch (err) {
      if (err.statusCode !== 409) console.error('School ERP sync failed:', err.message);
    }
  }, { timezone: 'Asia/Karachi' });
  console.log('✅ School ERP sync cron started (hourly at :20)');
}

module.exports = { startSchoolErpSyncCron };

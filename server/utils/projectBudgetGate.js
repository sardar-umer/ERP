/**
 * Project Management budget gate bypass (SystemSettings.projectBudgetGateBypass).
 *
 * Normally a Sub Project can make sublet contracts only once the Main Project's budget is approved and the Sub
 * Project has a share in it. While the budget is still with the approvers the developer can switch this on so
 * site work does not wait. Then those two checks are skipped; a Sub Project that already has an approved share
 * still cannot go over it. Contracts that went through only because of the bypass are tagged
 * (SubletContract.madeBeforeBudgetApproval). `until` switches it off by itself.
 */

const SystemSettings = require('../models/general/SystemSettings');

const DEVELOPER_ROLE = 'developer';
const canChangeBudgetGate = (user) => String(user?.role || '').toLowerCase() === DEVELOPER_ROLE;

const fullName = (u) => [u?.firstName, u?.lastName].filter(Boolean).join(' ').trim();

/** Current state: `active` is what the checks use (on, and the auto-off date not passed) */
async function getBudgetGateBypass() {
  const settings = await SystemSettings.findOne({ key: 'default' }).select('projectBudgetGateBypass').lean();
  const b = settings?.projectBudgetGateBypass || {};
  const until = b.until ? new Date(b.until) : null;
  const expired = Boolean(b.enabled && until && until.getTime() <= Date.now());
  return {
    enabled: Boolean(b.enabled),
    active: Boolean(b.enabled) && !expired,
    expired,
    until,
    reason: b.reason || '',
    updatedByName: b.updatedByName || '',
    updatedAt: b.updatedAt || null
  };
}

/** Developer only: switch on (optionally until a date) or off */
async function setBudgetGateBypass({ enabled, until, reason }, user) {
  if (!canChangeBudgetGate(user)) {
    const err = new Error('Only the developer can change the budget approval check');
    err.statusCode = 403;
    throw err;
  }
  let untilDate = null;
  if (enabled && until) {
    untilDate = new Date(until);
    if (Number.isNaN(untilDate.getTime())) {
      const err = new Error('Auto-off date is not a valid date');
      err.statusCode = 400;
      throw err;
    }
    // A date picked without a time means "through that day"
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(until))) untilDate.setHours(23, 59, 59, 999);
    if (untilDate.getTime() <= Date.now()) {
      const err = new Error('Auto-off date must be in the future');
      err.statusCode = 400;
      throw err;
    }
  }
  const settings = await SystemSettings.getSingleton();
  settings.projectBudgetGateBypass = {
    enabled: Boolean(enabled),
    until: enabled ? untilDate : null,
    reason: enabled ? String(reason || '').trim() : '',
    updatedBy: user._id || null,
    updatedByName: fullName(user) || user.email || '',
    updatedAt: new Date()
  };
  settings.updatedBy = user._id || settings.updatedBy;
  await settings.save();
  console.log(`[budget-gate] ${enabled ? 'ON' : 'OFF'}${untilDate ? ` until ${untilDate.toISOString()}` : ''} by ${fullName(user) || user.email} (${user._id})${reason ? ` — ${reason}` : ''}`);
  return getBudgetGateBypass();
}

module.exports = { getBudgetGateBypass, setBudgetGateBypass, canChangeBudgetGate };

const { roleCan } = require('./societyAccess');
const { isAuditDirectorUser } = require('../utils/auditDirectorRole');
const { isDesignatedCeoApprover } = require('../utils/executiveAccess');

/**
 * Audit → Annual Plan. Custom roles use the "audit_schedules" tick, as this page took the place of Audit Schedules.
 *   read     see the plan
 *   update   make and change it, send it for approval
 *   approve  approve it, return it, open an approved plan again: Audit Director and CEO
 */
const canPlanAudits = (user, action) => {
  const role = String(user?.role || '').toLowerCase().replace(/\s+/g, '_');
  if (['super_admin', 'developer'].includes(role) || isAuditDirectorUser(user)) return true;
  if (action !== 'update' && isDesignatedCeoApprover(user)) return true;
  if (role === 'audit_manager') return action !== 'approve';
  if (action === 'read' && ['auditor', 'higher_management'].includes(role)) return true;
  return [user?.roleRef, ...(Array.isArray(user?.roles) ? user.roles : [])].some((r) => roleCan(r, action, 'audit', 'audit_schedules'));
};

const need = (action, message) => (req, res, next) => (canPlanAudits(req.user, action) ? next() : res.status(403).json({ success: false, message }));

module.exports = {
  canPlanAudits,
  requirePlanRead: need('read', 'You do not have access to the annual audit plan.'),
  requirePlanUpdate: need('update', 'Your role can only view the annual audit plan.'),
  requirePlanApprove: need('approve', 'Only the Audit Director or the CEO can do this.')
};

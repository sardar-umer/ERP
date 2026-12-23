const { roleCan } = require('./societyAccess');
const { higherManagementHasFullAccess } = require('../config/permissions');

/**
 * Audit → Society Audit holds customers' names and money: the role must have this page ticked (audit → society_audit).
 *   read     see it
 *   update   clear a charge or change, or report it as a finding; close a credit note
 *   approve  open a closed credit note again
 */
const FULL = ['super_admin', 'developer', 'audit_manager', 'audit_director'];

const canAuditSociety = (user, action) => {
  const role = String(user?.role || '').toLowerCase().replace(/\s+/g, '_');
  return FULL.includes(role) || (role === 'auditor' && action !== 'approve')
    || (role === 'higher_management' && higherManagementHasFullAccess())
    || [user?.roleRef, ...(Array.isArray(user?.roles) ? user.roles : [])].some((r) => roleCan(r, action, 'audit', 'society_audit'));
};

const need = (action, message) => (req, res, next) => (canAuditSociety(req.user, action) ? next() : res.status(403).json({ success: false, message }));

module.exports = {
  canAuditSociety,
  requireAuditRead: need('read', 'You do not have access to Society Audit.'),
  requireAuditUpdate: need('update', 'Your role can only view Society Audit.'),
  requireAuditApprove: need('approve', 'Your role needs the "approve" right on Society Audit for this.')
};

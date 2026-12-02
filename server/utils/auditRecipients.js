/**
 * Notification recipients by role, aware that the Audit Director is often not a main role: on production the
 * Audit Director is an "employee" whose assigned roles / sub-roles say "Audit Director". Looking only at
 * User.role missed them, so documents forwarded to the Audit Director raised no alert for the real director.
 */
const User = require('../models/User');
require('../models/Role');
require('../models/SubRole');
const { isAuditDirectorUser } = require('./auditDirectorRole');

/** Active users who are the Audit Director by any of their roles (main role, roleRef, roles[], subRoles[]) */
const getAuditDirectorUserIds = async () => {
  const users = await User.find({ isActive: true })
    .select('role roleRef roles subRoles')
    .populate('roleRef', 'name displayName')
    .populate('roles', 'name displayName')
    .populate('subRoles', 'name displayName')
    .lean();
  return users.filter(isAuditDirectorUser).map((u) => String(u._id));
};

/**
 * Active users whose main role is one of `roles`; when 'audit_director' is asked for, also everyone who is the
 * Audit Director through an assigned role.
 */
const userIdsForRoles = async (roles = []) => {
  const byRole = (await User.find({ isActive: true, role: { $in: roles } }).select('_id').lean()).map((u) => String(u._id));
  const directors = roles.includes('audit_director') ? await getAuditDirectorUserIds() : [];
  return [...new Set([...byRole, ...directors])];
};

module.exports = { getAuditDirectorUserIds, userIdsForRoles };

/**
 * Notification recipients by role, aware that audit work is often not a main role: on production the Audit
 * Director and most of the audit team are "employee" (or other) users whose assigned roles / sub-roles give them
 * the Audit module. Looking only at User.role missed them, so documents reaching Pre-Audit or the Audit Director
 * raised no alert for the people who actually work the queue.
 */
const User = require('../models/User');
require('../models/Role');
require('../models/SubRole');
const { isAuditDirectorUser } = require('./auditDirectorRole');
const { hasAuditAccess } = require('./auditAccess');

/** Admin-level users get audit alerts only when their role is asked for explicitly, as before */
const ADMIN_ROLES = new Set(['super_admin', 'admin', 'developer']);

/** Active users with their role documents, enough for the audit access checks */
const loadUsersWithRoles = () => User.find({ isActive: true })
  .select('role roleRef roles subRoles')
  .populate('roleRef', 'name displayName isActive permissions')
  .populate('roles', 'name displayName isActive permissions')
  .populate('subRoles', 'name displayName module permissions')
  .lean();

/** Active users who are the Audit Director by any of their roles (main role, roleRef, roles[], subRoles[]) */
const getAuditDirectorUserIds = async () =>
  (await loadUsersWithRoles()).filter(isAuditDirectorUser).map((u) => String(u._id));

/**
 * Active users who work in the Audit module by any of their roles — the people who can act in Pre-Audit.
 * `includeDirectors: false` leaves out the Audit Director (for the initial-review step).
 */
const getAuditTeamUserIds = async ({ includeDirectors = true } = {}) =>
  (await loadUsersWithRoles())
    .filter((u) => !ADMIN_ROLES.has(String(u.role || '')) && hasAuditAccess(u))
    .filter((u) => includeDirectors || !isAuditDirectorUser(u))
    .map((u) => String(u._id));

/**
 * Active users whose main role is one of `roles`, plus:
 *  - 'audit_manager' / 'auditor' asked for → everyone in the audit team by assigned role / sub-role
 *  - 'audit_director' asked for → everyone who is the Audit Director by assigned role / sub-role
 */
const userIdsForRoles = async (roles = []) => {
  const byRole = (await User.find({ isActive: true, role: { $in: roles } }).select('_id').lean()).map((u) => String(u._id));
  const wantsTeam = roles.includes('audit_manager') || roles.includes('auditor');
  const wantsDirector = roles.includes('audit_director');
  let extra = [];
  if (wantsTeam) extra = await getAuditTeamUserIds({ includeDirectors: wantsDirector });
  else if (wantsDirector) extra = await getAuditDirectorUserIds();
  if (wantsTeam && wantsDirector) extra = extra.concat(await getAuditDirectorUserIds());
  return [...new Set([...byRole, ...extra])];
};

module.exports = { getAuditDirectorUserIds, getAuditTeamUserIds, userIdsForRoles };

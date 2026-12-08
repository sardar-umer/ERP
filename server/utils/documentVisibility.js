/**
 * Who may see ALL indents / ALL centralized-store bills.
 *
 * Fixed: Super Admin, Developer, the CEO (role 'ceo' or CEO_USER_IDS / CEO_USER_EMAILS) and Audit staff
 * (audit roles, or an assigned role / sub-role named for audit).
 * Anyone else only when one of their roles in Role Management has the "view all" tick:
 *   General → indents_view_all            (all indents)
 *   General → centralized_store_view_all  (all centralized-store bills)
 * Everyone else sees only the documents they started or are named on.
 */

const parseEnvList = (raw) => String(raw || '').split(',').map((s) => s.trim()).filter(Boolean);

const AUDIT_ROLES = new Set(['audit_manager', 'auditor', 'audit_director']);

const isDesignatedCeo = (user) => {
  if (String(user.role || '') === 'ceo') return true;
  const uid = String(user._id || user.id || '');
  const email = String(user.email || '').trim().toLowerCase();
  if (uid && parseEnvList(process.env.CEO_USER_IDS).includes(uid)) return true;
  if (email && parseEnvList(process.env.CEO_USER_EMAILS).map((e) => e.toLowerCase()).includes(email)) return true;
  return false;
};

const assignedRoles = (user) => [user.roleRef, ...(Array.isArray(user.roles) ? user.roles : [])]
  .filter((r) => r && typeof r === 'object' && r.isActive !== false && Array.isArray(r.permissions));

/** Every role label the user carries: primary role, assigned roles, sub-roles (names + display names). */
const roleLabels = (user) => {
  const out = [user.role];
  [user.roleRef, ...(Array.isArray(user.roles) ? user.roles : []), ...(Array.isArray(user.subRoles) ? user.subRoles : [])]
    .forEach((r) => {
      if (!r) return;
      if (typeof r === 'string') { out.push(r); return; }
      if (r.isActive === false) return;
      out.push(r.name, r.displayName);
    });
  return out.filter(Boolean).map((l) => String(l).toLowerCase().replace(/[_-]+/g, ' ').replace(/(.)\1+/g, '$1'));
};

/**
 * Audit staff: audit roles, or an assigned role / sub-role named for audit ("General Audit", "Director Audit").
 * Having the Audit module ticked is not enough: PS, Director, General and HM roles carry it too.
 */
const isAuditUser = (user) => {
  if (AUDIT_ROLES.has(String(user.role || ''))) return true;
  return roleLabels(user).some((l) => /\baudit/.test(l));
};

/** True when one of the user's Role Management roles has this General tick (any action). */
const hasGeneralTick = (user, submodule) => assignedRoles(user).some((r) => r.permissions.some((p) => {
  if (p?.module !== 'general' || !Array.isArray(p.submodules)) return false;
  return p.submodules.some((sm) => {
    if (typeof sm === 'string') return sm === submodule && Array.isArray(p.actions) && p.actions.length > 0;
    return sm && sm.submodule === submodule && Array.isArray(sm.actions) && sm.actions.length > 0;
  });
}));

const canSeeAll = (user, tick) => {
  if (!user) return false;
  if (['super_admin', 'developer'].includes(String(user.role || ''))) return true;
  if (isDesignatedCeo(user)) return true;
  if (isAuditUser(user)) return true;
  return hasGeneralTick(user, tick);
};

const canViewAllIndents = (user) => canSeeAll(user, 'indents_view_all');
const canViewAllCentralizedStoreBills = (user) => canSeeAll(user, 'centralized_store_view_all');

/**
 * Procurement / store staff: procurement_manager, or a role named for procurement or store
 * ("Manager Procurement", "Assistant Manager Store"). Having the Procurement module ticked is not
 * enough: Finance, PS, Director and other roles carry it too.
 */
const isProcurementUser = (user) => {
  if (!user) return false;
  if (String(user.role || '') === 'procurement_manager') return true;
  // "Grocery & Store Manager" is the Admin grocery store, not the procurement store
  return roleLabels(user).some((l) => /\bprocurement\b/.test(l) || (/\bstore\b/.test(l) && !/grocery/.test(l)));
};

const INDENT_PROCUREMENT_STAGE = ['pending_store_check', 'moved_to_procurement'];

/** Indents this user is linked to (started, named on, acted on; procurement once it reaches store / procurement). */
const buildIndentPrivacyOr = (user) => {
  const uid = user?._id || user?.id;
  if (!uid) return [];
  return [
    { requestedBy: uid },
    { createdBy: uid },
    { approvedBy: uid },
    { 'approvalChain.approver': uid },
    { draftApproverIds: uid },
    { 'comparativeStatementApprovals.preparedByUser': uid },
    { 'comparativeStatementApprovals.verifiedByUser': uid },
    { 'comparativeStatementApprovals.authorisedRepUser': uid },
    { 'comparativeStatementApprovals.financeRepUser': uid },
    { 'comparativeStatementApprovals.managerProcurementUser': uid },
    { 'comparativeApproval.approvers.approver': uid },
    { 'comparativeApprovals.approvers.approver': uid },
    { 'procurementAssignment.assignedTo': uid },
    { 'workflowHistory.changedBy': uid },
    ...(isProcurementUser(user) ? [{ storeRoutingStatus: { $in: INDENT_PROCUREMENT_STAGE } }] : [])
  ];
};

/** Mongo condition limiting indents to what the user may see; null = sees all. */
const indentVisibilityCondition = (user) => {
  if (canViewAllIndents(user)) return null;
  const or = buildIndentPrivacyOr(user);
  return or.length ? { $or: or } : { _id: null };
};

module.exports = {
  INDENT_PROCUREMENT_STAGE,
  buildIndentPrivacyOr,
  indentVisibilityCondition,
  canViewAllIndents,
  canViewAllCentralizedStoreBills,
  isProcurementUser
};

const { higherManagementHasFullAccess } = require('../config/permissions');

const MODULE = 'taj_residencia';
const SUBMODULE = 'society_management';

const roleCan = (role, action, module = MODULE, submodule = SUBMODULE) => {
  if (!role?.isActive || !Array.isArray(role.permissions)) return false;
  return role.permissions.filter((p) => p.module === module).some((p) => {
    const onModule = (p.actions || []).includes(action);
    if (!p.submodules?.length) return onModule;
    return p.submodules.some((sm) => (typeof sm === 'string'
      ? sm === submodule && onModule
      : sm?.submodule === submodule && (sm.actions || []).includes(action)));
  });
};

const roleCanRead = (role) => roleCan(role, 'read');

/** May this user do `action` (read, update) on Society Management? */
const canUseSociety = (user, action) => {
  const role = String(user?.role || '').toLowerCase().replace(/\s+/g, '_');
  return ['super_admin', 'developer', 'taj_residencia_manager'].includes(role)
    || (role === 'higher_management' && higherManagementHasFullAccess())
    || [user?.roleRef, ...(Array.isArray(user?.roles) ? user.roles : [])].some((r) => roleCan(r, action));
};

/**
 * Society Management pages holding personal data (CNIC, phone): the role must have this exact page ticked.
 * authorize('super_admin', ...) is not enough here: it also lets in any role that can read any module.
 */
const requireSocietyAccess = (req, res, next) => {
  if (canUseSociety(req.user, 'read')) return next();
  return res.status(403).json({ success: false, message: 'You do not have access to Society Management.' });
};

/** Saving something on a Society Management page */
const requireSocietyUpdate = (req, res, next) => {
  if (canUseSociety(req.user, 'update')) return next();
  return res.status(403).json({ success: false, message: 'Your role can only view Society Management.' });
};

/** Who decides who approves what (Approval Master setup): not every role that can save something */
const isSocietyAdmin = (user) => {
  const role = String(user?.role || '').toLowerCase().replace(/\s+/g, '_');
  return ['super_admin', 'developer', 'taj_residencia_manager'].includes(role) || (role === 'higher_management' && canUseSociety(user, 'update'));
};
const requireSocietyAdmin = (req, res, next) => {
  if (isSocietyAdmin(req.user)) return next();
  return res.status(403).json({ success: false, message: 'Only a Society Management administrator can change this.' });
};

module.exports = { requireSocietyAccess, requireSocietyUpdate, requireSocietyAdmin, canUseSociety, isSocietyAdmin, roleCan, roleCanRead };

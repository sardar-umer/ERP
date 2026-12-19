const { higherManagementHasFullAccess } = require('../config/permissions');

const MODULE = 'taj_residencia';
const SUBMODULE = 'society_management';

const roleCanRead = (role) => {
  if (!role?.isActive || !Array.isArray(role.permissions)) return false;
  return role.permissions.filter((p) => p.module === MODULE).some((p) => {
    const moduleRead = (p.actions || []).includes('read');
    if (!p.submodules?.length) return moduleRead;
    return p.submodules.some((sm) => (typeof sm === 'string'
      ? sm === SUBMODULE && moduleRead
      : sm?.submodule === SUBMODULE && (sm.actions || []).includes('read')));
  });
};

/**
 * Society Management pages holding personal data (CNIC, phone): the role must have this exact page ticked.
 * authorize('super_admin', ...) is not enough here: it also lets in any role that can read any module.
 */
const requireSocietyAccess = (req, res, next) => {
  const user = req.user;
  const role = String(user?.role || '').toLowerCase().replace(/\s+/g, '_');
  const allowed = ['super_admin', 'developer', 'taj_residencia_manager'].includes(role)
    || (role === 'higher_management' && higherManagementHasFullAccess())
    || [user?.roleRef, ...(Array.isArray(user?.roles) ? user.roles : [])].some(roleCanRead);
  if (allowed) return next();
  return res.status(403).json({ success: false, message: 'You do not have access to Society Management.' });
};

module.exports = { requireSocietyAccess, roleCanRead };

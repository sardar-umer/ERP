/** The kinds of audit, the parts of Tovus they look at, and their steps: the same lists as client/src/pages/Audit/auditOptions.js */
const AUDIT_TYPES = ['financial', 'operational', 'compliance', 'hr_payroll', 'it_access', 'asset', 'internal', 'departmental'];
const AUDIT_MODULES = ['hr', 'finance', 'procurement', 'admin', 'sales', 'crm', 'general', 'it', 'taj_residencia'];
const RISK_LEVELS = ['low', 'medium', 'high', 'critical'];

/** From each status, where an audit can go */
const NEXT_STATUS = {
  planned: ['in_progress', 'cancelled'],
  in_progress: ['under_review', 'cancelled'],
  under_review: ['completed', 'in_progress'],
  completed: [],
  cancelled: []
};

module.exports = { AUDIT_TYPES, AUDIT_MODULES, RISK_LEVELS, NEXT_STATUS };

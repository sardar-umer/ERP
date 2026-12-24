/** The same lists as server/utils/auditTypes.js */
export const AUDIT_TYPES = [
  { value: 'financial', label: 'Financial' }, { value: 'operational', label: 'Operational' }, { value: 'compliance', label: 'Compliance' },
  { value: 'hr_payroll', label: 'HR and payroll' }, { value: 'it_access', label: 'IT and access' }, { value: 'asset', label: 'Assets' },
  { value: 'internal', label: 'Internal' }, { value: 'departmental', label: 'Departmental' }
];
export const AUDIT_MODULES = [
  { value: 'finance', label: 'Finance' }, { value: 'procurement', label: 'Procurement and store' }, { value: 'hr', label: 'HR' }, { value: 'admin', label: 'Admin' }, { value: 'sales', label: 'Sales' },
  { value: 'crm', label: 'CRM' }, { value: 'it', label: 'IT' }, { value: 'taj_residencia', label: 'Taj Residencia' }, { value: 'general', label: 'General' }
];
export const RISKS = [{ value: 'low', label: 'Low' }, { value: 'medium', label: 'Medium' }, { value: 'high', label: 'High' }, { value: 'critical', label: 'Critical' }];
export const RISK_COLOR = { low: 'success', medium: 'info', high: 'warning', critical: 'error' };
export const AUDIT_STATUS = {
  planned: { label: 'Planned', color: 'default' }, in_progress: { label: 'In progress', color: 'info' }, under_review: { label: 'Under review', color: 'warning' },
  completed: { label: 'Completed', color: 'success' }, cancelled: { label: 'Cancelled', color: 'error' }
};
export const labelOf = (list, value) => list.find((x) => x.value === value)?.label || value || '—';

import api from './api';

const executiveApprovalsService = {
  getMyApprovals: () => api.get('/executive/my-approvals'),
  getMe: () => api.get('/executive/me'),
  // CEO Dashboard → Payroll tab (GM Finance-approved payroll + manual salary, view only)
  getSalaryPayments: (params = {}) => api.get('/executive/salary-payments', { params }),
  getSalaryPaymentDetail: (kind, id) => api.get(`/executive/salary-payments/${kind}/${id}`),
  // CEO Dashboard → Group finance section (same figures as the President Dashboard)
  getFinanceOverview: (companyId) => api.get('/executive/finance-overview', { params: companyId ? { companyId } : {} })
};

export default executiveApprovalsService;

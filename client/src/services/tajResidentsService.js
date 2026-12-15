import api from './api';

const base = '/taj-utilities/residents';

export const fetchResidents = (params = {}) =>
  api.get(base, { params });

export const fetchResidentById = (id) =>
  api.get(`${base}/${id}`);

export const createResident = (data) =>
  api.post(base, data);

export const updateResident = (id, data) =>
  api.put(`${base}/${id}`, data);

export const deleteResident = (id) =>
  api.delete(`${base}/${id}`);

export const fetchResidentTransactions = (id, params = {}) =>
  api.get(`${base}/${id}/transactions`, { params });

export const fetchResidentLedger = (residentId, params = {}) =>
  api.get(`${base}/ledger`, { params: { residentId, ...params } });

export const depositMoney = (id, data) =>
  api.post(`${base}/${id}/deposit`, data);

export const updateDeposit = (residentId, transactionId, data) =>
  api.put(`${base}/${residentId}/transactions/${transactionId}`, data);

export const deleteDeposit = (residentId, transactionId) =>
  api.delete(`${base}/${residentId}/transactions/${transactionId}`);

export const transferMoney = (id, data) =>
  api.post(`${base}/${id}/transfer`, data);

export const payBill = (id, data) =>
  api.post(`${base}/${id}/pay`, data);

export const assignProperties = (id, propertyIds) =>
  api.post(`${base}/${id}/assign-properties`, { propertyIds });

export const unassignProperties = (id, propertyIds) =>
  api.post(`${base}/${id}/unassign-properties`, { propertyIds });

export const autoMatchProperties = (id) =>
  api.post(`${base}/${id}/auto-match-properties`);

export const getUnassignedProperties = (params = {}) =>
  api.get(`${base}/unassigned-properties`, { params });

export const fetchAllDeposits = (params = {}) =>
  api.get(`${base}/deposits/all`, { params });

/** Cash received per month (deposits + suspense, used, remaining) with used split by charge type and bill month. */
export const fetchDepositCollections = (params = {}) =>
  api.get(`${base}/deposits/collections`, { params });

/** One month's deposits by bank, with the invoices each was posted to and the resident's balances. */
export const fetchDepositReconciliation = (params = {}) =>
  api.get(`${base}/deposits/reconciliation`, { params });

/** Why a month's arrears brought forward differ from last month's balance remaining (per property + charge type). */
export const fetchArrearsGap = (params = {}) =>
  api.get(`${base}/deposits/arrears-gap`, { params });

export const transferDeposit = (transactionId, data) =>
  api.post(`${base}/deposits/${transactionId}/transfer`, data);

// Taj Banks
const banksBase = '/taj-utilities/banks';
export const fetchTajBanks = () => api.get(banksBase);
/** payload: { kind: 'bank', bankName, accounts: [...] } or { kind: 'cash' | 'adjustment', name } */
export const createTajBank = (payload) => api.post(banksBase, typeof payload === 'string' ? { name: payload } : payload);
export const updateTajBank = (id, payload) => api.put(`${banksBase}/${id}`, payload);
export const deleteTajBank = (id) => api.delete(`${banksBase}/${id}`);
export const fetchTajBankFinanceMapping = () => api.get(`${banksBase}/finance-mapping`);
export const saveTajBankFinanceMapping = (id, payload) => api.put(`${banksBase}/${id}/finance-mapping`, payload);
export const fetchTajFinancePostingOpen = () => api.get(`${banksBase}/finance-posting/open`);
export const postTajFinancePending = () => api.post(`${banksBase}/finance-posting/post-pending`);
export const fetchTajFinanceCheck = () => api.get(`${banksBase}/finance-posting/check`);
export const fetchTajOlderRecords = () => api.get(`${banksBase}/finance-posting/older`);
/** mode: 'preview' | 'post' */
export const startTajOlderRecords = (mode) => api.post(`${banksBase}/finance-posting/older`, { mode });

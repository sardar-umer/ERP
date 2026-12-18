import api from './api';

const BASE = '/hr/increment-approvals';
const data = (r) => r.data;

const incrementApprovalService = {
  getRecords: (params = {}) => api.get(BASE, { params }).then(data),
  getRecordById: (id) => api.get(`${BASE}/${id}`).then(data),
  getEmployeeSnapshot: (employeeId, excludeId) =>
    api.get(`${BASE}/employee-snapshot/${employeeId}`, { params: excludeId ? { excludeId } : {} }).then(data),
  createRecord: (payload) => api.post(BASE, payload).then(data),
  updateRecord: (id, payload) => api.put(`${BASE}/${id}`, payload).then(data),
  submitDraft: (id) => api.put(`${BASE}/${id}/submit`).then(data),
  approve: (id, payload) => api.put(`${BASE}/${id}/approve`, payload).then(data),
  returnToInitiator: (id, payload) => api.put(`${BASE}/${id}/return`, payload).then(data),
  rejectByCEO: (id, payload) => api.put(`${BASE}/${id}/reject`, payload).then(data),
  deleteRecord: (id) => api.delete(`${BASE}/${id}`).then(data)
};

export default incrementApprovalService;

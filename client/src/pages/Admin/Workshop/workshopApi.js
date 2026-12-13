import api from '../../../services/api';
import './workshopLocks'; // unlock passes + Personal Squad scope on every /workshop request

const d = (p) => p.then((r) => r.data);

/** Admin → Workshop API (server/routes/workshop.js). */
const workshopApi = {
  meta: () => d(api.get('/workshop/meta')),
  dashboard: () => d(api.get('/workshop/dashboard')),

  vehicles: (params) => d(api.get('/workshop/vehicles', { params })),
  vehicle: (id) => d(api.get(`/workshop/vehicles/${id}`)),
  createVehicle: (body) => d(api.post('/workshop/vehicles', body)),
  updateVehicle: (id, body) => d(api.put(`/workshop/vehicles/${id}`, body)),
  removeVehicle: (id) => d(api.delete(`/workshop/vehicles/${id}`)),
  restoreVehicle: (id) => d(api.put(`/workshop/vehicles/${id}/restore`)),

  addReading: (id, body) => d(api.post(`/workshop/vehicles/${id}/readings`, body)),
  removeReading: (rid) => d(api.delete(`/workshop/readings/${rid}`)),
  importReadings: (rows) => d(api.post('/workshop/readings/import', { rows })),

  serviceDone: (id, sid, body) => d(api.post(`/workshop/vehicles/${id}/service/${sid}/done`, body)),
  addHistory: (id, body) => d(api.post(`/workshop/vehicles/${id}/history`, body)),
  removeHistory: (id, hid) => d(api.delete(`/workshop/vehicles/${id}/history/${hid}`)),

  uploadPhoto: (id, slot, file) => {
    const fd = new FormData();
    fd.append('slot', slot);
    fd.append('photo', file);
    return d(api.post(`/workshop/vehicles/${id}/photos`, fd));
  },
  removePhoto: (id, slot) => d(api.delete(`/workshop/vehicles/${id}/photos/${slot}`)),
  location: (id) => d(api.get(`/workshop/vehicles/${id}/location`)),

  serviceDue: (params) => d(api.get('/workshop/service-due', { params })),

  staff: (params) => d(api.get('/workshop/staff', { params })),
  saveStaff: (body) => d(body._id ? api.put(`/workshop/staff/${body._id}`, body) : api.post('/workshop/staff', body)),
  removeStaff: (id) => d(api.delete(`/workshop/staff/${id}`)),

  drivers: (params) => d(api.get('/workshop/drivers', { params })),
  saveDriver: (body) => d(body._id ? api.put(`/workshop/drivers/${body._id}`, body) : api.post('/workshop/drivers', body)),
  removeDriver: (id) => d(api.delete(`/workshop/drivers/${id}`)),

  // Work orders
  workOrders: (params) => d(api.get('/workshop/work-orders', { params })),
  workOrder: (id) => d(api.get(`/workshop/work-orders/${id}`)),
  createWorkOrder: (body) => d(api.post('/workshop/work-orders', body)),
  updateRequest: (id, body) => d(api.put(`/workshop/work-orders/${id}/request`, body)),
  assignMechanic: (id, body) => d(api.post(`/workshop/work-orders/${id}/assign`, body)),
  saveInspection: (id, body) => d(api.put(`/workshop/work-orders/${id}/inspection`, body)),
  caOptions: (kind, search) => d(api.get('/workshop/ca-options', { params: { kind, search } })),
  raiseCashApproval: (id, body) => d(api.post(`/workshop/work-orders/${id}/cash-approval`, body)),
  approveStoreOnly: (id, body) => d(api.post(`/workshop/work-orders/${id}/approve-store`, body)),
  startRepair: (id) => d(api.post(`/workshop/work-orders/${id}/start-repair`)),
  saveRepair: (id, body) => d(api.put(`/workshop/work-orders/${id}/repair`, body)),
  completeWorkOrder: (id, body) => d(api.post(`/workshop/work-orders/${id}/complete`, body)),
  reopenWorkOrder: (id) => d(api.post(`/workshop/work-orders/${id}/reopen`)),
  removeWorkOrder: (id) => d(api.delete(`/workshop/work-orders/${id}`)),

  // Workshop Store
  storeItems: (params) => d(api.get('/workshop/store/items', { params })),
  saveStoreItem: (body) => d(body._id ? api.put(`/workshop/store/items/${body._id}`, body) : api.post('/workshop/store/items', body)),
  removeStoreItem: (id) => d(api.delete(`/workshop/store/items/${id}`)),
  stockTxns: (params) => d(api.get('/workshop/store/txns', { params })),
  saveStockTxn: (body) => d(body._id ? api.put(`/workshop/store/txns/${body._id}`, body) : api.post('/workshop/store/txns', body)),
  removeStockTxn: (id) => d(api.delete(`/workshop/store/txns/${id}`)),
  marketPurchases: () => d(api.get('/workshop/store/market')),

  // Daily Operational Report
  dailyReports: (month) => d(api.get('/workshop/daily-reports', { params: { month } })),
  dailyReportDay: (day) => d(api.get(`/workshop/daily-reports/day/${day}`)),
  saveDailyReport: (body) => d(body._id ? api.put(`/workshop/daily-reports/${body._id}`, body) : api.post('/workshop/daily-reports', body)),
  removeDailyReport: (id) => d(api.delete(`/workshop/daily-reports/${id}`)),

  // Fuel
  fuelSummary: (month) => d(api.get('/workshop/fuel/summary', { params: { month } })),
  saveTank: (body) => d(body._id ? api.put(`/workshop/fuel/tanks/${body._id}`, body) : api.post('/workshop/fuel/tanks', body)),
  removeTank: (id) => d(api.delete(`/workshop/fuel/tanks/${id}`)),
  fuelReceipts: (params) => d(api.get('/workshop/fuel/receipts', { params })),
  saveFuelReceipt: (body) => d(body._id ? api.put(`/workshop/fuel/receipts/${body._id}`, body) : api.post('/workshop/fuel/receipts', body)),
  removeFuelReceipt: (id) => d(api.delete(`/workshop/fuel/receipts/${id}`)),
  fuelIssues: (params) => d(api.get('/workshop/fuel/issues', { params })),
  saveFuelIssue: (body) => d(body._id ? api.put(`/workshop/fuel/issues/${body._id}`, body) : api.post('/workshop/fuel/issues', body)),
  removeFuelIssue: (id) => d(api.delete(`/workshop/fuel/issues/${id}`)),
  fuelAverages: (params) => d(api.get('/workshop/fuel/averages', { params })),

  // Generators
  generators: (params) => d(api.get('/workshop/generators', { params })),
  saveGenerator: (body) => d(body._id ? api.put(`/workshop/generators/${body._id}`, body) : api.post('/workshop/generators', body)),
  removeGenerator: (id) => d(api.delete(`/workshop/generators/${id}`)),
  restoreGenerator: (id) => d(api.put(`/workshop/generators/${id}/restore`)),
  generatorServiceDone: (id, sid, body) => d(api.post(`/workshop/generators/${id}/service/${sid}/done`, body)),
  generatorLogs: (params) => d(api.get('/workshop/generator-logs', { params })),
  saveGeneratorLog: (body) => d(body._id ? api.put(`/workshop/generator-logs/${body._id}`, body) : api.post('/workshop/generator-logs', body)),
  removeGeneratorLog: (id) => d(api.delete(`/workshop/generator-logs/${id}`)),

  // Scrap dump
  scrap: (params) => api.get('/workshop/scrap', { params }).then((r) => r.data),
  saveScrap: (body) => d(body._id ? api.put(`/workshop/scrap/${body._id}`, body) : api.post('/workshop/scrap', body)),
  sellScrap: (body) => d(api.post('/workshop/scrap/sell', body)),
  removeScrap: (id, confirm) => d(api.delete(`/workshop/scrap/${id}`, { params: confirm ? { confirm: 1 } : {} })),

  // Tracking
  trackingSettings: () => d(api.get('/workshop/tracking/settings')),
  saveTrackingSettings: (body) => d(api.put('/workshop/tracking/settings', body)),
  saveRequirement: (k, body) => d(api.put(`/workshop/tracking/requirements/${k}`, body)),
  trackingOverview: () => d(api.get('/workshop/tracking/overview')),
  saveVehicleTracker: (id, body) => d(api.put(`/workshop/vehicles/${id}/tracker`, body)),
  clearUnmatched: (name) => d(api.delete('/workshop/tracking/unmatched', { params: name ? { name } : {} })),
  trackerEvents: (params) => d(api.get('/workshop/tracking/events', { params })),
  saveTrackerEvent: (body) => d(body._id ? api.put(`/workshop/tracking/events/${body._id}`, body) : api.post('/workshop/tracking/events', body)),
  removeTrackerEvent: (id) => d(api.delete(`/workshop/tracking/events/${id}`)),
  importTrackerEvents: (type, rows) => d(api.post('/workshop/tracking/events/import', { type, rows })),

  // Reports
  reports: () => d(api.get('/workshop/reports')),
  report: (key, params) => d(api.get(`/workshop/reports/${key}`, { params }))
};

export const errMsg = (e, fallback = 'Something went wrong') => e?.response?.data?.message || e?.message || fallback;

export default workshopApi;

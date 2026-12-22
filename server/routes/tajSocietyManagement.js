const express = require('express');
const { authorize } = require('../middleware/auth');
const { callTajProcedure } = require('../utils/tajErpApi');
const { requireSocietyAccess, requireSocietyUpdate, requireSocietyAdmin, canUseSociety, isSocietyAdmin } = require('../middleware/societyAccess');
const { beginCustomerSync, getCustomerSyncStatus } = require('../utils/tajSocietyCustomerSync');
const { runNewOrders, runOrderReading, fetchMissingOrders, getOrderSyncStatus } = require('../utils/tajSocietyOrderSync');
const { getOrderDetail } = require('../utils/tajSocietyOrderDetail');
const { listDues } = require('../utils/tajSocietyDues');
const duesSheet = require('../utils/tajSocietyDuesSheet');
const { getLiens } = require('../utils/tajSocietyLiens');
const { refreshIfOld, checkOrderForTransfer } = require('../utils/tajSocietyTransfers');
const { listFees, saveFee, refreshFeesIfOld, PLOT_TYPES } = require('../utils/tajSocietyTransferFees');
const checkList = require('../utils/tajSocietyCheckList');
const transferWork = require('../utils/tajSocietyTransferWork');
const { paymentsInTovus } = require('../utils/tajSocietyMaster');
const orderRequests = require('../utils/tajSocietyOrderRequests');
const mergers = require('../utils/tajSocietyMergers');
const paymentPlans = require('../utils/tajSocietyPaymentPlans');
const { ofTransfers } = require('../utils/tajSocietyApprovals');
const inventory = require('../utils/tajSocietyInventory');
const customers = require('../utils/tajSocietyCustomers');
const records = require('../utils/tajSocietyRecords');
const { runPlotReading, getPlotReadingStatus } = require('../utils/tajSocietyPlotSync');
const TajSocietyTransfer = require('../models/tajResidencia/TajSocietyTransfer');
const { searchOverdue, exportOverdue, surchargeOptions } = require('../utils/tajSocietySurcharge');
const { runInstallmentReading, getInstallmentStatus } = require('../utils/tajSocietyInstallmentSync');
const TajSocietyOrder = require('../models/tajResidencia/TajSocietyOrder');
const TajSocietyOrderDetail = require('../models/tajResidencia/TajSocietyOrderDetail');
const TajSocietyCustomer = require('../models/tajResidencia/TajSocietyCustomer');
const ExcelJS = require('exceljs');

/**
 * Taj Residencia → Society Management, read from the Taj ERP API until the data moves into Tovus.
 * Each page has its own endpoint running only its own procedure(s): the browser never names a procedure.
 */
const router = express.Router();
router.use('/approval-master', require('./tajSocietyApprovals'));
router.use('/receipts', require('./tajSocietyReceipts'));
router.use('/charges', require('./tajSocietyCharges'));
router.use('/bookings', require('./tajSocietyBookings'));
router.use('/transfers', require('./tajSocietyTransfers'));
router.use('/work', require('./tajSocietyWork'));
const SOCIETY_ROLES = ['super_admin', 'taj_residencia_manager'];

const STATUS_ORDER = ['Sold', 'Active', 'Hold', 'Reserve', 'Generated', 'InActive', 'Not set'];

// @route GET /api/taj-residencia/society-management/dashboard[?refresh=1]
// Plot inventory by type and status (SP_InventoryDashBoardStats)
router.get('/dashboard', authorize(...SOCIETY_ROLES), async (req, res) => {
  try {
    const { rows, fetchedAt, cached } = paymentsInTovus()
      ? { rows: (await inventory.tajCounts()).map((c) => ({ ItemTypeTitle: c.type, Status: c.status, TotalPlots: c.plots })), fetchedAt: new Date(), cached: false }
      : await callTajProcedure('SP_InventoryDashBoardStats', {}, { cacheMs: req.query.refresh ? 0 : 2 * 60 * 1000 });

    // One cell per type + status (the procedure can return the same pair twice)
    const byType = new Map();
    const statusTotals = {};
    rows.forEach((r) => {
      const type = String(r.ItemTypeTitle || 'Other').trim();
      const status = String(r.Status || '').trim() || 'Not set';
      const count = Number(r.TotalPlots) || 0;
      if (!byType.has(type)) byType.set(type, { type, total: 0, statuses: {} });
      const t = byType.get(type);
      t.statuses[status] = (t.statuses[status] || 0) + count;
      t.total += count;
      statusTotals[status] = (statusTotals[status] || 0) + count;
    });
    const statuses = Object.keys(statusTotals).sort((a, b) => {
      const ia = STATUS_ORDER.indexOf(a); const ib = STATUS_ORDER.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
    });
    const types = [...byType.values()].sort((a, b) => b.total - a.total);
    const total = types.reduce((s, t) => s + t.total, 0);

    res.json({
      success: true,
      data: { total, statuses, statusTotals, types, fetchedAt, cached, source: paymentsInTovus() ? 'Inventory' : 'Taj ERP · SP_InventoryDashBoardStats' }
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
});

// ─── Customers (Tovus copy, kept up to date by tajSocietyCustomerSync) ───────

const fail = (res, err) => res.status(err.statusCode || 500).json({ success: false, message: err.message });
const queryText = (v) => (typeof v === 'string' ? v.trim().slice(0, 100) : '');
const escapeRegex = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const digitsOf = (v) => v.replace(/\D/g, '');
const CUSTOMER_SORTS = { code: 'codeNumber', name: 'name', cnic: 'cnicDigits', mobile: 'phoneDigits', email: 'email' };
const PAGE_SIZES = [25, 50, 100, 200];

const customerFilter = (q) => {
  const and = [{ removedFromTajAt: null }];
  const code = queryText(q.code);
  const name = queryText(q.name);
  const cnic = queryText(q.cnic);
  const mobile = queryText(q.mobile);
  const userName = queryText(q.userName);
  if (code) and.push({ code: { $regex: `^${escapeRegex(code)}`, $options: 'i' } });
  // Every word must be in the name, in any order
  name.split(/\s+/).filter(Boolean).forEach((w) => and.push({ name: { $regex: escapeRegex(w), $options: 'i' } }));
  // With or without dashes; text without any digit searches the value as written
  if (cnic) and.push(digitsOf(cnic) ? { cnicDigits: { $regex: digitsOf(cnic) } } : { cnic: { $regex: escapeRegex(cnic), $options: 'i' } });
  if (mobile) and.push(digitsOf(mobile) ? { phoneDigits: { $regex: digitsOf(mobile) } } : { mobile: { $regex: escapeRegex(mobile), $options: 'i' } });
  if (userName) and.push({ userName: { $regex: escapeRegex(userName), $options: 'i' } });
  if (q.login === 'yes') and.push({ hasLogin: true });
  if (q.login === 'no') and.push({ hasLogin: false });
  return { $and: and };
};

const customerSort = (q) => {
  const field = Object.hasOwn(CUSTOMER_SORTS, q.sortBy) ? CUSTOMER_SORTS[q.sortBy] : 'codeNumber';
  const dir = q.sortDir === 'asc' ? 1 : -1;
  return { [field]: dir, tajId: dir };
};

const CUSTOMER_HIDDEN = '-sourceHash -cnicDigits -phoneDigits -codeNumber -peopleAt -addresses -contacts -changeLog -__v';

// @route GET /api/taj-residencia/society-management/customers
router.get('/customers', requireSocietyAccess, async (req, res) => {
  try {
    const limit = PAGE_SIZES.includes(Number(req.query.limit)) ? Number(req.query.limit) : 100;
    const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
    const filter = customerFilter(req.query);
    const [customers, total, sync] = await Promise.all([
      TajSocietyCustomer.find(filter).select(CUSTOMER_HIDDEN).sort(customerSort(req.query)).skip((page - 1) * limit).limit(limit).lean(),
      TajSocietyCustomer.countDocuments(filter),
      getCustomerSyncStatus()
    ]);
    res.json({ success: true, data: { customers, total, page, limit, sync } });
  } catch (err) {
    fail(res, err);
  }
});

// @route GET /api/taj-residencia/society-management/customers/export (same filters as the list, all pages)
router.get('/customers/export', requireSocietyAccess, async (req, res) => {
  try {
    const customers = await TajSocietyCustomer.find(customerFilter(req.query)).sort(customerSort(req.query)).lean();
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Customers', { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = [
      { header: 'Code', key: 'code', width: 10 },
      { header: 'Name', key: 'name', width: 32 },
      { header: 'Relation Name', key: 'relationName', width: 28 },
      { header: 'CNIC', key: 'cnic', width: 18 },
      { header: 'Mobile', key: 'mobile', width: 28 },
      { header: 'Landline', key: 'landline', width: 18 },
      { header: 'Email', key: 'email', width: 30 },
      { header: 'User Name', key: 'userName', width: 22 },
      { header: 'Login', key: 'login', width: 12 },
      { header: 'Filer', key: 'filer', width: 8 }
    ];
    sheet.getRow(1).font = { bold: true };
    customers.forEach((c) => sheet.addRow({ ...c, login: c.hasLogin ? 'Login set' : 'Not found', filer: c.isFiler ? 'Yes' : 'No' }));
    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Society-Customers.xlsx"');
    res.send(Buffer.from(buffer));
  } catch (err) {
    fail(res, err);
  }
});

// @route POST /api/taj-residencia/society-management/customers/sync
// Reads everyone from the Taj ERP in the background (up to a minute or so); the page follows the status
router.post('/customers/sync', requireSocietyAccess, async (req, res) => {
  try {
    const run = await beginCustomerSync({ full: true, trigger: 'manual' });
    run().catch((err) => console.error('Society customer sync failed:', err.message));
    return res.status(202).json({ success: true, message: 'Customer sync started' });
  } catch (err) {
    return fail(res, err);
  }
});

// @route GET /api/taj-residencia/society-management/customers/sync
router.get('/customers/sync', requireSocietyAccess, async (req, res) => {
  try {
    res.json({ success: true, data: await getCustomerSyncStatus() });
  } catch (err) {
    fail(res, err);
  }
});

// @route GET /api/taj-residencia/society-management/customers/setup (may this user add or change customers, and the choices)
router.get('/customers/setup', requireSocietyAccess, (req, res) => {
  res.json({ success: true, data: { ...customers.setup(), canSave: canUseSociety(req.user, 'update') } });
});

const saveCustomer = (work) => async (req, res) => {
  try {
    res.json({ success: true, data: await work(req) });
  } catch (err) {
    fail(res, err);
  }
};
// @route POST /api/taj-residencia/society-management/customers
router.post('/customers', requireSocietyUpdate, saveCustomer((req) => customers.add(req.body, req.user)));
// @route PUT /api/taj-residencia/society-management/customers/:tajId
router.put('/customers/:tajId', requireSocietyUpdate, saveCustomer((req) => customers.edit(req.params.tajId, req.body, req.user)));

// @route GET /api/taj-residencia/society-management/customers/:tajId
router.get('/customers/:tajId', requireSocietyAccess, async (req, res) => {
  try {
    const tajId = Number(req.params.tajId);
    const customer = Number.isInteger(tajId)
      ? await TajSocietyCustomer.findOne({ tajId }).select('-sourceHash -phoneDigits -codeNumber -changeLog.by -__v').lean()
      : null;
    if (!customer) return res.status(404).json({ success: false, message: 'Customer not found' });
    const people = await customers.peopleOf(customer);
    const { cnicDigits, peopleAt, ...shown } = customer;
    return res.json({ success: true, data: { ...shown, ...people, rev: customer.rev ?? 0 } });
  } catch (err) {
    return fail(res, err);
  }
});

// ─── Sales orders (Tovus copy, kept up to date by tajSocietyOrderSync) ───────

const ORDER_SORTS = {
  order: 'orderNumber', orderDate: 'orderDate', customer: 'customerName', block: 'block', plot: 'plotNumber', agent: 'agentName', status: 'status'
};
const ORDER_HIDDEN = '-sourceHash -missCount -detailAt -__v'; // cnicDigits is taken off after the customer is matched
const contains = (v) => ({ $regex: escapeRegex(v), $options: 'i' });

const orderFilter = (q) => {
  const and = [{ removedFromTajAt: null }];
  const order = queryText(q.order);
  const customer = queryText(q.customer);
  const cnic = queryText(q.cnic);
  const plot = queryText(q.plot);
  if (order) and.push({ orderCode: { $regex: `^${escapeRegex(order)}`, $options: 'i' } });
  // A number is a customer code; otherwise every word must be in the name
  if (/^\d+$/.test(customer)) and.push({ customerCode: customer });
  else customer.split(/\s+/).filter(Boolean).forEach((w) => and.push({ customerName: contains(w) }));
  if (cnic) and.push(digitsOf(cnic) ? { cnicDigits: { $regex: digitsOf(cnic) } } : { cnic: contains(cnic) });
  if (plot) and.push({ $or: [{ plotNumber: contains(plot) }, { plotSize: contains(plot) }] });
  ['status', 'block'].forEach((key) => { if (queryText(q[key])) and.push({ [key]: queryText(q[key]) }); });
  if (queryText(q.agent)) and.push({ agentName: queryText(q.agent) });
  return { $and: and };
};

const orderSort = (q) => {
  const field = Object.hasOwn(ORDER_SORTS, q.sortBy) ? ORDER_SORTS[q.sortBy] : 'orderNumber';
  const dir = q.sortDir === 'asc' ? 1 : -1;
  return field === 'orderNumber' ? { orderNumber: dir } : { [field]: dir, orderNumber: -1 };
};

/** One page of orders, each with the Tovus customer it belongs to */
const listOrders = async (query) => {
  const limit = PAGE_SIZES.includes(Number(query.limit)) ? Number(query.limit) : 100;
  const page = Math.max(1, Math.floor(Number(query.page)) || 1);
  const filter = orderFilter(query);
  const [orders, total, sync] = await Promise.all([
    TajSocietyOrder.find(filter).select(ORDER_HIDDEN).sort(orderSort(query)).skip((page - 1) * limit).limit(limit).lean(),
    TajSocietyOrder.countDocuments(filter),
    getOrderSyncStatus()
  ]);
  // Customer codes repeat in the Taj ERP, so the CNIC has to agree too
  const customers = await TajSocietyCustomer
    .find({ code: { $in: [...new Set(orders.map((o) => o.customerCode).filter(Boolean))] } })
    .select('tajId code cnicDigits').lean();
  const byKey = new Map(customers.map((c) => [`${c.code}|${c.cnicDigits}`, c.tajId]));
  const data = orders.map(({ cnicDigits, ...o }) => ({ ...o, customerTajId: byKey.get(`${o.customerCode}|${cnicDigits}`) || null }));
  return { orders: data, total, page, limit, sync };
};

// @route GET /api/taj-residencia/society-management/sales-orders
router.get('/sales-orders', requireSocietyAccess, async (req, res) => {
  try {
    res.json({ success: true, data: await listOrders(req.query) });
  } catch (err) {
    fail(res, err);
  }
});

// @route GET /api/taj-residencia/society-management/sales-orders/search?order=&customer= (Sales Ops)
// Like the list, but while orders are still being copied the Taj ERP is asked for what is not here yet
router.get('/sales-orders/search', requireSocietyAccess, async (req, res) => {
  try {
    const order = queryText(req.query.order);
    const customer = queryText(req.query.customer);
    const query = { order, customer, limit: req.query.limit, page: req.query.page };
    const here = await listOrders(query);
    const exactHere = here.orders.some((o) => o.orderCode === order);
    const firstPage = here.page === 1; // turning pages must not ask the Taj ERP again
    const askTaj = !firstPage ? false : order ? !exactHere && /^\d{4,}$/.test(order) : Boolean(customer) && !here.sync.firstReadDone;
    if (!askTaj) return res.json({ success: true, data: here });

    // The Taj ERP only searches names: a customer code is turned into the name first
    let name = customer;
    if (!order && /^\d+$/.test(customer)) name = (await TajSocietyCustomer.findOne({ code: customer }).select('name').lean())?.name || '';
    try {
      const found = order || name ? await fetchMissingOrders({ order, customer: name }) : 0;
      return res.json({ success: true, data: found ? await listOrders(query) : here });
    } catch (err) {
      return res.json({ success: true, data: { ...here, tajError: err.message } });
    }
  } catch (err) {
    return fail(res, err);
  }
});

// @route GET /api/taj-residencia/society-management/sales-orders/filters (choices for the dropdowns)
router.get('/sales-orders/filters', requireSocietyAccess, async (req, res) => {
  try {
    const [statuses, agents, blocks] = await Promise.all(
      ['status', 'agentName', 'block'].map((f) => TajSocietyOrder.distinct(f, { removedFromTajAt: null }))
    );
    const tidy = (list) => list.filter(Boolean).sort((a, b) => a.localeCompare(b));
    res.json({ success: true, data: { statuses: tidy(statuses), agents: tidy(agents), blocks: tidy(blocks) } });
  } catch (err) {
    fail(res, err);
  }
});

// @route GET /api/taj-residencia/society-management/sales-orders/export (same filters as the list, all pages)
router.get('/sales-orders/export', requireSocietyAccess, async (req, res) => {
  try {
    const orders = await TajSocietyOrder.find(orderFilter(req.query)).sort(orderSort(req.query)).lean();
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Sales Orders', { views: [{ state: 'frozen', ySplit: 1 }] });
    const date = { style: { numFmt: 'dd-mmm-yyyy' }, width: 14 };
    sheet.columns = [
      { header: 'Order', key: 'orderNumber', width: 10 },
      { header: 'Status', key: 'status', width: 20 },
      { header: 'Order Date', key: 'orderDate', ...date },
      { header: 'Customer', key: 'customerName', width: 30 },
      { header: 'Customer Code', key: 'customerCode', width: 15 },
      { header: 'CNIC', key: 'cnic', width: 18 },
      { header: 'Block', key: 'block', width: 18 },
      { header: 'Type', key: 'orderType', width: 14 },
      { header: 'Plot Size', key: 'plotSize', width: 12 },
      { header: 'Plot Number', key: 'plotNumber', width: 14 },
      { header: 'Payment Plan', key: 'paymentPlan', width: 18 },
      { header: 'Agent', key: 'agentName', width: 30 },
      { header: 'Created On', key: 'createdDate', ...date }
    ];
    sheet.getRow(1).font = { bold: true };
    orders.forEach((o) => sheet.addRow(o));
    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Society-Sales-Orders.xlsx"');
    res.send(Buffer.from(buffer));
  } catch (err) {
    fail(res, err);
  }
});

// @route POST /api/taj-residencia/society-management/sales-orders/sync
// New orders now; the first read of all orders starts (or goes on) after that, in the background
router.post('/sales-orders/sync', requireSocietyAccess, async (req, res) => {
  try {
    const before = await getOrderSyncStatus();
    // Waits only until the job has started (or was refused)
    await new Promise((resolve, reject) => {
      runNewOrders({ trigger: 'manual', onLocked: resolve })
        .then(() => (before.firstReadDone || before.reading ? null : runOrderReading({ trigger: 'manual', firstReadOnly: true })))
        .catch((err) => {
          if (err.statusCode !== 409) console.error('Society order sync failed:', err.message);
          reject(err);
        });
    });
    return res.status(202).json({ success: true, message: 'Order sync started' });
  } catch (err) {
    return fail(res, err);
  }
});

// @route GET /api/taj-residencia/society-management/sales-orders/sync
router.get('/sales-orders/sync', requireSocietyAccess, async (req, res) => {
  try {
    res.json({ success: true, data: await getOrderSyncStatus() });
  } catch (err) {
    fail(res, err);
  }
});

// @route GET /api/taj-residencia/society-management/sales-orders/:orderNumber[?refresh=1]
// The order with its price, installments and payments, read from the Taj ERP now (or the last copy when it is down)
router.get('/sales-orders/:orderNumber', requireSocietyAccess, async (req, res) => {
  try {
    const orderNumber = Number(req.params.orderNumber);
    let known = Number.isInteger(orderNumber) && orderNumber > 0 && await TajSocietyOrder.exists({ orderNumber });
    // A link can point to an order that is not copied yet
    if (!known && /^\d{4,9}$/.test(req.params.orderNumber)) known = await fetchMissingOrders({ order: req.params.orderNumber });
    if (!known) return res.status(404).json({ success: false, message: 'Sales order not found' });
    let detail = null;
    let stale = false;
    let detailError = null;
    try {
      ({ detail, stale } = await getOrderDetail(orderNumber, { refresh: Boolean(req.query.refresh) }));
    } catch (err) {
      detailError = err.message; // the order itself can still be shown
    }
    const { cnicDigits, ...order } = await TajSocietyOrder.findOne({ orderNumber }).select(ORDER_HIDDEN).lean();
    const customer = await TajSocietyCustomer.findOne({ code: order.customerCode, cnicDigits }).select('tajId landline').lean();
    return res.json({ success: true, data: { order: { ...order, customerTajId: customer?.tajId || null, landline: customer?.landline || '' }, detail, stale, detailError } });
  } catch (err) {
    return fail(res, err);
  }
});

// ─── Order Merger (requests kept in Tovus; those of the Taj ERP are listed with them) ───

// @route GET /api/taj-residencia/society-management/mergers[?search&state&page&limit&refresh=1]
router.get('/mergers', requireSocietyAccess, async (req, res) => {
  try {
    const sync = await mergers.refreshIfOld({ force: Boolean(req.query.refresh) });
    const limit = PAGE_SIZES.includes(Number(req.query.limit)) ? Number(req.query.limit) : 25;
    const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
    const data = await mergers.listRequests({ search: queryText(req.query.search), state: queryText(req.query.state), page, limit, user: req.user });
    res.json({ success: true, data: { ...data, canEdit: canUseSociety(req.user, 'update'), sync } });
  } catch (err) {
    fail(res, err);
  }
});

// @route GET /api/taj-residencia/society-management/mergers/client-orders?client=<customer tajId>[&request=<id being edited>]
router.get('/mergers/client-orders', requireSocietyAccess, async (req, res) => {
  try {
    res.json({ success: true, data: await mergers.clientOrders(Number(req.query.client), queryText(req.query.request) || null) });
  } catch (err) {
    fail(res, err);
  }
});

// @route POST /mergers, PUT /mergers/:id, POST /mergers/:id/approve, POST /mergers/:id/reject
router.post('/mergers', requireSocietyUpdate, async (req, res) => {
  try {
    res.status(201).json({ success: true, data: await mergers.create(req.body, req.user) });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message, code: err.code });
  }
});
router.put('/mergers/:id', requireSocietyUpdate, async (req, res) => {
  try {
    await mergers.edit(req.params.id, req.body, req.user);
    res.json({ success: true });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message, code: err.code });
  }
});
Object.entries({ approve: 'approved', reject: 'rejected' }).forEach(([action, state]) => {
  router.post(`/mergers/:id/${action}`, requireSocietyUpdate, async (req, res) => {
    try {
      await mergers.decide(req.params.id, req.body, req.user, state);
      res.json({ success: true });
    } catch (err) {
      fail(res, err);
    }
  });
});

// @route POST /mergers/:id/send, /finish, /withdraw { reason } (once society payments are kept in Tovus)
['send', 'finish', 'withdraw'].forEach((action) => {
  router.post(`/mergers/:id/${action}`, requireSocietyUpdate, async (req, res) => {
    try {
      await mergers[action](req.params.id, req.body, req.user);
      res.json({ success: true });
    } catch (err) {
      fail(res, err);
    }
  });
});

// ─── Payment Plan Configuration (kept in Tovus) ───

// @route GET|POST /api/taj-residencia/society-management/payment-plans, PUT|DELETE .../payment-plans/:id
router.get('/payment-plans', requireSocietyAccess, async (req, res) => {
  try {
    const [plans, catalogues] = await Promise.all([paymentPlans.list(), TajSocietyOrder.distinct('block', { removedFromTajAt: null })]);
    res.json({ success: true, data: { plans, catalogues: catalogues.filter(Boolean).sort((a, b) => a.localeCompare(b)), canEdit: canUseSociety(req.user, 'update') } });
  } catch (err) {
    fail(res, err);
  }
});
router.post('/payment-plans', requireSocietyUpdate, async (req, res) => {
  try {
    res.status(201).json({ success: true, data: await paymentPlans.create(req.body, req.user) });
  } catch (err) {
    fail(res, err);
  }
});
router.put('/payment-plans/:id', requireSocietyUpdate, async (req, res) => {
  try {
    await paymentPlans.edit(req.params.id, req.body, req.user);
    res.json({ success: true });
  } catch (err) {
    fail(res, err);
  }
});
router.delete('/payment-plans/:id', requireSocietyUpdate, async (req, res) => {
  try {
    await paymentPlans.remove(req.params.id, req.user);
    res.json({ success: true });
  } catch (err) {
    fail(res, err);
  }
});

// ─── Statement of Dues (from the copied installments; one order's statement uses /sales-orders/:orderNumber) ───

const duesQuery = (q) => ({
  filter: orderFilter(q),
  show: q.show === 'all' ? 'all' : 'overdue',
  sortBy: queryText(q.sortBy),
  sortDir: q.sortDir === 'asc' ? 'asc' : 'desc'
});

// @route GET /api/taj-residencia/society-management/dues?order=&customer=&cnic=&block=&status=&show=
router.get('/dues', requireSocietyAccess, async (req, res) => {
  try {
    const limit = PAGE_SIZES.includes(Number(req.query.limit)) ? Number(req.query.limit) : 100;
    const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
    const { rows, ...rest } = await listDues(duesQuery(req.query));
    res.json({ success: true, data: { rows: rows.slice((page - 1) * limit, page * limit), total: rows.length, ...rest } });
  } catch (err) {
    fail(res, err);
  }
});

// @route GET /api/taj-residencia/society-management/dues/export (same filters as the list, all pages)
router.get('/dues/export', requireSocietyAccess, async (req, res) => {
  try {
    const { rows } = await listDues(duesQuery(req.query));
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Statement of Dues', { views: [{ state: 'frozen', ySplit: 1 }] });
    const amount = { style: { numFmt: '#,##0' }, width: 18 };
    sheet.columns = [
      { header: 'Order', key: 'orderNumber', width: 10 },
      { header: 'Status', key: 'status', width: 20 },
      { header: 'Customer', key: 'customerName', width: 30 },
      { header: 'Customer Code', key: 'customerCode', width: 15 },
      { header: 'CNIC', key: 'cnic', width: 18 },
      { header: 'Sector', key: 'block', width: 18 },
      { header: 'Type', key: 'orderType', width: 14 },
      { header: 'Plot Size', key: 'plotSize', width: 12 },
      { header: 'Plot Number', key: 'plotNumber', width: 14 },
      { header: 'Late Installments', key: 'lateCount', width: 17 },
      { header: 'Oldest Due Date', key: 'oldestDue', style: { numFmt: 'dd-mmm-yyyy' }, width: 16 },
      { header: 'Overdue (Rs)', key: 'overdue', ...amount },
      { header: 'Surcharge (Rs)', key: 'surcharge', ...amount },
      { header: 'Payable Now (Rs)', key: 'payable', ...amount },
      { header: 'Not Due Yet (Rs)', key: 'notDue', ...amount }
    ];
    sheet.getRow(1).font = { bold: true };
    rows.forEach((r) => sheet.addRow(r));
    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Society-Statement-of-Dues.xlsx"');
    res.send(Buffer.from(buffer));
  } catch (err) {
    fail(res, err);
  }
});

// @route GET /api/taj-residencia/society-management/dues/sheet?search=<order, form or transfer number> or ?order=<order number>
router.get('/dues/sheet', requireSocietyAccess, async (req, res) => {
  try {
    const search = queryText(req.query.search);
    const order = queryText(req.query.order);
    if (!search && !/^\d{1,9}$/.test(order)) return res.status(400).json({ success: false, message: 'Enter an order, form or transfer number' });
    return res.json({ success: true, data: await duesSheet.loadSheet({ search, order }) });
  } catch (err) {
    return fail(res, err);
  }
});

// @route GET /api/taj-residencia/society-management/dues/settings (tax rates, DC rates)
router.get('/dues/settings', requireSocietyAccess, async (req, res) => {
  try {
    res.json({ success: true, data: { ...await duesSheet.getSettings(), canEdit: canUseSociety(req.user, 'update') } });
  } catch (err) {
    fail(res, err);
  }
});

// @route PUT /api/taj-residencia/society-management/dues/settings
router.put('/dues/settings', requireSocietyUpdate, async (req, res) => {
  try {
    res.json({ success: true, data: { ...await duesSheet.saveSettings(req.body, req.user), canEdit: true } });
  } catch (err) {
    fail(res, err);
  }
});

// ─── Lien marking (a short list: read from the Taj ERP when the page opens, copy kept in Tovus) ───

// @route GET /api/taj-residencia/society-management/liens[?refresh=1]
router.get('/liens', requireSocietyAccess, async (req, res) => {
  try {
    res.json({ success: true, data: await getLiens({ refresh: Boolean(req.query.refresh) }) });
  } catch (err) {
    fail(res, err);
  }
});

// @route GET /api/taj-residencia/society-management/liens/export[?ids=16,15] (these liens, in this order)
router.get('/liens/export', requireSocietyAccess, async (req, res) => {
  try {
    let { liens } = await getLiens();
    if (typeof req.query.ids === 'string' && req.query.ids) {
      const byId = new Map(liens.map((l) => [l.tajId, l]));
      liens = req.query.ids.split(',').map((id) => byId.get(Number(id))).filter(Boolean);
    }
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Liens', { views: [{ state: 'frozen', ySplit: 1 }] });
    const date = { style: { numFmt: 'dd-mmm-yyyy' }, width: 18 };
    sheet.columns = [
      { header: 'Order', key: 'orderNumber', width: 10 },
      { header: 'Customer', key: 'customerName', width: 28 },
      { header: 'Customer Code', key: 'customerCode', width: 15 },
      { header: 'CNIC', key: 'cnic', width: 18 },
      { header: 'Sector', key: 'sector', width: 14 },
      { header: 'Type', key: 'orderType', width: 14 },
      { header: 'Size', key: 'plotSize', width: 10 },
      { header: 'Plot Number', key: 'plotNumber', width: 13 },
      { header: 'Lien Bank', key: 'bank', width: 70 },
      { header: 'Lien Create Date', key: 'createDate', ...date },
      { header: 'Lien Discharge Date', key: 'dischargeDate', ...date },
      { header: 'Reference Num', key: 'referenceNumber', width: 32 }
    ];
    sheet.getRow(1).font = { bold: true };
    liens.forEach((l) => sheet.addRow(l));
    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Society-Liens.xlsx"');
    res.send(Buffer.from(buffer));
  } catch (err) {
    fail(res, err);
  }
});

// ─── Surcharge (calculated here from the copied installments; the Taj ERP has no API to save one) ───

// @route GET /api/taj-residencia/society-management/surcharge/options (dropdown choices and the state of the copy)
router.get('/surcharge/options', requireSocietyAccess, async (req, res) => {
  try {
    const [options, copy] = await Promise.all([surchargeOptions(), getInstallmentStatus()]);
    res.json({ success: true, data: { ...options, copy } });
  } catch (err) {
    fail(res, err);
  }
});

// @route POST /api/taj-residencia/society-management/surcharge/search (POST: the code lists can be long; changes nothing)
router.post('/surcharge/search', requireSocietyAccess, async (req, res) => {
  try {
    res.json({ success: true, data: await searchOverdue(req.body) });
  } catch (err) {
    fail(res, err);
  }
});

// @route POST /api/taj-residencia/society-management/surcharge/export (the same search, all rows, CSV)
router.post('/surcharge/export', requireSocietyAccess, async (req, res) => {
  try {
    const csv = await exportOverdue(req.body);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="Society-Surcharge.csv"');
    res.send(csv);
  } catch (err) {
    fail(res, err);
  }
});

// @route GET /api/taj-residencia/society-management/surcharge/copy
router.get('/surcharge/copy', requireSocietyAccess, async (req, res) => {
  try {
    res.json({ success: true, data: await getInstallmentStatus() });
  } catch (err) {
    fail(res, err);
  }
});

// @route POST /api/taj-residencia/society-management/surcharge/copy (read all installments, in the background)
router.post('/surcharge/copy', requireSocietyAccess, async (req, res) => {
  try {
    await new Promise((resolve, reject) => {
      runInstallmentReading({ trigger: 'manual', onLocked: resolve }).catch((err) => {
        if (err.statusCode !== 409) console.error('Society installments:', err.message);
        reject(err);
      });
    });
    return res.status(202).json({ success: true, message: 'Reading installments started' });
  } catch (err) {
    return fail(res, err);
  }
});

// ─── Transfers in progress (Tovus copy, read again in the background when the page opens) ───

const STAGES = ['T&R', 'T&R Supervisor', 'Finance', 'Finance Supervisor', 'Legal, Tax or Audit'];

/** Transfers in progress; special=yes → only the Special Transfer ones */
const currentTransfers = (q) => ({ ...(q.closed ? { state: { $in: ['finished', 'cancelled', 'converted'].includes(q.closed) ? [q.closed] : ['finished', 'cancelled', 'converted'] } } : { removedFromTajAt: null }), ...(q.special === 'yes' ? { isSpecial: true } : {}) });

/** stage=2 → waiting at that step; reached=2 → also the ones that went on from there (what the Taj ERP lists) */
const transferFilter = (q) => {
  const and = [currentTransfers(q)];
  // Kept in Tovus: the approval says where it stands, not the Taj ERP's four steps
  const step = (v) => (!paymentsInTovus() && /^[0-4]$/.test(String(v ?? '')) ? Number(v) : null);
  if (step(q.stage) !== null) and.push({ stage: step(q.stage) });
  else if (step(q.reached) !== null) and.push({ stage: { $gte: step(q.reached) } });
  const order = queryText(q.order);
  const customer = queryText(q.customer);
  if (order) and.push({ orderCode: { $regex: `^${escapeRegex(order)}` } });
  if (customer) {
    const digits = digitsOf(customer);
    const match = (who) => (digits
      ? { $or: [{ [`${who}.code`]: customer }, { [`${who}.cnicDigits`]: { $regex: digits } }] }
      : { $and: customer.split(/\s+/).map((w) => ({ [`${who}.name`]: contains(w) })) });
    and.push({ $or: [match('seller'), match('purchaser')] });
  }
  if (queryText(q.type)) and.push({ typeName: queryText(q.type) });
  const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(queryText(v)) ? new Date(`${queryText(v)}T00:00:00.000Z`) : null);
  const range = { ...(day(q.from) ? { $gte: day(q.from) } : {}), ...(day(q.to) ? { $lte: day(q.to) } : {}) };
  if (Object.keys(range).length) and.push({ transferDate: range });
  return { $and: and };
};

const orderCopyTried = new Map(); // order number → when; an order that fails is asked again after an hour
let copyingOrders = false;
/** Copies the transfers' orders that Tovus does not have yet, in the background and one at a time (the Taj ERP is slow) */
const copyTransferOrders = async (orderNumbers) => {
  const due = orderNumbers.filter((n) => Date.now() - (orderCopyTried.get(n) || 0) > 60 * 60 * 1000);
  if (copyingOrders || !due.length) return;
  copyingOrders = true;
  for (const orderNumber of due) {
    orderCopyTried.set(orderNumber, Date.now());
    try {
      const known = await TajSocietyOrder.exists({ orderNumber }) || await fetchMissingOrders({ order: String(orderNumber) });
      if (known) await getOrderDetail(orderNumber);
    } catch (err) {
      console.warn(`Society transfers: order ${orderNumber} could not be copied. ${err.message}`);
    }
  }
  copyingOrders = false;
};

/** Plot type and installment status of the transfers' orders, from the Tovus copy (null = not copied yet) */
const orderFacts = async (orderNumbers) => {
  const today = new Date(`${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' })}T00:00:00.000Z`);
  const [orders, details] = await Promise.all([
    TajSocietyOrder.find({ orderNumber: { $in: orderNumbers } }).select('orderNumber orderType').lean(),
    TajSocietyOrderDetail.find({ orderNumber: { $in: orderNumbers }, installmentsAt: { $ne: null } })
      .select('orderNumber installments.type installments.balance installments.discount installments.dueDate').lean()
  ]);
  const types = new Map(orders.map((o) => [o.orderNumber, o.orderType]));
  const statuses = new Map(details.filter((d) => d.installments.length).map((d) => {
    // The transfer fee has its own column; an overpaid charge does not settle another one
    const open = d.installments.filter((i) => i.balance - (i.discount || 0) > 1 && i.type !== 'Transfer Fee');
    const overdue = open.some((i) => i.dueDate && i.dueDate < today);
    return [d.orderNumber, overdue ? 'Overdue' : open.length ? 'Up to date' : 'Fully paid'];
  }));
  if (!paymentsInTovus()) copyTransferOrders(orderNumbers.filter((n) => !types.has(n) || !details.some((d) => d.orderNumber === n)));
  return (orderNumber) => ({ plotType: types.get(orderNumber) || null, installmentStatus: statuses.get(orderNumber) || null });
};

const TRANSFER_HIDDEN = '-__v -createdAt -updatedAt';

/** at=37,34 (authorities) or new, finish; passed=1 → also those that went on from there */
const tovusPlace = (q) => ({ at: queryText(q.at).split(',').filter((v) => /^(\d{1,4}|new|finish)$/.test(v)), passed: q.passed === '1' });
/** The Special Transfer page's two lists: before (stage=0) and after (reached=1) the first approval */
const tovusTransfers = (q, { rows }) => {
  if (q.at) return rows;
  if (q.stage === '0') return rows.filter((t) => !t.stage);
  return q.reached === '1' ? rows.filter((t) => t.stage) : rows;
};

// @route GET /api/taj-residencia/society-management/transfers[?refresh=1][&special=yes][&orderFacts=1]
router.get('/transfers', requireSocietyAccess, async (req, res) => {
  try {
    const sync = await refreshIfOld({ force: Boolean(req.query.refresh) });
    const limit = PAGE_SIZES.includes(Number(req.query.limit)) ? Number(req.query.limit) : 25;
    const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
    const filter = transferFilter(req.query);
    const inTovus = paymentsInTovus();
    const types = await TajSocietyTransfer.distinct('typeName', currentTransfers(req.query));
    let rows;
    let total;
    let stageCounts;
    let places;
    if (inTovus && !req.query.closed) {
      // A few hundred at most: where each one stands is in its approval
      const everyone = await transferWork.openTransfers(currentTransfers(req.query), req.user);
      const found = tovusTransfers(req.query, await transferWork.openTransfers(filter, req.user, tovusPlace(req.query)));
      total = found.length;
      rows = found.slice((page - 1) * limit, page * limit);
      const queue = everyone.all.filter((t) => !t.stage).length;
      stageCounts = [queue, everyone.all.length - queue, 0, 0, 0];
      places = await transferWork.placesOf(everyone.all);
    } else {
      const [found, n, byStage] = await Promise.all([
        TajSocietyTransfer.find(filter).select(TRANSFER_HIDDEN).sort({ tajId: -1 }).skip((page - 1) * limit).limit(limit).lean(),
        TajSocietyTransfer.countDocuments(filter),
        TajSocietyTransfer.aggregate([{ $match: currentTransfers(req.query) }, { $group: { _id: '$stage', n: { $sum: 1 } } }])
      ]);
      rows = found;
      total = n;
      stageCounts = STAGES.map((_, i) => byStage.find((s) => s._id === i)?.n || 0);
    }
    const facts = req.query.orderFacts ? await orderFacts(rows.map((t) => t.orderNumber).filter(Boolean)) : () => ({});
    const approvals = await ofTransfers(rows.map((t) => t.tajId), req.user);
    const orders = inTovus ? await TajSocietyOrder.find({ orderNumber: { $in: rows.map((t) => t.orderNumber) } }).select('orderNumber status').lean() : [];
    const statusOf = new Map(orders.map((o) => [o.orderNumber, o.status]));
    // Customer codes repeat in the Taj ERP, so the CNIC has to agree too
    const people = rows.flatMap((t) => [t.seller, t.purchaser]);
    const customers = await TajSocietyCustomer.find({ code: { $in: people.map((p) => p.code).filter(Boolean) } }).select('tajId code cnicDigits').lean();
    const byKey = new Map(customers.map((c) => [`${c.code}|${c.cnicDigits}`, c.tajId]));
    const withId = ({ cnicDigits, ...p }) => ({ ...p, tajId: byKey.get(`${p.code}|${cnicDigits}`) || null });
    res.json({
      success: true,
      data: {
        transfers: rows.map((t) => ({ ...t, ...facts(t.orderNumber), orderStatus: statusOf.get(t.orderNumber) || '', seller: withId(t.seller), purchaser: withId(t.purchaser), approval: approvals.get(t.tajId) || null })),
        canEdit: canUseSociety(req.user, 'update'),
        canCancel: inTovus && canUseSociety(req.user, 'approve'),
        inTovus,
        places,
        total,
        page,
        limit,
        copyingOrders: Boolean(req.query.orderFacts) && copyingOrders,
        stageCounts,
        types: types.filter(Boolean).sort((a, b) => a.localeCompare(b)),
        sync
      }
    });
  } catch (err) {
    fail(res, err);
  }
});

// @route GET /api/taj-residencia/society-management/transfers/export (same filters as the list, all pages)
router.get('/transfers/export', requireSocietyAccess, async (req, res) => {
  try {
    const rows = paymentsInTovus() && !req.query.closed
      ? tovusTransfers(req.query, await transferWork.openTransfers(transferFilter(req.query), req.user, tovusPlace(req.query)))
      : await TajSocietyTransfer.find(transferFilter(req.query)).sort({ tajId: -1 }).lean();
    const waitingAt = (t) => {
      if (t.state && t.removedFromTajAt) return { finished: 'Finished', cancelled: 'Cancelled', converted: 'Converted' }[t.state];
      if (!paymentsInTovus()) return STAGES[t.stage];
      if (t.at === 'finish') return 'Approved, to be finished';
      return t.at === 'new' ? 'Not sent or sent back' : t.approval.stages[t.approval.stage].authorityName;
    };
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Transfers', { views: [{ state: 'frozen', ySplit: 1 }] });
    const column = (header, key, width, extra) => ({ header, key, width, ...extra });
    sheet.columns = [
      column('Transfer ID', 'tajId', 12), column('Order', 'orderNumber', 10), column('Type', 'typeName', 30), column('Plot Size', 'plotSize', 12),
      column('Transfer Date', 'transferDate', 15, { style: { numFmt: 'dd-mmm-yyyy' } }), column('Special', 'special', 9),
      column('Seller', 'sellerName', 28), column('Seller Code', 'sellerCode', 12), column('Seller CNIC', 'sellerCnic', 18), column('Seller Mobile', 'sellerMobile', 18),
      column('Purchaser', 'purchaserName', 28), column('Purchaser Code', 'purchaserCode', 15), column('Purchaser CNIC', 'purchaserCnic', 18), column('Purchaser Mobile', 'purchaserMobile', 18),
      column('Fee', 'fee', 11), column('Fee Discount', 'feeDiscount', 13), column('Fee Paid', 'feePaid', 11), column('Tax', 'taxNote', 60),
      column('Waiting At', 'waiting', 22), column('Notes', 'notes', 30)
    ];
    sheet.getRow(1).font = { bold: true };
    rows.forEach((t) => sheet.addRow({
      ...t,
      special: t.isSpecial ? 'Yes' : 'No',
      sellerName: t.seller.name, sellerCode: t.seller.code, sellerCnic: t.seller.cnic, sellerMobile: t.seller.mobile,
      purchaserName: t.purchaser.name, purchaserCode: t.purchaser.code, purchaserCnic: t.purchaser.cnic, purchaserMobile: t.purchaser.mobile,
      waiting: waitingAt(t)
    }));
    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Society-Transfers.xlsx"');
    res.send(Buffer.from(buffer));
  } catch (err) {
    fail(res, err);
  }
});

// @route GET /api/taj-residencia/society-management/transfers/check-order?order=110005 (the Create window)
router.get('/transfers/check-order', requireSocietyAccess, async (req, res) => {
  try {
    const order = queryText(req.query.order);
    if (!/^\d{1,9}$/.test(order)) return res.status(400).json({ success: false, message: 'Enter an order number' });
    const data = paymentsInTovus() ? await transferWork.checkOrder(order) : await checkOrderForTransfer(order);
    if (!data) return res.status(404).json({ success: false, message: `The Taj ERP has no order ${order}` });
    return res.json({ success: true, data });
  } catch (err) {
    return fail(res, err);
  }
});

// @route GET /api/taj-residencia/society-management/transfer-fees[?refresh=1]
router.get('/transfer-fees', requireSocietyAccess, async (req, res) => {
  try {
    const sync = await refreshFeesIfOld({ force: Boolean(req.query.refresh) });
    res.json({ success: true, data: { fees: await listFees(), sync, plotTypes: Object.values(PLOT_TYPES), inTovus: paymentsInTovus(), canEdit: paymentsInTovus() && canUseSociety(req.user, 'approve') } });
  } catch (err) {
    fail(res, err);
  }
});

// @route POST /transfer-fees, PUT /transfer-fees/:id { typeName, plotSize, plotType, fee }
const saveTransferFee = async (req, res) => {
  if (!canUseSociety(req.user, 'approve')) return res.status(403).json({ success: false, message: 'Your role needs the "approve" right on Society Management for this.' });
  try {
    return res.json({ success: true, data: await saveFee(req.params.id ?? null, req.body, req.user) });
  } catch (err) {
    return fail(res, err);
  }
};
router.post('/transfer-fees', requireSocietyAccess, saveTransferFee);
router.put('/transfer-fees/:id', requireSocietyAccess, saveTransferFee);

// @route GET /api/taj-residencia/society-management/transfer-fees/export[?ids=1043,1044] (these fees, in this order)
router.get('/transfer-fees/export', requireSocietyAccess, async (req, res) => {
  try {
    let fees = await listFees();
    if (typeof req.query.ids === 'string' && req.query.ids) {
      const byId = new Map(fees.map((f) => [f.tajId, f]));
      fees = req.query.ids.split(',').map((id) => byId.get(Number(id))).filter(Boolean);
    }
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Transfer Fees', { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = [
      { header: 'Sr #', key: 'sr', width: 7 },
      { header: 'Transfer Type', key: 'typeName', width: 42 },
      { header: 'Product Name', key: 'plotSize', width: 16 },
      { header: 'Plot Type', key: 'plotType', width: 14 },
      { header: 'Transfer Fee', key: 'fee', width: 14, style: { numFmt: '#,##0.##' } }
    ];
    sheet.getRow(1).font = { bold: true };
    fees.forEach((f, i) => sheet.addRow({ ...f, sr: i + 1 }));
    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Society-Transfer-Fees.xlsx"');
    res.send(Buffer.from(buffer));
  } catch (err) {
    fail(res, err);
  }
});

// ─── Transfer check list (kept in Tovus, on the transfers copied from the Taj ERP) ───

// @route GET /api/taj-residencia/society-management/check-list[?order&customer&type&state&page&limit&refresh=1]
router.get('/check-list', requireSocietyAccess, async (req, res) => {
  try {
    const sync = await refreshIfOld({ force: Boolean(req.query.refresh) });
    const { order, customer, type } = req.query;
    const [found, types] = await Promise.all([
      TajSocietyTransfer.find(transferFilter({ order, customer, type })).select(TRANSFER_HIDDEN).sort({ tajId: -1 }).lean(),
      checkList.transferTypes()
    ]);
    const all = await checkList.withCheckLists(found);
    const stateCounts = Object.fromEntries(checkList.STATES.map((s) => [s, all.filter((t) => t.checkList.state === s).length]));
    const rows = checkList.STATES.includes(req.query.state) ? all.filter((t) => t.checkList.state === req.query.state) : all;
    const places = paymentsInTovus() ? new Map((await transferWork.openTransfers({ removedFromTajAt: null }, req.user)).all.map((t) => [t.tajId, t.at === 'new' ? 'Not sent or sent back' : t.at === 'finish' ? 'Approved, to be finished' : t.approval.stages[t.approval.stage].authorityName])) : null;
    const limit = PAGE_SIZES.includes(Number(req.query.limit)) ? Number(req.query.limit) : 25;
    const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
    res.json({
      success: true,
      data: {
        transfers: rows.slice((page - 1) * limit, page * limit).map((t) => ({ ...t, waitingAt: places ? places.get(t.tajId) : STAGES[t.stage] })),
        total: rows.length,
        matching: all.length,
        stateCounts,
        types,
        inTovus: paymentsInTovus(),
        canEdit: canUseSociety(req.user, 'update'),
        sync
      }
    });
  } catch (err) {
    fail(res, err);
  }
});

// @route GET|POST|PUT|DELETE /api/taj-residencia/society-management/check-list/items[/:id] (the check list of each transfer type)
router.get('/check-list/items', requireSocietyAccess, async (req, res) => {
  try {
    const [items, types] = await Promise.all([checkList.activeItems(), checkList.transferTypes()]);
    res.json({ success: true, data: { items, types, canEdit: canUseSociety(req.user, 'update') } });
  } catch (err) {
    fail(res, err);
  }
});
router.post('/check-list/items', requireSocietyUpdate, async (req, res) => {
  try {
    res.status(201).json({ success: true, data: await checkList.addItem(req.body, req.user) });
  } catch (err) {
    fail(res, err);
  }
});
router.put('/check-list/items/:id', requireSocietyUpdate, async (req, res) => {
  try {
    res.json({ success: true, data: await checkList.changeItem(req.params.id, req.body, req.user) });
  } catch (err) {
    fail(res, err);
  }
});
router.delete('/check-list/items/:id', requireSocietyUpdate, async (req, res) => {
  try {
    await checkList.removeItem(req.params.id, req.user);
    res.json({ success: true });
  } catch (err) {
    fail(res, err);
  }
});

// @route PUT /api/taj-residencia/society-management/check-list/:transferId/items/:itemId { done?, note? }
router.put('/check-list/:transferId/items/:itemId', requireSocietyUpdate, async (req, res) => {
  try {
    const data = await checkList.markItem({ transferId: req.params.transferId, itemId: req.params.itemId, body: req.body, user: req.user });
    res.json({ success: true, data });
  } catch (err) {
    fail(res, err);
  }
});

// @route GET /api/taj-residencia/society-management/upgrades/choices (sectors and sizes with their latest price)
router.get('/upgrades/choices', requireSocietyAccess, async (req, res) => {
  try {
    res.json({ success: true, data: await inventory.plotChoices() });
  } catch (err) {
    fail(res, err);
  }
});

// ─── Buyback, Cancellation and UP/Downgrade (requests and approvals kept in Tovus; the Taj ERP's own orders listed with them) ───
// The same four routes under /buybacks, /cancellations and /upgrades
Object.entries(orderRequests).forEach(([path, requests]) => {
  // @route GET .../buybacks?view=all|history|0|1|2[&state=in_progress|completed|deleted (history)&order&customer&page&limit&refresh=1]
  router.get(`/${path}`, requireSocietyAccess, async (req, res) => {
    try {
      const view = ['0', '1', '2'].includes(req.query.view) ? Number(req.query.view) : req.query.view === 'history' ? 'history' : 'all';
      // The step pages show nothing from the Taj ERP
      const sync = typeof view === 'number' ? null : await requests.refreshIfOld({ force: Boolean(req.query.refresh) });
      const data = await requests.list({
        view,
        state: ['in_progress', 'completed', 'rejected', 'deleted'].includes(req.query.state) ? req.query.state : '',
        order: queryText(req.query.order),
        customer: queryText(req.query.customer),
        limit: PAGE_SIZES.includes(Number(req.query.limit)) ? Number(req.query.limit) : 25,
        page: Math.max(1, Math.floor(Number(req.query.page)) || 1),
        user: req.user
      });
      res.json({ success: true, data: { ...data, sync, canEdit: canUseSociety(req.user, 'update') } });
    } catch (err) {
      fail(res, err);
    }
  });

  // @route POST .../buybacks { order, narration, amount? } (amount: buyback premium, or a discount below 0)
  // .../upgrades { order, narration, direction, sector, size, plotNumber?, price, charges? }
  router.post(`/${path}`, requireSocietyUpdate, async (req, res) => {
    try {
      const { _id } = await requests.create(req.body, req.user);
      res.status(201).json({ success: true, data: { _id } });
    } catch (err) {
      fail(res, err);
    }
  });

  // @route POST .../buybacks/:id/approve { step, note? }
  router.post(`/${path}/:id/approve`, requireSocietyUpdate, async (req, res) => {
    try {
      res.json({ success: true, data: await requests.approve(req.params.id, req.body, req.user) });
    } catch (err) {
      fail(res, err);
    }
  });

  // @route POST .../buybacks/:id/send, /finish, /settle { refund?, penalty?, kept }, /cheques { cheques } (once society payments are kept in Tovus)
  ['send', 'finish', 'settle', 'cheques'].forEach((action) => {
    router.post(`/${path}/:id/${action}`, requireSocietyUpdate, async (req, res) => {
      try {
        await requests[action](req.params.id, req.body, req.user);
        res.json({ success: true });
      } catch (err) {
        fail(res, err);
      }
    });
  });

  // @route POST .../buybacks/:id/delete { reason? } (stays in the history)
  router.post(`/${path}/:id/delete`, requireSocietyUpdate, async (req, res) => {
    try {
      await requests.remove(req.params.id, req.body, req.user);
      res.json({ success: true });
    } catch (err) {
      fail(res, err);
    }
  });
});

// ─── Inventory (view only, worked out from the copied orders; the Taj ERP gives only the number of plots) ───

const inventoryQuery = (q) => Object.fromEntries(
  ['view', 'search', 'sector', 'type', 'size', 'status', 'plotStatus', 'possession', 'sortBy', 'sortDir'].map((k) => [k, queryText(q[k])])
);

// @route POST /api/taj-residencia/society-management/inventory/read (streets, categories and prices, in the background)
router.post('/inventory/read', requireSocietyAccess, async (req, res) => {
  try {
    await new Promise((resolve, reject) => {
      runPlotReading({ onLocked: resolve }).catch((err) => {
        if (err.statusCode !== 409) console.error('Society plot details:', err.message);
        reject(err);
      });
    });
    res.status(202).json({ success: true });
  } catch (err) {
    fail(res, err);
  }
});

// sectors, streets, categories, plot-types, pricing, map-plots, allotment, plot-status
router.param('inventoryList', (req, res, next, name) => (inventory.isList(name)
  ? next()
  : res.status(404).json({ success: false, message: 'This inventory list does not exist' })));

// @route GET /api/taj-residencia/society-management/inventory/:inventoryList[?view&search&sector&type&size&status&sortBy&sortDir&page&limit]
router.get('/inventory/:inventoryList', requireSocietyAccess, async (req, res) => {
  try {
    const limit = PAGE_SIZES.includes(Number(req.query.limit)) ? Number(req.query.limit) : 25;
    const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
    const { rows, ...list } = await inventory.readList(req.params.inventoryList, inventoryQuery(req.query));
    res.json({
      success: true,
      data: {
        ...list, rows: rows.slice((page - 1) * limit, page * limit), total: rows.length, reading: list.needsDetails ? await getPlotReadingStatus() : null
      }
    });
  } catch (err) {
    fail(res, err);
  }
});

// @route GET /api/taj-residencia/society-management/inventory/:inventoryList/export (same filters, all pages)
router.get('/inventory/:inventoryList/export', requireSocietyAccess, async (req, res) => {
  try {
    const { title, columns, rows, totals } = await inventory.readList(req.params.inventoryList, inventoryQuery(req.query));
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet(title, { views: [{ state: 'frozen', ySplit: 1 }] });
    const formats = { number: '#,##0', money: '#,##0.##', date: 'dd mmm yyyy' };
    sheet.columns = [{ header: 'Sr #', key: 'sr', width: 7 }, ...columns.map((c) => ({
      header: c.label, key: c.key, width: formats[c.kind] ? 18 : 24, ...(formats[c.kind] ? { style: { numFmt: formats[c.kind] } } : {})
    }))];
    sheet.getRow(1).font = { bold: true };
    rows.forEach((r, i) => sheet.addRow({ ...r, sr: i + 1 }));
    if (totals) sheet.addRow(totals).font = { bold: true };
    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Society-${title.replace(/\s+/g, '-')}.xlsx"`);
    res.send(Buffer.from(buffer));
  } catch (err) {
    fail(res, err);
  }
});

// ─── Taj Records (from the Taj ERP's database backup, view only) ─────────────

const recordPage = (q) => ({
  limit: PAGE_SIZES.includes(Number(q.limit)) ? Number(q.limit) : 25,
  page: Math.max(1, Math.floor(Number(q.page)) || 1)
});

// @route GET /api/taj-residencia/society-management/records/kinds
router.get('/records/kinds', requireSocietyAccess, async (req, res) => {
  try {
    res.json({ success: true, data: { ...(await records.listKinds()), canSeeTables: isSocietyAdmin(req.user) } });
  } catch (err) {
    fail(res, err);
  }
});

// @route GET /api/taj-residencia/society-management/records[?kind&search&status&type&from&to&page&limit]
router.get('/records', requireSocietyAccess, async (req, res) => {
  try {
    res.json({ success: true, data: await records.listRecords(req.query, recordPage(req.query)) });
  } catch (err) {
    fail(res, err);
  }
});

// @route GET /api/taj-residencia/society-management/records/export (same filters, all pages, CSV)
router.get('/records/export', requireSocietyAccess, async (req, res) => {
  try {
    await records.writeRecordsCsv(req.query, res);
  } catch (err) {
    // Once rows are on their way the only honest answer is a broken download, not a short file that looks complete
    if (res.headersSent) res.destroy(err);
    else fail(res, err);
  }
});

// Every table as it was, bank files and staff names included: administrators only
// @route GET /api/taj-residencia/society-management/records/tables
router.get('/records/tables', requireSocietyAdmin, async (req, res) => {
  try {
    res.json({ success: true, data: await records.listTables() });
  } catch (err) {
    fail(res, err);
  }
});

// @route GET /api/taj-residencia/society-management/records/table-rows?table=IERP.TBL_CRM_Order[&search&page&limit]
router.get('/records/table-rows', requireSocietyAdmin, async (req, res) => {
  try {
    res.json({ success: true, data: await records.listTableRows(req.query, recordPage(req.query)) });
  } catch (err) {
    fail(res, err);
  }
});

module.exports = router;

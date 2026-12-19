const express = require('express');
const { authorize } = require('../middleware/auth');
const { callTajProcedure } = require('../utils/tajErpApi');
const { requireSocietyAccess } = require('../middleware/societyAccess');
const { beginCustomerSync, getCustomerSyncStatus } = require('../utils/tajSocietyCustomerSync');
const { runNewOrders, runOrderReading, fetchMissingOrders, getOrderSyncStatus } = require('../utils/tajSocietyOrderSync');
const { getOrderDetail } = require('../utils/tajSocietyOrderDetail');
const { getLiens } = require('../utils/tajSocietyLiens');
const { refreshIfOld, checkOrderForTransfer } = require('../utils/tajSocietyTransfers');
const { listFees, refreshFeesIfOld } = require('../utils/tajSocietyTransferFees');
const TajSocietyTransfer = require('../models/tajResidencia/TajSocietyTransfer');
const { searchOverdue, exportOverdue, surchargeOptions } = require('../utils/tajSocietySurcharge');
const { runInstallmentReading, getInstallmentStatus } = require('../utils/tajSocietyInstallmentSync');
const TajSocietyOrder = require('../models/tajResidencia/TajSocietyOrder');
const TajSocietyCustomer = require('../models/tajResidencia/TajSocietyCustomer');
const ExcelJS = require('exceljs');

/**
 * Taj Residencia → Society Management, read from the Taj ERP API until the data moves into Tovus.
 * Each page has its own endpoint running only its own procedure(s): the browser never names a procedure.
 */
const router = express.Router();
const SOCIETY_ROLES = ['super_admin', 'taj_residencia_manager'];

const STATUS_ORDER = ['Sold', 'Active', 'Hold', 'Reserve', 'Generated', 'InActive', 'Not set'];

// @route GET /api/taj-residencia/society-management/dashboard[?refresh=1]
// Plot inventory by type and status (SP_InventoryDashBoardStats)
router.get('/dashboard', authorize(...SOCIETY_ROLES), async (req, res) => {
  try {
    const { rows, fetchedAt, cached } = await callTajProcedure('SP_InventoryDashBoardStats', {}, {
      cacheMs: req.query.refresh ? 0 : 2 * 60 * 1000
    });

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
      data: { total, statuses, statusTotals, types, fetchedAt, cached, source: 'Taj ERP · SP_InventoryDashBoardStats' }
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

const CUSTOMER_HIDDEN = '-sourceHash -cnicDigits -phoneDigits -codeNumber -__v';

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

// @route GET /api/taj-residencia/society-management/customers/:tajId
router.get('/customers/:tajId', requireSocietyAccess, async (req, res) => {
  try {
    const tajId = Number(req.params.tajId);
    const customer = Number.isInteger(tajId)
      ? await TajSocietyCustomer.findOne({ tajId }).select(CUSTOMER_HIDDEN).lean()
      : null;
    if (!customer) return res.status(404).json({ success: false, message: 'Customer not found' });
    return res.json({ success: true, data: customer });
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
    const customer = await TajSocietyCustomer.findOne({ code: order.customerCode, cnicDigits }).select('tajId').lean();
    return res.json({ success: true, data: { order: { ...order, customerTajId: customer?.tajId || null }, detail, stale, detailError } });
  } catch (err) {
    return fail(res, err);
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

/** stage=2 → waiting at that step; reached=2 → also the ones that went on from there (what the Taj ERP lists) */
const transferFilter = (q) => {
  const and = [{ removedFromTajAt: null }];
  const step = (v) => (/^[0-4]$/.test(String(v ?? '')) ? Number(v) : null);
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

const TRANSFER_HIDDEN = '-__v -createdAt -updatedAt -removedFromTajAt';

// @route GET /api/taj-residencia/society-management/transfers[?refresh=1]
router.get('/transfers', requireSocietyAccess, async (req, res) => {
  try {
    const sync = await refreshIfOld({ force: Boolean(req.query.refresh) });
    const limit = PAGE_SIZES.includes(Number(req.query.limit)) ? Number(req.query.limit) : 25;
    const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
    const filter = transferFilter(req.query);
    const [rows, total, byStage, types] = await Promise.all([
      TajSocietyTransfer.find(filter).select(TRANSFER_HIDDEN).sort({ tajId: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      TajSocietyTransfer.countDocuments(filter),
      TajSocietyTransfer.aggregate([{ $match: { removedFromTajAt: null } }, { $group: { _id: '$stage', n: { $sum: 1 } } }]),
      TajSocietyTransfer.distinct('typeName', { removedFromTajAt: null })
    ]);
    // Customer codes repeat in the Taj ERP, so the CNIC has to agree too
    const people = rows.flatMap((t) => [t.seller, t.purchaser]);
    const customers = await TajSocietyCustomer.find({ code: { $in: people.map((p) => p.code).filter(Boolean) } }).select('tajId code cnicDigits').lean();
    const byKey = new Map(customers.map((c) => [`${c.code}|${c.cnicDigits}`, c.tajId]));
    const withId = ({ cnicDigits, ...p }) => ({ ...p, tajId: byKey.get(`${p.code}|${cnicDigits}`) || null });
    res.json({
      success: true,
      data: {
        transfers: rows.map((t) => ({ ...t, seller: withId(t.seller), purchaser: withId(t.purchaser) })),
        total,
        page,
        limit,
        stageCounts: STAGES.map((_, i) => byStage.find((s) => s._id === i)?.n || 0),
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
    const rows = await TajSocietyTransfer.find(transferFilter(req.query)).sort({ tajId: -1 }).lean();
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
      waiting: STAGES[t.stage]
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
    const data = await checkOrderForTransfer(order);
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
    res.json({ success: true, data: { fees: await listFees(), sync } });
  } catch (err) {
    fail(res, err);
  }
});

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

module.exports = router;

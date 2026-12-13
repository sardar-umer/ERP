/**
 * Admin → Workshop (Transport Department): vehicles, mileage, service / document due dates,
 * staff, drivers and the warnings dashboard. Replaces Admin → Vehicle Management.
 *
 * Access: Role permission admin › workshop (roles that had vehicle_management keep access).
 * Personal Squad vehicles are visible only with admin › workshop_personal_squad, and only inside the Personal
 * Squad section (requests with ?squad=1, or ?category=squad): every shared list, count and warning leaves them out.
 * Tracking and Personal Squad can each carry a second password (utils/workshopLocks.js).
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const mongoose = require('mongoose');
const { checkSubRoleAccess } = require('../config/permissions');
const WorkshopVehicle = require('../models/workshop/WorkshopVehicle');
const WorkshopReading = require('../models/workshop/WorkshopReading');
const WorkshopStaff = require('../models/workshop/WorkshopStaff');
const WorkshopDriver = require('../models/workshop/WorkshopDriver');
const WorkshopWorkOrder = require('../models/workshop/WorkshopWorkOrder');
const WorkshopStoreItem = require('../models/workshop/WorkshopStoreItem');
const WorkshopStockTxn = require('../models/workshop/WorkshopStockTxn');
const WorkshopDailyReport = require('../models/workshop/WorkshopDailyReport');
const CashApproval = require('../models/procurement/CashApproval');
const WorkshopFuelTank = require('../models/workshop/WorkshopFuelTank');
const WorkshopGenerator = require('../models/workshop/WorkshopGenerator');
const registerFuelRoutes = require('./workshopFuel');
const registerScrapRoutes = require('./workshopScrap');
const registerTrackingRoutes = require('./workshopTracking');
const WorkshopScrap = require('../models/workshop/WorkshopScrap');
const WorkshopFuelTankCount = async () => ({ tanks: await WorkshopFuelTank.countDocuments({ isActive: true }), generators: await WorkshopGenerator.countDocuments({ isActive: true }) });
const { caOutcome, caStageText, syncWorkOrders } = require('../utils/workshopWorkOrder');
const { isUnlocked, LockedError, registerLockRoutes, requireUnlocked, lockErrorHandler } = require('../utils/workshopLocks');
const {
  dayKey, todayKey, daysBetween, serviceStatus, serviceGroup, decorateVehicle,
  collectAlerts, expiryRecords, serviceTemplate, documentTemplate
} = require('../utils/workshopStatus');

const router = express.Router();
const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const isId = (id) => mongoose.Types.ObjectId.isValid(id);
const bad = (res, message, code = 400) => res.status(code).json({ success: false, message });

// ---------- access ----------
async function hasWorkshop(user, action) {
  if (!user) return false;
  const uid = user.id || user._id;
  return (await checkSubRoleAccess(uid, 'admin', 'workshop', action)) ||
    (await checkSubRoleAccess(uid, 'admin', 'vehicle_management', action)); // roles set up before Workshop
}
const access = (action) => ah(async (req, res, next) => {
  if (await hasWorkshop(req.user, action)) return next();
  return bad(res, 'You do not have access to Workshop', 403);
});
// ---------- Personal Squad: kept apart from the fleet ----------
async function hasSquadPermission(user) {
  return checkSubRoleAccess(user.id || user._id, 'admin', 'workshop_personal_squad', 'read');
}
/** May this request open Personal Squad records (role permission + the squad password, when one is set) */
async function canSeeSquad(req) {
  return (await hasSquadPermission(req.user)) && isUnlocked(req, 'squad');
}
/** The request is made from inside the Personal Squad section */
const inSquad = (req) => req.query.squad === '1' || req.query.category === 'squad';
async function enterSquad(req) {
  if (!(await hasSquadPermission(req.user))) throw Object.assign(new Error('You do not have access to Personal Squad'), { code: 'WORKSHOP_FORBIDDEN' });
  if (!(await isUnlocked(req, 'squad'))) throw new LockedError('squad');
}
/** Vehicle filter for lists: only squad inside Personal Squad, never squad outside it */
async function squadFilter(req) {
  if (!inSquad(req)) return { category: { $ne: 'squad' } };
  await enterSquad(req);
  return { category: 'squad' };
}
/** One record of a squad vehicle, opened by id (its own page): permission needed, and the password asked for */
async function squadVisible(req, v) {
  if (!v || v.category !== 'squad') return true;
  if (!(await hasSquadPermission(req.user))) return false;
  if (!(await isUnlocked(req, 'squad'))) throw new LockedError('squad');
  return true;
}
/** Narrow q[field] (a vehicle id) the same way: one vehicle by id, else squad only inside, never outside */
async function scopeVehicleField(req, q, field = 'vehicle') {
  const one = q[field];
  if (one && isId(String(one))) {
    const v = await WorkshopVehicle.findById(one).select('category').lean();
    if (!(await squadVisible(req, v))) q[field] = { $in: [] };
    return q;
  }
  const squadIds = await WorkshopVehicle.find({ category: 'squad' }).distinct('_id');
  if (inSquad(req)) { await enterSquad(req); q[field] = { $in: squadIds }; } else if (squadIds.length) q[field] = { $nin: squadIds };
  return q;
}
/** Drivers: squad drivers (category or a squad vehicle) only inside Personal Squad */
async function driverScope(req) {
  const squadIds = await WorkshopVehicle.find({ category: 'squad' }).distinct('_id');
  const squadQ = [{ category: 'Squad driver' }, { vehicle: { $in: squadIds } }];
  if (inSquad(req)) { await enterSquad(req); return { $or: squadQ }; }
  return { $nor: squadQ };
}
/** Shared screens that must keep a squad line (store ledger, market buys): show it as "Personal Squad" only */
const maskSquadVehicle = (req, rows, field = 'vehicle') => (inSquad(req) ? rows : rows.map((r) => (r[field]?.category === 'squad' ? { ...r, [field]: { _id: null, plate: 'Personal Squad', name: '', category: 'squad' } } : r)));
const userId = (req) => req.user.id || req.user._id;
const userName = (req) => `${req.user.firstName || ''} ${req.user.lastName || ''}`.trim() || req.user.email || 'Workshop';

// ---------- helpers ----------
const CODE_PREFIX = { lite: 'L', bike: 'B', heavy: 'H', squad: 'Q' };
async function nextCode(Model, prefix, width = 2, sep = '', field = 'code') {
  const docs = await Model.find({ [field]: new RegExp(`^${prefix}${sep}\\d+$`) }).select(field).lean();
  const max = docs.reduce((m, d) => Math.max(m, Number(d[field].slice(prefix.length + sep.length)) || 0), 0);
  return `${prefix}${sep}${String(max + 1).padStart(width, '0')}`;
}
const normPlate = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const toDate = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const toNum = (v) => (v === null || v === undefined || v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null));

const VEHICLE_FIELDS = ['category', 'plate', 'make', 'model', 'name', 'year', 'colour', 'department', 'group', 'status', 'fuel', 'unit',
  'expectedAverage', 'capacity', 'chassisNo', 'engineNo', 'purchaseDate', 'purchasePrice', 'remarks', 'trakkerPhone', 'trakkerDeviceId'];

function applyVehicleBody(v, body) {
  VEHICLE_FIELDS.forEach((k) => { if (body[k] !== undefined) v[k] = body[k] === '' && ['year', 'expectedAverage', 'capacity', 'purchasePrice', 'purchaseDate'].includes(k) ? null : body[k]; });
  if (body.driver !== undefined) v.driver = body.driver && isId(body.driver) ? body.driver : null;
  if (Array.isArray(body.serviceItems)) {
    v.serviceItems = body.serviceItems
      .filter((s) => s && String(s.name || '').trim() && Number(s.interval) > 0)
      .map((s) => ({ ...(s._id && isId(s._id) ? { _id: s._id } : {}), name: String(s.name).trim(), basis: s.basis, interval: Number(s.interval), lastReading: toNum(s.lastReading), lastDate: toDate(s.lastDate), notes: s.notes || '' }));
  }
  if (Array.isArray(body.documents)) {
    v.documents = body.documents
      .filter((d) => d && String(d.name || '').trim())
      .map((d) => ({ ...(d._id && isId(d._id) ? { _id: d._id } : {}), name: String(d.name).trim(), expiry: toDate(d.expiry), ref: d.ref || '' }));
  }
  if (Array.isArray(body.extra)) v.extra = body.extra.filter((x) => x && String(x.label || '').trim()).map((x) => ({ label: String(x.label).trim(), value: String(x.value || '').trim() }));
  if (body.squad && typeof body.squad === 'object') v.squad = { ...(v.squad?.toObject ? v.squad.toObject() : v.squad || {}), ...body.squad };
}

async function loadVehicle(req, res) {
  if (!isId(req.params.id)) { bad(res, 'Invalid vehicle'); return null; }
  const v = await WorkshopVehicle.findById(req.params.id);
  if (!v || !(await squadVisible(req, v))) { bad(res, 'Vehicle not found', 404); return null; }
  return v;
}

/** Keep vehicle.reading = the latest dated reading in the log. */
async function refreshVehicleReading(vehicleId) {
  const last = await WorkshopReading.findOne({ vehicle: vehicleId }).sort({ date: -1, createdAt: -1 }).lean();
  if (last) await WorkshopVehicle.updateOne({ _id: vehicleId }, { $set: { reading: last.reading, readingDate: last.date } });
}

/** Working vehicles with 3+ readings in the last 4 days and no movement. */
async function idleVehicles(vehicles) {
  const since = new Date(Date.now() - 4 * 86400000);
  const rows = await WorkshopReading.find({ date: { $gte: since }, vehicle: { $in: vehicles.filter((v) => v.status === 'Working').map((v) => v._id) } })
    .sort({ date: 1 }).lean();
  const byVeh = {};
  rows.forEach((r) => { (byVeh[r.vehicle] = byVeh[r.vehicle] || []).push(r); });
  return vehicles.filter((v) => {
    const list = byVeh[v._id];
    return list && list.length >= 3 && Number(list[list.length - 1].reading) - Number(list[0].reading) <= 0;
  });
}

// ---------- uploads (vehicle photos) ----------
const photoDir = path.join(__dirname, '../uploads/workshop-photos');
const uploadPhoto = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => { fs.mkdirSync(photoDir, { recursive: true }); cb(null, photoDir); },
    filename: (req, file, cb) => cb(null, `veh-${Date.now()}-${Math.round(Math.random() * 1e9)}${path.extname(file.originalname)}`)
  }),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (req, file, cb) => (file.mimetype.startsWith('image/') ? cb(null, true) : cb(new Error('Only images can be uploaded'), false))
});

// =====================================================================
// SECTION PASSWORDS — Tracking (and the vehicle tracker / live location screens) needs its own password when set
// =====================================================================
router.use(['/tracking', '/vehicles/:id/tracker', '/vehicles/:id/location'], requireUnlocked('tracking', ah));
registerLockRoutes(router, { access, ah, bad, userId, extra: async (req) => ({ squadPermission: await hasSquadPermission(req.user) }) });

// =====================================================================
// META + DASHBOARD
// =====================================================================
router.get('/meta', access('read'), ah(async (req, res) => {
  const [squad, mechanics, drivers, canCreate, canUpdate, canDelete] = await Promise.all([
    hasSquadPermission(req.user),
    WorkshopStaff.find({ isActive: true }).select('code name role isMechanic mechanicFor').sort({ code: 1 }).lean(),
    WorkshopDriver.find({ isActive: true, status: { $ne: 'Left' } }).select('code name category vehicle').sort({ code: 1 }).lean(),
    hasWorkshop(req.user, 'create'), hasWorkshop(req.user, 'update'), hasWorkshop(req.user, 'delete')
  ]);
  const departments = await WorkshopVehicle.distinct('department', { isActive: true, department: { $ne: '' } });
  res.json({ success: true, data: { canSeeSquad: squad, inSquad: inSquad(req), canCreate, canUpdate, canDelete, staff: mechanics, drivers, departments: departments.sort() } });
}));

router.get('/dashboard', access('read'), ah(async (req, res) => {
  const squadView = inSquad(req);
  const vf = { isActive: true, ...(await squadFilter(req)) };
  const [vehicles, drivers, staff] = await Promise.all([
    WorkshopVehicle.find(vf).select('-history -photos').lean(),
    WorkshopDriver.find({ isActive: true, status: { $ne: 'Left' }, ...(await driverScope(req)) }).lean(),
    squadView ? [] : WorkshopStaff.find({ isActive: true }).lean()
  ]);
  const idle = await idleVehicles(vehicles);
  const alerts = collectAlerts({ vehicles, drivers, staff, idle });

  // Work orders + Workshop Store
  const vehIds = vehicles.map((v) => v._id);
  let wos = await WorkshopWorkOrder.find({ isActive: true, vehicle: { $in: vehIds }, stage: { $in: [...OPEN_STAGES, 'rejected'] } }).sort({ date: 1 }).lean();
  if (await syncWorkOrders(wos)) wos = await WorkshopWorkOrder.find({ isActive: true, vehicle: { $in: vehIds }, stage: { $in: [...OPEN_STAGES, 'rejected'] } }).sort({ date: 1 }).lean();
  wos = await WorkshopWorkOrder.populate(wos, [{ path: 'vehicle', select: 'plate name category' }, { path: 'mechanic', select: 'name' }, { path: 'cashApproval', select: 'caNumber status departmentApprovalStatus' }]);
  const T0 = todayKey();
  wos.forEach((w) => {
    const age = daysBetween(dayKey(w.date), T0);
    const who = `${w.woNumber} — ${w.vehicle?.plate || ''} ${w.vehicle?.name || ''}`;
    if (w.stage === 'rejected') alerts.push({ sev: 'bad', kind: 'workorder', group: 'Work orders', title: `Cash approval rejected — ${who}`, detail: 'Revise the estimate or close the job', link: `/admin/workshop/work-orders/${w._id}`, rank: 0 });
    else if (w.stage === 'requested' && age >= 1) alerts.push({ sev: 'warn', kind: 'workorder', group: 'Work orders', title: `No mechanic assigned — ${who}`, detail: `Waiting ${age} day(s)`, link: `/admin/workshop/work-orders/${w._id}`, rank: 1 });
    else if (w.stage === 'approval' && !w.cashApproval) alerts.push({ sev: 'warn', kind: 'workorder', group: 'Work orders', title: `Cash approval not raised — ${who}`, detail: 'Estimate is ready', link: `/admin/workshop/work-orders/${w._id}`, rank: 1 });
    else if (w.stage === 'approved') alerts.push({ sev: 'info', kind: 'workorder', group: 'Work orders', title: `Approved, repair not started — ${who}`, detail: `Approved ${w.approval?.date ? dayKey(w.approval.date) : ''}`, link: `/admin/workshop/work-orders/${w._id}`, rank: 2 });
    else if (OPEN_STAGES.includes(w.stage) && age > 7) alerts.push({ sev: 'warn', kind: 'workorder', group: 'Work orders', title: `Open ${age} days — ${who}`, detail: caStageText(w.cashApproval) || w.stage, link: `/admin/workshop/work-orders/${w._id}`, rank: 2 });
  });
  const storeItems = squadView ? [] : await WorkshopStoreItem.find({ isActive: true }).lean();
  const stk = await stockMap(storeItems.map((i) => i._id));
  const lowStock = storeItems.map((i) => ({ ...i, stock: stk[String(i._id)] ?? i.opening ?? 0 })).filter((i) => i.stock <= (i.min || 0));
  lowStock.forEach((i) => alerts.push({ sev: i.stock <= 0 ? 'bad' : 'warn', kind: 'store', group: 'Workshop Store', title: `${i.stock <= 0 ? 'Out of stock' : 'Reorder'} — ${i.name} (${i.sku})`, detail: `${i.stock} ${i.unit} left · minimum ${i.min}`, link: '/admin/workshop/store', rank: 1 }));
  // Fuel: tank / generator warnings belong to the fleet; vehicle fuel-use warnings follow the vehicle
  (await registerFuelRoutes.fuelAlerts()).forEach((a) => { if (squadView ? a.category === 'squad' : a.category !== 'squad') alerts.push(a); });
  if (!squadView) alerts.push(...(await registerScrapRoutes.scrapAlerts()));
  if (await isUnlocked(req, 'tracking')) alerts.push(...(await registerTrackingRoutes.trackingAlerts(vf, { fleet: !squadView })));
  else alerts.push({ sev: 'info', kind: 'tracker', group: 'Tracker', title: 'Tracker warnings are hidden while Tracking is locked', detail: 'Open Tracking and enter its password to see them here', link: '/admin/workshop/tracking', rank: 3 });
  const scrapLots = squadView ? [] : await WorkshopScrap.find({ status: 'In yard' }).select('estValue').lean();
  const fuelTanks = squadView ? { tanks: 0, generators: 0 } : await WorkshopFuelTankCount();
  const sevOrder = { bad: 0, info: 1, warn: 2 };
  alerts.sort((a, b) => sevOrder[a.sev] - sevOrder[b.sev] || a.rank - b.rank);
  const operations = wos.filter((w) => OPEN_STAGES.includes(w.stage)).map((w) => ({
    _id: w._id, woNumber: w.woNumber, date: w.date, ageDays: daysBetween(dayKey(w.date), T0), stage: w.stage, priority: w.priority,
    vehicle: w.vehicle, mechanic: w.mechanic, complaint: w.complaint, department: w.department, caStage: caStageText(w.cashApproval), caNumber: w.cashApproval?.caNumber || ''
  }));
  const byCat = (c) => vehicles.filter((v) => v.category === c);
  const statusCount = (list) => ['Working', 'In Workshop', 'Out of Order', 'Not recorded', 'Condemned']
    .reduce((o, s) => ({ ...o, [s]: list.filter((v) => v.status === s).length }), {});

  // Daily distance, last 7 days (from the mileage log)
  const T = todayKey();
  const since = new Date(Date.now() - 8 * 86400000);
  const readings = await WorkshopReading.find({ date: { $gte: since }, vehicle: { $in: vehicles.map((v) => v._id) } }).sort({ date: 1 }).lean();
  const perVeh = {};
  readings.forEach((r) => { (perVeh[r.vehicle] = perVeh[r.vehicle] || []).push(r); });
  const days = [];
  for (let k = 6; k >= 0; k--) days.push(dayKey(new Date(Date.now() - k * 86400000)));
  const distance = days.map((d) => ({ date: d, km: 0, hrs: 0 }));
  Object.entries(perVeh).forEach(([vid, list]) => {
    const unit = vehicles.find((v) => String(v._id) === vid)?.unit;
    for (let i = 1; i < list.length; i++) {
      const slot = distance.find((x) => x.date === dayKey(list[i].date));
      const diff = Math.max(0, Number(list[i].reading) - Number(list[i - 1].reading));
      if (slot) slot[unit === 'HRS' ? 'hrs' : 'km'] += diff;
    }
  });

  res.json({
    success: true,
    data: {
      today: T,
      totals: {
        vehicles: vehicles.length,
        lite: byCat('lite').length, bike: byCat('bike').length, heavy: byCat('heavy').length, squad: byCat('squad').length,
        staff: staff.length, drivers: drivers.length
      },
      status: statusCount(vehicles),
      statusByCategory: ['lite', 'bike', 'heavy', 'squad'].reduce((o, c) => ({ ...o, [c]: statusCount(byCat(c)) }), {}),
      alerts,
      operations,
      workOrders: { open: operations.length, rejected: wos.filter((w) => w.stage === 'rejected').length },
      store: { items: storeItems.length, low: lowStock.length },
      fuel: fuelTanks,
      scrap: { lots: scrapLots.length, value: scrapLots.reduce((t, l) => t + (l.estValue || 0), 0) },
      expiries: expiryRecords({ vehicles, drivers, staff }),
      distance
    }
  });
}));

// =====================================================================
// VEHICLES
// =====================================================================
router.get('/vehicles', access('read'), ah(async (req, res) => {
  const { category, status, search, attention, department } = req.query;
  const q = { isActive: req.query.inactive === '1' ? false : true, ...(await squadFilter(req)) };
  if (!inSquad(req) && category && category !== 'all') q.category = category;
  if (status && status !== 'all') q.status = status;
  if (department) q.department = department;
  if (search) {
    const rx = new RegExp(String(search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    q.$or = [{ plate: rx }, { name: rx }, { make: rx }, { model: rx }, { department: rx }, { code: rx }, { group: rx }];
  }
  const list = await WorkshopVehicle.find(q).select('-history -photos').populate('driver', 'code name').sort({ category: 1, code: 1 }).lean();
  let data = list.map(decorateVehicle);
  if (attention === 'attention') data = data.filter((v) => v.attention !== 'ok');
  res.json({ success: true, data });
}));

router.get('/vehicles/:id', access('read'), ah(async (req, res) => {
  const v = await loadVehicle(req, res); if (!v) return;
  await v.populate('driver', 'code name phone licenseNo licenseExpiry');
  await v.populate('history.enteredBy', 'firstName lastName');
  const readings = await WorkshopReading.find({ vehicle: v._id }).sort({ date: -1, createdAt: -1 }).limit(120).populate('enteredBy', 'firstName lastName').lean();
  res.json({ success: true, data: { ...decorateVehicle(v), readings } });
}));

router.post('/vehicles', access('create'), ah(async (req, res) => {
  const b = req.body || {};
  if (!CODE_PREFIX[b.category]) return bad(res, 'Choose a category');
  if (b.category === 'squad') await enterSquad(req);
  if (!String(b.plate || '').trim()) return bad(res, 'Vehicle number / machine code is required');
  if (!String(b.name || '').trim()) b.name = [b.make, b.model].filter(Boolean).join(' ').trim();
  if (!b.name) return bad(res, 'Vehicle name (make / model) is required');
  const dup = await WorkshopVehicle.findOne({ isActive: true, plate: new RegExp(`^${String(b.plate).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }).select('code').lean();
  if (dup && !b.allowDuplicatePlate) return bad(res, `Vehicle number ${b.plate} is already registered (${dup.code})`);
  const v = new WorkshopVehicle({ code: await nextCode(WorkshopVehicle, CODE_PREFIX[b.category]), createdBy: userId(req) });
  applyVehicleBody(v, { unit: b.category === 'heavy' ? 'HRS' : 'KM', ...b });
  if (!Array.isArray(b.serviceItems)) v.serviceItems = serviceTemplate(v).map(([name, basis, interval]) => ({ name, basis, interval }));
  if (!Array.isArray(b.documents)) v.documents = documentTemplate(v).map((name) => ({ name }));
  v.reading = toNum(b.reading) || 0;
  if (v.reading) v.readingDate = new Date();
  await v.save();
  if (v.reading) await WorkshopReading.create({ vehicle: v._id, date: new Date(), reading: v.reading, source: 'Manual', notes: 'Opening reading', enteredBy: userId(req) });
  if (v.driver) await WorkshopDriver.updateOne({ _id: v.driver }, { $set: { vehicle: v._id } });
  res.status(201).json({ success: true, message: `Vehicle ${v.code} added`, data: decorateVehicle(v) });
}));

router.put('/vehicles/:id', access('update'), ah(async (req, res) => {
  const v = await loadVehicle(req, res); if (!v) return;
  if (req.body.category === 'squad' && v.category !== 'squad') await enterSquad(req);
  const oldDriver = v.driver ? String(v.driver) : '';
  applyVehicleBody(v, req.body || {});
  v.updatedBy = userId(req);
  await v.save();
  const newDriver = v.driver ? String(v.driver) : '';
  if (oldDriver !== newDriver) {
    if (oldDriver) await WorkshopDriver.updateOne({ _id: oldDriver, vehicle: v._id }, { $set: { vehicle: null } });
    if (newDriver) {
      await WorkshopVehicle.updateMany({ _id: { $ne: v._id }, driver: newDriver }, { $set: { driver: null } });
      await WorkshopDriver.updateOne({ _id: newDriver }, { $set: { vehicle: v._id } });
    }
  }
  res.json({ success: true, message: 'Vehicle updated', data: decorateVehicle(v) });
}));

router.delete('/vehicles/:id', access('delete'), ah(async (req, res) => {
  const v = await loadVehicle(req, res); if (!v) return;
  v.isActive = false; v.updatedBy = userId(req);
  await v.save();
  if (v.driver) await WorkshopDriver.updateOne({ _id: v.driver }, { $set: { vehicle: null } });
  res.json({ success: true, message: `${v.plate} removed from the register` });
}));

router.put('/vehicles/:id/restore', access('delete'), ah(async (req, res) => {
  const v = await loadVehicle(req, res); if (!v) return;
  v.isActive = true; await v.save();
  res.json({ success: true, message: `${v.plate} restored` });
}));

// ---------- readings (mileage / engine hours) ----------
router.post('/vehicles/:id/readings', access('update'), ah(async (req, res) => {
  const v = await loadVehicle(req, res); if (!v) return;
  const reading = toNum(req.body.reading);
  const date = toDate(req.body.date) || new Date();
  if (reading === null || reading < 0) return bad(res, `Enter the ${v.unit === 'HRS' ? 'engine hours' : 'odometer KM'}`);
  const later = await WorkshopReading.findOne({ vehicle: v._id, date: { $gt: date }, reading: { $lt: reading } }).lean();
  const earlier = await WorkshopReading.findOne({ vehicle: v._id, date: { $lt: date }, reading: { $gt: reading } }).lean();
  if ((later || earlier) && !req.body.force) {
    return bad(res, `This reading does not fit the log (${earlier ? `${earlier.reading} on ${dayKey(earlier.date)} is higher` : `${later.reading} on ${dayKey(later.date)} is lower`}). Check it, or tick "save anyway" if the meter was changed.`);
  }
  await WorkshopReading.create({ vehicle: v._id, date, reading, source: 'Manual', notes: req.body.notes || '', enteredBy: userId(req) });
  await refreshVehicleReading(v._id);
  res.json({ success: true, message: 'Reading saved' });
}));

router.delete('/readings/:rid', access('update'), ah(async (req, res) => {
  if (!isId(req.params.rid)) return bad(res, 'Invalid reading');
  const found = await WorkshopReading.findById(req.params.rid).select('source').lean();
  if (!found) return bad(res, 'Reading not found', 404);
  if (found.source === 'Fuel slip') return bad(res, 'This reading comes from a fuel slip: change the slip in Workshop → Fuel');
  const r = await WorkshopReading.findByIdAndDelete(req.params.rid);
  if (!r) return bad(res, 'Reading not found', 404);
  await refreshVehicleReading(r.vehicle);
  res.json({ success: true, message: 'Reading removed' });
}));

/** Tracker / Excel import. rows: [{ plate, date, reading }]; matched by vehicle number (spaces and dashes ignored). */
router.post('/readings/import', access('update'), ah(async (req, res) => {
  const rows = Array.isArray(req.body.rows) ? req.body.rows : [];
  if (!rows.length) return bad(res, 'No rows to import');
  // Tracker files list every vehicle: squad rows are imported only when Personal Squad is open, else skipped
  // quietly (never reported as "not found", which would show squad numbers on a shared screen)
  const matchVehicle = await registerTrackingRoutes.vehicleMatcher({});
  const seeSquad = await canSeeSquad(req);
  const byPlate = { get: (n) => matchVehicle(n) };
  const unmatched = []; let saved = 0; let skipped = 0; const touched = new Set();
  for (const row of rows) {
    const v = byPlate.get(normPlate(row.plate));
    const date = toDate(row.date); const reading = toNum(row.reading);
    if (!v) { unmatched.push(String(row.plate || '').trim()); continue; }
    if (v.category === 'squad' && !seeSquad) { skipped++; continue; }
    if (!date || reading === null) { skipped++; continue; }
    const start = new Date(dayKey(date)); const end = new Date(start.getTime() + 86400000);
    const exists = await WorkshopReading.findOne({ vehicle: v._id, date: { $gte: start, $lt: end }, reading }).lean();
    if (exists) { skipped++; continue; }
    await WorkshopReading.create({ vehicle: v._id, date, reading, source: 'Tracker import', enteredBy: userId(req) });
    touched.add(String(v._id)); saved++;
  }
  for (const id of touched) await refreshVehicleReading(id);
  await registerTrackingRoutes.noteUnmatched([...new Set(unmatched)], 'odometer');
  res.json({ success: true, message: `${saved} reading(s) imported${skipped ? `, ${skipped} skipped (duplicate or incomplete)` : ''}${unmatched.length ? `, ${new Set(unmatched).size} vehicle number(s) not found` : ''}`, data: { saved, skipped, unmatched: [...new Set(unmatched)] } });
}));

// ---------- service items ----------
/** Mark a service item done: sets its last reading / date and writes a history line. */
router.post('/vehicles/:id/service/:sid/done', access('update'), ah(async (req, res) => {
  const v = await loadVehicle(req, res); if (!v) return;
  const s = v.serviceItems.id(req.params.sid);
  if (!s) return bad(res, 'Service item not found', 404);
  const date = toDate(req.body.date) || new Date();
  const reading = s.basis === 'days' ? toNum(req.body.reading) : (toNum(req.body.reading) ?? v.reading);
  s.lastDate = date;
  if (s.basis !== 'days') s.lastReading = reading;
  v.history.push({ date, work: `${s.name} done${req.body.notes ? ` — ${req.body.notes}` : ''}`, reading: reading ?? null, cost: toNum(req.body.cost) || 0, by: req.body.by || '', enteredBy: userId(req) });
  v.updatedBy = userId(req);
  await v.save();
  if (reading !== null && reading > (v.reading || 0) && s.basis !== 'days') {
    await WorkshopReading.create({ vehicle: v._id, date, reading, source: 'Manual', notes: `${s.name} done`, enteredBy: userId(req) });
    await refreshVehicleReading(v._id);
  }
  res.json({ success: true, message: `${s.name} marked as done` });
}));

// ---------- repair history (manual / paper records) ----------
router.post('/vehicles/:id/history', access('update'), ah(async (req, res) => {
  const v = await loadVehicle(req, res); if (!v) return;
  if (!String(req.body.work || '').trim()) return bad(res, 'Describe the work done');
  v.history.push({ date: toDate(req.body.date) || new Date(), workOrderNo: req.body.workOrderNo || '(paper record)', work: String(req.body.work).trim(), reading: toNum(req.body.reading), cost: toNum(req.body.cost) || 0, by: req.body.by || '', enteredBy: userId(req) });
  await v.save();
  res.json({ success: true, message: 'History entry added' });
}));

router.delete('/vehicles/:id/history/:hid', access('update'), ah(async (req, res) => {
  const v = await loadVehicle(req, res); if (!v) return;
  const h = v.history.id(req.params.hid);
  if (!h) return bad(res, 'Entry not found', 404);
  if (h.workOrder) return bad(res, 'Entries from work orders cannot be removed here');
  h.deleteOne();
  await v.save();
  res.json({ success: true, message: 'History entry removed' });
}));

// ---------- photos (4 slots) ----------
router.post('/vehicles/:id/photos', access('update'), uploadPhoto.single('photo'), ah(async (req, res) => {
  const cleanup = () => req.file && fs.unlink(req.file.path, () => {});
  const v = await loadVehicle(req, res); if (!v) return cleanup();
  const slot = Number(req.body.slot);
  if (!req.file || !(slot >= 1 && slot <= 4)) { cleanup(); return bad(res, 'Choose a photo for slot 1–4'); }
  v.photos = v.photos.filter((p) => p.slot !== slot);
  v.photos.push({ slot, url: `/uploads/workshop-photos/${req.file.filename}`, filename: req.file.filename, originalName: req.file.originalname, uploadedBy: userId(req) });
  await v.save();
  res.json({ success: true, message: 'Photo saved', data: v.photos });
}));

router.delete('/vehicles/:id/photos/:slot', access('update'), ah(async (req, res) => {
  const v = await loadVehicle(req, res); if (!v) return;
  v.photos = v.photos.filter((p) => p.slot !== Number(req.params.slot));
  await v.save();
  res.json({ success: true, message: 'Photo removed', data: v.photos });
}));

// ---------- live location (Trakker) ----------
router.get('/vehicles/:id/location', access('read'), ah(async (req, res) => {
  const v = await loadVehicle(req, res); if (!v) return;
  if (!v.trakkerPhone || !v.trakkerDeviceId) return bad(res, 'Add the Trakker phone and device ID on this vehicle first');
  const trakkerService = require('../services/trakkerService');
  const result = await trakkerService.getVehicleLastLocation(v.trakkerPhone, v.trakkerDeviceId);
  if (!result.success) return bad(res, `Trakker did not answer: ${result.error?.message || result.error || 'unknown error'}`, result.statusCode || 502);
  const list = Array.isArray(result.data) ? result.data : (result.data ? [result.data] : []);
  const location = list.find((x) => x.DeviceIMEIs === v.trakkerDeviceId || normPlate(x.RegNo) === normPlate(v.plate)) || list[0] || null;
  res.json({ success: true, data: { location } });
}));

// ---------- service due report ----------
router.get('/service-due', access('read'), ah(async (req, res) => {
  const { category, group, state } = req.query;
  const q = { isActive: true, ...(await squadFilter(req)) };
  if (!inSquad(req) && category && category !== 'all') q.category = category;
  const vehicles = await WorkshopVehicle.find(q).select('code plate name category unit reading department serviceItems').lean();
  const rows = [];
  vehicles.forEach((v) => (v.serviceItems || []).forEach((s) => {
    const st = serviceStatus(v.reading, s);
    const g = serviceGroup(s.name);
    if (group && group !== 'all' && g !== group) return;
    if (state === 'attention' && !['over', 'due'].includes(st.state)) return;
    if (state && !['all', 'attention'].includes(state) && st.state !== state) return;
    rows.push({ vehicleId: v._id, code: v.code, plate: v.plate, name: v.name, category: v.category, department: v.department, unit: v.unit, reading: v.reading, itemId: s._id, item: s.name, group: g, basis: s.basis, interval: s.interval, lastReading: s.lastReading, lastDate: s.lastDate, status: st });
  }));
  const rank = { over: 0, due: 1, none: 2, ok: 3 };
  rows.sort((a, b) => rank[a.status.state] - rank[b.status.state] || (a.status.left ?? 9e9) - (b.status.left ?? 9e9));
  res.json({ success: true, data: rows });
}));

// =====================================================================
// STAFF
// =====================================================================
const STAFF_FIELDS = ['name', 'role', 'section', 'duties', 'isMechanic', 'mechanicFor', 'phone', 'cnic', 'cnicExpiry', 'licenseNo', 'licenseExpiry', 'joinDate', 'notes'];
const pick = (body, fields) => fields.reduce((o, k) => (body[k] === undefined ? o : { ...o, [k]: body[k] === '' && /Expiry|Date/.test(k) ? null : body[k] }), {});

router.get('/staff', access('read'), ah(async (req, res) => {
  const list = await WorkshopStaff.find({ isActive: req.query.inactive === '1' ? false : true }).populate('employee', 'employeeId firstName lastName').sort({ code: 1 }).lean();
  res.json({ success: true, data: list });
}));
router.post('/staff', access('create'), ah(async (req, res) => {
  if (!String(req.body.name || '').trim()) return bad(res, 'Name is required');
  const s = await WorkshopStaff.create({ ...pick(req.body, STAFF_FIELDS), employee: isId(req.body.employee) ? req.body.employee : null, code: await nextCode(WorkshopStaff, 'STF', 2, '-'), createdBy: userId(req) });
  res.status(201).json({ success: true, message: `${s.name} added`, data: s });
}));
router.put('/staff/:id', access('update'), ah(async (req, res) => {
  if (!isId(req.params.id)) return bad(res, 'Invalid staff');
  const s = await WorkshopStaff.findById(req.params.id);
  if (!s) return bad(res, 'Staff not found', 404);
  Object.assign(s, pick(req.body, STAFF_FIELDS));
  if (req.body.employee !== undefined) s.employee = isId(req.body.employee) ? req.body.employee : null;
  await s.save();
  res.json({ success: true, message: 'Saved', data: s });
}));
router.delete('/staff/:id', access('delete'), ah(async (req, res) => {
  if (!isId(req.params.id)) return bad(res, 'Invalid staff');
  await WorkshopStaff.updateOne({ _id: req.params.id }, { $set: { isActive: false } });
  res.json({ success: true, message: 'Removed from staff list' });
}));

// =====================================================================
// DRIVERS
// =====================================================================
const DRIVER_FIELDS = ['name', 'category', 'phone', 'cnic', 'licenseNo', 'licenseType', 'licenseExpiry', 'status', 'notes'];

async function assignDriverVehicle(driver, vehicleId) {
  const newVeh = vehicleId && isId(vehicleId) ? String(vehicleId) : '';
  const oldVeh = driver.vehicle ? String(driver.vehicle) : '';
  if (oldVeh === newVeh) return;
  if (oldVeh) await WorkshopVehicle.updateOne({ _id: oldVeh, driver: driver._id }, { $set: { driver: null } });
  if (newVeh) {
    const prev = await WorkshopVehicle.findById(newVeh).select('driver').lean();
    if (prev?.driver && String(prev.driver) !== String(driver._id)) await WorkshopDriver.updateOne({ _id: prev.driver }, { $set: { vehicle: null } });
    await WorkshopVehicle.updateOne({ _id: newVeh }, { $set: { driver: driver._id } });
  }
  driver.vehicle = newVeh || null;
}

router.get('/drivers', access('read'), ah(async (req, res) => {
  const list = await WorkshopDriver.find({ isActive: req.query.inactive === '1' ? false : true, ...(await driverScope(req)) })
    .populate('vehicle', 'code plate name category').populate('employee', 'employeeId firstName lastName').sort({ code: 1 }).lean();
  res.json({ success: true, data: list });
}));
router.post('/drivers', access('create'), ah(async (req, res) => {
  if (!String(req.body.name || '').trim()) return bad(res, 'Name is required');
  const d = new WorkshopDriver({ ...pick(req.body, DRIVER_FIELDS), employee: isId(req.body.employee) ? req.body.employee : null, code: await nextCode(WorkshopDriver, 'DRV', 2, '-'), createdBy: userId(req) });
  await assignDriverVehicle(d, req.body.vehicle);
  await d.save();
  res.status(201).json({ success: true, message: `${d.name} added`, data: d });
}));
router.put('/drivers/:id', access('update'), ah(async (req, res) => {
  if (!isId(req.params.id)) return bad(res, 'Invalid driver');
  const d = await WorkshopDriver.findById(req.params.id);
  if (!d) return bad(res, 'Driver not found', 404);
  Object.assign(d, pick(req.body, DRIVER_FIELDS));
  if (req.body.employee !== undefined) d.employee = isId(req.body.employee) ? req.body.employee : null;
  if (req.body.vehicle !== undefined) await assignDriverVehicle(d, req.body.vehicle);
  if (d.status === 'Left' && d.vehicle) await assignDriverVehicle(d, null);
  await d.save();
  res.json({ success: true, message: 'Saved', data: d });
}));
router.delete('/drivers/:id', access('delete'), ah(async (req, res) => {
  if (!isId(req.params.id)) return bad(res, 'Invalid driver');
  const d = await WorkshopDriver.findById(req.params.id);
  if (!d) return bad(res, 'Driver not found', 404);
  await assignDriverVehicle(d, null);
  d.isActive = false;
  await d.save();
  res.json({ success: true, message: 'Removed from drivers list' });
}));

// =====================================================================
// WORK ORDERS  (requested → inspection → approval → approved → repair → completed)
// Cash is approved through the ERP Cash Approval (General flow: Manager / HOD → Audit → CEO → Finance).
// =====================================================================
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const nf = (n) => Math.round(Number(n) || 0).toLocaleString('en-PK');
const OPEN_STAGES = ['requested', 'inspection', 'approval', 'approved', 'repair'];
const woPopulate = (q) => q
  .populate('vehicle', 'code plate name category unit reading readingDate status department driver')
  .populate('mechanic', 'code name role')
  .populate('cashApproval', 'caNumber status departmentApprovalStatus totalAmount createdAt')
  .populate('previousCashApprovals', 'caNumber status totalAmount');

function woTotals(w) {
  const i = w.inspection || {}; const r = w.repair || {};
  const est = (i.parts || []).reduce((t, p) => t + (Number(p.qty) || 0) * (Number(p.unitCost) || 0), 0) + (Number(i.labour) || 0);
  const cash = (i.parts || []).filter((p) => p.source !== 'Store').reduce((t, p) => t + (Number(p.qty) || 0) * (Number(p.unitCost) || 0), 0) + (Number(i.labour) || 0);
  const actual = (r.parts || []).reduce((t, p) => t + (Number(p.cost) || 0), 0) + (Number(r.labour) || 0);
  return { estimate: round2(est), cashEstimate: round2(cash), actual: round2(actual) };
}
const decorateWo = (w) => {
  const o = w.toObject ? w.toObject() : w;
  return { ...o, ...woTotals(o), ageDays: daysBetween(dayKey(o.date), todayKey()), caStage: caStageText(o.cashApproval) };
};
async function nextWoNumber(date) {
  const k = dayKey(date || new Date());
  return nextCode(WorkshopWorkOrder, `WO-${k.slice(2, 4)}${k.slice(5, 7)}`, 2, '-', 'woNumber');
}
async function loadWo(req, res) {
  if (!isId(req.params.id)) { bad(res, 'Invalid work order'); return null; }
  const w = await WorkshopWorkOrder.findOne({ _id: req.params.id, isActive: true });
  if (!w) { bad(res, 'Work order not found', 404); return null; }
  const v = await WorkshopVehicle.findById(w.vehicle).select('category').lean();
  if (!(await squadVisible(req, v))) { bad(res, 'Work order not found', 404); return null; }
  return w;
}
const pushWoHistory = (w, req, stage, note, by) => w.history.push({ date: new Date(), stage, note, by: by || userName(req), user: userId(req) });
async function setVehicleStatus(vehicleId, status) {
  if (vehicleId && status) await WorkshopVehicle.updateOne({ _id: vehicleId, status: { $ne: 'Condemned' } }, { $set: { status } });
}

router.get('/work-orders', access('read'), ah(async (req, res) => {
  const q = { isActive: true };
  const { stage, search, vehicle } = req.query;
  if (vehicle && isId(vehicle)) q.vehicle = vehicle;
  await scopeVehicleField(req, q);
  let list = await WorkshopWorkOrder.find(q).sort({ date: -1, woNumber: -1 }).lean();
  if (await syncWorkOrders(list)) list = await WorkshopWorkOrder.find(q).sort({ date: -1, woNumber: -1 }).lean();
  const counts = { open: 0, all: list.length };
  WorkshopWorkOrder.STAGES.forEach((k) => { counts[k] = 0; });
  list.forEach((w) => { counts[w.stage] += 1; if (OPEN_STAGES.includes(w.stage)) counts.open += 1; });
  let rows = await WorkshopWorkOrder.populate(list, [
    { path: 'vehicle', select: 'code plate name category unit reading status department' },
    { path: 'mechanic', select: 'code name' },
    { path: 'cashApproval', select: 'caNumber status departmentApprovalStatus totalAmount' }
  ]);
  if (stage && stage !== 'all') rows = rows.filter((w) => (stage === 'open' ? OPEN_STAGES.includes(w.stage) : w.stage === stage));
  if (search) {
    const t = String(search).toLowerCase();
    rows = rows.filter((w) => `${w.woNumber} ${w.department} ${w.requestedBy} ${w.complaint} ${w.vehicle?.plate} ${w.vehicle?.name} ${w.cashApproval?.caNumber || ''}`.toLowerCase().includes(t));
  }
  res.json({ success: true, data: rows.map(decorateWo), counts });
}));

router.get('/work-orders/:id', access('read'), ah(async (req, res) => {
  let w = await loadWo(req, res); if (!w) return;
  await syncWorkOrders([w]);
  w = await woPopulate(WorkshopWorkOrder.findById(w._id)).populate('history.user', 'firstName lastName');
  const vehicle = await WorkshopVehicle.findById(w.vehicle?._id).select('-photos').populate('driver', 'code name').lean();
  const storeIds = [...(w.inspection?.parts || []), ...(w.repair?.parts || [])].map((p) => p.item).filter(Boolean);
  const stock = await stockMap(storeIds, { excludeWorkOrder: w._id });
  res.json({ success: true, data: { ...decorateWo(w), vehicleFull: vehicle ? decorateVehicle(vehicle) : null, stock } });
}));

router.post('/work-orders', access('create'), ah(async (req, res) => {
  const { vehicle, department, complaint } = req.body;
  if (!isId(vehicle)) return bad(res, 'Choose the vehicle / machine');
  if (!String(department || '').trim()) return bad(res, 'Enter the requesting department');
  if (!String(complaint || '').trim()) return bad(res, 'Describe the complaint / problem');
  const v = await WorkshopVehicle.findById(vehicle).select('plate name category reading isActive').lean();
  if (!v || !v.isActive) return bad(res, 'Vehicle not found', 404);
  if (!(await squadVisible(req, v))) return bad(res, 'Vehicle not found', 404);
  const date = toDate(req.body.date) || new Date();
  const w = new WorkshopWorkOrder({
    woNumber: await nextWoNumber(date), date, vehicle, department: String(department).trim(),
    requestedBy: String(req.body.requestedBy || '').trim(), complaint: String(complaint).trim(),
    priority: req.body.priority === 'High' ? 'High' : 'Normal', readingAtRequest: v.reading ?? null, createdBy: userId(req)
  });
  pushWoHistory(w, req, 'requested', `Work order received from ${w.department}${w.requestedBy ? ` (${w.requestedBy})` : ''}`);
  await w.save();
  res.status(201).json({ success: true, message: `${w.woNumber} registered for ${v.plate}`, data: w });
}));

router.put('/work-orders/:id/request', access('update'), ah(async (req, res) => {
  const w = await loadWo(req, res); if (!w) return;
  ['department', 'requestedBy', 'complaint'].forEach((k) => { if (req.body[k] !== undefined) w[k] = String(req.body[k]).trim(); });
  if (req.body.priority) w.priority = req.body.priority === 'High' ? 'High' : 'Normal';
  if (req.body.date) w.date = toDate(req.body.date) || w.date;
  if (req.body.vehicle && isId(req.body.vehicle) && String(req.body.vehicle) !== String(w.vehicle)) {
    if (!['requested', 'inspection'].includes(w.stage)) return bad(res, 'The vehicle can only be changed before the cash approval');
    w.vehicle = req.body.vehicle;
  }
  if (!w.department || !w.complaint) return bad(res, 'Department and complaint are required');
  pushWoHistory(w, req, w.stage, 'Request details corrected');
  w.updatedBy = userId(req);
  await w.save();
  res.json({ success: true, message: 'Request updated' });
}));

router.post('/work-orders/:id/assign', access('update'), ah(async (req, res) => {
  const w = await loadWo(req, res); if (!w) return;
  if (!['requested', 'inspection'].includes(w.stage)) return bad(res, 'A mechanic is assigned before the cash approval');
  if (!isId(req.body.mechanic)) return bad(res, 'Choose the mechanic');
  const m = await WorkshopStaff.findById(req.body.mechanic).select('name').lean();
  if (!m) return bad(res, 'Mechanic not found', 404);
  w.mechanic = req.body.mechanic;
  const first = w.stage === 'requested';
  w.stage = 'inspection';
  pushWoHistory(w, req, 'inspection', first ? `Assigned to ${m.name} for fault finding` : `Mechanic changed to ${m.name}`);
  if (req.body.markWorkshop) await setVehicleStatus(w.vehicle, 'In Workshop');
  w.updatedBy = userId(req);
  await w.save();
  res.json({ success: true, message: `Assigned to ${m.name}` });
}));

/** Fault report + cost estimate. First save (or after a rejection) moves the job to 'approval'. */
router.put('/work-orders/:id/inspection', access('update'), ah(async (req, res) => {
  const w = await loadWo(req, res); if (!w) return;
  if (w.stage === 'completed') return bad(res, 'This job is completed');
  if (!String(req.body.findings || '').trim()) return bad(res, 'Describe the fault found');
  const parts = (Array.isArray(req.body.parts) ? req.body.parts : [])
    .filter((p) => p && String(p.name || '').trim())
    .map((p) => ({
      name: String(p.name).trim(), qty: Number(p.qty) > 0 ? Number(p.qty) : 1, unit: p.unit || 'pcs',
      unitCost: Math.max(0, Number(p.unitCost) || 0), source: p.source === 'Store' ? 'Store' : 'Market',
      item: p.source === 'Store' && isId(p.item) ? p.item : null
    }));
  if (!parts.length && !(Number(req.body.labour) > 0)) return bad(res, 'List the parts / work needed or the labour cost');
  if (parts.some((p) => p.source === 'Store' && !p.item)) return bad(res, 'Pick the store item for every Store part');
  if (parts.some((p) => p.source === 'Market' && !(p.unitCost > 0))) return bad(res, 'Enter the unit cost of every Market part');
  if (isId(req.body.mechanic)) w.mechanic = req.body.mechanic;
  w.inspection = { date: toDate(req.body.date) || new Date(), findings: String(req.body.findings).trim(), cause: String(req.body.cause || '').trim(), parts, labour: Math.max(0, Number(req.body.labour) || 0) };

  // A linked Cash Approval still in progress fixes the amount: revise it there, not here
  if (w.stage === 'approval' && w.cashApproval) {
    const ca = await CashApproval.findById(w.cashApproval).select('status departmentApprovalStatus').lean();
    if (ca && caOutcome(ca) === 'approval') return bad(res, 'The estimate is with Cash Approval. Ask for it to be returned / rejected before changing it.');
  }
  if (['requested', 'inspection', 'rejected'].includes(w.stage) || (w.stage === 'approval' && !w.cashApproval)) {
    if (w.stage === 'rejected' && w.cashApproval) { w.previousCashApprovals.push(w.cashApproval); w.cashApproval = null; w.approval = {}; }
    const t = woTotals(w);
    w.stage = 'approval';
    pushWoHistory(w, req, 'approval', `Fault report saved — estimate PKR ${nf(t.estimate)}${t.cashEstimate !== t.estimate ? ` (cash needed PKR ${nf(t.cashEstimate)})` : ''}`);
  } else {
    pushWoHistory(w, req, w.stage, 'Fault report / estimate corrected');
  }
  w.updatedBy = userId(req);
  await w.save();
  res.json({ success: true, message: 'Fault report saved' });
}));

/** Pickers for the Cash Approval dialog (same lists as General → Cash Approvals). */
router.get('/ca-options', access('read'), ah(async (req, res) => {
  const search = String(req.query.search || '').trim();
  const kind = req.query.kind;
  if (kind === 'employees') {
    const { listEmployeesForAdvancePicker } = require('../utils/employeeAdvanceAccount');
    return res.json({ success: true, data: await listEmployeesForAdvancePicker({ search, limit: 300, createdBy: userId(req) }) });
  }
  if (kind === 'approvers') {
    const { queryApproverCandidateUsers } = require('../utils/utilityBillApproverEligibility');
    return res.json({ success: true, data: await queryApproverCandidateUsers({ search, limit: 300, allUsers: true }) });
  }
  const Department = require('../models/hr/Department');
  const departments = await Department.find({ isActive: true }).select('name code').sort({ name: 1 }).lean();
  res.json({ success: true, data: departments });
}));

/** Raise the ERP Cash Approval for this job: market parts + labour from the fault report. */
router.post('/work-orders/:id/cash-approval', access('update'), ah(async (req, res) => {
  const w = await loadWo(req, res); if (!w) return;
  if (w.stage !== 'approval') return bad(res, 'Save the fault report and estimate first');
  if (w.cashApproval) {
    const old = await CashApproval.findById(w.cashApproval).select('caNumber status departmentApprovalStatus').lean();
    if (old && caOutcome(old) !== 'rejected') return bad(res, `Cash Approval ${old.caNumber} is already raised for this job`);
    if (old) w.previousCashApprovals.push(w.cashApproval);
  }
  const t = woTotals(w);
  if (!(t.cashEstimate > 0)) return bad(res, 'No cash is needed (all parts are from the Workshop Store). Use "Approve — store parts only".');
  const v = await WorkshopVehicle.findById(w.vehicle).select('plate name').lean();
  const tag = `${w.woNumber} · ${v?.plate || ''}`;
  const items = (w.inspection.parts || []).filter((p) => p.source !== 'Store').map((p) => ({
    itemName: p.name, description: tag, quantity: p.qty, unit: p.unit || 'pcs', unitPrice: p.unitCost, amount: round2(p.qty * p.unitCost)
  }));
  if (w.inspection.labour > 0) items.push({ itemName: 'Labour / outside work', description: tag, quantity: 1, unit: 'job', unitPrice: w.inspection.labour, amount: w.inspection.labour });

  const {
    buildGeneralCashApprovalDocument, validateGeneralCashApprovalPayload, uniqueApproverIds, applyGeneralSubmitApprovers
  } = require('../utils/generalCashApproval');
  const { resolveGeneralAdvanceRecipient } = require('../utils/employeeAdvanceAccount');
  const caRoutes = require('./cashApprovals');
  const body = {
    requestingDepartment: String(req.body.requestingDepartment || '').trim(),
    advanceToEmployee: req.body.advanceToEmployee,
    costCenter: req.body.costCenter || null,
    companyId: req.body.companyId || undefined,
    priority: ['Low', 'Medium', 'High', 'Urgent'].includes(req.body.priority) ? req.body.priority : (w.priority === 'High' ? 'Urgent' : 'Medium'),
    purpose: `Workshop ${w.woNumber} — ${v?.plate || ''} ${v?.name || ''}: ${w.complaint}`.slice(0, 480),
    notes: [`Fault found: ${w.inspection.findings}`, w.inspection.cause ? `Cause: ${w.inspection.cause}` : '', String(req.body.notes || '').trim()].filter(Boolean).join('\n'),
    items,
    approverIds: uniqueApproverIds(req.body.approverIds || [])
  };
  try {
    const recipient = await resolveGeneralAdvanceRecipient(body, userId(req));
    const built = buildGeneralCashApprovalDocument(body, userId(req), recipient);
    if (!built.ok) return bad(res, built.errors.join('; '));
    const { errors } = validateGeneralCashApprovalPayload({ ...body, ...recipient }, { forSubmit: true });
    if (errors.length) return bad(res, errors.join('; '));
    const ca = new CashApproval({ ...built.doc, companyId: body.companyId || built.doc.companyId, status: 'Pending Approval', departmentApprovalStatus: 'Submitted', workshopWorkOrder: w._id });
    if (!ca.advanceToName && recipient.advanceToName) ca.advanceToName = recipient.advanceToName;
    await applyGeneralSubmitApprovers(ca, body.approverIds, userId(req));
    await ca.save();
    caRoutes.pushCashApprovalHistory(ca, '—', ca.status, userId(req), `Raised from Admin → Workshop for work order ${w.woNumber}; submitted for Manager / HOD approval`, 'General');
    await ca.save();
    caRoutes.notifyNextGeneralDepartmentApprover(ca, userId(req)).catch(() => {});

    w.cashApproval = ca._id;
    w.approval = { status: ca.status, amount: 0 };
    w.noCashNeeded = false;
    pushWoHistory(w, req, 'approval', `Cash Approval ${ca.caNumber} raised for PKR ${nf(ca.totalAmount)} — waiting for Manager / HOD → Audit → CEO`);
    w.updatedBy = userId(req);
    await w.save();
    res.status(201).json({ success: true, message: `Cash Approval ${ca.caNumber} submitted`, data: { _id: ca._id, caNumber: ca.caNumber } });
  } catch (err) {
    return bad(res, err.message || 'Could not raise the Cash Approval', err.statusCode && err.statusCode < 500 ? err.statusCode : 400);
  }
}));

/** All parts from the Workshop Store and no labour: no cash needed, Transport manager approves in the workshop. */
router.post('/work-orders/:id/approve-store', access('update'), ah(async (req, res) => {
  const w = await loadWo(req, res); if (!w) return;
  if (w.stage !== 'approval') return bad(res, 'This job is not waiting for approval');
  if (w.cashApproval) {
    const ca = await CashApproval.findById(w.cashApproval).select('status departmentApprovalStatus').lean();
    if (ca && caOutcome(ca) !== 'rejected') return bad(res, 'This job has a Cash Approval in progress');
  }
  if (woTotals(w).cashEstimate > 0) return bad(res, 'This estimate needs cash (market parts or labour): raise a Cash Approval');
  w.noCashNeeded = true;
  w.stage = 'approved';
  w.approval = { status: 'Store parts only', amount: 0, date: new Date(), remarks: String(req.body.remarks || '').trim() };
  pushWoHistory(w, req, 'approved', 'Approved in the workshop — store parts only, no cash needed');
  await w.save();
  res.json({ success: true, message: 'Approved — store parts only' });
}));

router.post('/work-orders/:id/start-repair', access('update'), ah(async (req, res) => {
  const w = await loadWo(req, res); if (!w) return;
  if (w.stage !== 'approved') return bad(res, 'The job must be approved before the repair starts');
  w.stage = 'repair';
  w.repair = {
    start: toDate(req.body.date) || new Date(),
    parts: (w.inspection?.parts || []).map((p) => ({ name: p.name, qty: p.qty, unit: p.unit, source: p.source, item: p.item, shop: '', cost: round2(p.qty * p.unitCost), scrap: false })),
    labour: w.inspection?.labour || 0,
    notes: ''
  };
  pushWoHistory(w, req, 'repair', 'Repair started');
  await setVehicleStatus(w.vehicle, 'In Workshop');
  w.updatedBy = userId(req);
  await w.save();
  res.json({ success: true, message: 'Repair started — record the actual parts as you buy / issue them' });
}));

/** Actual parts and work. Store parts are issued from the Workshop Store automatically. */
router.put('/work-orders/:id/repair', access('update'), ah(async (req, res) => {
  const w = await loadWo(req, res); if (!w) return;
  if (!['repair', 'completed'].includes(w.stage)) return bad(res, 'Start the repair first');
  const itemIds = (req.body.parts || []).filter((p) => p?.source === 'Store' && isId(p.item)).map((p) => p.item);
  const items = await WorkshopStoreItem.find({ _id: { $in: itemIds } }).lean();
  const byId = Object.fromEntries(items.map((i) => [String(i._id), i]));
  const parts = (Array.isArray(req.body.parts) ? req.body.parts : [])
    .filter((p) => p && (String(p.name || '').trim() || (p.source === 'Store' && byId[p.item])))
    .map((p) => {
      const it = p.source === 'Store' ? byId[String(p.item)] : null;
      const qty = Number(p.qty) > 0 ? Number(p.qty) : 1;
      const cost = p.cost === '' || p.cost === null || p.cost === undefined ? (it ? round2(it.unitCost * qty) : 0) : Math.max(0, Number(p.cost) || 0);
      return { ...(isId(p._id) ? { _id: p._id } : {}), name: String(p.name || it?.name || '').trim(), qty, unit: p.unit || it?.unit || 'pcs', source: it ? 'Store' : 'Market', item: it?._id || null, shop: String(p.shop || '').trim(), cost, scrap: !!p.scrap };
    });
  if ((req.body.parts || []).some((p) => p?.source === 'Store' && !byId[String(p.item)])) return bad(res, 'Pick the store item for every Store part');

  // Stock check (this job's earlier issues are given back first)
  const need = {};
  parts.filter((p) => p.item).forEach((p) => { need[p.item] = (need[p.item] || 0) + p.qty; });
  const stock = await stockMap(Object.keys(need), { excludeWorkOrder: w._id });
  const short = Object.entries(need).filter(([id, q]) => q > (stock[id] || 0)).map(([id, q]) => `${byId[id].name}: need ${q}, in stock ${stock[id] || 0}`);
  if (short.length) return bad(res, `Not enough stock in the Workshop Store — ${short.join('; ')}`);

  w.repair = { start: toDate(req.body.start) || w.repair?.start || new Date(), parts, labour: Math.max(0, Number(req.body.labour) || 0), notes: String(req.body.notes || '').trim() };
  await WorkshopStockTxn.deleteMany({ workOrder: w._id, auto: true });
  if (parts.some((p) => p.item)) {
    await WorkshopStockTxn.insertMany(parts.filter((p) => p.item).map((p) => ({
      date: w.repair.start, type: 'OUT', item: p.item, qty: p.qty, unitCost: byId[String(p.item)].unitCost, ref: w.woNumber,
      vehicle: w.vehicle, workOrder: w._id, auto: true, notes: 'Issued to work order', enteredBy: userId(req)
    })));
  }
  const t = woTotals(w);
  pushWoHistory(w, req, w.stage, `Parts & work updated (PKR ${nf(t.actual)})`);
  if (w.stage === 'completed') {
    await WorkshopVehicle.updateOne({ _id: w.vehicle, 'history.workOrder': w._id }, { $set: { 'history.$.cost': t.actual } });
  }
  w.updatedBy = userId(req);
  await w.save();
  const scrapSync = await registerScrapRoutes.syncScrapFromWorkOrder(w, userId(req));
  const cashSpent = (w.repair.parts || []).filter((p) => p.source === 'Market').reduce((x, p) => x + p.cost, 0) + w.repair.labour;
  const over = w.approval?.amount > 0 && cashSpent > w.approval.amount + 0.5;
  const scrapNote = scrapSync.added || scrapSync.removed ? ` · scrap dump: ${scrapSync.added ? `${scrapSync.added} lot(s) added` : ''}${scrapSync.added && scrapSync.removed ? ', ' : ''}${scrapSync.removed ? `${scrapSync.removed} removed` : ''}` : '';
  res.json({ success: true, message: (over ? `Saved — market parts and labour (PKR ${nf(cashSpent)}) are more than the approved PKR ${nf(w.approval.amount)}` : 'Repair record saved') + scrapNote, over });
}));

router.post('/work-orders/:id/complete', access('update'), ah(async (req, res) => {
  const w = await loadWo(req, res); if (!w) return;
  if (!['repair', 'completed'].includes(w.stage)) return bad(res, 'Only a job under repair can be completed');
  const first = w.stage === 'repair';
  const v = await WorkshopVehicle.findById(w.vehicle);
  const date = toDate(req.body.date) || new Date();
  const reading = toNum(req.body.reading) ?? v?.reading ?? null;
  const serviceDone = (Array.isArray(req.body.serviceDone) ? req.body.serviceDone : []).filter(isId);
  w.completion = { date, reading, handedTo: String(req.body.handedTo || '').trim(), serviceDone, notes: String(req.body.notes || '').trim() };
  const t = woTotals(w);
  if (v) {
    v.serviceItems.forEach((s) => {
      if (serviceDone.some((id) => String(id) === String(s._id))) { s.lastDate = date; if (s.basis !== 'days' && reading !== null) s.lastReading = reading; }
    });
    const work = `${w.complaint}${w.inspection?.findings ? ` — ${w.inspection.findings}` : ''}`.slice(0, 300);
    const h = v.history.find((x) => String(x.workOrder || '') === String(w._id));
    if (h) Object.assign(h, { date, reading, cost: t.actual, work });
    else v.history.push({ date, workOrderNo: w.woNumber, workOrder: w._id, work, reading, cost: t.actual, by: (await WorkshopStaff.findById(w.mechanic).select('name').lean())?.name || '', enteredBy: userId(req) });
    if (first && req.body.keepStatus !== true && v.status !== 'Condemned') v.status = 'Working';
    v.updatedBy = userId(req);
    await v.save();
    if (reading !== null && reading > (v.reading || 0)) {
      await WorkshopReading.create({ vehicle: v._id, date, reading, source: 'Work order', notes: w.woNumber, enteredBy: userId(req) });
      await refreshVehicleReading(v._id);
    }
  }
  if (first) {
    w.stage = 'completed';
    const scrap = (w.repair?.parts || []).filter((p) => p.scrap).length;
    pushWoHistory(w, req, 'completed', `Job completed (PKR ${nf(t.actual)})${w.completion.handedTo ? ` — handed to ${w.completion.handedTo}` : ''}${scrap ? ` · ${scrap} old part(s) for the scrap dump` : ''}`);
  } else pushWoHistory(w, req, 'completed', 'Completion details corrected');
  w.updatedBy = userId(req);
  await w.save();
  const sc = await registerScrapRoutes.syncScrapFromWorkOrder(w, userId(req));
  res.json({ success: true, message: (first ? `${w.woNumber} completed` : 'Completion updated') + (sc.added ? ` · ${sc.added} old part(s) added to the scrap dump` : '') });
}));

/** Rejected job: reopen for a revised estimate (a new Cash Approval is raised after it). */
router.post('/work-orders/:id/reopen', access('update'), ah(async (req, res) => {
  const w = await loadWo(req, res); if (!w) return;
  if (w.stage !== 'rejected') return bad(res, 'Only a rejected job can be reopened');
  if (w.cashApproval) { w.previousCashApprovals.push(w.cashApproval); w.cashApproval = null; }
  w.approval = {};
  w.stage = 'inspection';
  pushWoHistory(w, req, 'inspection', 'Reopened for a revised estimate');
  await w.save();
  res.json({ success: true, message: 'Reopened — update the fault report and estimate' });
}));

router.delete('/work-orders/:id', access('delete'), ah(async (req, res) => {
  const w = await loadWo(req, res); if (!w) return;
  if (w.stage === 'completed') return bad(res, 'A completed job cannot be deleted');
  if (w.cashApproval) {
    const ca = await CashApproval.findById(w.cashApproval).select('caNumber status departmentApprovalStatus').lean();
    if (ca && caOutcome(ca) !== 'rejected') return bad(res, `Cash Approval ${ca.caNumber} is linked to this job. It must be rejected / cancelled first.`);
  }
  await WorkshopStockTxn.deleteMany({ workOrder: w._id, auto: true });
  w.isActive = false;
  pushWoHistory(w, req, w.stage, `Deleted${req.body?.reason ? `: ${req.body.reason}` : ''}`);
  await w.save();
  res.json({ success: true, message: `${w.woNumber} deleted; its store issues were returned to stock` });
}));

// =====================================================================
// WORKSHOP STORE (separate from the main Store module)
// =====================================================================
/** stock per item id = opening + IN − OUT; excludeWorkOrder leaves out that job's own issues */
async function stockMap(itemIds, { excludeWorkOrder } = {}) {
  const ids = [...new Set((itemIds || []).map(String))].filter(isId).map((id) => new mongoose.Types.ObjectId(id));
  const match = ids.length ? { item: { $in: ids } } : {};
  if (excludeWorkOrder) match.$or = [{ workOrder: { $ne: new mongoose.Types.ObjectId(String(excludeWorkOrder)) } }, { auto: false }];
  const [agg, items] = await Promise.all([
    WorkshopStockTxn.aggregate([{ $match: match }, { $group: { _id: '$item', inQty: { $sum: { $cond: [{ $eq: ['$type', 'IN'] }, '$qty', 0] } }, outQty: { $sum: { $cond: [{ $eq: ['$type', 'OUT'] }, '$qty', 0] } } } }]),
    WorkshopStoreItem.find(ids.length ? { _id: { $in: ids } } : {}).select('opening').lean()
  ]);
  const out = {};
  items.forEach((i) => { out[String(i._id)] = Number(i.opening) || 0; });
  agg.forEach((a) => { out[String(a._id)] = round2((out[String(a._id)] || 0) + a.inQty - a.outQty); });
  return out;
}

router.get('/store/items', access('read'), ah(async (req, res) => {
  const items = await WorkshopStoreItem.find({ isActive: req.query.inactive === '1' ? false : true }).sort({ sku: 1 }).lean();
  const stock = await stockMap(items.map((i) => i._id));
  const data = items.map((i) => {
    const s = stock[String(i._id)] ?? i.opening ?? 0;
    return { ...i, stock: s, value: round2(s * (i.unitCost || 0)), state: s <= 0 ? 'out' : s <= (i.min || 0) ? 'reorder' : 'ok' };
  });
  res.json({ success: true, data });
}));

const ITEM_FIELDS = ['sku', 'name', 'unit', 'category', 'location', 'opening', 'min', 'unitCost', 'notes'];
router.post('/store/items', access('create'), ah(async (req, res) => {
  const b = pick(req.body, ITEM_FIELDS);
  if (!String(b.name || '').trim()) return bad(res, 'Enter the item name');
  b.sku = String(b.sku || '').trim().toUpperCase() || await nextCode(WorkshopStoreItem, 'WS', 3, '-', 'sku');
  if (await WorkshopStoreItem.findOne({ sku: b.sku }).lean()) return bad(res, `Item code ${b.sku} already exists`);
  const it = await WorkshopStoreItem.create({ ...b, createdBy: userId(req) });
  res.status(201).json({ success: true, message: `${it.name} added to the Workshop Store`, data: it });
}));
router.put('/store/items/:id', access('update'), ah(async (req, res) => {
  if (!isId(req.params.id)) return bad(res, 'Invalid item');
  const b = pick(req.body, ITEM_FIELDS);
  if (b.sku !== undefined) {
    b.sku = String(b.sku).trim().toUpperCase();
    if (!b.sku) return bad(res, 'Enter the item code');
    if (await WorkshopStoreItem.findOne({ sku: b.sku, _id: { $ne: req.params.id } }).lean()) return bad(res, `Item code ${b.sku} already exists`);
  }
  const it = await WorkshopStoreItem.findByIdAndUpdate(req.params.id, { $set: b }, { new: true, runValidators: true });
  if (!it) return bad(res, 'Item not found', 404);
  res.json({ success: true, message: 'Item updated', data: it });
}));
router.delete('/store/items/:id', access('delete'), ah(async (req, res) => {
  if (!isId(req.params.id)) return bad(res, 'Invalid item');
  const s = (await stockMap([req.params.id]))[req.params.id] || 0;
  if (s > 0) return bad(res, `This item still has ${s} in stock. Issue or adjust it to zero first.`);
  await WorkshopStoreItem.updateOne({ _id: req.params.id }, { $set: { isActive: false } });
  res.json({ success: true, message: 'Item removed from the store list' });
}));

router.get('/store/txns', access('read'), ah(async (req, res) => {
  const q = {};
  if (isId(req.query.item)) q.item = req.query.item;
  if (['IN', 'OUT'].includes(req.query.type)) q.type = req.query.type;
  if (req.query.from || req.query.to) q.date = { ...(req.query.from ? { $gte: new Date(req.query.from) } : {}), ...(req.query.to ? { $lt: new Date(new Date(req.query.to).getTime() + 86400000) } : {}) };
  const rows = await WorkshopStockTxn.find(q).sort({ date: -1, createdAt: -1 }).limit(1000)
    .populate('item', 'sku name unit').populate('vehicle', 'plate name category').populate('workOrder', 'woNumber').populate('enteredBy', 'firstName lastName').lean();
  res.json({ success: true, data: maskSquadVehicle(req, rows) });
}));

async function txnBody(req, res, existing) {
  const b = req.body;
  const type = existing?.type || (b.type === 'OUT' ? 'OUT' : 'IN');
  if (!isId(b.item)) { bad(res, 'Choose the item'); return null; }
  const item = await WorkshopStoreItem.findById(b.item).lean();
  if (!item) { bad(res, 'Item not found', 404); return null; }
  const qty = Number(b.qty);
  if (!(qty > 0)) { bad(res, 'Enter the quantity'); return null; }
  if (type === 'OUT') {
    let s = (await stockMap([item._id]))[String(item._id)] || 0;
    if (existing && existing.type === 'OUT' && String(existing.item) === String(item._id)) s += existing.qty;
    if (qty > s) { bad(res, `Only ${s} ${item.unit} of ${item.name} in stock`); return null; }
  }
  return {
    date: toDate(b.date) || new Date(), type, item: item._id, qty,
    unitCost: b.unitCost === '' || b.unitCost === undefined ? item.unitCost : Math.max(0, Number(b.unitCost) || 0),
    ref: String(b.ref || '').trim(), supplier: String(b.supplier || '').trim(),
    vehicle: isId(b.vehicle) ? b.vehicle : null, notes: String(b.notes || '').trim()
  };
}
router.post('/store/txns', access('update'), ah(async (req, res) => {
  const data = await txnBody(req, res); if (!data) return;
  const t = await WorkshopStockTxn.create({ ...data, enteredBy: userId(req) });
  // Receiving at a new price updates the item's unit cost
  if (t.type === 'IN' && data.unitCost > 0 && req.body.updateCost !== false) await WorkshopStoreItem.updateOne({ _id: t.item }, { $set: { unitCost: data.unitCost } });
  res.status(201).json({ success: true, message: t.type === 'IN' ? 'Stock received' : 'Stock issued', data: t });
}));
router.put('/store/txns/:id', access('update'), ah(async (req, res) => {
  if (!isId(req.params.id)) return bad(res, 'Invalid entry');
  const t = await WorkshopStockTxn.findById(req.params.id);
  if (!t) return bad(res, 'Entry not found', 404);
  if (t.auto) return bad(res, 'This issue comes from a work order: change it in the work order');
  if (t.type === 'IN') {
    // Lowering a receipt must not leave the stock below zero
    const s = (await stockMap([t.item]))[String(t.item)] || 0;
    const newQty = Number(req.body.qty);
    const sameItem = !req.body.item || String(req.body.item) === String(t.item);
    if (s - t.qty + (sameItem ? newQty : 0) < 0) return bad(res, 'That change would leave the stock below zero');
  }
  const data = await txnBody(req, res, t); if (!data) return;
  Object.assign(t, data);
  await t.save();
  res.json({ success: true, message: 'Entry updated' });
}));
router.delete('/store/txns/:id', access('delete'), ah(async (req, res) => {
  if (!isId(req.params.id)) return bad(res, 'Invalid entry');
  const t = await WorkshopStockTxn.findById(req.params.id);
  if (!t) return bad(res, 'Entry not found', 404);
  if (t.auto) return bad(res, 'This issue comes from a work order: change it in the work order');
  if (t.type === 'IN') {
    const s = (await stockMap([t.item]))[String(t.item)] || 0;
    if (s - t.qty < 0) return bad(res, 'Deleting this receipt would leave the stock below zero');
  }
  await t.deleteOne();
  res.json({ success: true, message: 'Entry deleted' });
}));

/** Market purchases: Market parts bought against work orders (from their repair records). */
router.get('/store/market', access('read'), ah(async (req, res) => {
  const wos = maskSquadVehicle(req, await WorkshopWorkOrder.find({ isActive: true, 'repair.parts.source': 'Market' }).select('woNumber vehicle repair cashApproval stage')
    .populate('vehicle', 'plate name category').populate('cashApproval', 'caNumber status').lean());
  const rows = [];
  wos.forEach((w) => (w.repair?.parts || []).filter((p) => p.source === 'Market').forEach((p) => rows.push({
    date: w.repair.start, workOrder: { _id: w._id, woNumber: w.woNumber, stage: w.stage }, vehicle: w.vehicle, cashApproval: w.cashApproval,
    name: p.name, qty: p.qty, unit: p.unit, shop: p.shop, cost: p.cost, scrap: p.scrap
  })));
  rows.sort((a, b) => new Date(b.date) - new Date(a.date));
  res.json({ success: true, data: rows });
}));

// =====================================================================
// DAILY OPERATIONAL REPORT (one per day, written by the workshop supervisor)
// =====================================================================
const DAY_RX = /^\d{4}-\d{2}-\d{2}$/;
const dayStart = (key) => new Date(`${key}T00:00:00+05:00`);

/** Work-order events on given days, from the work orders' history. */
async function woEvents(fromKey, toKey, req) {
  const from = dayStart(fromKey); const to = new Date(dayStart(toKey).getTime() + 86400000);
  const wq = { isActive: true, 'history.date': { $gte: from, $lt: to } };
  if (req) await scopeVehicleField(req, wq);
  const wos = await WorkshopWorkOrder.find(wq)
    .select('woNumber vehicle mechanic history stage').populate('vehicle', 'plate name').populate('mechanic', 'name').lean();
  const out = [];
  wos.forEach((w) => (w.history || []).forEach((h) => {
    const d = new Date(h.date);
    if (d >= from && d < to) out.push({ day: dayKey(d), workOrder: w._id, woNumber: w.woNumber, vehicle: w.vehicle, mechanic: w.mechanic, stage: h.stage, note: h.note, by: h.by });
  }));
  return out;
}

router.get('/daily-reports', access('read'), ah(async (req, res) => {
  const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : todayKey().slice(0, 7);
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const [reports, events, recent, total] = await Promise.all([
    WorkshopDailyReport.find({ day: new RegExp(`^${month}`) }).populate('supervisor', 'name').lean(),
    woEvents(`${month}-01`, `${month}-${String(last).padStart(2, '0')}`, req),
    WorkshopDailyReport.find({}).sort({ day: -1 }).limit(12).populate('supervisor', 'name').lean(),
    WorkshopDailyReport.countDocuments({})
  ]);
  const eventCount = {};
  events.forEach((e) => { eventCount[e.day] = (eventCount[e.day] || 0) + 1; });
  const T = todayKey(); let missing = 0;
  for (let d = 1; d <= last; d++) {
    const key = `${month}-${String(d).padStart(2, '0')}`;
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    if (key <= T && dow !== 0 && !reports.some((r) => r.day === key)) missing++;
  }
  res.json({ success: true, data: { month, reports, eventCount, missing, recent, total, jobs: reports.reduce((t, r) => t + (r.items || []).length, 0) } });
}));

router.get('/daily-reports/day/:day', access('read'), ah(async (req, res) => {
  if (!DAY_RX.test(req.params.day)) return bad(res, 'Invalid date');
  const [report, activity] = await Promise.all([
    WorkshopDailyReport.findOne({ day: req.params.day }).populate('supervisor', 'name').populate('items.vehicle', 'plate name').populate('items.mechanic', 'name')
      .populate('items.workOrder', 'woNumber').populate('createdBy updatedBy', 'firstName lastName').lean(),
    woEvents(req.params.day, req.params.day, req)
  ]);
  // Suggested lines for a new report: jobs worked on in work orders that day
  const seen = new Set();
  const suggested = activity.filter((a) => ['inspection', 'repair', 'completed'].includes(a.stage)).reverse().filter((a) => {
    const k = String(a.workOrder); if (seen.has(k)) return false; seen.add(k); return true;
  }).reverse().map((a) => ({
    vehicle: a.vehicle?._id || null, workOrder: a.workOrder, work: `${a.woNumber}: ${a.note}`, mechanic: a.mechanic?._id || null,
    status: a.stage === 'completed' ? 'Completed' : 'In progress', hours: null
  }));
  res.json({ success: true, data: { day: req.params.day, report, activity, suggested } });
}));

function reportBody(b) {
  const items = (Array.isArray(b.items) ? b.items : []).map((i) => ({
    vehicle: isId(i.vehicle) ? i.vehicle : null, vehicleText: String(i.vehicleText || '').trim(), workOrder: isId(i.workOrder) ? i.workOrder : null,
    work: String(i.work || '').trim(), mechanic: isId(i.mechanic) ? i.mechanic : null,
    status: ['Completed', 'In progress', 'Waiting for parts', 'Waiting for approval'].includes(i.status) ? i.status : 'Completed',
    hours: toNum(i.hours)
  })).filter((i) => i.work || i.vehicle || i.vehicleText);
  return {
    supervisor: isId(b.supervisor) ? b.supervisor : null, shift: ['Day', 'Night', 'Full day'].includes(b.shift) ? b.shift : 'Day',
    present: String(b.present || '').trim(), items, notes: String(b.notes || '').trim()
  };
}
router.post('/daily-reports', access('create'), ah(async (req, res) => {
  const day = String(req.body.day || '');
  if (!DAY_RX.test(day)) return bad(res, 'Choose the date');
  if (day > todayKey()) return bad(res, 'A report cannot be written for a future date');
  if (await WorkshopDailyReport.findOne({ day }).lean()) return bad(res, 'A report already exists for that date — open it from the calendar to edit', 409);
  const b = reportBody(req.body);
  if (!b.items.length && !b.notes) return bad(res, 'Add at least one job or a note');
  const r = await WorkshopDailyReport.create({ ...b, day, date: dayStart(day), createdBy: userId(req) });
  res.status(201).json({ success: true, message: 'Daily report saved', data: r });
}));
router.put('/daily-reports/:id', access('update'), ah(async (req, res) => {
  if (!isId(req.params.id)) return bad(res, 'Invalid report');
  const r = await WorkshopDailyReport.findById(req.params.id);
  if (!r) return bad(res, 'Report not found', 404);
  const day = String(req.body.day || r.day);
  if (!DAY_RX.test(day) || day > todayKey()) return bad(res, 'Choose a valid date');
  if (day !== r.day && await WorkshopDailyReport.findOne({ day }).lean()) return bad(res, 'A report already exists for that date', 409);
  const b = reportBody(req.body);
  if (!b.items.length && !b.notes) return bad(res, 'Add at least one job or a note');
  Object.assign(r, b, { day, date: dayStart(day), updatedBy: userId(req) });
  await r.save();
  res.json({ success: true, message: 'Daily report updated' });
}));
router.delete('/daily-reports/:id', access('delete'), ah(async (req, res) => {
  if (!isId(req.params.id)) return bad(res, 'Invalid report');
  await WorkshopDailyReport.deleteOne({ _id: req.params.id });
  res.json({ success: true, message: 'Report deleted' });
}));

// ===================================================================== Fuel + Generators (Phase 3)
const squadHelpers = { canSeeSquad, squadFilter, squadVisible, scopeVehicleField, inSquad, driverScope };
registerFuelRoutes(router, { access, ah, bad, isId, userId, toDate, toNum, nextCode, refreshVehicleReading, ...squadHelpers });
registerScrapRoutes(router, { access, ah, bad, isId, userId, toDate, toNum, ...squadHelpers });
registerTrackingRoutes(router, { access, ah, bad, isId, userId, toDate, toNum, ...squadHelpers });
require('./workshopReports')(router, { access, ah, bad, toDate, stockMap, woTotals, isUnlocked, LockedError, ...squadHelpers });

// Locked section → 423 (the page asks for the password); no squad permission → 403
router.use(lockErrorHandler);
router.use((err, req, res, next) => (err && err.code === 'WORKSHOP_FORBIDDEN' ? bad(res, err.message, 403) : next(err)));

module.exports = router;

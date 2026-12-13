/**
 * Admin → Workshop → Fuel and Generators (registered on the Workshop router, same access rules).
 *  - Tanks: stock = opening + tanker receipts − fuel slips; warning below lowPercent.
 *  - Fuel slips: to a vehicle (meter reading goes to the mileage log) or a generator.
 *  - Average check: KM per litre (or litres per hour for HRS machines) from slips with readings,
 *    flagged when more than 15% worse than the vehicle's expected average.
 *  - Generators: run hours = opening + logged hours; service items by hours or days;
 *    diesel taken from a tank in a run log writes a linked fuel slip.
 */
const mongoose = require('mongoose');
const WorkshopVehicle = require('../models/workshop/WorkshopVehicle');
const WorkshopReading = require('../models/workshop/WorkshopReading');
const WorkshopDriver = require('../models/workshop/WorkshopDriver');
const WorkshopFuelTank = require('../models/workshop/WorkshopFuelTank');
const WorkshopFuelReceipt = require('../models/workshop/WorkshopFuelReceipt');
const WorkshopFuelIssue = require('../models/workshop/WorkshopFuelIssue');
const WorkshopGenerator = require('../models/workshop/WorkshopGenerator');
const WorkshopGenLog = require('../models/workshop/WorkshopGenLog');
const { dayKey, todayKey, serviceStatus } = require('../utils/workshopStatus');

const round1 = (n) => Math.round((Number(n) || 0) * 10) / 10;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const nf = (n) => Math.round(Number(n) || 0).toLocaleString('en-PK');
const oid = (id) => new mongoose.Types.ObjectId(String(id));
const monthRange = (month) => {
  const m = /^\d{4}-\d{2}$/.test(month || '') ? month : todayKey().slice(0, 7);
  const [y, mo] = m.split('-').map(Number);
  return { month: m, from: new Date(`${m}-01T00:00:00+05:00`), to: new Date(`${mo === 12 ? y + 1 : y}-${String(mo === 12 ? 1 : mo + 1).padStart(2, '0')}-01T00:00:00+05:00`) };
};

/** litres in each tank (all tanks when ids is empty) */
async function tankStock(ids = []) {
  const match = ids.length ? { tank: { $in: ids.map(oid) } } : {};
  const [tanks, rec, iss] = await Promise.all([
    WorkshopFuelTank.find(ids.length ? { _id: { $in: ids } } : {}).select('opening').lean(),
    WorkshopFuelReceipt.aggregate([{ $match: match }, { $group: { _id: '$tank', l: { $sum: '$litres' } } }]),
    WorkshopFuelIssue.aggregate([{ $match: match }, { $group: { _id: '$tank', l: { $sum: '$litres' } } }])
  ]);
  const out = {};
  tanks.forEach((t) => { out[String(t._id)] = Number(t.opening) || 0; });
  rec.forEach((r) => { out[String(r._id)] = (out[String(r._id)] || 0) + r.l; });
  iss.forEach((r) => { out[String(r._id)] = (out[String(r._id)] || 0) - r.l; });
  Object.keys(out).forEach((k) => { out[k] = round1(out[k]); });
  return out;
}

/** Fill-to-fill average from slips that carry a meter reading. */
function fuelAverage(vehicle, slips) {
  const list = slips.filter((s) => s.reading !== null && s.reading !== undefined).sort((a, b) => a.reading - b.reading || new Date(a.date) - new Date(b.date));
  if (list.length < 2) return null;
  const dist = list[list.length - 1].reading - list[0].reading;
  const litres = list.slice(1).reduce((t, s) => t + (Number(s.litres) || 0), 0);
  if (dist <= 0 || litres <= 0) return null;
  const exp = Number(vehicle.expectedAverage) || null;
  if (vehicle.unit === 'HRS') {
    const avg = round1(litres / dist);
    return { avg, unitLbl: 'L/hr', dist, litres: round1(litres), expected: exp, flag: !!exp && avg > exp / 0.85, slips: list.length };
  }
  const avg = round1(dist / litres);
  return { avg, unitLbl: 'km/L', dist, litres: round1(litres), expected: exp, flag: !!exp && avg < exp * 0.85, slips: list.length };
}

async function genHoursMap(ids = []) {
  const match = ids.length ? { generator: { $in: ids.map(oid) } } : {};
  const agg = await WorkshopGenLog.aggregate([{ $match: match }, { $group: { _id: '$generator', h: { $sum: '$hours' }, d: { $sum: '$diesel' }, last: { $max: '$date' } } }]);
  return Object.fromEntries(agg.map((a) => [String(a._id), a]));
}
function decorateGenerator(g, agg) {
  const o = g.toObject ? g.toObject() : { ...g };
  o.hours = round1((Number(o.openingHours) || 0) + (agg?.h || 0));
  o.dieselLogged = round1(agg?.d || 0);
  o.lastRun = agg?.last || null;
  o.lph = agg?.h > 0 && agg?.d > 0 ? round2(agg.d / agg.h) : null;
  o.lphFlag = !!(o.expectedLph && o.lph && o.lph > o.expectedLph / 0.85);
  o.serviceItems = (o.serviceItems || []).map((s) => ({ ...s, status: serviceStatus(o.hours, s) }));
  const states = o.serviceItems.map((s) => s.status.state);
  o.attention = states.includes('over') ? 'over' : states.includes('due') ? 'due' : 'ok';
  return o;
}

/** Warnings for the Workshop dashboard. */
async function fuelAlerts() {
  const out = [];
  const tanks = await WorkshopFuelTank.find({ isActive: true }).lean();
  const stock = await tankStock(tanks.map((t) => t._id));
  tanks.forEach((t) => {
    const q = stock[String(t._id)] ?? t.opening;
    const pct = Math.round((q / t.capacity) * 100);
    if (pct < (t.lowPercent ?? 20)) out.push({ sev: pct < 10 ? 'bad' : 'warn', kind: 'fuel', group: 'Fuel', title: `${t.name} at ${pct}%`, detail: `${nf(q)} L of ${nf(t.capacity)} L — order a tanker`, link: '/admin/workshop/fuel', rank: 1 });
  });
  const gens = await WorkshopGenerator.find({ isActive: true, status: { $ne: 'Condemned' } }).lean();
  const hm = await genHoursMap(gens.map((g) => g._id));
  gens.forEach((g0) => {
    const g = decorateGenerator(g0, hm[String(g0._id)]);
    g.serviceItems.forEach((s) => {
      if (['over', 'due'].includes(s.status.state)) out.push({ sev: s.status.state === 'over' ? 'bad' : 'warn', kind: 'generator', group: 'Generators', title: `${s.name} — ${g.name}`, detail: `${s.status.text} · due ${s.status.dueText}`, link: `/admin/workshop/generators?open=${g._id}`, rank: s.status.state === 'over' ? 0 : 1 });
    });
    if (g.status === 'Out of Order') out.push({ sev: 'warn', kind: 'generator', group: 'Generators', title: `Out of order — ${g.name}`, detail: g.location || 'Generator', link: `/admin/workshop/generators?open=${g._id}`, rank: 1 });
    if (g.lphFlag) out.push({ sev: 'warn', kind: 'generator', group: 'Fuel', title: `High diesel use — ${g.name}`, detail: `${g.lph} L/hr against ${g.expectedLph} expected`, link: `/admin/workshop/generators?open=${g._id}`, rank: 2 });
  });
  // Vehicles using more fuel than expected (slips of the last 90 days)
  const since = new Date(Date.now() - 90 * 86400000);
  const slips = await WorkshopFuelIssue.find({ vehicle: { $ne: null }, date: { $gte: since }, reading: { $ne: null } }).select('vehicle reading litres date').lean();
  const byVeh = {};
  slips.forEach((s) => { (byVeh[s.vehicle] = byVeh[s.vehicle] || []).push(s); });
  const vehs = await WorkshopVehicle.find({ _id: { $in: Object.keys(byVeh) }, isActive: true }).select('plate name unit expectedAverage category').lean();
  vehs.forEach((v) => {
    const a = fuelAverage(v, byVeh[v._id]);
    if (a?.flag) out.push({ sev: 'warn', kind: 'fuel', group: 'Fuel', title: `High fuel use — ${v.plate} — ${v.name}`, detail: `${a.avg} ${a.unitLbl} against ${a.expected} expected · check for misuse or an engine fault`, link: `/admin/workshop/vehicles/${v._id}?tab=fuel`, rank: 2, category: v.category });
  });
  return out;
}

module.exports = function registerFuelRoutes(router, h) {
  const { access, ah, bad, isId, userId, toDate, toNum, nextCode, refreshVehicleReading, squadFilter, squadVisible, scopeVehicleField } = h;

  // ---------------- tanks ----------------
  router.get('/fuel/summary', access('read'), ah(async (req, res) => {
    const { month, from, to } = monthRange(req.query.month);
    const tanks = await WorkshopFuelTank.find({ isActive: true }).sort({ fuel: 1, name: 1 }).lean();
    const stock = await tankStock(tanks.map((t) => t._id));
    const [issued, received] = await Promise.all([
      WorkshopFuelIssue.aggregate([{ $match: { date: { $gte: from, $lt: to } } }, { $group: { _id: '$tank', l: { $sum: '$litres' }, a: { $sum: '$amount' }, n: { $sum: 1 } } }]),
      WorkshopFuelReceipt.aggregate([{ $match: { date: { $gte: from, $lt: to } } }, { $group: { _id: '$tank', l: { $sum: '$litres' }, a: { $sum: { $multiply: ['$litres', '$rate'] } } } }])
    ]);
    const iss = Object.fromEntries(issued.map((x) => [String(x._id), x]));
    const rec = Object.fromEntries(received.map((x) => [String(x._id), x]));
    const data = tanks.map((t) => {
      const q = stock[String(t._id)] ?? t.opening;
      return {
        ...t, stock: q, percent: Math.max(0, Math.min(100, Math.round((q / t.capacity) * 100))),
        issuedLitres: round1(iss[String(t._id)]?.l), issuedAmount: round2(iss[String(t._id)]?.a), slips: iss[String(t._id)]?.n || 0,
        receivedLitres: round1(rec[String(t._id)]?.l), receivedAmount: round2(rec[String(t._id)]?.a)
      };
    });
    res.json({ success: true, data: { month, tanks: data } });
  }));

  const TANK_FIELDS = ['name', 'fuel', 'capacity', 'opening', 'openingDate', 'rate', 'location', 'lowPercent'];
  const tankBody = (b) => TANK_FIELDS.reduce((o, k) => (b[k] === undefined ? o : { ...o, [k]: ['capacity', 'opening', 'rate', 'lowPercent'].includes(k) ? Number(b[k]) || 0 : k === 'openingDate' ? toDate(b[k]) || new Date() : String(b[k]).trim() }), {});
  router.post('/fuel/tanks', access('create'), ah(async (req, res) => {
    const b = tankBody(req.body);
    if (!b.name || !['Petrol', 'Diesel'].includes(b.fuel) || !(b.capacity > 0)) return bad(res, 'Enter the tank name, fuel and capacity');
    if (b.opening > b.capacity) return bad(res, 'Opening stock is more than the capacity');
    const t = await WorkshopFuelTank.create({ ...b, createdBy: userId(req) });
    res.status(201).json({ success: true, message: `${t.name} added`, data: t });
  }));
  router.put('/fuel/tanks/:id', access('update'), ah(async (req, res) => {
    if (!isId(req.params.id)) return bad(res, 'Invalid tank');
    const t = await WorkshopFuelTank.findById(req.params.id);
    if (!t) return bad(res, 'Tank not found', 404);
    const b = tankBody(req.body);
    if (b.fuel && !['Petrol', 'Diesel'].includes(b.fuel)) return bad(res, 'Fuel must be Petrol or Diesel');
    Object.assign(t, b);
    const q = (await tankStock([t._id]))[String(t._id)] ?? t.opening;
    if (q < 0) return bad(res, `That opening stock leaves the tank at ${nf(q)} L — check the figure`);
    if (q > t.capacity) return bad(res, `The tank would hold ${nf(q)} L, more than its capacity`);
    await t.save();
    res.json({ success: true, message: 'Tank updated' });
  }));
  router.delete('/fuel/tanks/:id', access('delete'), ah(async (req, res) => {
    if (!isId(req.params.id)) return bad(res, 'Invalid tank');
    const used = await WorkshopFuelIssue.exists({ tank: req.params.id }) || await WorkshopFuelReceipt.exists({ tank: req.params.id });
    if (used) await WorkshopFuelTank.updateOne({ _id: req.params.id }, { $set: { isActive: false } });
    else await WorkshopFuelTank.deleteOne({ _id: req.params.id });
    res.json({ success: true, message: used ? 'Tank closed (its records are kept)' : 'Tank removed' });
  }));

  // ---------------- tanker receipts ----------------
  router.get('/fuel/receipts', access('read'), ah(async (req, res) => {
    const q = {};
    if (isId(req.query.tank)) q.tank = req.query.tank;
    if (req.query.month) { const r = monthRange(req.query.month); q.date = { $gte: r.from, $lt: r.to }; }
    const rows = await WorkshopFuelReceipt.find(q).sort({ date: -1, createdAt: -1 }).limit(1000).populate('tank', 'name fuel').populate('enteredBy', 'firstName lastName').lean();
    res.json({ success: true, data: rows.map((r) => ({ ...r, amount: round2(r.litres * r.rate) })) });
  }));
  async function receiptBody(req, res, existing) {
    const b = req.body;
    if (!isId(b.tank)) { bad(res, 'Choose the tank'); return null; }
    const t = await WorkshopFuelTank.findById(b.tank).lean();
    if (!t) { bad(res, 'Tank not found', 404); return null; }
    const litres = Number(b.litres);
    if (!(litres > 0)) { bad(res, 'Enter the litres received'); return null; }
    let q = (await tankStock([t._id]))[String(t._id)] ?? t.opening;
    if (existing && String(existing.tank) === String(t._id)) q -= existing.litres;
    if (q + litres > t.capacity + 0.5) { bad(res, `That would overfill ${t.name}: ${nf(q)} L in it, capacity ${nf(t.capacity)} L`); return null; }
    return { tankDoc: t, data: { date: toDate(b.date) || new Date(), tank: t._id, litres, rate: Math.max(0, Number(b.rate) || t.rate || 0), supplier: String(b.supplier || '').trim(), ref: String(b.ref || '').trim(), notes: String(b.notes || '').trim() } };
  }
  router.post('/fuel/receipts', access('update'), ah(async (req, res) => {
    const r = await receiptBody(req, res); if (!r) return;
    const doc = await WorkshopFuelReceipt.create({ ...r.data, enteredBy: userId(req) });
    if (r.data.rate > 0) await WorkshopFuelTank.updateOne({ _id: r.data.tank }, { $set: { rate: r.data.rate } }); // newest price
    res.status(201).json({ success: true, message: `${nf(doc.litres)} L received into ${r.tankDoc.name}`, data: doc });
  }));
  router.put('/fuel/receipts/:id', access('update'), ah(async (req, res) => {
    if (!isId(req.params.id)) return bad(res, 'Invalid receipt');
    const doc = await WorkshopFuelReceipt.findById(req.params.id);
    if (!doc) return bad(res, 'Receipt not found', 404);
    const r = await receiptBody(req, res, doc); if (!r) return;
    // Lowering / moving a receipt must not leave the old tank below zero
    const oldTank = String(doc.tank);
    const oldStock = (await tankStock([doc.tank]))[oldTank] || 0;
    const after = oldStock - doc.litres + (String(r.data.tank) === oldTank ? r.data.litres : 0);
    if (after < -0.5) return bad(res, `That change would leave the tank at ${nf(after)} L — fuel has already been issued from it`);
    Object.assign(doc, r.data);
    await doc.save();
    res.json({ success: true, message: 'Receipt updated' });
  }));
  router.delete('/fuel/receipts/:id', access('delete'), ah(async (req, res) => {
    if (!isId(req.params.id)) return bad(res, 'Invalid receipt');
    const doc = await WorkshopFuelReceipt.findById(req.params.id);
    if (!doc) return bad(res, 'Receipt not found', 404);
    const q = (await tankStock([doc.tank]))[String(doc.tank)] || 0;
    if (q - doc.litres < -0.5) return bad(res, `Deleting it would leave the tank at ${nf(q - doc.litres)} L — fuel has already been issued from it`);
    await doc.deleteOne();
    res.json({ success: true, message: 'Receipt deleted' });
  }));

  // ---------------- fuel slips ----------------
  router.get('/fuel/issues', access('read'), ah(async (req, res) => {
    const q = {};
    if (isId(req.query.tank)) q.tank = req.query.tank;
    if (isId(req.query.vehicle)) q.vehicle = req.query.vehicle;
    if (isId(req.query.generator)) q.generator = req.query.generator;
    if (req.query.month) { const r = monthRange(req.query.month); q.date = { $gte: r.from, $lt: r.to }; }
    await scopeVehicleField(req, q);
    const rows = await WorkshopFuelIssue.find(q).sort({ date: -1, slipNo: -1 }).limit(2000)
      .populate('tank', 'name fuel').populate('vehicle', 'plate name unit').populate('generator', 'code name').populate('driver', 'name').lean();
    res.json({ success: true, data: rows });
  }));

  /** Write / move / remove the mileage-log line that belongs to a vehicle slip. */
  async function syncSlipReading(slip, req) {
    const prevVehicle = slip.readingEntry ? (await WorkshopReading.findById(slip.readingEntry).select('vehicle').lean())?.vehicle : null;
    if (slip.vehicle && slip.reading !== null && slip.reading !== undefined) {
      if (slip.readingEntry && prevVehicle) {
        await WorkshopReading.updateOne({ _id: slip.readingEntry }, { $set: { vehicle: slip.vehicle, date: slip.date, reading: slip.reading, notes: `Fuel slip #${slip.slipNo}` } });
      } else {
        const r = await WorkshopReading.create({ vehicle: slip.vehicle, date: slip.date, reading: slip.reading, source: 'Fuel slip', notes: `Fuel slip #${slip.slipNo}`, enteredBy: userId(req) });
        slip.readingEntry = r._id;
      }
    } else if (slip.readingEntry) {
      await WorkshopReading.deleteOne({ _id: slip.readingEntry });
      slip.readingEntry = null;
    }
    if (prevVehicle && String(prevVehicle) !== String(slip.vehicle || '')) await refreshVehicleReading(prevVehicle);
    if (slip.vehicle) await refreshVehicleReading(slip.vehicle);
  }

  async function issueBody(req, res, existing) {
    const b = req.body;
    if (!isId(b.tank)) { bad(res, 'Choose the tank'); return null; }
    const t = await WorkshopFuelTank.findById(b.tank).lean();
    if (!t) { bad(res, 'Tank not found', 404); return null; }
    const litres = Number(b.litres);
    if (!(litres > 0)) { bad(res, 'Enter the litres issued'); return null; }
    const vehicle = isId(b.vehicle) ? await WorkshopVehicle.findById(b.vehicle).select('plate name category unit fuel driver').lean() : null;
    const generator = !vehicle && isId(b.generator) ? await WorkshopGenerator.findById(b.generator).select('name').lean() : null;
    if (!vehicle && !generator) { bad(res, 'Choose the vehicle or generator'); return null; }
    if (vehicle && !(await squadVisible(req, vehicle))) { bad(res, 'Vehicle not found', 404); return null; }
    let avail = (await tankStock([t._id]))[String(t._id)] ?? t.opening;
    if (existing && String(existing.tank) === String(t._id)) avail += existing.litres;
    if (litres > avail + 0.05) { bad(res, `Only ${nf(avail)} L in ${t.name}`); return null; }
    const reading = vehicle ? toNum(b.reading) : null;
    const date = toDate(b.date) || new Date();
    if (vehicle && reading !== null && !b.force) {
      const q = { vehicle: vehicle._id, ...(existing?.readingEntry ? { _id: { $ne: existing.readingEntry } } : {}) };
      const earlier = await WorkshopReading.findOne({ ...q, date: { $lt: date }, reading: { $gt: reading } }).lean();
      const later = await WorkshopReading.findOne({ ...q, date: { $gt: date }, reading: { $lt: reading } }).lean();
      if (earlier || later) { bad(res, `The reading ${nf(reading)} does not fit the mileage log (${earlier ? `${nf(earlier.reading)} on ${dayKey(earlier.date)} is higher` : `${nf(later.reading)} on ${dayKey(later.date)} is lower`}). Check it, or tick "save anyway".`); return null; }
    }
    const driver = isId(b.driver) ? await WorkshopDriver.findById(b.driver).select('name').lean() : null;
    const rate = existing && String(existing.tank) === String(t._id) && b.rate === undefined ? existing.rate : (b.rate !== undefined && b.rate !== '' ? Math.max(0, Number(b.rate) || 0) : t.rate || 0);
    return {
      tankDoc: t, target: vehicle ? `${vehicle.plate} — ${vehicle.name}` : generator.name,
      data: {
        date, tank: t._id, vehicle: vehicle?._id || null, generator: generator?._id || null, driver: driver?._id || null,
        driverName: driver?.name || String(b.driverName || '').trim(), reading, litres, rate, amount: round2(litres * rate),
        issuedBy: String(b.issuedBy || '').trim(), notes: String(b.notes || '').trim()
      }
    };
  }
  const nextSlipNo = async () => ((await WorkshopFuelIssue.findOne({}).sort({ slipNo: -1 }).select('slipNo').lean())?.slipNo || 1000) + 1;

  router.post('/fuel/issues', access('update'), ah(async (req, res) => {
    const r = await issueBody(req, res); if (!r) return;
    const slip = new WorkshopFuelIssue({ ...r.data, slipNo: await nextSlipNo(), enteredBy: userId(req) });
    await syncSlipReading(slip, req);
    await slip.save();
    res.status(201).json({ success: true, message: `Slip #${slip.slipNo}: ${nf(slip.litres)} L to ${r.target}`, data: slip });
  }));
  router.put('/fuel/issues/:id', access('update'), ah(async (req, res) => {
    if (!isId(req.params.id)) return bad(res, 'Invalid slip');
    const slip = await WorkshopFuelIssue.findById(req.params.id);
    if (!slip) return bad(res, 'Slip not found', 404);
    if (slip.genLog) return bad(res, 'This slip comes from a generator run log: change it there');
    const r = await issueBody(req, res, slip); if (!r) return;
    Object.assign(slip, r.data);
    await syncSlipReading(slip, req);
    await slip.save();
    res.json({ success: true, message: `Slip #${slip.slipNo} updated` });
  }));
  router.delete('/fuel/issues/:id', access('delete'), ah(async (req, res) => {
    if (!isId(req.params.id)) return bad(res, 'Invalid slip');
    const slip = await WorkshopFuelIssue.findById(req.params.id);
    if (!slip) return bad(res, 'Slip not found', 404);
    if (slip.genLog) return bad(res, 'This slip comes from a generator run log: change it there');
    const vid = slip.vehicle;
    if (slip.readingEntry) await WorkshopReading.deleteOne({ _id: slip.readingEntry });
    await slip.deleteOne();
    if (vid) await refreshVehicleReading(vid);
    res.json({ success: true, message: `Slip #${slip.slipNo} deleted; the tank stock is recalculated` });
  }));

  /** Fuel average per vehicle (slips in the last `days` days, default 90). */
  router.get('/fuel/averages', access('read'), ah(async (req, res) => {
    const days = Math.min(Math.max(Number(req.query.days) || 90, 7), 730);
    const q = { vehicle: { $ne: null }, date: { $gte: new Date(Date.now() - days * 86400000) } };
    if (isId(req.query.vehicle)) q.vehicle = oid(req.query.vehicle);
    const slips = await WorkshopFuelIssue.find(q).select('vehicle reading litres date amount').lean();
    const byVeh = {};
    slips.forEach((s) => { (byVeh[s.vehicle] = byVeh[s.vehicle] || []).push(s); });
    const vf = { _id: { $in: Object.keys(byVeh) } };
    if (isId(req.query.vehicle)) {
      const one = await WorkshopVehicle.findById(req.query.vehicle).select('category').lean();
      if (!(await squadVisible(req, one))) vf._id = { $in: [] };
    } else Object.assign(vf, await squadFilter(req));
    const vehs = await WorkshopVehicle.find(vf).select('plate name unit expectedAverage category department fuel').lean();
    const data = vehs.map((v) => {
      const list = byVeh[v._id];
      return {
        vehicle: v, litres: round1(list.reduce((t, s) => t + s.litres, 0)), amount: round2(list.reduce((t, s) => t + (s.amount || 0), 0)),
        slips: list.length, average: fuelAverage(v, list)
      };
    }).sort((a, b) => (b.average?.flag ? 1 : 0) - (a.average?.flag ? 1 : 0) || b.litres - a.litres);
    res.json({ success: true, data, days });
  }));

  // ---------------- generators ----------------
  router.get('/generators', access('read'), ah(async (req, res) => {
    const gens = await WorkshopGenerator.find({ isActive: req.query.inactive === '1' ? false : true }).sort({ code: 1 }).populate('history.enteredBy', 'firstName lastName').lean();
    const hm = await genHoursMap(gens.map((g) => g._id));
    res.json({ success: true, data: gens.map((g) => decorateGenerator(g, hm[String(g._id)])) });
  }));

  const GEN_FIELDS = ['name', 'make', 'model', 'kva', 'serialNo', 'location', 'status', 'openingHours', 'openingDate', 'expectedLph', 'notes'];
  function applyGenBody(g, b) {
    GEN_FIELDS.forEach((k) => {
      if (b[k] === undefined) return;
      if (['kva', 'expectedLph'].includes(k)) g[k] = toNum(b[k]);
      else if (k === 'openingHours') g[k] = Math.max(0, Number(b[k]) || 0);
      else if (k === 'openingDate') g[k] = toDate(b[k]) || g[k] || new Date();
      else g[k] = String(b[k]).trim();
    });
    if (Array.isArray(b.serviceItems)) {
      g.serviceItems = b.serviceItems.filter((s) => s && String(s.name || '').trim() && Number(s.interval) > 0).map((s) => ({
        ...(s._id && isId(s._id) ? { _id: s._id } : {}), name: String(s.name).trim(), basis: s.basis === 'days' ? 'days' : 'hrs',
        interval: Number(s.interval), lastReading: toNum(s.lastReading), lastDate: toDate(s.lastDate), notes: String(s.notes || '').trim()
      }));
    }
  }
  router.post('/generators', access('create'), ah(async (req, res) => {
    if (!String(req.body.name || '').trim()) return bad(res, 'Enter the generator name');
    const g = new WorkshopGenerator({ code: await nextCode(WorkshopGenerator, 'GEN', 2, '-'), createdBy: userId(req) });
    applyGenBody(g, req.body);
    if (!Array.isArray(req.body.serviceItems)) {
      const today = new Date();
      g.serviceItems = [
        { name: 'Engine Oil', basis: 'hrs', interval: 250, lastReading: g.openingHours, lastDate: today },
        { name: 'Oil Filter', basis: 'hrs', interval: 250, lastReading: g.openingHours, lastDate: today },
        { name: 'Fuel Filter', basis: 'hrs', interval: 500, lastReading: g.openingHours, lastDate: today },
        { name: 'Air Filter', basis: 'hrs', interval: 500, lastReading: g.openingHours, lastDate: today },
        { name: 'Coolant', basis: 'days', interval: 365, lastReading: null, lastDate: today },
        { name: 'Battery check', basis: 'days', interval: 90, lastReading: null, lastDate: today }
      ];
    }
    await g.save();
    res.status(201).json({ success: true, message: `${g.code} ${g.name} added`, data: g });
  }));
  router.put('/generators/:id', access('update'), ah(async (req, res) => {
    if (!isId(req.params.id)) return bad(res, 'Invalid generator');
    const g = await WorkshopGenerator.findById(req.params.id);
    if (!g) return bad(res, 'Generator not found', 404);
    applyGenBody(g, req.body);
    if (!g.name) return bad(res, 'Enter the generator name');
    g.updatedBy = userId(req);
    await g.save();
    res.json({ success: true, message: 'Generator updated' });
  }));
  router.delete('/generators/:id', access('delete'), ah(async (req, res) => {
    if (!isId(req.params.id)) return bad(res, 'Invalid generator');
    await WorkshopGenerator.updateOne({ _id: req.params.id }, { $set: { isActive: false } });
    res.json({ success: true, message: 'Generator removed from the list (its logs are kept)' });
  }));
  router.put('/generators/:id/restore', access('delete'), ah(async (req, res) => {
    if (!isId(req.params.id)) return bad(res, 'Invalid generator');
    await WorkshopGenerator.updateOne({ _id: req.params.id }, { $set: { isActive: true } });
    res.json({ success: true, message: 'Generator restored' });
  }));

  router.post('/generators/:id/service/:sid/done', access('update'), ah(async (req, res) => {
    if (!isId(req.params.id)) return bad(res, 'Invalid generator');
    const g = await WorkshopGenerator.findById(req.params.id);
    if (!g) return bad(res, 'Generator not found', 404);
    const s = g.serviceItems.id(req.params.sid);
    if (!s) return bad(res, 'Service item not found', 404);
    const hours = decorateGenerator(g, (await genHoursMap([g._id]))[String(g._id)]).hours;
    const date = toDate(req.body.date) || new Date();
    const at = toNum(req.body.reading) ?? hours;
    s.lastDate = date;
    if (s.basis === 'hrs') s.lastReading = at;
    g.history.push({ date, work: `${s.name} done${req.body.notes ? ` — ${req.body.notes}` : ''}`, hours: at, cost: toNum(req.body.cost) || 0, by: String(req.body.by || '').trim(), enteredBy: userId(req) });
    g.updatedBy = userId(req);
    await g.save();
    res.json({ success: true, message: `${s.name} marked as done` });
  }));

  // ---------------- generator run logs ----------------
  router.get('/generator-logs', access('read'), ah(async (req, res) => {
    const q = {};
    if (isId(req.query.generator)) q.generator = req.query.generator;
    if (req.query.month) { const r = monthRange(req.query.month); q.date = { $gte: r.from, $lt: r.to }; }
    const rows = await WorkshopGenLog.find(q).sort({ date: -1, createdAt: -1 }).limit(2000)
      .populate('generator', 'code name').populate('tank', 'name').populate('fuelIssue', 'slipNo').lean();
    res.json({ success: true, data: rows });
  }));

  async function saveGenLog(req, res, log) {
    const b = req.body;
    if (!isId(b.generator)) return bad(res, 'Choose the generator');
    const g = await WorkshopGenerator.findById(b.generator).lean();
    if (!g) return bad(res, 'Generator not found', 404);
    let hours = toNum(b.hours);
    const meter = toNum(b.meter);
    if (hours === null && meter !== null) {
      const agg = (await genHoursMap([g._id]))[String(g._id)];
      const current = (Number(g.openingHours) || 0) + (agg?.h || 0) - (log && String(log.generator) === String(g._id) ? log.hours : 0);
      hours = round1(meter - current);
    }
    if (!(hours >= 0) || hours === null) return bad(res, 'Enter the hours run (or the hour-meter reading after the run)');
    if (hours > 24 * 31) return bad(res, 'Hours run looks too high — check the figure');
    const diesel = Math.max(0, Number(b.diesel) || 0);
    const tankId = diesel > 0 && isId(b.tank) ? b.tank : null;
    const date = toDate(b.date) || new Date();

    // Diesel from a workshop tank → linked fuel slip
    let issue = log?.fuelIssue ? await WorkshopFuelIssue.findById(log.fuelIssue) : null;
    if (tankId) {
      const t = await WorkshopFuelTank.findById(tankId).lean();
      if (!t) return bad(res, 'Tank not found', 404);
      let avail = (await tankStock([t._id]))[String(t._id)] ?? t.opening;
      if (issue && String(issue.tank) === String(t._id)) avail += issue.litres;
      if (diesel > avail + 0.05) return bad(res, `Only ${nf(avail)} L in ${t.name}`);
      const rate = issue && String(issue.tank) === String(t._id) ? issue.rate : t.rate || 0;
      if (!issue) issue = new WorkshopFuelIssue({ slipNo: await nextSlipNo(), enteredBy: userId(req) });
      Object.assign(issue, { date, tank: t._id, generator: g._id, vehicle: null, litres: diesel, rate, amount: round2(diesel * rate), issuedBy: String(b.operator || '').trim(), notes: 'Generator run log' });
    } else if (issue) {
      await issue.deleteOne();
      issue = null;
    }
    const isNew = !log;
    if (!log) log = new WorkshopGenLog({ enteredBy: userId(req) });
    Object.assign(log, {
      date, generator: g._id, hours, meter, diesel, tank: tankId, operator: String(b.operator || '').trim(),
      reason: String(b.reason || '').trim(), notes: String(b.notes || '').trim(), fuelIssue: issue?._id || null
    });
    await log.save();
    if (issue) { issue.genLog = log._id; await issue.save(); }
    if (b.status && ['Standby', 'Running', 'Out of Order'].includes(b.status)) await WorkshopGenerator.updateOne({ _id: g._id }, { $set: { status: b.status } });
    return res.status(isNew ? 201 : 200).json({ success: true, message: `${g.name}: ${hours} hr${hours === 1 ? '' : 's'} logged${issue ? ` · slip #${issue.slipNo} for ${nf(diesel)} L` : ''}` });
  }
  router.post('/generator-logs', access('update'), ah(async (req, res) => saveGenLog(req, res, null)));
  router.put('/generator-logs/:id', access('update'), ah(async (req, res) => {
    if (!isId(req.params.id)) return bad(res, 'Invalid log');
    const log = await WorkshopGenLog.findById(req.params.id);
    if (!log) return bad(res, 'Log not found', 404);
    return saveGenLog(req, res, log);
  }));
  router.delete('/generator-logs/:id', access('delete'), ah(async (req, res) => {
    if (!isId(req.params.id)) return bad(res, 'Invalid log');
    const log = await WorkshopGenLog.findById(req.params.id);
    if (!log) return bad(res, 'Log not found', 404);
    if (log.fuelIssue) await WorkshopFuelIssue.deleteOne({ _id: log.fuelIssue });
    await log.deleteOne();
    res.json({ success: true, message: 'Run log deleted' });
  }));
};

module.exports.fuelAlerts = fuelAlerts;
module.exports.fuelAverage = fuelAverage;

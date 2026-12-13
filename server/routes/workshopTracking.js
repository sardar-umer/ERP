/**
 * Admin → Workshop → Tracking (registered on the Workshop router, same access rules).
 *  - Tracker ↔ vehicle register: name in the tracker portal, IMEI, SIM, what the tracker records.
 *  - Tracker data imported from the portal's Excel reports (or entered by hand until an API exists):
 *    trips, ignition, positions, idle, overspeed, harsh driving, geofence, fuel sensor, tamper.
 *  - Warnings: tamper not checked, possible fuel theft, overspeed, after-hours movement, outside the area,
 *    trackers that stopped sending data.
 *  - Capabilities report for the tracker company (requirement → answer in writing).
 */
const WorkshopVehicle = require('../models/workshop/WorkshopVehicle');
const WorkshopReading = require('../models/workshop/WorkshopReading');
const WorkshopTrackerEvent = require('../models/workshop/WorkshopTrackerEvent');
const WorkshopTrackingSettings = require('../models/workshop/WorkshopTrackingSettings');
const { dayKey, todayKey, daysBetween } = require('../utils/workshopStatus');

const TYPES = WorkshopTrackerEvent.TYPES;
const TYPE_LABEL = { trip: 'Trips', ignition: 'Ignition on/off', position: 'Positions', idle: 'Idle time', overspeed: 'Overspeed', harsh: 'Harsh driving', geofence: 'Geofence', fuel: 'Fuel sensor', tamper: 'Tamper / power cut' };

/** What the tracker company must confirm in writing (from the Transport Department's list). */
const REQUIREMENTS = [
  { k: 'api', n: 'API', g: 'Must have', t: 'API access', req: 'API access: a connection the ERP can use to pull data automatically (REST / JSON). Documentation in writing.' },
  { k: 'odo', n: '1', g: 'Must have', t: 'Odometer (daily)', req: 'Odometer / total KM for each vehicle, daily. Needed for oil, filter and tyre alerts.' },
  { k: 'hours', n: '2', g: 'Must have', t: 'Engine hours', req: 'Engine hours (ignition-on time) for heavy machinery and tractors. Needed for hour-based service.' },
  { k: 'distance', n: '3', g: 'Must have', t: 'Daily distance', req: 'Daily distance report for every vehicle, KM per day.' },
  { k: 'trips', n: '4', g: 'Must have', t: 'Trip history', req: 'Trip history: start time, end time, from where to where, distance.' },
  { k: 'ignition', n: '5', g: 'Must have', t: 'Ignition on/off', req: 'Ignition on/off history, to see when each vehicle was running.' },
  { k: 'live', n: '6', g: 'Must have', t: 'Live location', req: 'Live location of every vehicle.' },
  { k: 'export', n: '7', g: 'Must have', t: 'Excel / CSV export', req: 'Excel / CSV export of all reports, as a backup if the API ever stops working.' },
  { k: 'match', n: '8', g: 'Must have', t: 'Vehicle ID matching', req: 'Each tracker linked to the vehicle number (CAV-2254, AGB-431…) so data goes to the right vehicle.' },
  { k: 'idle', n: '10', g: 'Very useful', t: 'Idle time', req: 'Idle time report: engine on but not moving (wasted fuel).' },
  { k: 'speed', n: '11', g: 'Very useful', t: 'Overspeed', req: 'Overspeed alerts with a speed limit we can set.' },
  { k: 'harsh', n: '12', g: 'Very useful', t: 'Harsh driving', req: 'Harsh braking / harsh acceleration: rough driving that wears out parts.' },
  { k: 'geofence', n: '13', g: 'Very useful', t: 'Geofence', req: 'Geofence alerts when a vehicle leaves the Taj Residencia area.' },
  { k: 'afterhours', n: '14', g: 'Very useful', t: 'After-hours movement', req: 'After-hours movement alert for vehicles moving at night or on holidays.' },
  { k: 'fuel', n: '15', g: 'Very useful', t: 'Fuel level sensor', req: 'Fuel level sensor option, to catch fuel theft from the tank.' },
  { k: 'tamper', n: '16', g: 'Very useful', t: 'Battery cut / tamper', req: 'Battery cut / tamper alert when someone disconnects the tracker.' },
  { k: 'history', n: '17', g: 'Very useful', t: 'Data history (1 year)', req: 'Data history kept for at least 1 year, for reports and audits.' },
  { k: 'machinery', n: '18', g: 'Machinery & bikes', t: 'Heavy machinery trackers', req: 'Trackers that work on heavy machines (dozers, excavators, rollers) and record engine hours.' },
  { k: 'bikes', n: '19', g: 'Machinery & bikes', t: 'Motorbike trackers', req: 'A small tracker option for motorbikes at a lower price.' }
];
const REQ_STATUSES = ['Not asked yet', 'Asked — waiting for reply', 'Yes — confirmed in writing', 'Partly / extra cost', 'Not available'];

const norm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const toMin = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const weekday = (d) => new Date(new Date(d).getTime() + 5 * 3600000).getUTCDay(); // PKT
function metres(lat1, lng1, lat2, lng2) {
  const R = 6371000; const r = (x) => (x * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

async function getSettings() {
  let s = await WorkshopTrackingSettings.findOne({ key: 'main' });
  if (!s) s = await WorkshopTrackingSettings.create({ key: 'main' });
  return s;
}

/** vehicle number / portal name / IMEI → vehicle */
async function vehicleMatcher(filter) {
  const vehicles = await WorkshopVehicle.find({ isActive: true, ...filter }).select('plate name category unit trakkerDeviceId tracker').lean();
  const map = new Map();
  vehicles.forEach((v) => {
    [v.plate, v.tracker?.alias, v.trakkerDeviceId].filter(Boolean).forEach((k) => { const n = norm(k); if (n && !map.has(n)) map.set(n, v); });
  });
  return (name) => map.get(norm(name)) || null;
}

async function noteUnmatched(names, kind) {
  if (!names.length) return;
  const s = await getSettings();
  const now = new Date();
  names.forEach((n) => {
    const name = String(n || '').trim(); if (!name) return;
    const e = s.unmatched.find((u) => norm(u.name) === norm(name));
    if (e) { e.count = (e.count || 0) + 1; e.lastSeen = now; e.kind = kind; } else s.unmatched.push({ name, kind, count: 1, lastSeen: now });
  });
  s.markModified('unmatched');
  await s.save();
}

/** Flags worked out from the limits: over the speed limit, after hours, outside the area, fuel drop. */
function decorateEvents(rows, limits) {
  const L = limits || {};
  const limitFor = (v) => (v?.category === 'heavy' ? L.speedHeavy : v?.category === 'bike' ? L.speedBike : L.speedLite) || 80;
  const ws = toMin(L.workStart || '08:00'); const we = toMin(L.workEnd || '18:00');
  const days = (L.workDays && L.workDays.length ? L.workDays : [1, 2, 3, 4, 5, 6]).map(Number);
  const holidays = new Map((L.holidays || []).filter((h) => h && h.date).map((h) => [h.date, h.name || 'Holiday']));
  const fence = L.fenceLat !== null && L.fenceLat !== undefined && L.fenceLng !== null && L.fenceLng !== undefined ? L : null;
  rows.forEach((e) => {
    const f = [];
    if (e.speed !== null && e.speed !== undefined && ['overspeed', 'position'].includes(e.type)) {
      const lim = limitFor(e.vehicle);
      if (e.speed > lim) f.push({ k: 'speed', sev: 'warn', text: `${e.speed} km/h — limit ${lim}` });
    }
    if (['trip', 'ignition'].includes(e.type)) {
      const t = toMin(e.time);
      const holiday = holidays.get(dayKey(e.date));
      if (holiday) f.push({ k: 'afterhours', sev: 'warn', text: `Holiday — ${holiday}${e.time ? ` (${e.time})` : ''}` });
      else if (!days.includes(weekday(e.date)) || (t !== null && (t < ws || t >= we))) f.push({ k: 'afterhours', sev: 'warn', text: `After hours (${e.time || 'off day'})` });
    }
    if (e.type === 'geofence' && /exit/i.test(e.event)) f.push({ k: 'outside', sev: 'warn', text: `Left ${e.place || L.fenceName || 'the area'}` });
    if (e.type === 'position' && fence && e.lat !== null && e.lng !== null && e.lat !== undefined && e.lng !== undefined) {
      const d = metres(fence.fenceLat, fence.fenceLng, e.lat, e.lng);
      if (d > (fence.fenceRadius || 3000)) f.push({ k: 'outside', sev: 'warn', text: `Outside ${fence.fenceName || 'the area'} (${(d / 1000).toFixed(1)} km from centre)` });
    }
    if (e.type === 'tamper' && !/checked|action/i.test(e.status || '')) f.push({ k: 'tamper', sev: 'bad', text: 'Not checked yet' });
    e.flags = f;
  });
  // Fuel sensor: a fall of fuelDrop litres or more within fuelWindow minutes
  const byVeh = {};
  rows.filter((e) => e.type === 'fuel' && e.litres !== null && e.litres !== undefined).forEach((e) => { (byVeh[e.vehicle?._id || e.vehicle] = byVeh[e.vehicle?._id || e.vehicle] || []).push(e); });
  Object.values(byVeh).forEach((list) => {
    const at = (e) => (Date.parse(`${dayKey(e.date)}T00:00:00Z`) / 60000 + (toMin(e.time) ?? 0)) * 60000; // PKT day + clock time
    list.sort((a, b) => at(a) - at(b));
    for (let i = 1; i < list.length; i++) {
      const drop = list[i - 1].litres - list[i].litres;
      const mins = (at(list[i]) - at(list[i - 1])) / 60000;
      if (drop >= (L.fuelDrop || 10) && mins <= (L.fuelWindow || 60)) list[i].flags.push({ k: 'fuel', sev: 'bad', text: `Possible fuel theft — ${Math.round(drop * 10) / 10} L in ${Math.round(mins)} min` });
    }
  });
  return rows;
}

/** Warnings for the Workshop dashboard. */
async function trackingAlerts(vf, { fleet = true } = {}) {
  const out = [];
  const s = await getSettings();
  const T = todayKey();
  const since = new Date(Date.now() - 8 * 86400000);
  const vehIds = await WorkshopVehicle.find({ isActive: true, ...vf }).distinct('_id');
  let rows = await WorkshopTrackerEvent.find({ vehicle: { $in: vehIds }, $or: [{ date: { $gte: since } }, { type: 'tamper', status: { $not: /checked|action/i } }] })
    .populate('vehicle', 'plate name category').lean();
  rows = decorateEvents(rows, s.limits);
  const label = (v) => `${v?.plate || ''} ${v?.name || ''}`.trim();
  const link = (type) => `/admin/workshop/tracking?tab=events&type=${type}`;
  rows.forEach((e) => e.flags.forEach((f) => {
    const age = daysBetween(dayKey(e.date), T);
    if (f.k === 'tamper') out.push({ sev: 'bad', kind: 'tracker', group: 'Tracker', title: `${e.event || 'Tamper'} — ${label(e.vehicle)}`, detail: `${dayKey(e.date)} ${e.time || ''} · not checked yet`, link: link('tamper'), rank: 0, category: e.vehicle?.category });
    if (f.k === 'fuel' && age <= 7) out.push({ sev: 'bad', kind: 'tracker', group: 'Tracker', title: `Possible fuel theft — ${label(e.vehicle)}`, detail: `${f.text} · ${dayKey(e.date)} ${e.time || ''}`, link: link('fuel'), rank: 0, category: e.vehicle?.category });
  }));
  // Group the softer warnings per vehicle
  const group = (k, days, title) => {
    const per = {};
    rows.filter((e) => e.flags.some((f) => f.k === k) && daysBetween(dayKey(e.date), T) <= days).forEach((e) => { const id = String(e.vehicle?._id); (per[id] = per[id] || { v: e.vehicle, n: 0, last: e }).n++; });
    Object.values(per).forEach(({ v, n, last }) => out.push({ sev: 'warn', kind: 'tracker', group: 'Tracker', title: `${title} — ${label(v)}`, detail: `${n} time(s) in ${days} day(s) · last ${dayKey(last.date)} ${last.time || ''}`, link: link(last.type), rank: 2, category: v?.category }));
  };
  group('speed', 3, 'Overspeed');
  group('afterhours', 3, 'After-hours movement');
  group('outside', 1, `Outside ${s.limits?.fenceName || 'the area'}`);
  // Linked trackers that stopped sending data
  const linked = await WorkshopVehicle.find({ isActive: true, status: { $ne: 'Condemned' }, ...vf, $or: [{ trakkerDeviceId: { $ne: '' } }, { 'tracker.alias': { $ne: '' } }] }).select('plate name category').lean();
  if (linked.length) {
    const ids = linked.map((v) => v._id);
    const [lastRead, lastEv] = await Promise.all([
      WorkshopReading.aggregate([{ $match: { vehicle: { $in: ids }, source: 'Tracker import' } }, { $group: { _id: '$vehicle', d: { $max: '$date' } } }]),
      WorkshopTrackerEvent.aggregate([{ $match: { vehicle: { $in: ids } } }, { $group: { _id: '$vehicle', d: { $max: '$date' } } }])
    ]);
    const last = {};
    [...lastRead, ...lastEv].forEach((x) => { const k = String(x._id); if (!last[k] || x.d > last[k]) last[k] = x.d; });
    const limit = s.limits?.noDataDays || 3;
    linked.forEach((v) => {
      const d = last[String(v._id)];
      if (!d) return; // never had data: not live yet
      const age = daysBetween(dayKey(d), T);
      if (age >= limit) out.push({ sev: 'warn', kind: 'tracker', group: 'Tracker', title: `No tracker data ${age} days — ${label(v)}`, detail: `Last data ${dayKey(d)} · check the device or the import`, link: '/admin/workshop/tracking?tab=register', rank: 2, category: v.category });
    });
  }
  if (fleet && s.unmatched?.length) out.push({ sev: 'info', kind: 'tracker', group: 'Tracker', title: `${s.unmatched.length} tracker name(s) not matched to a vehicle`, detail: s.unmatched.slice(0, 4).map((u) => u.name).join(', '), link: '/admin/workshop/tracking?tab=register', rank: 3 });
  return out;
}

const EVENT_FIELDS = ['time', 'end', 'from', 'to', 'place', 'event', 'driver', 'status', 'note'];
const EVENT_NUMS = ['km', 'minutes', 'speed', 'lat', 'lng', 'litres'];

module.exports = function registerTrackingRoutes(router, h) {
  const { access, ah, bad, isId, userId, toDate, toNum, canSeeSquad, squadFilter, squadVisible } = h;
  const vfFor = squadFilter; // squad vehicles only inside Personal Squad (?squad=1), never in the fleet's lists

  const eventBody = (b) => {
    const o = {};
    EVENT_FIELDS.forEach((k) => { if (b[k] !== undefined) o[k] = String(b[k] ?? '').trim(); });
    EVENT_NUMS.forEach((k) => { if (b[k] !== undefined) o[k] = toNum(b[k]); });
    if (o.time) o.time = o.time.slice(0, 5);
    if (o.end) o.end = o.end.slice(0, 5);
    return o;
  };

  // ---------- settings + capabilities report ----------
  router.get('/tracking/settings', access('read'), ah(async (req, res) => {
    const s = await getSettings();
    res.json({ success: true, data: { settings: s, requirements: REQUIREMENTS, statuses: REQ_STATUSES, types: TYPES.map((k) => ({ k, label: TYPE_LABEL[k] })) } });
  }));
  router.put('/tracking/settings', access('update'), ah(async (req, res) => {
    const s = await getSettings();
    ['vendor', 'api'].forEach((sec) => {
      if (!req.body[sec]) return;
      Object.keys(s[sec].toObject ? s[sec].toObject() : s[sec]).forEach((k) => { if (req.body[sec][k] !== undefined) s[sec][k] = String(req.body[sec][k] || '').trim(); });
    });
    const l = req.body.limits;
    if (l) {
      ['speedLite', 'speedBike', 'speedHeavy', 'fuelDrop', 'fuelWindow', 'noDataDays', 'fenceRadius'].forEach((k) => { if (l[k] !== undefined && Number(l[k]) > 0) s.limits[k] = Number(l[k]); });
      ['fenceLat', 'fenceLng'].forEach((k) => { if (l[k] !== undefined) s.limits[k] = toNum(l[k]); });
      ['workStart', 'workEnd'].forEach((k) => { if (/^\d{2}:\d{2}$/.test(l[k] || '')) s.limits[k] = l[k]; });
      if (l.fenceName !== undefined) s.limits.fenceName = String(l.fenceName || '').trim();
      if (Array.isArray(l.workDays)) s.limits.workDays = l.workDays.map(Number).filter((d) => d >= 0 && d <= 6);
      if (Array.isArray(l.holidays)) {
        const seen = new Set();
        s.limits.holidays = l.holidays
          .map((h) => ({ date: String(h?.date || '').slice(0, 10), name: String(h?.name || '').trim().slice(0, 80) }))
          .filter((h) => /^\d{4}-\d{2}-\d{2}$/.test(h.date) && !Number.isNaN(Date.parse(h.date)) && !seen.has(h.date) && seen.add(h.date))
          .sort((a, b) => a.date.localeCompare(b.date));
      }
    }
    s.updatedBy = userId(req);
    await s.save();
    res.json({ success: true, message: 'Tracking settings saved' });
  }));
  router.put('/tracking/requirements/:k', access('update'), ah(async (req, res) => {
    if (!REQUIREMENTS.some((r) => r.k === req.params.k)) return bad(res, 'Unknown requirement');
    const status = REQ_STATUSES.includes(req.body.status) ? req.body.status : REQ_STATUSES[0];
    const s = await getSettings();
    s.requirements = { ...(s.requirements || {}), [req.params.k]: { status, answer: String(req.body.answer || '').trim(), notes: String(req.body.notes || '').trim(), date: new Date() } };
    s.markModified('requirements');
    s.updatedBy = userId(req);
    await s.save();
    res.json({ success: true, message: 'Answer saved' });
  }));

  // ---------- tracker ↔ vehicle register ----------
  router.get('/tracking/overview', access('read'), ah(async (req, res) => {
    const vehicles = await WorkshopVehicle.find({ isActive: true, ...(await vfFor(req)) }).select('code plate name category unit status department trakkerDeviceId trakkerPhone tracker reading readingDate').sort({ category: 1, code: 1 }).lean();
    const ids = vehicles.map((v) => v._id);
    const since = new Date(Date.now() - 7 * 86400000);
    const [lastRead, lastEv, week] = await Promise.all([
      WorkshopReading.aggregate([{ $match: { vehicle: { $in: ids }, source: 'Tracker import' } }, { $sort: { date: -1 } }, { $group: { _id: '$vehicle', d: { $first: '$date' }, r: { $first: '$reading' } } }]),
      WorkshopTrackerEvent.aggregate([{ $match: { vehicle: { $in: ids } } }, { $group: { _id: '$vehicle', d: { $max: '$date' } } }]),
      WorkshopTrackerEvent.aggregate([{ $match: { vehicle: { $in: ids }, date: { $gte: since } } }, { $group: { _id: { v: '$vehicle', t: '$type' }, n: { $sum: 1 }, km: { $sum: { $ifNull: ['$km', 0] } } } }])
    ]);
    const lr = Object.fromEntries(lastRead.map((x) => [String(x._id), x]));
    const le = Object.fromEntries(lastEv.map((x) => [String(x._id), x.d]));
    const wk = {};
    week.forEach((x) => { const k = String(x._id.v); (wk[k] = wk[k] || {})[x._id.t] = x.n; if (x._id.t === 'trip') wk[k].km = x.km; });
    const T = todayKey();
    const data = vehicles.map((v) => {
      const k = String(v._id);
      const last = [lr[k]?.d, le[k]].filter(Boolean).sort((a, b) => new Date(b) - new Date(a))[0] || null;
      return { ...v, linked: !!(v.trakkerDeviceId || v.tracker?.alias), lastTrackerReading: lr[k] ? { date: lr[k].d, reading: lr[k].r } : null, lastData: last, age: last ? daysBetween(dayKey(last), T) : null, week: wk[k] || {} };
    });
    const s = await getSettings();
    res.json({ success: true, data: { vehicles: data, unmatched: s.unmatched || [], noDataDays: s.limits?.noDataDays || 3 } });
  }));

  router.put('/vehicles/:id/tracker', access('update'), ah(async (req, res) => {
    if (!isId(req.params.id)) return bad(res, 'Invalid vehicle');
    const v = await WorkshopVehicle.findById(req.params.id);
    if (!v || !(await squadVisible(req, v))) return bad(res, 'Vehicle not found', 404);
    const b = req.body;
    const alias = String(b.alias ?? v.tracker?.alias ?? '').trim();
    const imei = String(b.trakkerDeviceId ?? v.trakkerDeviceId ?? '').trim();
    const others = await WorkshopVehicle.find({ _id: { $ne: v._id }, isActive: true }).select('plate tracker.alias trakkerDeviceId').lean();
    for (const [label, val] of [['tracker name', alias], ['IMEI', imei]]) {
      if (!norm(val)) continue;
      const clash = others.find((o) => [o.plate, o.tracker?.alias, o.trakkerDeviceId].some((x) => x && norm(x) === norm(val)));
      if (clash) return bad(res, `That ${label} (${val}) already belongs to ${clash.plate}`);
    }
    v.tracker = {
      alias, kind: String(b.kind ?? v.tracker?.kind ?? '').trim(), sim: String(b.sim ?? v.tracker?.sim ?? '').trim(),
      recordsHours: b.recordsHours !== undefined ? !!b.recordsHours : !!v.tracker?.recordsHours, fuelSensor: b.fuelSensor !== undefined ? !!b.fuelSensor : !!v.tracker?.fuelSensor,
      installDate: b.installDate !== undefined ? toDate(b.installDate) : v.tracker?.installDate || null, notes: String(b.notes ?? v.tracker?.notes ?? '').trim()
    };
    v.trakkerDeviceId = imei;
    if (b.trakkerPhone !== undefined) v.trakkerPhone = String(b.trakkerPhone || '').trim();
    v.updatedBy = userId(req);
    await v.save();
    // Names now matched leave the unmatched list
    const s = await getSettings();
    const before = s.unmatched.length;
    s.unmatched = s.unmatched.filter((u) => ![alias, imei, v.plate].filter(Boolean).some((x) => norm(x) === norm(u.name)));
    if (s.unmatched.length !== before) { s.markModified('unmatched'); await s.save(); }
    res.json({ success: true, message: `Tracker details saved for ${v.plate}` });
  }));
  router.delete('/tracking/unmatched', access('update'), ah(async (req, res) => {
    const s = await getSettings();
    const name = String(req.query.name || '');
    s.unmatched = name ? s.unmatched.filter((u) => u.name !== name) : [];
    s.markModified('unmatched');
    await s.save();
    res.json({ success: true, message: name ? `${name} removed from the list` : 'List cleared' });
  }));

  // ---------- tracker data ----------
  router.get('/tracking/events', access('read'), ah(async (req, res) => {
    const q = {};
    if (TYPES.includes(req.query.type)) q.type = req.query.type;
    const from = toDate(req.query.from); const to = toDate(req.query.to);
    if (from || to) q.date = { ...(from ? { $gte: new Date(`${dayKey(from)}T00:00:00+05:00`) } : {}), ...(to ? { $lt: new Date(new Date(`${dayKey(to)}T00:00:00+05:00`).getTime() + 86400000) } : {}) };
    if (isId(req.query.vehicle)) {
      const one = await WorkshopVehicle.findById(req.query.vehicle).select('category').lean();
      q.vehicle = (await squadVisible(req, one)) ? req.query.vehicle : { $in: [] };
    } else q.vehicle = { $in: await WorkshopVehicle.find(await vfFor(req)).distinct('_id') };
    const s = await getSettings();
    let rows = await WorkshopTrackerEvent.find(q).sort({ date: -1, time: -1 }).limit(5000).populate('vehicle', 'plate name category unit').populate('enteredBy', 'firstName lastName').lean();
    rows = decorateEvents(rows, s.limits);
    if (req.query.flagged === '1') rows = rows.filter((e) => e.flags.length);
    res.json({ success: true, data: rows });
  }));
  router.post('/tracking/events', access('update'), ah(async (req, res) => {
    if (!TYPES.includes(req.body.type)) return bad(res, 'Choose the kind of record');
    if (!isId(req.body.vehicle)) return bad(res, 'Choose the vehicle');
    const v = await WorkshopVehicle.findById(req.body.vehicle).select('category plate').lean();
    if (!v || !(await squadVisible(req, v))) return bad(res, 'Vehicle not found', 404);
    const date = toDate(req.body.date);
    if (!date) return bad(res, 'Enter the date');
    const e = await WorkshopTrackerEvent.create({ ...eventBody(req.body), type: req.body.type, vehicle: v._id, date, source: 'Manual', enteredBy: userId(req), ...(req.body.type === 'tamper' && !req.body.status ? { status: 'Open' } : {}) });
    res.status(201).json({ success: true, message: `${TYPE_LABEL[e.type]} record added for ${v.plate}`, data: e });
  }));
  router.put('/tracking/events/:id', access('update'), ah(async (req, res) => {
    if (!isId(req.params.id)) return bad(res, 'Invalid record');
    const e = await WorkshopTrackerEvent.findById(req.params.id);
    if (!e || !(await squadVisible(req, await WorkshopVehicle.findById(e.vehicle).select('category').lean()))) return bad(res, 'Record not found', 404);
    if (isId(req.body.vehicle) && !(await squadVisible(req, await WorkshopVehicle.findById(req.body.vehicle).select('category').lean()))) return bad(res, 'Vehicle not found', 404);
    Object.assign(e, eventBody(req.body));
    if (req.body.date !== undefined) e.date = toDate(req.body.date) || e.date;
    if (isId(req.body.vehicle)) e.vehicle = req.body.vehicle;
    await e.save();
    res.json({ success: true, message: 'Record updated' });
  }));
  router.delete('/tracking/events/:id', access('delete'), ah(async (req, res) => {
    if (!isId(req.params.id)) return bad(res, 'Invalid record');
    const e = await WorkshopTrackerEvent.findById(req.params.id).select('vehicle').lean();
    if (!e || !(await squadVisible(req, await WorkshopVehicle.findById(e.vehicle).select('category').lean()))) return bad(res, 'Record not found', 404);
    await WorkshopTrackerEvent.deleteOne({ _id: req.params.id });
    res.json({ success: true, message: 'Record deleted' });
  }));

  /** Import rows from a tracker portal report: rows [{ vehicle, date, time, … }], matched by number / portal name / IMEI. */
  router.post('/tracking/events/import', access('update'), ah(async (req, res) => {
    const type = req.body.type;
    if (!TYPES.includes(type)) return bad(res, 'Choose what the file contains');
    const rows = Array.isArray(req.body.rows) ? req.body.rows.slice(0, 20000) : [];
    if (!rows.length) return bad(res, 'No rows to import');
    // Squad rows: imported only when Personal Squad is open, else skipped quietly (never listed as "not matched")
    const match = await vehicleMatcher({});
    const seeSquad = await canSeeSquad(req);
    const unmatched = []; const docs = []; let skipped = 0;
    rows.forEach((r) => {
      const v = match(r.vehicle);
      if (!v) { if (String(r.vehicle || '').trim()) unmatched.push(String(r.vehicle).trim()); else skipped++; return; }
      if (v.category === 'squad' && !seeSquad) { skipped++; return; }
      const date = toDate(r.date);
      if (!date) { skipped++; return; }
      docs.push({ ...eventBody(r), type, vehicle: v._id, date, source: 'Import', enteredBy: userId(req), ...(type === 'tamper' && !r.status ? { status: 'Open' } : {}) });
    });
    // Skip rows already imported (same vehicle, day, time and type)
    let dup = 0;
    const fresh = [];
    for (const d of docs) {
      const start = new Date(`${dayKey(d.date)}T00:00:00+05:00`);
      const exists = await WorkshopTrackerEvent.exists({ type, vehicle: d.vehicle, date: { $gte: start, $lt: new Date(start.getTime() + 86400000) }, time: d.time || '', ...(d.km !== undefined ? { km: d.km } : {}), ...(d.litres !== undefined ? { litres: d.litres } : {}) });
      if (exists || fresh.some((x) => String(x.vehicle) === String(d.vehicle) && dayKey(x.date) === dayKey(d.date) && x.time === d.time && x.km === d.km && x.litres === d.litres)) dup++;
      else fresh.push(d);
    }
    if (fresh.length) await WorkshopTrackerEvent.insertMany(fresh);
    const un = [...new Set(unmatched)];
    await noteUnmatched(un, type);
    res.json({ success: true, message: `${fresh.length} ${TYPE_LABEL[type].toLowerCase()} record(s) imported${dup ? `, ${dup} already there` : ''}${skipped ? `, ${skipped} incomplete` : ''}${un.length ? `, ${un.length} tracker name(s) not matched` : ''}`, data: { saved: fresh.length, dup, skipped, unmatched: un } });
  }));
};

module.exports.trackingAlerts = trackingAlerts;
module.exports.vehicleMatcher = vehicleMatcher;
module.exports.noteUnmatched = noteUnmatched;
module.exports.decorateEvents = decorateEvents;
module.exports.getSettings = getSettings;
module.exports.TYPE_LABEL = TYPE_LABEL;

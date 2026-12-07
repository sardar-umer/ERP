/**
 * Workshop (Admin → Workshop) — first load of the vehicle register and staff, Dec 2026.
 *
 *   node server/scripts/workshop-import-fleet.js                         dry run: show what would be added
 *   node server/scripts/workshop-import-fleet.js --apply --backup=FILE   write (old Vehicle Management data saved to FILE first)
 *
 * 1. Fleet from server/scripts/data/workshop-initial-fleet.json (the 4 Excel sheets in Workshop.html):
 *    lite vehicles, motorbikes / loaders, heavy machinery, Personal Squad. Readings are left at 0 except the
 *    squad sheet's "running" KM (the demo's other readings, costs, drivers and generators were made-up samples).
 *    Service plans and document slots are created from the standard templates with no last-done date.
 * 2. Transport staff (7, from the same file).
 * 3. Old Admin → Vehicle Management vehicles (collection `vehicles`) not already in the sheets, as lite vehicles,
 *    with their maintenance records as repair history and log-book end mileage as readings.
 * 4. Roles that had admin › vehicle_management get admin › workshop with the same actions.
 * Safe to run again: vehicles already in the register (same number, or same old record) are skipped.
 * Uses MONGODB_URI (and MONGODB_DB, default sgc_erp).
 */
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const args = process.argv.slice(2);
const flag = (n) => args.find((a) => a === `--${n}` || a.startsWith(`--${n}=`));
const value = (n) => (flag(n) || '').split('=').slice(1).join('=');
const APPLY = Boolean(flag('apply'));

require('../models/User');
const Role = require('../models/Role');
const WorkshopVehicle = require('../models/workshop/WorkshopVehicle');
const WorkshopReading = require('../models/workshop/WorkshopReading');
const WorkshopStaff = require('../models/workshop/WorkshopStaff');
const { serviceTemplate, documentTemplate } = require('../utils/workshopStatus');

const DATA = JSON.parse(fs.readFileSync(path.join(__dirname, 'data/workshop-initial-fleet.json'), 'utf8'));
const normPlate = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const counters = {};
const nextCode = (prefix, existing) => {
  if (counters[prefix] === undefined) {
    counters[prefix] = existing.filter((c) => new RegExp(`^${prefix}\\d+$`).test(c)).reduce((m, c) => Math.max(m, Number(c.slice(1))), 0);
  }
  counters[prefix] += 1;
  return `${prefix}${String(counters[prefix]).padStart(2, '0')}`;
};

function withTemplates(v) {
  v.serviceItems = serviceTemplate(v).map(([name, basis, interval]) => ({ name, basis, interval }));
  v.documents = documentTemplate(v).map((name) => ({ name }));
  return v;
}

function sheetVehicles() {
  const out = [];
  DATA.lite.forEach((x) => {
    const status = ['Okay', 'W/C'].includes(x.cond) ? 'Working' : x.cond === 'Taj Workshop' ? 'In Workshop' : 'Out of Order';
    const model = x.model === '(model not given)' ? '' : x.model;
    out.push(withTemplates({
      category: 'lite', plate: x.plate, make: x.make, model, name: `${x.make} ${model}`.trim(), year: x.year || null,
      department: x.dept || '', status, fuel: x.fuel || 'Not recorded', unit: 'KM', expectedAverage: x.exp || null,
      remarks: [x.model === '(model not given)' ? 'Model not given in sheet' : '', !x.dept ? 'Location not given in sheet' : '', x.cond && !['Okay', 'Out of order', 'Taj Workshop'].includes(x.cond) ? `Sheet condition: ${x.cond}` : ''].filter(Boolean).join('. ')
    }));
  });
  DATA.bikes.forEach((x) => {
    const isLR = /rickshaw/i.test(x.model);
    out.push(withTemplates({
      category: 'bike', plate: x.plate, model: x.model, name: x.model, year: x.year || null, department: x.dept, group: x.group,
      status: x.status || 'Not recorded', fuel: 'Petrol', unit: 'KM', expectedAverage: isLR ? 25 : /125|150/.test(x.model) ? 38 : 45,
      remarks: [/no plate/i.test(x.plate) ? 'No registration number in sheet' : '', x.plate.startsWith('APF-2022') ? 'Number APF-2022 appears twice in the sheet — please verify' : '', !x.year ? 'Model year not given in sheet' : ''].filter(Boolean).join('. ')
    }));
  });
  DATA.heavy.forEach((x) => {
    const tractor = /^tractor/i.test(x.name);
    out.push(withTemplates({
      category: 'heavy', plate: x.code, model: x.name, name: x.name, year: x.year || null,
      department: tractor ? 'Horticulture / Project Taj' : 'Taj Machinery Workshop', status: 'Not recorded', fuel: 'Diesel', unit: 'HRS',
      expectedAverage: x.exp || null, remarks: 'Status column is blank in the sheet'
    }));
  });
  DATA.squad.forEach((q) => {
    out.push(withTemplates({
      category: 'squad', plate: q.plate, make: q.make || '', model: q.cls || '', name: q.name, year: q.year || null, colour: q.colour || '',
      department: q.group, group: q.group, status: 'Working', fuel: 'Not recorded', unit: 'KM', reading: Number(q.running) || 0, remarks: q.flag || '',
      squad: { sr: q.sr, regCity: q.reg || '', cls: q.cls || '', ownership: q.own || '', condition: q.cond || '', sheetRemarks: q.rem || '' }
    }));
  });
  return out;
}

(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { dbName: process.env.MONGODB_DB || 'sgc_erp', directConnection: true, serverSelectionTimeoutMS: 10000 });
  const db = mongoose.connection.db;
  const existing = await WorkshopVehicle.find({}).select('code plate name category legacyVehicle').lean();
  const codes = existing.map((v) => v.code);
  // A sheet vehicle is "already there" when the same number + name exists in the same category
  // (squad numbers may repeat lite ones; two heavy machines share code 2420)
  const keyOf = (v) => `${v.category}:${normPlate(v.plate)}:${normPlate(v.name)}`;
  const have = new Set(existing.map(keyOf));
  const haveLegacy = new Set(existing.filter((v) => v.legacyVehicle).map((v) => String(v.legacyVehicle)));
  const toAdd = [];

  // 1. Sheets (APF-2022 is in the bikes sheet twice — keep both, second gets "(2nd)")
  for (const v of sheetVehicles()) {
    const key = keyOf(v);
    if (have.has(key)) { console.log(`SKIP  ${v.category.padEnd(5)} ${v.plate} — already in the register`); continue; }
    have.add(key);
    v.code = nextCode({ lite: 'L', bike: 'B', heavy: 'H', squad: 'Q' }[v.category], codes);
    toAdd.push(v);
  }

  // 3. Old Vehicle Management records
  const oldVehicles = await db.collection('vehicles').find({}).toArray();
  const oldMaint = await db.collection('vehiclemaintenances').find({}).toArray();
  const oldLogs = await db.collection('vehiclelogbooks').find({}).toArray();
  const legacyReadings = [];
  for (const o of oldVehicles) {
    if (haveLegacy.has(String(o._id))) continue;
    const plate = String(o.licensePlate || o.vehicleId || '').trim();
    // Same number: prefer a vehicle whose name shares a word with the old record (two Hamm rollers are both "2420"),
    // then one not yet linked to an old record
    const words = `${o.make || ''} ${o.model || ''}`.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3);
    const pick = (list) => {
      const same = list.filter((v) => v.category !== 'squad' && normPlate(v.plate) === normPlate(plate));
      if (same.length < 2) return same[0];
      const score = (v) => words.filter((w) => `${v.name} ${v.make} ${v.model}`.toLowerCase().includes(w)).length;
      return [...same].sort((a, b) => score(b) - score(a) || (a.legacyVehicle ? 1 : 0) - (b.legacyVehicle ? 1 : 0))[0];
    };
    const sameNo = pick(toAdd) || pick(existing);
    const history = oldMaint.filter((m) => String(m.vehicleId) === String(o._id)).map((m) => ({
      date: m.serviceDate || m.createdAt, workOrderNo: m.maintenanceId ? `(old record ${m.maintenanceId})` : '(old record)',
      work: [m.title, m.description, m.partsReplaced ? `Parts: ${Array.isArray(m.partsReplaced) ? m.partsReplaced.map((p) => p.name || p).join(', ') : m.partsReplaced}` : ''].filter(Boolean).join(' — ') || (m.maintenanceType || 'Maintenance'),
      reading: m.mileageAtService ?? null, cost: Number(m.cost) || 0, by: m.serviceProvider || ''
    }));
    const logs = oldLogs.filter((l) => String(l.vehicleId) === String(o._id) && Number(l.endMileage) > 0);
    if (sameNo) {
      // Same number as a sheet vehicle: merge the old record into it
      if (sameNo.legacyVehicle && !sameNo._id) {
        // Old list had this vehicle twice: keep the first link, note the duplicate
        sameNo.remarks = [sameNo.remarks, `Also old Vehicle Management record ${o.vehicleId || plate}`].filter(Boolean).join('. ');
      } else sameNo.legacyVehicle = o._id;
      sameNo.history = [...(sameNo.history || []), ...history];
      sameNo.trakkerPhone = sameNo.trakkerPhone || o.trakkerPhone || '';
      sameNo.trakkerDeviceId = sameNo.trakkerDeviceId || o.trakkerDeviceId || '';
      if (sameNo._id) { console.log(`NOTE  old vehicle ${plate} matches ${sameNo.code} already in the register — not merged (run once only)`); continue; }
      logs.forEach((l) => legacyReadings.push({ target: sameNo, date: l.date, reading: Number(l.endMileage) }));
      console.log(`MERGE old vehicle ${plate} (${o.make} ${o.model}) into ${sameNo.code}: ${history.length} history, ${logs.length} log-book reading(s)`);
      continue;
    }
    const v = withTemplates({
      category: 'lite', plate: plate || `OLD-${o.vehicleId}`, make: o.make || '', model: o.model || '', name: `${o.make || ''} ${o.model || ''}`.trim() || plate,
      year: o.year || null, colour: o.color || '', status: { Available: 'Working', 'In Use': 'Working', Maintenance: 'In Workshop', Retired: 'Condemned' }[o.status] || 'Not recorded',
      fuel: o.fuelType || 'Not recorded', unit: 'KM', reading: Number(o.currentMileage) || 0, capacity: o.capacity || null,
      purchaseDate: o.purchaseDate || null, purchasePrice: o.purchasePrice ?? null, remarks: [`From old Vehicle Management (${o.vehicleId})`, o.notes || ''].filter(Boolean).join('. '),
      trakkerPhone: o.trakkerPhone || '', trakkerDeviceId: o.trakkerDeviceId || '', legacyVehicle: o._id, history
    });
    v.code = nextCode('L', codes);
    toAdd.push(v);
    logs.forEach((l) => legacyReadings.push({ target: v, date: l.date, reading: Number(l.endMileage) }));
    console.log(`OLD   ${plate} (${o.make} ${o.model}) → ${v.code}: ${history.length} history, ${logs.length} log-book reading(s)`);
  }

  const by = (c) => toAdd.filter((v) => v.category === c).length;
  console.log(`\nVehicles to add: ${toAdd.length} (lite ${by('lite')}, bikes ${by('bike')}, heavy ${by('heavy')}, squad ${by('squad')})`);

  // 2. Staff
  const staffHave = new Set((await WorkshopStaff.find({}).select('name').lean()).map((s) => s.name.toLowerCase()));
  const staffAdd = DATA.staff.filter((s) => !staffHave.has(s.name.toLowerCase()));
  const MECH = { 'STF-03': ['heavy'], 'STF-05': ['lite', 'squad'], 'STF-06': ['bike'] };
  console.log(`Staff to add: ${staffAdd.length} (${staffAdd.map((s) => s.name).join(', ') || '—'})`);

  // 4. Roles
  const roles = await Role.find({ 'permissions.module': 'admin' });
  const roleChanges = [];
  roles.forEach((r) => {
    const perm = r.permissions.find((p) => p.module === 'admin');
    const subs = perm.submodules || [];
    const name = (sm) => (typeof sm === 'string' ? sm : sm?.submodule);
    const old = subs.find((sm) => name(sm) === 'vehicle_management');
    if (old && !subs.some((sm) => name(sm) === 'workshop')) roleChanges.push({ role: r, add: typeof old === 'string' ? 'workshop' : { submodule: 'workshop', actions: old.actions || ['read'] } });
  });
  console.log(`Roles to get Workshop (had Vehicle Management): ${roleChanges.map((x) => x.role.name).join(', ') || '—'}`);

  if (!APPLY) { console.log('\nDry run — nothing written. Run with --apply --backup=FILE to write.'); return mongoose.disconnect(); }

  const file = value('backup') || `backups/workshop-import-${Date.now()}.json`;
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ takenAt: new Date(), vehicles: oldVehicles, vehicleMaintenances: oldMaint, vehicleLogBooks: oldLogs, roles: roleChanges.map((x) => x.role.toObject()) }, null, 1));
  console.log(`Backup of old Vehicle Management data and roles: ${file}`);

  for (const v of toAdd) {
    const doc = await WorkshopVehicle.create({ ...v, readingDate: v.reading ? new Date() : null });
    v._id = doc._id;
    if (v.reading && v.category === 'squad') await WorkshopReading.create({ vehicle: doc._id, date: new Date(), reading: v.reading, source: 'Manual', notes: 'Running KM from the Personal Squad sheet' });
  }
  for (const r of legacyReadings) if (r.target._id && r.date) await WorkshopReading.create({ vehicle: r.target._id, date: r.date, reading: r.reading, source: 'Manual', notes: 'From old vehicle log book' });
  for (const v of toAdd.filter((x) => x.legacyVehicle)) {
    const last = await WorkshopReading.findOne({ vehicle: v._id }).sort({ date: -1 }).lean();
    if (last && last.reading > (v.reading || 0)) await WorkshopVehicle.updateOne({ _id: v._id }, { $set: { reading: last.reading, readingDate: last.date } });
  }
  let n = (await WorkshopStaff.find({}).select('code').lean()).reduce((m, s) => Math.max(m, Number(String(s.code).split('-')[1]) || 0), 0);
  for (const s of staffAdd) {
    n += 1;
    await WorkshopStaff.create({ code: `STF-${String(n).padStart(2, '0')}`, name: s.name, role: s.role, section: s.section, duties: s.duties, isMechanic: Boolean(MECH[s.id]), mechanicFor: MECH[s.id] || [] });
  }
  for (const { role, add } of roleChanges) {
    role.permissions.find((p) => p.module === 'admin').submodules.push(add);
    role.markModified('permissions');
    await role.save();
  }
  console.log(`\nDone: ${toAdd.length} vehicle(s), ${staffAdd.length} staff, ${roleChanges.length} role(s) updated.`);
  await mongoose.disconnect();
})().catch((err) => { console.error(err); process.exit(1); });

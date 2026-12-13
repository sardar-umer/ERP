/**
 * Admin → Workshop → Reports. Every report returns { title, sub, columns, rows, totals } so the page can
 * show it, export it to Excel and print it the same way. Dated reports take ?from=YYYY-MM-DD&to=YYYY-MM-DD.
 * Personal Squad vehicles appear only for users who may see them.
 */
const WorkshopVehicle = require('../models/workshop/WorkshopVehicle');
const WorkshopDriver = require('../models/workshop/WorkshopDriver');
const WorkshopStaff = require('../models/workshop/WorkshopStaff');
const WorkshopWorkOrder = require('../models/workshop/WorkshopWorkOrder');
const WorkshopStoreItem = require('../models/workshop/WorkshopStoreItem');
const WorkshopStockTxn = require('../models/workshop/WorkshopStockTxn');
const WorkshopFuelIssue = require('../models/workshop/WorkshopFuelIssue');
const WorkshopFuelReceipt = require('../models/workshop/WorkshopFuelReceipt');
const WorkshopGenerator = require('../models/workshop/WorkshopGenerator');
const WorkshopGenLog = require('../models/workshop/WorkshopGenLog');
const WorkshopScrap = require('../models/workshop/WorkshopScrap');
const WorkshopTrackerEvent = require('../models/workshop/WorkshopTrackerEvent');
const { dayKey, todayKey, daysBetween, serviceStatus, expiryRecords } = require('../utils/workshopStatus');
const { fuelAverage } = require('./workshopFuel');
const { decorateEvents, getSettings } = require('./workshopTracking');

const CAT = { lite: 'Lite vehicle', bike: 'Motorbike', heavy: 'Heavy machinery', squad: 'Personal Squad' };
const STAGE = { requested: 'Request received', inspection: 'Fault finding', approval: 'Cash approval', approved: 'Approved', repair: 'Repair in progress', completed: 'Completed', rejected: 'Rejected' };
const r1 = (n) => Math.round((Number(n) || 0) * 10) / 10;
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const sum = (rows, k) => r2(rows.reduce((t, r) => t + (Number(r[k]) || 0), 0));
const vName = (v) => (v ? `${v.plate} — ${v.name}` : '');
const col = (k, l, t = 'text') => ({ k, l, t });

/** Reports offered on the page (dated = uses the from / to range). */
const REPORTS = [
  { key: 'fleet', group: 'Fleet', title: 'Fleet register', dated: false, sub: 'Every vehicle and machine with its status, reading, driver and tracker' },
  { key: 'service', group: 'Fleet', title: 'Service due', dated: false, sub: 'Oil, filters, tyres, battery and other service items that are overdue or due soon' },
  { key: 'expiries', group: 'Fleet', title: 'Documents & licences expiry', dated: false, sub: 'Token tax, insurance, fitness, driving licences and CNICs, soonest first' },
  { key: 'drivers', group: 'Fleet', title: 'Drivers', dated: false, sub: 'Drivers with licence, expiry and assigned vehicle' },
  { key: 'workorders', group: 'Workshop', title: 'Work orders', dated: true, sub: 'Every job requested in the period with its stage, estimate and actual cost' },
  { key: 'repaircost', group: 'Workshop', title: 'Repair cost by vehicle', dated: true, sub: 'Parts and labour spent on each vehicle (completed jobs and paper records)' },
  { key: 'departments', group: 'Workshop', title: 'Cost by department', dated: true, sub: 'Repair and fuel cost charged to each department' },
  { key: 'stock', group: 'Store', title: 'Workshop Store stock', dated: false, sub: 'Items in stock with value and reorder status' },
  { key: 'storemoves', group: 'Store', title: 'Store in / out', dated: true, sub: 'Stock received and issued in the period' },
  { key: 'fuel', group: 'Fuel', title: 'Fuel by vehicle', dated: true, sub: 'Litres, cost and fuel average for each vehicle, flagged when worse than expected' },
  { key: 'fuelslips', group: 'Fuel', title: 'Fuel slips', dated: true, sub: 'Every fuel slip in the period' },
  { key: 'fueltanks', group: 'Fuel', title: 'Tanker receipts', dated: true, sub: 'Fuel received into the workshop tanks' },
  { key: 'generators', group: 'Generators', title: 'Generators', dated: true, sub: 'Hours run, diesel used and service cost per generator' },
  { key: 'scrap', group: 'Scrap', title: 'Scrap dump', dated: true, sub: 'Scrap lots added in the period, with sale / disposal' },
  { key: 'tracking', group: 'Tracking', title: 'Tracker summary', dated: true, sub: 'Trips, distance, idle time and driving warnings per vehicle' }
];

module.exports = function registerReportRoutes(router, h) {
  const { access, ah, bad, toDate, stockMap, woTotals, squadFilter, driverScope, isUnlocked, LockedError } = h;

  const range = (req) => {
    const T = todayKey();
    const from = dayKey(toDate(req.query.from)) || `${T.slice(0, 7)}-01`;
    const to = dayKey(toDate(req.query.to)) || T;
    return { from, to, gte: new Date(`${from}T00:00:00+05:00`), lt: new Date(new Date(`${to}T00:00:00+05:00`).getTime() + 86400000) };
  };

  const BUILD = {
    async fleet({ vf }) {
      const vs = await WorkshopVehicle.find({ isActive: true, ...vf }).populate('driver', 'name').sort({ category: 1, code: 1 }).lean();
      return {
        columns: [col('code', 'Code'), col('plate', 'Number'), col('name', 'Vehicle'), col('cat', 'Category'), col('year', 'Year'), col('department', 'Department'), col('status', 'Status'), col('fuel', 'Fuel'), col('reading', 'Reading', 'num'), col('unit', 'Unit'), col('readingDate', 'Reading date', 'date'), col('driver', 'Driver'), col('tracker', 'Tracker')],
        rows: vs.map((v) => ({ _link: `/admin/workshop/vehicles/${v._id}`, code: v.code, plate: v.plate, name: v.name, cat: CAT[v.category], year: v.year || '', department: v.department, status: v.status, fuel: v.fuel, reading: v.reading ?? '', unit: v.unit, readingDate: v.readingDate, driver: v.driver?.name || '', tracker: v.trakkerDeviceId || v.tracker?.alias ? 'Linked' : '—' })),
        totals: { name: `${vs.length} vehicles` }
      };
    },
    async service({ vf, req }) {
      const all = req.query.all === '1';
      const vs = await WorkshopVehicle.find({ isActive: true, status: { $ne: 'Condemned' }, ...vf }).select('code plate name category department reading unit serviceItems').lean();
      const rows = [];
      vs.forEach((v) => (v.serviceItems || []).forEach((s) => {
        const st = serviceStatus(v.reading, s);
        if (!all && !['over', 'due'].includes(st.state)) return;
        rows.push({ _link: `/admin/workshop/vehicles/${v._id}?tab=service`, _state: st.state, plate: v.plate, name: v.name, cat: CAT[v.category], department: v.department, item: s.name, every: `${Number(s.interval).toLocaleString('en-PK')} ${s.basis}`, last: s.basis === 'days' ? (s.lastDate ? dayKey(s.lastDate) : '—') : (s.lastReading ?? '—'), reading: v.reading ?? '', due: st.dueText, status: st.text });
      }));
      const ord = { over: 0, due: 1, ok: 2, none: 3 };
      rows.sort((a, b) => ord[a._state] - ord[b._state] || a.plate.localeCompare(b.plate));
      return {
        columns: [col('plate', 'Number'), col('name', 'Vehicle'), col('cat', 'Category'), col('department', 'Department'), col('item', 'Service item'), col('every', 'Every'), col('last', 'Last done'), col('reading', 'Reading now', 'num'), col('due', 'Due'), col('status', 'Status', 'state')],
        rows, totals: { plate: `${rows.filter((r) => r._state === 'over').length} overdue · ${rows.filter((r) => r._state === 'due').length} due soon` }
      };
    },
    async expiries({ vf }) {
      const [vehicles, drivers, staff] = await Promise.all([
        WorkshopVehicle.find({ isActive: true, status: { $ne: 'Condemned' }, ...vf }).lean(),
        WorkshopDriver.find({ isActive: true, status: { $ne: 'Left' } }).lean(), WorkshopStaff.find({ isActive: true }).lean()
      ]);
      const rows = expiryRecords({ vehicles, drivers, staff }).map((x) => ({ _link: x.link, _state: x.left < 0 ? 'over' : x.left <= 30 ? 'due' : 'ok', kind: x.kind, what: x.what, who: x.who, date: x.date, left: x.left < 0 ? `Expired ${-x.left} days ago` : `${x.left} days left` }));
      return { columns: [col('kind', 'Type'), col('what', 'Document'), col('who', 'Vehicle / person'), col('date', 'Expiry', 'date'), col('left', 'Status', 'state')], rows, totals: { kind: `${rows.filter((r) => r._state === 'over').length} expired · ${rows.filter((r) => r._state === 'due').length} within 30 days` } };
    },
    async drivers({ req }) {
      const ds = await WorkshopDriver.find({ isActive: true, ...(await driverScope(req)) }).populate('vehicle', 'plate name').sort({ code: 1 }).lean();
      const T = todayKey();
      return {
        columns: [col('code', 'Code'), col('name', 'Driver'), col('category', 'Category'), col('phone', 'Phone'), col('licenseNo', 'Licence no.'), col('licenseType', 'Type'), col('licenseExpiry', 'Licence expiry', 'date'), col('vehicle', 'Vehicle'), col('status', 'Status')],
        rows: ds.map((d) => ({ _link: `/admin/workshop/drivers?open=${d._id}`, _state: d.licenseExpiry ? (daysBetween(T, dayKey(d.licenseExpiry)) < 0 ? 'over' : daysBetween(T, dayKey(d.licenseExpiry)) <= 30 ? 'due' : 'ok') : 'none', code: d.code, name: d.name, category: d.category, phone: d.phone, licenseNo: d.licenseNo, licenseType: d.licenseType, licenseExpiry: d.licenseExpiry, vehicle: vName(d.vehicle), status: d.status })),
        totals: { name: `${ds.length} drivers` }
      };
    },
    async workorders({ vids, rg }) {
      const ws = await WorkshopWorkOrder.find({ isActive: true, vehicle: { $in: vids }, date: { $gte: rg.gte, $lt: rg.lt } }).populate('vehicle', 'plate name').populate('mechanic', 'name').populate('cashApproval', 'caNumber').sort({ date: 1 }).lean();
      const rows = ws.map((w) => {
        const t = woTotals(w);
        return { _link: `/admin/workshop/work-orders/${w._id}`, woNumber: w.woNumber, date: w.date, vehicle: vName(w.vehicle), department: w.department, complaint: w.complaint, mechanic: w.mechanic?.name || '', stage: STAGE[w.stage] || w.stage, ca: w.cashApproval?.caNumber || '', estimate: t.estimate, actual: t.actual, days: w.completion?.date ? daysBetween(dayKey(w.date), dayKey(w.completion.date)) : '' };
      });
      return {
        columns: [col('woNumber', 'WO no.'), col('date', 'Date', 'date'), col('vehicle', 'Vehicle'), col('department', 'Department'), col('complaint', 'Complaint'), col('mechanic', 'Mechanic'), col('stage', 'Stage'), col('ca', 'Cash approval'), col('estimate', 'Estimate', 'money'), col('actual', 'Actual', 'money'), col('days', 'Days to complete', 'num')],
        rows, totals: { woNumber: `${rows.length} jobs`, estimate: sum(rows, 'estimate'), actual: sum(rows, 'actual') }
      };
    },
    async repaircost({ vids, rg }) {
      const [ws, vs] = await Promise.all([
        WorkshopWorkOrder.find({ isActive: true, stage: 'completed', vehicle: { $in: vids }, 'completion.date': { $gte: rg.gte, $lt: rg.lt } }).lean(),
        WorkshopVehicle.find({ _id: { $in: vids } }).select('plate name category department history').lean()
      ]);
      const per = {};
      const row = (v) => (per[v._id] = per[v._id] || { _link: `/admin/workshop/vehicles/${v._id}?tab=history`, plate: v.plate, name: v.name, cat: CAT[v.category], department: v.department, jobs: 0, store: 0, market: 0, labour: 0, paper: 0, total: 0 });
      const vById = Object.fromEntries(vs.map((v) => [String(v._id), v]));
      ws.forEach((w) => {
        const v = vById[String(w.vehicle)]; if (!v) return;
        const r = row(v); r.jobs++;
        (w.repair?.parts || []).forEach((p) => { r[p.source === 'Store' ? 'store' : 'market'] += Number(p.cost) || 0; });
        r.labour += Number(w.repair?.labour) || 0;
      });
      vs.forEach((v) => (v.history || []).forEach((hh) => {
        if (hh.workOrder || !hh.cost) return;
        const d = new Date(hh.date);
        if (d >= rg.gte && d < rg.lt) row(v).paper += Number(hh.cost) || 0;
      }));
      const rows = Object.values(per).map((r) => ({ ...r, total: r2(r.store + r.market + r.labour + r.paper) })).sort((a, b) => b.total - a.total);
      return {
        columns: [col('plate', 'Number'), col('name', 'Vehicle'), col('cat', 'Category'), col('department', 'Department'), col('jobs', 'Jobs', 'num'), col('store', 'Store parts', 'money'), col('market', 'Market parts', 'money'), col('labour', 'Labour', 'money'), col('paper', 'Other / paper records', 'money'), col('total', 'Total', 'money')],
        rows, totals: { plate: `${rows.length} vehicles`, jobs: sum(rows, 'jobs'), store: sum(rows, 'store'), market: sum(rows, 'market'), labour: sum(rows, 'labour'), paper: sum(rows, 'paper'), total: sum(rows, 'total') }
      };
    },
    async departments({ vids, rg }) {
      const [ws, slips, vs] = await Promise.all([
        WorkshopWorkOrder.find({ isActive: true, stage: 'completed', vehicle: { $in: vids }, 'completion.date': { $gte: rg.gte, $lt: rg.lt } }).select('department repair vehicle').lean(),
        WorkshopFuelIssue.find({ vehicle: { $in: vids }, date: { $gte: rg.gte, $lt: rg.lt } }).select('vehicle litres amount').lean(),
        WorkshopVehicle.find({ _id: { $in: vids }, isActive: true }).select('department').lean()
      ]);
      const dept = Object.fromEntries(vs.map((v) => [String(v._id), v.department || 'Not set']));
      const per = {};
      const row = (d) => (per[d] = per[d] || { department: d, vehicles: 0, jobs: 0, repair: 0, litres: 0, fuel: 0, total: 0 });
      vs.forEach((v) => { row(v.department || 'Not set').vehicles++; });
      ws.forEach((w) => { const r = row(w.department || dept[String(w.vehicle)] || 'Not set'); r.jobs++; r.repair += (w.repair?.parts || []).reduce((t, p) => t + (Number(p.cost) || 0), 0) + (Number(w.repair?.labour) || 0); });
      slips.forEach((s) => { const r = row(dept[String(s.vehicle)] || 'Not set'); r.litres += s.litres; r.fuel += s.amount || 0; });
      const rows = Object.values(per).map((r) => ({ ...r, repair: r2(r.repair), litres: r1(r.litres), fuel: r2(r.fuel), total: r2(r.repair + r.fuel) })).sort((a, b) => b.total - a.total);
      return {
        columns: [col('department', 'Department'), col('vehicles', 'Vehicles', 'num'), col('jobs', 'Jobs completed', 'num'), col('repair', 'Repair cost', 'money'), col('litres', 'Fuel (L)', 'num'), col('fuel', 'Fuel cost', 'money'), col('total', 'Total', 'money')],
        rows, totals: { department: `${rows.length} departments`, vehicles: sum(rows, 'vehicles'), jobs: sum(rows, 'jobs'), repair: sum(rows, 'repair'), litres: sum(rows, 'litres'), fuel: sum(rows, 'fuel'), total: sum(rows, 'total') }
      };
    },
    async stock() {
      const items = await WorkshopStoreItem.find({ isActive: true }).sort({ sku: 1 }).lean();
      const stk = await stockMap(items.map((i) => i._id));
      const rows = items.map((i) => {
        const q = stk[String(i._id)] ?? i.opening ?? 0;
        return { _state: q <= 0 ? 'over' : q <= (i.min || 0) ? 'due' : 'ok', sku: i.sku, name: i.name, category: i.category, location: i.location, unit: i.unit, stock: q, min: i.min, unitCost: i.unitCost, value: r2(q * (i.unitCost || 0)), status: q <= 0 ? 'Out of stock' : q <= (i.min || 0) ? 'Reorder' : 'OK' };
      });
      return { columns: [col('sku', 'Code'), col('name', 'Item'), col('category', 'Category'), col('location', 'Rack / bin'), col('unit', 'Unit'), col('stock', 'In stock', 'num'), col('min', 'Minimum', 'num'), col('unitCost', 'Unit cost', 'money'), col('value', 'Value', 'money'), col('status', 'Status', 'state')], rows, totals: { sku: `${rows.length} items`, value: sum(rows, 'value') } };
    },
    async storemoves({ rg, vf }) {
      const tx = await WorkshopStockTxn.find({ date: { $gte: rg.gte, $lt: rg.lt } }).populate('item', 'sku name unit').populate('vehicle', 'plate name category').populate('workOrder', 'woNumber').sort({ date: 1 }).lean();
      // The store is shared: a part issued to a squad vehicle stays in the ledger, shown only as "Personal Squad"
      const to = (x) => (x.vehicle ? (x.vehicle.category === 'squad' && vf.category !== 'squad' ? 'Personal Squad' : vName(x.vehicle)) : x.supplier || '');
      const rows = tx.map((x) => ({ date: x.date, type: x.type, sku: x.item?.sku, item: x.item?.name, qty: x.qty, unit: x.item?.unit, unitCost: x.unitCost, value: r2(x.qty * (x.unitCost || 0)), to: to(x), ref: x.workOrder?.woNumber || x.ref || '' }));
      return {
        columns: [col('date', 'Date', 'date'), col('type', 'In / out'), col('sku', 'Code'), col('item', 'Item'), col('qty', 'Qty', 'num'), col('unit', 'Unit'), col('unitCost', 'Rate', 'money'), col('value', 'Value', 'money'), col('to', 'Vehicle / supplier'), col('ref', 'Reference')],
        rows, totals: { date: `${rows.filter((r) => r.type === 'IN').length} in · ${rows.filter((r) => r.type === 'OUT').length} out`, value: sum(rows, 'value') }
      };
    },
    async fuel({ vids, rg }) {
      const slips = await WorkshopFuelIssue.find({ vehicle: { $in: vids }, date: { $gte: rg.gte, $lt: rg.lt } }).lean();
      const by = {};
      slips.forEach((s) => { (by[s.vehicle] = by[s.vehicle] || []).push(s); });
      const vs = await WorkshopVehicle.find({ _id: { $in: Object.keys(by) } }).select('plate name category department unit expectedAverage fuel').lean();
      const rows = vs.map((v) => {
        const list = by[v._id]; const a = fuelAverage(v, list);
        return { _link: `/admin/workshop/vehicles/${v._id}?tab=fuel`, _state: a?.flag ? 'over' : a ? 'ok' : 'none', plate: v.plate, name: v.name, department: v.department, fuel: v.fuel, slips: list.length, litres: r1(list.reduce((t, s) => t + s.litres, 0)), amount: r2(list.reduce((t, s) => t + (s.amount || 0), 0)), dist: a ? `${a.dist.toLocaleString('en-PK')} ${v.unit === 'HRS' ? 'hrs' : 'km'}` : '', avg: a ? `${a.avg} ${a.unitLbl}` : '', expected: v.expectedAverage || '', check: !a ? 'Needs 2 readings' : a.flag ? 'High fuel use' : a.expected ? 'OK' : 'No expected average' };
      }).sort((a, b) => b.litres - a.litres);
      return {
        columns: [col('plate', 'Number'), col('name', 'Vehicle'), col('department', 'Department'), col('fuel', 'Fuel'), col('slips', 'Slips', 'num'), col('litres', 'Litres', 'num'), col('amount', 'Amount', 'money'), col('dist', 'Distance'), col('avg', 'Average'), col('expected', 'Expected', 'num'), col('check', 'Check', 'state')],
        rows, totals: { plate: `${rows.length} vehicles`, slips: sum(rows, 'slips'), litres: sum(rows, 'litres'), amount: sum(rows, 'amount') }
      };
    },
    async fuelslips({ vids, rg, vf }) {
      const q = { date: { $gte: rg.gte, $lt: rg.lt } };
      if (vf.category === 'squad') q.vehicle = { $in: vids }; else q.$or = [{ vehicle: { $in: vids } }, { vehicle: null }];
      const slips = await WorkshopFuelIssue.find(q).populate('tank', 'name fuel').populate('vehicle', 'plate name unit').populate('generator', 'code name').populate('driver', 'name').sort({ date: 1, slipNo: 1 }).lean();
      const rows = slips.map((s) => ({ slipNo: s.slipNo, date: s.date, tank: s.tank?.name, fuel: s.tank?.fuel, to: s.vehicle ? vName(s.vehicle) : s.generator ? `${s.generator.code} — ${s.generator.name}` : '', driver: s.driver?.name || s.driverName, reading: s.reading ?? '', litres: s.litres, rate: s.rate, amount: s.amount, issuedBy: s.issuedBy }));
      return {
        columns: [col('slipNo', 'Slip #'), col('date', 'Date', 'date'), col('tank', 'Tank'), col('fuel', 'Fuel'), col('to', 'Vehicle / generator'), col('driver', 'Driver'), col('reading', 'Reading', 'num'), col('litres', 'Litres', 'num'), col('rate', 'Rate', 'money'), col('amount', 'Amount', 'money'), col('issuedBy', 'Issued by')],
        rows, totals: { slipNo: `${rows.length} slips`, litres: sum(rows, 'litres'), amount: sum(rows, 'amount') }
      };
    },
    async fueltanks({ rg }) {
      const rec = await WorkshopFuelReceipt.find({ date: { $gte: rg.gte, $lt: rg.lt } }).populate('tank', 'name fuel').sort({ date: 1 }).lean();
      const rows = rec.map((r) => ({ date: r.date, tank: r.tank?.name, fuel: r.tank?.fuel, litres: r.litres, rate: r.rate, amount: r2(r.litres * r.rate), supplier: r.supplier, ref: r.ref }));
      return { columns: [col('date', 'Date', 'date'), col('tank', 'Tank'), col('fuel', 'Fuel'), col('litres', 'Litres', 'num'), col('rate', 'Rate', 'money'), col('amount', 'Amount', 'money'), col('supplier', 'Supplier'), col('ref', 'Bill / DC no.')], rows, totals: { date: `${rows.length} receipts`, litres: sum(rows, 'litres'), amount: sum(rows, 'amount') } };
    },
    async generators({ rg }) {
      const [gens, logs, all] = await Promise.all([
        WorkshopGenerator.find({ isActive: true }).sort({ code: 1 }).lean(),
        WorkshopGenLog.find({ date: { $gte: rg.gte, $lt: rg.lt } }).lean(),
        WorkshopGenLog.aggregate([{ $group: { _id: '$generator', h: { $sum: '$hours' } } }])
      ]);
      const tot = Object.fromEntries(all.map((a) => [String(a._id), a.h]));
      const rows = gens.map((g) => {
        const l = logs.filter((x) => String(x.generator) === String(g._id));
        const hours = r1(l.reduce((t, x) => t + x.hours, 0)); const diesel = r1(l.reduce((t, x) => t + (x.diesel || 0), 0));
        const svc = (g.history || []).filter((hh) => new Date(hh.date) >= rg.gte && new Date(hh.date) < rg.lt);
        const meter = r1((g.openingHours || 0) + (tot[String(g._id)] || 0));
        const due = (g.serviceItems || []).map((s) => ({ s, st: serviceStatus(meter, s) })).filter((x) => ['over', 'due'].includes(x.st.state));
        return { _link: `/admin/workshop/generators?open=${g._id}`, _state: due.some((x) => x.st.state === 'over') ? 'over' : due.length ? 'due' : 'ok', code: g.code, name: g.name, kva: g.kva || '', location: g.location, status: g.status, runs: l.length, hours, diesel, lph: hours > 0 && diesel > 0 ? r2(diesel / hours) : '', meter, services: svc.length, serviceCost: r2(svc.reduce((t, x) => t + (x.cost || 0), 0)), due: due.map((x) => `${x.s.name}: ${x.st.text}`).join('; ') || 'Up to date' };
      });
      return {
        columns: [col('code', 'Code'), col('name', 'Generator'), col('kva', 'kVA', 'num'), col('location', 'Location'), col('status', 'Status'), col('runs', 'Runs', 'num'), col('hours', 'Hours', 'num'), col('diesel', 'Diesel (L)', 'num'), col('lph', 'L / hr', 'num'), col('meter', 'Hour meter', 'num'), col('services', 'Services', 'num'), col('serviceCost', 'Service cost', 'money'), col('due', 'Service status', 'state')],
        rows, totals: { code: `${rows.length} generators`, runs: sum(rows, 'runs'), hours: sum(rows, 'hours'), diesel: sum(rows, 'diesel'), serviceCost: sum(rows, 'serviceCost') }
      };
    },
    async scrap({ vids, rg, vf }) {
      const q = { date: { $gte: rg.gte, $lt: rg.lt } };
      if (vf.category === 'squad') q.vehicle = { $in: vids }; else q.$or = [{ vehicle: { $in: vids } }, { vehicle: null }];
      const lots = await WorkshopScrap.find(q).populate('vehicle', 'plate name').sort({ date: 1 }).lean();
      const rows = lots.map((l) => ({ _state: l.status === 'In yard' ? 'due' : 'ok', lotNo: l.lotNo, date: l.date, description: l.description, category: l.category, from: l.vehicle ? vName(l.vehicle) : l.source, woNumber: l.woNumber, qty: `${l.qty} ${l.unit}`, weight: l.weight, estValue: l.estValue, status: l.status, buyer: l.buyer, soldAmount: l.soldAmount, soldDate: l.soldDate }));
      return {
        columns: [col('lotNo', 'Lot'), col('date', 'Date', 'date'), col('description', 'Part / lot'), col('category', 'Category'), col('from', 'Removed from'), col('woNumber', 'WO no.'), col('qty', 'Qty'), col('weight', 'Weight (kg)', 'num'), col('estValue', 'Est. value', 'money'), col('status', 'Status', 'state'), col('buyer', 'Buyer'), col('soldAmount', 'Sold for', 'money'), col('soldDate', 'Sold on', 'date')],
        rows, totals: { lotNo: `${rows.length} lots`, weight: sum(rows, 'weight'), estValue: sum(rows, 'estValue'), soldAmount: sum(rows, 'soldAmount') }
      };
    },
    async tracking({ vids, rg }) {
      const s = await getSettings();
      let ev = await WorkshopTrackerEvent.find({ vehicle: { $in: vids }, date: { $gte: rg.gte, $lt: rg.lt } }).populate('vehicle', 'plate name category department').lean();
      ev = decorateEvents(ev, s.limits);
      const per = {};
      ev.forEach((e) => {
        const v = e.vehicle; if (!v) return;
        const r = (per[v._id] = per[v._id] || { _link: `/admin/workshop/tracking?tab=events&vehicle=${v._id}`, plate: v.plate, name: v.name, department: v.department, trips: 0, km: 0, idle: 0, overspeed: 0, harsh: 0, afterhours: 0, outside: 0, tamper: 0, fuel: 0 });
        if (e.type === 'trip') { r.trips++; r.km += Number(e.km) || 0; }
        if (e.type === 'idle') r.idle += Number(e.minutes) || 0;
        if (e.type === 'harsh') r.harsh++;
        if (e.type === 'tamper') r.tamper++;
        e.flags.forEach((f) => { if (f.k === 'speed') r.overspeed++; if (f.k === 'afterhours') r.afterhours++; if (f.k === 'outside') r.outside++; if (f.k === 'fuel') r.fuel++; });
      });
      const rows = Object.values(per).map((r) => ({ ...r, km: r1(r.km), _state: r.tamper || r.fuel ? 'over' : r.overspeed || r.afterhours || r.outside || r.harsh ? 'due' : 'ok' })).sort((a, b) => b.km - a.km);
      return {
        columns: [col('plate', 'Number'), col('name', 'Vehicle'), col('department', 'Department'), col('trips', 'Trips', 'num'), col('km', 'Trip KM', 'num'), col('idle', 'Idle (min)', 'num'), col('overspeed', 'Overspeed', 'num'), col('harsh', 'Harsh driving', 'num'), col('afterhours', 'After hours', 'num'), col('outside', 'Outside area', 'num'), col('tamper', 'Tamper', 'num'), col('fuel', 'Fuel drops', 'num')],
        rows, totals: { plate: `${rows.length} vehicles`, trips: sum(rows, 'trips'), km: sum(rows, 'km'), idle: sum(rows, 'idle'), overspeed: sum(rows, 'overspeed'), harsh: sum(rows, 'harsh'), afterhours: sum(rows, 'afterhours'), outside: sum(rows, 'outside'), tamper: sum(rows, 'tamper'), fuel: sum(rows, 'fuel') }
      };
    }
  };

  router.get('/reports', access('read'), ah(async (req, res) => res.json({ success: true, data: REPORTS })));
  router.get('/reports/:key', access('read'), ah(async (req, res) => {
    const def = REPORTS.find((r) => r.key === req.params.key);
    if (!def) return bad(res, 'Unknown report', 404);
    if (def.key === 'tracking' && !(await isUnlocked(req, 'tracking'))) throw new LockedError('tracking');
    const vf = await squadFilter(req);
    const vids = await WorkshopVehicle.find(vf).distinct('_id');
    const rg = range(req);
    if (rg.from > rg.to) return bad(res, 'The from date is after the to date');
    const out = await BUILD[def.key]({ req, vf, vids, rg });
    res.json({ success: true, data: { ...def, from: def.dated ? rg.from : null, to: def.dated ? rg.to : null, generatedAt: new Date(), ...out } });
  }));
};

module.exports.REPORTS = REPORTS;

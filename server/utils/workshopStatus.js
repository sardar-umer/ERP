/**
 * Workshop due / expiry rules (same as the Transport Department design):
 *  - Service by KM / HRS: due at lastReading + interval; "due soon" within 10% of the interval
 *    (at least 300 KM / 25 HRS); overdue once passed.
 *  - Service by days: due at lastDate + interval days; "due soon" within 10% (at least 15 days).
 *  - Documents, licences, CNIC: "due soon" within 30 days of expiry; expired once passed.
 * Dates are compared as Pakistan calendar days.
 */

const PKT_OFFSET_MS = 5 * 60 * 60 * 1000;
const dayKey = (d) => (d ? new Date(new Date(d).getTime() + PKT_OFFSET_MS).toISOString().slice(0, 10) : '');
const todayKey = () => dayKey(new Date());
const dayNum = (key) => { const [y, m, d] = key.split('-').map(Number); return Date.UTC(y, m - 1, d) / 86400000; };
const daysBetween = (fromKey, toKey) => dayNum(toKey) - dayNum(fromKey);
const addDaysKey = (key, n) => new Date((dayNum(key) + Number(n)) * 86400000).toISOString().slice(0, 10);
const nf = (n) => Math.round(Number(n) || 0).toLocaleString('en-PK');

function serviceStatus(reading, item) {
  const T = todayKey();
  if (item.basis === 'days') {
    if (!item.lastDate) return { state: 'none', text: 'Not recorded', due: null, dueText: '—', left: null };
    const dueKey = addDaysKey(dayKey(item.lastDate), item.interval);
    const left = daysBetween(T, dueKey);
    const warnAt = Math.max(15, Math.round(item.interval * 0.1));
    return {
      state: left < 0 ? 'over' : left <= warnAt ? 'due' : 'ok',
      text: left < 0 ? `Overdue ${-left} days` : `${left} days left`,
      due: dueKey, dueText: dueKey, left, unit: 'days'
    };
  }
  if (item.lastReading === null || item.lastReading === undefined || item.lastReading === '') {
    return { state: 'none', text: 'Not recorded', due: null, dueText: '—', left: null };
  }
  const u = item.basis === 'hrs' ? 'HRS' : 'KM';
  const dueAt = Number(item.lastReading) + Number(item.interval);
  const left = dueAt - Number(reading || 0);
  const warnAt = Math.max(item.basis === 'hrs' ? 25 : 300, Math.round(item.interval * 0.1));
  return {
    state: left < 0 ? 'over' : left <= warnAt ? 'due' : 'ok',
    text: left < 0 ? `Overdue ${nf(-left)} ${u}` : `${nf(left)} ${u} left`,
    due: dueAt, dueText: `at ${nf(dueAt)} ${u}`, left, unit: u
  };
}

function expiryStatus(date, warnDays = 30) {
  if (!date) return { state: 'none', text: 'Not entered', left: null };
  const left = daysBetween(todayKey(), dayKey(date));
  return { state: left < 0 ? 'over' : left <= warnDays ? 'due' : 'ok', text: left < 0 ? `Expired ${-left} days ago` : `${left} days left`, left };
}

function serviceGroup(name) {
  const n = String(name || '').toLowerCase();
  if (n.includes('oil') && !n.includes('filter')) return 'Oil change';
  if (n.includes('filter') || n.includes('separator')) return 'Filters';
  if (n.includes('tyre') || n.includes('tire')) return 'Tyres';
  if (n.includes('battery')) return 'Battery';
  return 'Other service';
}

const vLabel = (v) => (v ? `${v.plate} — ${v.name}` : '—');

/** Vehicle with computed status on each service item and document. */
function decorateVehicle(v) {
  const o = typeof v.toObject === 'function' ? v.toObject() : { ...v };
  o.serviceItems = (o.serviceItems || []).map((s) => ({ ...s, status: serviceStatus(o.reading, s) }));
  o.documents = (o.documents || []).map((d) => ({ ...d, status: expiryStatus(d.expiry) }));
  const states = [...o.serviceItems.map((s) => s.status.state), ...o.documents.map((d) => d.status.state)];
  o.attention = states.includes('over') ? 'over' : states.includes('due') ? 'due' : 'ok';
  o.overdueCount = states.filter((s) => s === 'over').length;
  o.dueCount = states.filter((s) => s === 'due').length;
  return o;
}

/**
 * All warnings for the dashboard. `vehicles`, `drivers`, `staff` are lean docs;
 * `idle` is the list of working vehicles whose readings did not move for 3+ days.
 */
function collectAlerts({ vehicles = [], drivers = [], staff = [], idle = [] }) {
  const out = [];
  const sev = (state) => (state === 'over' ? 'bad' : 'warn');
  vehicles.forEach((v) => {
    (v.serviceItems || []).forEach((s) => {
      const st = serviceStatus(v.reading, s);
      if (st.state === 'over' || st.state === 'due') {
        out.push({ sev: sev(st.state), kind: 'service', group: serviceGroup(s.name), title: `${s.name} — ${vLabel(v)}`, detail: `${st.text} · due ${st.dueText}`, link: `/admin/workshop/vehicles/${v._id}?tab=service`, rank: st.state === 'over' ? 0 : 1 });
      }
    });
    (v.documents || []).forEach((d) => {
      const e = expiryStatus(d.expiry);
      if (e.state === 'over' || e.state === 'due') {
        out.push({ sev: sev(e.state), kind: 'document', group: 'Documents', title: `${d.name} — ${vLabel(v)}`, detail: `${e.text} · expiry ${dayKey(d.expiry)}`, link: `/admin/workshop/vehicles/${v._id}?tab=documents`, rank: e.state === 'over' ? 0 : 1 });
      }
    });
  });
  drivers.forEach((d) => {
    const e = expiryStatus(d.licenseExpiry);
    if (e.state === 'over' || e.state === 'due') {
      out.push({ sev: sev(e.state), kind: 'license', group: 'Licences', title: `Driving licence — ${d.name}`, detail: `${e.text}${d.licenseNo ? ` · ${d.licenseNo}` : ''}`, link: `/admin/workshop/drivers?open=${d._id}`, rank: e.state === 'over' ? 0 : 1 });
    }
  });
  staff.forEach((p) => {
    [['cnicExpiry', 'CNIC'], ['licenseExpiry', 'Driving licence']].forEach(([k, label]) => {
      const e = expiryStatus(p[k]);
      if (e.state === 'over' || e.state === 'due') {
        out.push({ sev: sev(e.state), kind: 'license', group: 'Licences', title: `${label} — ${p.name}`, detail: e.text, link: `/admin/workshop/staff?open=${p._id}`, rank: 1 });
      }
    });
  });
  idle.forEach((v) => out.push({ sev: 'info', kind: 'idle', group: 'Tracker', title: `No movement 3+ days — ${vLabel(v)}`, detail: 'Readings unchanged', link: `/admin/workshop/vehicles/${v._id}?tab=mileage`, rank: 3 }));
  const order = { bad: 0, info: 1, warn: 2 };
  return out.sort((a, b) => order[a.sev] - order[b.sev] || a.rank - b.rank);
}

/** Every dated expiry (documents, licences, CNIC, day-based service), soonest first. */
function expiryRecords({ vehicles = [], drivers = [], staff = [] }) {
  const T = todayKey();
  const out = [];
  vehicles.forEach((v) => {
    (v.documents || []).forEach((d) => { if (d.expiry) out.push({ kind: 'Vehicle document', what: d.name, who: vLabel(v), date: dayKey(d.expiry), link: `/admin/workshop/vehicles/${v._id}?tab=documents` }); });
    (v.serviceItems || []).forEach((s) => { if (s.basis === 'days' && s.lastDate) out.push({ kind: 'Time-based service', what: s.name, who: vLabel(v), date: addDaysKey(dayKey(s.lastDate), s.interval), link: `/admin/workshop/vehicles/${v._id}?tab=service` }); });
  });
  drivers.forEach((d) => { if (d.licenseExpiry) out.push({ kind: 'Driving licence', what: d.licenseNo || 'Licence', who: `${d.name} (driver)`, date: dayKey(d.licenseExpiry), link: `/admin/workshop/drivers?open=${d._id}` }); });
  staff.forEach((p) => {
    if (p.cnicExpiry) out.push({ kind: 'CNIC', what: p.cnic || 'CNIC', who: `${p.name} (staff)`, date: dayKey(p.cnicExpiry), link: `/admin/workshop/staff?open=${p._id}` });
    if (p.licenseExpiry) out.push({ kind: 'Driving licence', what: p.licenseNo || 'Licence', who: `${p.name} (staff)`, date: dayKey(p.licenseExpiry), link: `/admin/workshop/staff?open=${p._id}` });
  });
  return out.map((x) => ({ ...x, left: daysBetween(T, x.date) })).sort((a, b) => a.left - b.left);
}

/** Default service plan for a new vehicle, by category / type. */
function serviceTemplate(v) {
  const model = `${v.make || ''} ${v.model || ''} ${v.name || ''}`;
  if (v.category === 'lite' || v.category === 'squad') {
    const t = [['Engine Oil', 'km', 5000], ['Oil Filter', 'km', 5000], ['Air Filter', 'km', 10000]];
    if (v.fuel === 'Diesel' || v.category === 'squad') t.push(['Fuel Filter', 'km', 10000]);
    if (/Prado|Land Cruiser|Double Cabin/i.test(model)) t.push(['Fuel Water Separator', 'km', 15000]);
    t.push(['AC / Cabin Filter', 'km', 15000], ['Tyres (set of 4)', 'km', 40000], ['Battery', 'days', 730]);
    return t;
  }
  if (v.category === 'bike') return [['Engine Oil', 'km', 1000], ['Air Filter', 'km', 5000], ['Tyres (front & rear)', 'km', 15000], ['Chain & Sprocket', 'km', 12000]];
  if (/tractor/i.test(model)) return [['Engine Oil', 'hrs', 250], ['Oil Filter', 'hrs', 250], ['Fuel Filter', 'hrs', 500], ['Air Filter', 'hrs', 500], ['Hydraulic / Gear Oil', 'hrs', 1000], ['Tyres', 'days', 1095]];
  if (/walk behind|\bWBR\b/i.test(`${model} ${v.plate}`)) return [['Engine Oil', 'hrs', 100], ['Air Filter', 'hrs', 250]];
  return [['Engine Oil', 'hrs', 250], ['Oil Filter', 'hrs', 250], ['Fuel Filter (Primary)', 'hrs', 500], ['Fuel Filter (Secondary)', 'hrs', 500], ['Air Filter (Outer)', 'hrs', 500], ['Hydraulic Oil', 'hrs', 2000], ['Hydraulic Return Filter', 'hrs', 1000]];
}

function documentTemplate(v) {
  if (v.category === 'lite' || v.category === 'squad') return ['Token Tax', 'Insurance', 'Registration / Smart Card'];
  if (v.category === 'bike' && !/no plate/i.test(v.plate)) return ['Token Tax'];
  if (/tractor/i.test(`${v.name} ${v.model}`)) return ['Token Tax'];
  return [];
}

module.exports = {
  dayKey, todayKey, daysBetween, addDaysKey,
  serviceStatus, expiryStatus, serviceGroup, decorateVehicle,
  collectAlerts, expiryRecords, serviceTemplate, documentTemplate
};

/**
 * Admin → Workshop → Scrap Dump (registered on the Workshop router, same access rules).
 * Old parts from completed work orders arrive here automatically; other lots are entered by hand.
 * A lot stays "In yard" until it is sold (buyer, amount, receipt) or disposed of.
 */
const WorkshopScrap = require('../models/workshop/WorkshopScrap');
const WorkshopVehicle = require('../models/workshop/WorkshopVehicle');
const { dayKey, todayKey, daysBetween } = require('../utils/workshopStatus');

const STATUSES = ['In yard', 'Sold', 'Disposed'];
const nf = (n) => Math.round(Number(n) || 0).toLocaleString('en-PK');
function guessCategory(name) {
  const s = String(name || '').toLowerCase();
  if (/tyre|tire|tube/.test(s)) return 'Tyres';
  if (/batter/.test(s)) return 'Batteries';
  if (/oil(?!.*filter)/.test(s) && !/seal/.test(s)) return 'Used oil';
  if (/filter/.test(s)) return 'Filters';
  if (/wire|alternator|starter|motor|bulb|light|electric|coil/.test(s)) return 'Electrical';
  if (/glass|mirror|windscreen/.test(s)) return 'Glass';
  if (/rubber|hose|belt|bush/.test(s)) return 'Rubber';
  return 'Metal / parts';
}

async function nextLotNo() {
  const docs = await WorkshopScrap.find({ lotNo: /^SCR-\d+$/ }).select('lotNo').lean();
  const max = docs.reduce((m, d) => Math.max(m, Number(d.lotNo.slice(4)) || 0), 0);
  return `SCR-${String(max + 1).padStart(4, '0')}`;
}

/**
 * Keep the scrap lots of a completed work order in step with its "old part to scrap" ticks.
 * New ticks add a lot; an unticked part removes its lot only while the lot is still in the yard.
 */
async function syncScrapFromWorkOrder(w, uid) {
  if (!w || w.stage !== 'completed') return { added: 0, removed: 0 };
  const parts = (w.repair?.parts || []).filter((p) => p.scrap && p._id);
  const existing = await WorkshopScrap.find({ workOrder: w._id, partId: { $ne: null } }).lean();
  const have = new Set(existing.map((s) => String(s.partId)));
  let added = 0; let removed = 0;
  for (const p of parts) {
    if (have.has(String(p._id))) continue;
    await WorkshopScrap.create({
      lotNo: await nextLotNo(), date: w.completion?.date || new Date(), description: `Old ${p.name}`, category: guessCategory(p.name),
      vehicle: w.vehicle?._id || w.vehicle, workOrder: w._id, woNumber: w.woNumber, partId: p._id, qty: Number(p.qty) || 1, unit: 'pc', enteredBy: uid
    });
    added++;
  }
  const keep = new Set(parts.map((p) => String(p._id)));
  const drop = existing.filter((s) => !keep.has(String(s.partId)) && s.status === 'In yard').map((s) => s._id);
  if (drop.length) removed = (await WorkshopScrap.deleteMany({ _id: { $in: drop } })).deletedCount;
  return { added, removed };
}

/** Warnings for the Workshop dashboard: lots waiting a long time for sale. */
async function scrapAlerts() {
  const T = todayKey();
  const lots = await WorkshopScrap.find({ status: 'In yard' }).select('date estValue').lean();
  const old = lots.filter((l) => daysBetween(dayKey(l.date), T) > 90);
  if (!old.length) return [];
  return [{ sev: 'info', kind: 'scrap', group: 'Scrap dump', title: `${old.length} scrap lot(s) in the yard for over 90 days`, detail: `Estimated ${nf(old.reduce((t, l) => t + (l.estValue || 0), 0))} PKR · arrange a sale or auction`, link: '/admin/workshop/scrap', rank: 3 }];
}

module.exports = function registerScrapRoutes(router, h) {
  const { access, ah, bad, isId, userId, toDate, toNum, canSeeSquad } = h;

  router.get('/scrap', access('read'), ah(async (req, res) => {
    const q = {};
    if (STATUSES.includes(req.query.status)) q.status = req.query.status;
    if (isId(req.query.vehicle)) q.vehicle = req.query.vehicle;
    if (!(await canSeeSquad(req.user))) {
      const squad = await WorkshopVehicle.find({ category: 'squad' }).distinct('_id');
      if (squad.length) q.vehicle = q.vehicle ? { $eq: q.vehicle, $nin: squad } : { $nin: squad };
    }
    const rows = await WorkshopScrap.find(q).sort({ date: -1, lotNo: -1 }).limit(3000)
      .populate('vehicle', 'plate name').populate('workOrder', 'woNumber').populate('enteredBy', 'firstName lastName').lean();
    const inYard = rows.filter((r) => r.status === 'In yard');
    const sold = rows.filter((r) => r.status === 'Sold');
    res.json({
      success: true, data: rows,
      totals: {
        inYard: inYard.length, inYardWeight: inYard.reduce((t, r) => t + (r.weight || 0), 0), inYardValue: inYard.reduce((t, r) => t + (r.estValue || 0), 0),
        sold: sold.length, recovered: sold.reduce((t, r) => t + (r.soldAmount || 0), 0), disposed: rows.filter((r) => r.status === 'Disposed').length
      }
    });
  }));

  function lotBody(b) {
    const o = {};
    ['description', 'category', 'source', 'woNumber', 'unit', 'location', 'notes', 'buyer', 'receiptRef'].forEach((k) => { if (b[k] !== undefined) o[k] = String(b[k] || '').trim(); });
    ['qty', 'weight', 'estValue', 'soldAmount'].forEach((k) => { if (b[k] !== undefined) o[k] = Math.max(0, Number(b[k]) || 0); });
    if (b.date !== undefined) o.date = toDate(b.date) || new Date();
    if (b.soldDate !== undefined) o.soldDate = toDate(b.soldDate);
    if (b.vehicle !== undefined) o.vehicle = isId(b.vehicle) ? b.vehicle : null;
    if (b.status !== undefined && STATUSES.includes(b.status)) o.status = b.status;
    return o;
  }
  router.post('/scrap', access('update'), ah(async (req, res) => {
    const b = lotBody(req.body);
    if (!b.description) return bad(res, 'Describe the part / lot');
    const lot = await WorkshopScrap.create({ category: guessCategory(b.description), ...b, status: 'In yard', lotNo: await nextLotNo(), date: b.date || new Date(), enteredBy: userId(req) });
    res.status(201).json({ success: true, message: `${lot.lotNo} added to the scrap dump`, data: lot });
  }));
  router.put('/scrap/:id', access('update'), ah(async (req, res) => {
    if (!isId(req.params.id)) return bad(res, 'Invalid lot');
    const lot = await WorkshopScrap.findById(req.params.id);
    if (!lot) return bad(res, 'Lot not found', 404);
    const b = lotBody(req.body);
    if (lot.workOrder) { delete b.vehicle; delete b.woNumber; } // stays linked to its job
    Object.assign(lot, b, { updatedBy: userId(req) });
    if (!lot.description) return bad(res, 'Describe the part / lot');
    if (lot.status === 'In yard') Object.assign(lot, { buyer: '', soldAmount: 0, soldDate: null, receiptRef: '' });
    await lot.save();
    res.json({ success: true, message: `${lot.lotNo} updated` });
  }));
  /** Sell (buyer + amount) or dispose of (no value) one or more lots in the yard. */
  router.post('/scrap/sell', access('update'), ah(async (req, res) => {
    const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).filter(isId);
    if (!ids.length) return bad(res, 'Choose the lots');
    const disposed = req.body.status === 'Disposed';
    const buyer = String(req.body.buyer || '').trim();
    if (!disposed && !buyer) return bad(res, 'Enter the buyer / auction');
    const lots = await WorkshopScrap.find({ _id: { $in: ids }, status: 'In yard' });
    if (!lots.length) return bad(res, 'These lots are no longer in the yard');
    const total = disposed ? 0 : Math.max(0, Number(req.body.amount) || 0);
    // A combined sale is split over the lots by estimated value (or equally)
    const base = lots.reduce((t, l) => t + (l.estValue || 0), 0);
    let left = total;
    lots.forEach((l, i) => {
      const share = i === lots.length - 1 ? left : Math.round(total * (base ? (l.estValue || 0) / base : 1 / lots.length));
      left -= share;
      Object.assign(l, {
        status: disposed ? 'Disposed' : 'Sold', buyer: disposed ? String(req.body.buyer || '').trim() : buyer, soldAmount: share,
        soldDate: toDate(req.body.date) || new Date(), receiptRef: String(req.body.receiptRef || '').trim(), updatedBy: userId(req),
        notes: req.body.notes ? [l.notes, String(req.body.notes).trim()].filter(Boolean).join(' · ') : l.notes
      });
    });
    await Promise.all(lots.map((l) => l.save()));
    res.json({ success: true, message: disposed ? `${lots.length} lot(s) marked as disposed` : `${lots.length} lot(s) sold to ${buyer} for PKR ${nf(total)}` });
  }));
  router.delete('/scrap/:id', access('delete'), ah(async (req, res) => {
    if (!isId(req.params.id)) return bad(res, 'Invalid lot');
    const lot = await WorkshopScrap.findById(req.params.id).lean();
    if (!lot) return bad(res, 'Lot not found', 404);
    if (lot.status !== 'In yard') return bad(res, 'A sold or disposed lot is kept as a record. Set it back to "In yard" first if it was entered by mistake.');
    if (lot.workOrder && toNum(req.body?.confirm) !== 1 && req.query.confirm !== '1') return bad(res, `This lot came from ${lot.woNumber}. Untick "old part to scrap" on the job instead, or confirm the delete.`);
    await WorkshopScrap.deleteOne({ _id: lot._id });
    res.json({ success: true, message: `${lot.lotNo} deleted` });
  }));
};

module.exports.syncScrapFromWorkOrder = syncScrapFromWorkOrder;
module.exports.scrapAlerts = scrapAlerts;
module.exports.guessCategory = guessCategory;

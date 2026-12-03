const mongoose = require('mongoose');

/**
 * Bin-level stock (Location Master) on top of the store + project ledger.
 *
 * Rule used by every stock movement — called AFTER its StockTransaction row is written:
 *   stock in  with a bin → added to that bin;     without a bin → stays "No bin"
 *   stock out with a bin → taken from that bin;   without a bin → taken from "No bin" first
 *   then: if the bins add up to more than the ledger balance, the extra is trimmed from the bins
 *         (so stock out with no bin falls back to the bins once "No bin" is empty).
 * Bins can therefore never show more than the store + project actually holds.
 */

const EPS = 1e-9;
const r6 = (n) => Math.round((Number(n) || 0) * 1e6) / 1e6;
const oid = (v) => {
  const s = String(v?._id || v || '');
  return mongoose.Types.ObjectId.isValid(s) ? new mongoose.Types.ObjectId(s) : null;
};
const httpError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

const models = () => ({
  BinStock: require('../models/procurement/BinStock'),
  StoreLocation: require('../models/procurement/StoreLocation'),
  StockTransaction: mongoose.model('StockTransaction')
});

/** Text kept on documents for older screens / prints: the full location code in `bin`. */
const locationText = (loc) => (loc ? { rack: '', shelf: '', bin: loc.code } : null);

/**
 * Check a location chosen on a document line. Returns the lean location or null (none chosen).
 * Throws 400 when it is unknown, inactive, has locations under it, or belongs to another store.
 */
const resolveLineLocation = async (locationId, storeId, label = '') => {
  if (!locationId) return null;
  const id = oid(locationId);
  const prefix = label ? `${label}: ` : '';
  if (!id) throw httpError(`${prefix}invalid bin`);
  const { StoreLocation } = models();
  const loc = await StoreLocation.findById(id).select('_id store code name type isActive').lean();
  if (!loc) throw httpError(`${prefix}bin not found`);
  if (!loc.isActive) throw httpError(`${prefix}bin ${loc.code} is inactive`);
  if (storeId && String(loc.store) !== String(oid(storeId))) throw httpError(`${prefix}bin ${loc.code} is not in the selected store`);
  const hasChildren = await StoreLocation.exists({ parent: loc._id, isActive: true });
  if (hasChildren) throw httpError(`${prefix}${loc.code} has locations under it — pick the bin itself`);
  return loc;
};

/** Quantity of one item in one bin. */
const binQty = async ({ store, project, item, location }) => {
  const { BinStock } = models();
  const row = await BinStock.findOne({ store: oid(store), project: oid(project), item: oid(item), location: oid(location) }).select('quantity').lean();
  return r6(row?.quantity || 0);
};

/** Throw if the chosen bin does not hold `qty` (used before a SIN posts). */
const assertBinHas = async ({ store, project, item, location, qty, itemName = 'Item', locationCode = '' }) => {
  if (!location || !(Number(qty) > 0)) return;
  const have = await binQty({ store, project, item, location });
  if (have + EPS < Number(qty)) {
    throw httpError(`${itemName}: bin ${locationCode || 'chosen'} holds only ${have} — cannot take ${qty}`);
  }
};

/**
 * Apply one movement to the bins (see the rule above). Never throws: the stock movement itself has
 * already been posted, so a bin problem is logged instead of undoing it.
 */
const syncBins = async ({ store, project, item, location, delta }) => {
  const storeId = oid(store);
  const projectId = oid(project);
  const itemId = oid(item);
  if (!storeId || !projectId || !itemId) return;
  try {
    const { BinStock, StoreLocation, StockTransaction } = models();
    const d = r6(delta);
    const locId = oid(location);
    if (locId && d !== 0) {
      const loc = await StoreLocation.findById(locId).select('store code').lean();
      if (!loc || String(loc.store) !== String(storeId)) {
        console.warn(`[binStock] location ${locId} is not in store ${storeId} — movement kept out of bins`);
      } else if (d > 0) {
        await BinStock.updateOne(
          { store: storeId, project: projectId, item: itemId, location: locId },
          { $inc: { quantity: d } },
          { upsert: true }
        );
      } else {
        const row = await BinStock.findOne({ store: storeId, project: projectId, item: itemId, location: locId });
        if (row) {
          row.quantity = r6(Math.max(0, row.quantity + d));
          if (row.quantity <= EPS) await row.deleteOne();
          else await row.save();
        }
      }
    }

    // Trim: bins may never exceed the store + project balance
    const balance = Math.max(0, r6(await StockTransaction.getBalance(storeId, projectId, itemId)));
    const rows = await BinStock.find({ store: storeId, project: projectId, item: itemId, quantity: { $gt: 0 } })
      .populate('location', 'code')
      .lean();
    let over = r6(rows.reduce((s, r) => s + r.quantity, 0) - balance);
    if (over <= EPS) return;
    rows.sort((a, b) => String(a.location?.code || '').localeCompare(String(b.location?.code || ''), undefined, { numeric: true }));
    for (const r of rows) {
      if (over <= EPS) break;
      const take = Math.min(r.quantity, over);
      const left = r6(r.quantity - take);
      if (left <= EPS) await BinStock.deleteOne({ _id: r._id });
      else await BinStock.updateOne({ _id: r._id }, { $set: { quantity: left } });
      over = r6(over - take);
    }
  } catch (err) {
    console.error('[binStock] sync failed:', err.message);
  }
};

/**
 * Bin breakdown of one item in a store (+ project): [{ location, code, name, quantity }] and `noBin`.
 * Without project it sums every project.
 */
const itemBins = async ({ store, project, item }) => {
  const { BinStock, StockTransaction } = models();
  const match = { store: oid(store), item: oid(item), quantity: { $gt: 0 } };
  if (project) match.project = oid(project);
  const rows = await BinStock.find(match).populate('location', 'code name isActive').lean();
  const byLoc = new Map();
  rows.forEach((r) => {
    const k = String(r.location?._id || r.location);
    const prev = byLoc.get(k) || { location: r.location?._id || r.location, code: r.location?.code || '—', name: r.location?.name || '', quantity: 0 };
    prev.quantity = r6(prev.quantity + r.quantity);
    byLoc.set(k, prev);
  });
  const bins = [...byLoc.values()].sort((a, b) => String(a.code).localeCompare(String(b.code), undefined, { numeric: true }));
  let total;
  if (project) {
    total = await StockTransaction.getBalance(oid(store), oid(project), oid(item));
  } else {
    const [agg] = await StockTransaction.aggregate([
      { $match: { store: oid(store), item: oid(item) } },
      { $group: { _id: null, q: { $sum: '$quantity' } } }
    ]);
    total = agg?.q || 0;
  }
  const inBins = r6(bins.reduce((s, b) => s + b.quantity, 0));
  return { bins, total: r6(total), inBins, noBin: r6(Math.max(0, total - inBins)) };
};

/** True when the store asks for a bin on every GRN / SIN line AND actually has active bins to pick from. */
const storeRequiresBin = async (storeId) => {
  const id = oid(storeId);
  if (!id) return false;
  const Store = mongoose.model('Store');
  const store = await Store.findById(id).select('requireBin').lean();
  if (!store?.requireBin) return false;
  const { StoreLocation } = models();
  return !!(await StoreLocation.exists({ store: id, isActive: true }));
};

/**
 * Bin to suggest for stock coming in: the item's default bin in this store (if still active and a bin),
 * else the bin already holding most of this item in the store. Returns { location, code, reason } or null.
 */
const suggestBin = async ({ store, item }) => {
  const storeId = oid(store);
  const itemId = oid(item);
  if (!storeId || !itemId) return null;
  const { BinStock, StoreLocation } = models();
  const Inventory = mongoose.model('Inventory');
  const inv = await Inventory.findById(itemId).select('defaultBins').lean();
  const def = (inv?.defaultBins || []).find((d) => String(d.store) === String(storeId));
  if (def?.location) {
    const loc = await StoreLocation.findById(def.location).select('code isActive store').lean();
    const leaf = loc && !(await StoreLocation.exists({ parent: loc._id, isActive: true }));
    if (loc?.isActive && leaf && String(loc.store) === String(storeId)) return { location: loc._id, code: loc.code, reason: 'default' };
  }
  const [top] = await BinStock.aggregate([
    { $match: { store: storeId, item: itemId, quantity: { $gt: 0 } } },
    { $group: { _id: '$location', q: { $sum: '$quantity' } } },
    { $sort: { q: -1 } },
    { $limit: 1 }
  ]);
  if (!top) return null;
  const loc = await StoreLocation.findById(top._id).select('code isActive').lean();
  return loc?.isActive ? { location: loc._id, code: loc.code, reason: 'holds most' } : null;
};

/** Set (or clear, location = null) an item's default bin in a store. */
const setDefaultBin = async ({ store, item, location }) => {
  const Inventory = mongoose.model('Inventory');
  const storeId = oid(store);
  const itemId = oid(item);
  if (!storeId || !itemId) throw httpError('store and item are required');
  let loc = null;
  if (location) loc = await resolveLineLocation(location, storeId);
  await Inventory.updateOne({ _id: itemId }, { $pull: { defaultBins: { store: storeId } } });
  if (loc) await Inventory.updateOne({ _id: itemId }, { $push: { defaultBins: { store: storeId, location: loc._id } } });
  return loc;
};

/**
 * Move stock between two bins of one store + project (null = "No bin"). Ledger untouched.
 * Checks the source holds the quantity ("No bin" = balance − bins), then records a BinMove.
 */
const moveBetweenBins = async ({ store, project, item, fromLocation, toLocation, quantity, reason, userId }) => {
  const storeId = oid(store);
  const projectId = oid(project);
  const itemId = oid(item);
  const qty = r6(quantity);
  if (!storeId || !projectId || !itemId) throw httpError('Select the store, project and item');
  if (!(qty > 0)) throw httpError('Quantity must be greater than 0');
  if (String(fromLocation || '') === String(toLocation || '')) throw httpError('From and To are the same');

  const Inventory = mongoose.model('Inventory');
  const inv = await Inventory.findById(itemId).select('itemCode name unit').lean();
  if (!inv) throw httpError('Item not found', 404);
  const from = fromLocation ? await resolveLineLocation(fromLocation, storeId, 'From') : null;
  const to = toLocation ? await resolveLineLocation(toLocation, storeId, 'To') : null;

  const { BinStock } = models();
  const breakdown = await itemBins({ store: storeId, project: projectId, item: itemId });
  const have = from ? (breakdown.bins.find((b) => String(b.location) === String(from._id))?.quantity || 0) : breakdown.noBin;
  if (have + EPS < qty) {
    throw httpError(`${inv.name}: ${from ? `bin ${from.code}` : '"No bin"'} holds only ${have} — cannot move ${qty}`);
  }

  if (from) {
    const row = await BinStock.findOne({ store: storeId, project: projectId, item: itemId, location: from._id });
    const left = r6(row.quantity - qty);
    if (left <= EPS) await row.deleteOne();
    else { row.quantity = left; await row.save(); }
  }
  if (to) {
    await BinStock.updateOne({ store: storeId, project: projectId, item: itemId, location: to._id }, { $inc: { quantity: qty } }, { upsert: true });
  }

  const BinMove = require('../models/procurement/BinMove');
  return BinMove.create({
    store: storeId, project: projectId, item: itemId,
    itemCode: inv.itemCode, itemName: inv.name, unit: inv.unit, quantity: qty,
    fromLocation: from?._id || null, fromCode: from?.code || '',
    toLocation: to?._id || null, toCode: to?.code || '',
    reason: String(reason || '').trim(), createdBy: userId
  });
};

module.exports = {
  locationText, resolveLineLocation, binQty, assertBinHas, syncBins, itemBins, httpError,
  storeRequiresBin, suggestBin, setDefaultBin, moveBetweenBins
};

const express = require('express');
const mongoose = require('mongoose');
const { asyncHandler } = require('../middleware/errorHandler');
const { authorize } = require('../middleware/auth');
const Store = require('../models/procurement/Store');
const StoreLocation = require('../models/procurement/StoreLocation');
const { joinCode, cleanSegment, generateLayout, recodeSubtree } = require('../utils/locationMaster');

const router = express.Router();
const canManage = authorize('super_admin', 'admin', 'procurement_manager');

const isId = (v) => mongoose.Types.ObjectId.isValid(String(v || ''));
const fail = (res, status, message) => res.status(status).json({ success: false, message });
/** First bin with stock at or under a location (null when empty) */
const stockHeldUnder = async (locationId) => {
  const BinStock = require('../models/procurement/BinStock');
  const ids = await StoreLocation.find({ $or: [{ _id: locationId }, { ancestors: locationId }] }).distinct('_id');
  const row = await BinStock.findOne({ location: { $in: ids }, quantity: { $gt: 0 } }).populate('location', 'code').lean();
  return row ? { quantity: row.quantity, code: row.location?.code || '' } : null;
};
const sendErr = (res, err) => {
  if (err?.statusCode) return fail(res, err.statusCode, err.message);
  if (err?.code === 11000) return fail(res, 409, 'That code is already used in this store');
  throw err;
};

// ─── GET /api/store-locations?store=&tree=true&includeInactive=true&type=bin&search= ──
// Flat list (default) or nested tree of a store's locations.
router.get('/',
  canManage,
  asyncHandler(async (req, res) => {
    const { store, tree, includeInactive, type, search } = req.query;
    if (!isId(store)) return fail(res, 400, 'store is required');
    const query = { store };
    if (includeInactive !== 'true') query.isActive = true;
    if (type) query.type = { $in: String(type).split(',') };
    if (search) {
      const rx = new RegExp(String(search).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      query.$or = [{ code: rx }, { name: rx }];
    }
    const rows = await StoreLocation.find(query).sort({ sortOrder: 1, code: 1 }).lean();
    if (tree === 'true' && !type && !search) {
      return res.json({ success: true, data: StoreLocation.buildTree(rows), total: rows.length });
    }
    res.json({ success: true, data: rows, total: rows.length });
  })
);

// ─── GET /api/store-locations/summary — location counts per store (for the store picker) ──
router.get('/summary',
  canManage,
  asyncHandler(async (req, res) => {
    const rows = await StoreLocation.aggregate([
      { $match: { isActive: true } },
      { $group: { _id: { store: '$store', type: '$type' }, n: { $sum: 1 } } }
    ]);
    const byStore = {};
    rows.forEach((r) => {
      const k = String(r._id.store);
      byStore[k] = byStore[k] || { area: 0, rack: 0, shelf: 0, bin: 0 };
      byStore[k][r._id.type] = r.n;
    });
    res.json({ success: true, data: byStore });
  })
);

// ─── GET /api/store-locations/item-bins?store=&item=&project= ────────────────
// One item's quantity per bin in a store (+ project), and how much has no bin.
router.get('/item-bins',
  canManage,
  asyncHandler(async (req, res) => {
    const { store, item, project } = req.query;
    if (!isId(store) || !isId(item)) return fail(res, 400, 'store and item are required');
    const { itemBins } = require('../utils/binStock');
    const data = await itemBins({ store, item, project: isId(project) ? project : null });
    res.json({ success: true, data });
  })
);

// ─── GET /api/store-locations/stock?store=&project= ──────────────────────────
// Bin stock of a whole store: per location { quantity, items } and the item rows, for the layout page.
router.get('/stock',
  canManage,
  asyncHandler(async (req, res) => {
    const { store, project, location } = req.query;
    if (!isId(store)) return fail(res, 400, 'store is required');
    const BinStock = require('../models/procurement/BinStock');
    const match = { store: new mongoose.Types.ObjectId(store), quantity: { $gt: 0 } };
    if (isId(project)) match.project = new mongoose.Types.ObjectId(project);
    if (isId(location)) {
      const ids = await StoreLocation.find({ $or: [{ _id: location }, { ancestors: location }] }).distinct('_id');
      match.location = { $in: ids };
    }
    const rows = await BinStock.find(match)
      .populate('item', 'itemCode name unit')
      .populate('project', 'name')
      .populate('location', 'code name')
      .sort({ location: 1 })
      .lean();
    const byLocation = {};
    rows.forEach((r) => {
      const k = String(r.location?._id || r.location);
      byLocation[k] = byLocation[k] || { quantity: 0, items: 0 };
      byLocation[k].quantity += r.quantity;
      byLocation[k].items += 1;
    });
    res.json({
      success: true,
      data: {
        byLocation,
        rows: isId(location) ? rows.map((r) => ({
          locationId: r.location?._id, itemId: r.item?._id, projectId: r.project?._id,
          location: r.location?.code, locationName: r.location?.name || '',
          itemCode: r.item?.itemCode, itemName: r.item?.name, unit: r.item?.unit,
          project: r.project?.name || '', quantity: r.quantity
        })) : undefined
      }
    });
  })
);

// ─── Bin moves (put-away / re-slotting inside one store + project) ───────────
// POST /api/store-locations/moves
//   { store, project, item, fromLocation (null = No bin), toLocation (null = No bin), quantity, reason, makeDefault }
router.post('/moves',
  canManage,
  asyncHandler(async (req, res) => {
    const { moveBetweenBins, setDefaultBin } = require('../utils/binStock');
    const b = req.body || {};
    try {
      const move = await moveBetweenBins({
        store: b.store, project: b.project, item: b.item,
        fromLocation: b.fromLocation || null, toLocation: b.toLocation || null,
        quantity: b.quantity, reason: b.reason, userId: req.user.id
      });
      if (b.makeDefault && b.toLocation) await setDefaultBin({ store: b.store, item: b.item, location: b.toLocation });
      res.status(201).json({
        success: true,
        data: move,
        message: `${move.moveNumber}: ${move.quantity} ${move.unit || ''} ${move.itemName} moved ${move.fromCode || 'No bin'} → ${move.toCode || 'No bin'}`
      });
    } catch (err) {
      sendErr(res, err);
    }
  })
);

// GET /api/store-locations/moves?store=&item=&location=&limit=
router.get('/moves',
  canManage,
  asyncHandler(async (req, res) => {
    const BinMove = require('../models/procurement/BinMove');
    const { store, item, location } = req.query;
    if (!isId(store)) return fail(res, 400, 'store is required');
    const q = { store };
    if (isId(item)) q.item = item;
    if (isId(location)) q.$or = [{ fromLocation: location }, { toLocation: location }];
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 500);
    const rows = await BinMove.find(q).sort({ createdAt: -1 }).limit(limit)
      .populate('project', 'name').populate('createdBy', 'firstName lastName').lean();
    res.json({ success: true, data: rows });
  })
);

// GET /api/store-locations/suggest?store=&item= — default bin, else the bin holding most of the item
router.get('/suggest',
  canManage,
  asyncHandler(async (req, res) => {
    const { store, item } = req.query;
    if (!isId(store) || !isId(item)) return fail(res, 400, 'store and item are required');
    const { suggestBin } = require('../utils/binStock');
    res.json({ success: true, data: await suggestBin({ store, item }) });
  })
);

// PUT /api/store-locations/default-bin { store, item, location (null clears) }
router.put('/default-bin',
  canManage,
  asyncHandler(async (req, res) => {
    const { setDefaultBin } = require('../utils/binStock');
    try {
      const loc = await setDefaultBin({ store: req.body?.store, item: req.body?.item, location: req.body?.location || null });
      res.json({ success: true, message: loc ? `Default bin set to ${loc.code}` : 'Default bin cleared' });
    } catch (err) {
      sendErr(res, err);
    }
  })
);

// PUT /api/store-locations/require-bin { store, requireBin }
router.put('/require-bin',
  canManage,
  asyncHandler(async (req, res) => {
    const { store, requireBin } = req.body || {};
    if (!isId(store)) return fail(res, 400, 'store is required');
    const on = requireBin === true || requireBin === 'true';
    const r = await Store.updateOne({ _id: store }, { $set: { requireBin: on, updatedBy: req.user.id } });
    if (!r.matchedCount) return fail(res, 404, 'Store not found');
    res.json({ success: true, message: on ? 'Bin is now required on GRN and SIN lines' : 'Bin is optional on GRN and SIN lines' });
  })
);

// ─── POST /api/store-locations — add one location ─────────────────────────────────
// Body: { store, parent?, type, segment (own part of the code) | code (full), name?, description?, capacity? }
router.post('/',
  canManage,
  asyncHandler(async (req, res) => {
    const { store: storeId, parent: parentId, type } = req.body || {};
    if (!isId(storeId)) return fail(res, 400, 'store is required');
    const store = await Store.findById(storeId).select('_id').lean();
    if (!store) return fail(res, 404, 'Store not found');

    let parent = null;
    if (parentId) {
      if (!isId(parentId)) return fail(res, 400, 'Invalid parent');
      parent = await StoreLocation.findById(parentId).lean();
      if (!parent || String(parent.store) !== String(storeId)) return fail(res, 400, 'Parent location is not in this store');
      if (!parent.isActive) return fail(res, 400, 'Parent location is inactive');
    }
    if (!StoreLocation.allowedChildTypes(parent?.type).includes(type)) {
      return fail(res, 400, `A ${type || '—'} cannot be added under ${parent ? `${parent.type} ${parent.code}` : 'the store'}`);
    }
    const code = req.body.code ? cleanSegment(req.body.code) : joinCode(parent?.code || '', req.body.segment);
    if (!code) return fail(res, 400, 'Code is required');

    try {
      const sibs = await StoreLocation.countDocuments({ store: storeId, parent: parent?._id || null });
      const loc = await StoreLocation.create({
        store: storeId,
        parent: parent?._id || null,
        ancestors: parent ? [...(parent.ancestors || []), parent._id] : [],
        type,
        code,
        name: String(req.body.name || '').trim(),
        description: String(req.body.description || '').trim(),
        capacity: req.body.capacity === '' || req.body.capacity == null ? null : Number(req.body.capacity),
        sortOrder: Number.isFinite(Number(req.body.sortOrder)) ? Number(req.body.sortOrder) : sibs + 1,
        createdBy: req.user.id,
        updatedBy: req.user.id
      });
      res.status(201).json({ success: true, data: loc, message: `Location ${loc.code} added` });
    } catch (err) {
      sendErr(res, err);
    }
  })
);

// ─── POST /api/store-locations/generate — build a layout in one go ────────────────
// Body: { store, parent?, levels: [{ type, count, codePrefix, namePrefix, pad, start }] }
router.post('/generate',
  canManage,
  asyncHandler(async (req, res) => {
    const { store: storeId, parent: parentId, levels } = req.body || {};
    if (!isId(storeId)) return fail(res, 400, 'store is required');
    const store = await Store.findById(storeId).select('_id name').lean();
    if (!store) return fail(res, 404, 'Store not found');
    let parent = null;
    if (parentId) {
      parent = isId(parentId) ? await StoreLocation.findById(parentId).lean() : null;
      if (!parent || String(parent.store) !== String(storeId)) return fail(res, 400, 'Parent location is not in this store');
    }
    try {
      const result = await generateLayout({ storeId, parent, levels, userId: req.user.id });
      res.json({
        success: true,
        data: result,
        message: result.created
          ? `${result.created} location(s) created${result.existing ? `, ${result.existing} already existed` : ''}`
          : 'Nothing new — all of these locations already exist'
      });
    } catch (err) {
      sendErr(res, err);
    }
  })
);

// ─── PUT /api/store-locations/:id — edit name / description / capacity / order / code ──
// A code change re-codes every location under it (SS01-… → SS1A-…).
router.put('/:id',
  canManage,
  asyncHandler(async (req, res) => {
    if (!isId(req.params.id)) return fail(res, 400, 'Invalid id');
    const loc = await StoreLocation.findById(req.params.id);
    if (!loc) return fail(res, 404, 'Location not found');
    try {
      let recoded = 0;
      if (req.body.code != null && cleanSegment(req.body.code) !== loc.code) {
        recoded = await recodeSubtree(loc, req.body.code, req.user.id);
      }
      const fresh = await StoreLocation.findById(loc._id);
      if (req.body.name != null) fresh.name = String(req.body.name).trim();
      if (req.body.description != null) fresh.description = String(req.body.description).trim();
      if (req.body.capacity !== undefined) fresh.capacity = req.body.capacity === '' || req.body.capacity == null ? null : Number(req.body.capacity);
      if (req.body.sortOrder != null && Number.isFinite(Number(req.body.sortOrder))) fresh.sortOrder = Number(req.body.sortOrder);
      fresh.updatedBy = req.user.id;
      await fresh.save();
      res.json({ success: true, data: fresh, message: recoded > 1 ? `Saved — ${recoded} codes updated` : 'Saved' });
    } catch (err) {
      sendErr(res, err);
    }
  })
);

// ─── PUT /api/store-locations/:id/active — { isActive } ───────────────────────────
// Deactivating also deactivates everything under it; activating needs an active parent.
router.put('/:id/active',
  canManage,
  asyncHandler(async (req, res) => {
    if (!isId(req.params.id)) return fail(res, 400, 'Invalid id');
    const loc = await StoreLocation.findById(req.params.id);
    if (!loc) return fail(res, 404, 'Location not found');
    const isActive = req.body?.isActive === true || req.body?.isActive === 'true';
    if (isActive && loc.parent) {
      const parent = await StoreLocation.findById(loc.parent).select('isActive code').lean();
      if (parent && !parent.isActive) return fail(res, 400, `Activate ${parent.code} first`);
    }
    if (!isActive) {
      const held = await stockHeldUnder(loc._id);
      if (held) return fail(res, 400, `${loc.code} still holds stock (${held.quantity} in ${held.code}) — move or issue it first`);
    }
    const filter = isActive ? { _id: loc._id } : { $or: [{ _id: loc._id }, { ancestors: loc._id }] };
    const r = await StoreLocation.updateMany(filter, { $set: { isActive, updatedBy: req.user.id } });
    res.json({
      success: true,
      message: isActive ? `${loc.code} activated` : `${r.modifiedCount} location(s) deactivated`
    });
  })
);

// ─── DELETE /api/store-locations/:id — only an empty leaf (no locations under it) ──
router.delete('/:id',
  canManage,
  asyncHandler(async (req, res) => {
    if (!isId(req.params.id)) return fail(res, 400, 'Invalid id');
    const loc = await StoreLocation.findById(req.params.id).select('code').lean();
    if (!loc) return fail(res, 404, 'Location not found');
    const children = await StoreLocation.countDocuments({ parent: loc._id });
    if (children > 0) return fail(res, 400, `${loc.code} has ${children} location(s) under it — delete or deactivate those first`);
    const held = await stockHeldUnder(loc._id);
    if (held) return fail(res, 400, `${loc.code} still holds stock (${held.quantity}) — move or issue it first`);
    await StoreLocation.deleteOne({ _id: loc._id });
    res.json({ success: true, message: `${loc.code} deleted` });
  })
);

module.exports = router;

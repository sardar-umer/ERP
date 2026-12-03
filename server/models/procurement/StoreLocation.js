const mongoose = require('mongoose');

/**
 * Location Master — physical places inside a store (warehouse), as a tree of any depth:
 *   Store → Area (e.g. "Sub-Store-01") → Rack → Shelf → Bin
 * Levels may be skipped (Taj Residencia Main Store uses Area → Shelf → Bin, no racks).
 *
 * `code` is the full, store-unique code printed on labels (e.g. SS01-SH01-B01).
 * `ancestors` holds every parent id from the top down, so a whole sub-tree is one query.
 * `legacy` keeps the old Store.racks text (rack/shelf/bin) this row was migrated from, so
 * existing GRN / SIN / stock rows that only carry those strings can be mapped to it later.
 */
const LOCATION_TYPES = ['area', 'rack', 'shelf', 'bin'];

const locationSchema = new mongoose.Schema({
  store: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
  parent: { type: mongoose.Schema.Types.ObjectId, ref: 'StoreLocation', default: null },
  ancestors: [{ type: mongoose.Schema.Types.ObjectId, ref: 'StoreLocation' }],
  type: { type: String, enum: LOCATION_TYPES, required: true },
  /** Full store-unique code, upper case (SS01-SH01-B01) */
  code: { type: String, required: true, trim: true, uppercase: true },
  /** Display name (Sub-Store-01, Shelf No. 01); falls back to code */
  name: { type: String, trim: true, default: '' },
  description: { type: String, trim: true, default: '' },
  sortOrder: { type: Number, default: 0 },
  /** Optional max units the bin should hold (informational until bin stock is live) */
  capacity: { type: Number, min: 0, default: null },
  isActive: { type: Boolean, default: true },
  legacy: {
    rack: { type: String, trim: true, default: '' },
    shelf: { type: String, trim: true, default: '' },
    bin: { type: String, trim: true, default: '' }
  },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

locationSchema.index({ store: 1, code: 1 }, { unique: true });
locationSchema.index({ store: 1, parent: 1, sortOrder: 1 });
locationSchema.index({ ancestors: 1 });

locationSchema.statics.LOCATION_TYPES = LOCATION_TYPES;

/** Allowed child types: deeper levels only (Area → Rack/Shelf/Bin, Rack → Shelf/Bin, Shelf → Bin). */
locationSchema.statics.allowedChildTypes = function (parentType) {
  if (!parentType) return LOCATION_TYPES.slice();
  const idx = LOCATION_TYPES.indexOf(parentType);
  return idx < 0 ? [] : LOCATION_TYPES.slice(idx + 1);
};

/** Nest a flat list (sorted) into a tree: [{ ...loc, children: [...] }] */
locationSchema.statics.buildTree = function (rows = []) {
  const byId = new Map();
  rows.forEach((r) => byId.set(String(r._id), { ...r, children: [] }));
  const roots = [];
  byId.forEach((node) => {
    const pid = node.parent ? String(node.parent) : null;
    if (pid && byId.has(pid)) byId.get(pid).children.push(node);
    else roots.push(node);
  });
  const sortRec = (list) => {
    list.sort((a, b) => (a.sortOrder - b.sortOrder) || String(a.code).localeCompare(String(b.code), undefined, { numeric: true }));
    list.forEach((n) => sortRec(n.children));
  };
  sortRec(roots);
  return roots;
};

module.exports = mongoose.model('StoreLocation', locationSchema);

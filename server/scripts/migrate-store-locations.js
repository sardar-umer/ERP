/**
 * Location Master — copy every store's old racks / shelves / bins (Store.racks) into StoreLocation rows.
 * Safe to run more than once: a code that already exists in the store is kept, not duplicated.
 * Usage:
 *   node server/scripts/migrate-store-locations.js --dry-run     (report only)
 *   node server/scripts/migrate-store-locations.js               (apply)
 * Uses MONGODB_URI in production (NODE_ENV=production), otherwise MONGODB_URI_LOCAL.
 *
 * Codes: rack = its rack code; shelf = RACK-SHELF; bin = RACK-SHELF-BIN — unless the old code already
 * starts with its parent's code (then it is kept as typed). Each row keeps the old text in `legacy`
 * so GRN / SIN / stock rows that only carry rack/shelf/bin strings can be linked to it in Phase 2.
 * Store.racks itself is left untouched.
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });
const mongoose = require('mongoose');

const DRY = process.argv.includes('--dry-run');
const uri = process.env.NODE_ENV === 'production' ? process.env.MONGODB_URI : (process.env.MONGODB_URI_LOCAL || process.env.MONGODB_URI);

const seg = (s) => String(s ?? '').trim().toUpperCase().replace(/\s+/g, '');
const childCode = (parentCode, own) => {
  const c = seg(own);
  if (!parentCode) return c;
  return c.startsWith(`${parentCode}-`) ? c : `${parentCode}-${c}`;
};

(async () => {
  await mongoose.connect(uri, uri.includes(':27018') ? { directConnection: true } : {});
  const Store = require('../models/procurement/Store');
  const StoreLocation = require('../models/procurement/StoreLocation');

  const stores = await Store.find({ 'racks.0': { $exists: true } }).select('name code racks').lean();
  let created = 0;
  let existing = 0;
  const problems = [];

  const ensure = async (store, parent, type, code, legacy, sortOrder, isActive, description) => {
    const found = await StoreLocation.findOne({ store: store._id, code }).lean();
    if (found) {
      if (String(found.parent || '') !== String(parent?._id || '')) {
        problems.push(`${store.code} ${code}: already exists under a different parent — left as is`);
      }
      existing += 1;
      return found;
    }
    created += 1;
    const doc = {
      _id: new mongoose.Types.ObjectId(),
      store: store._id,
      parent: parent?._id || null,
      ancestors: parent ? [...(parent.ancestors || []), parent._id] : [],
      type,
      code,
      name: '',
      description: description || '',
      sortOrder,
      isActive: isActive !== false && (parent ? parent.isActive !== false : true),
      legacy
    };
    if (!DRY) await StoreLocation.create(doc);
    return doc;
  };

  for (const store of stores) {
    const before = created;
    for (const [ri, rack] of (store.racks || []).entries()) {
      if (!seg(rack.rackCode)) { problems.push(`${store.code}: rack #${ri + 1} has no code — skipped`); continue; }
      const rackCode = seg(rack.rackCode);
      const r = await ensure(store, null, 'rack', rackCode, { rack: rack.rackCode, shelf: '', bin: '' }, ri + 1, rack.isActive, rack.description);
      for (const [si, shelf] of (rack.shelves || []).entries()) {
        if (!seg(shelf.shelfCode)) { problems.push(`${store.code} ${rackCode}: shelf #${si + 1} has no code — skipped`); continue; }
        const shelfCode = childCode(r.code, shelf.shelfCode);
        const s = await ensure(store, r, 'shelf', shelfCode, { rack: rack.rackCode, shelf: shelf.shelfCode, bin: '' }, si + 1, shelf.isActive, shelf.description);
        for (const [bi, bin] of (shelf.bins || []).entries()) {
          if (!seg(bin.binCode)) { problems.push(`${store.code} ${shelfCode}: bin #${bi + 1} has no code — skipped`); continue; }
          const binCode = childCode(s.code, bin.binCode);
          await ensure(store, s, 'bin', binCode, { rack: rack.rackCode, shelf: shelf.shelfCode, bin: bin.binCode }, bi + 1, bin.isActive, bin.description);
        }
      }
    }
    console.log(`${store.code} ${store.name}: ${created - before} new location(s)`);
  }

  console.log(`\n${DRY ? '[dry run] would create' : 'Created'} ${created}, already there ${existing}, stores with racks ${stores.length}`);
  if (problems.length) console.log(`\nNotes:\n- ${problems.join('\n- ')}`);
  await mongoose.disconnect();
})().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});

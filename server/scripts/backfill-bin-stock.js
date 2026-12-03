/**
 * Bin stock — put existing stock into Location Master bins where the old rack / shelf / bin text says where it is.
 * Run AFTER migrate-store-locations.js. Safe to run more than once: a store + project + item that already has
 * bin stock is skipped. Usage:
 *   node server/scripts/backfill-bin-stock.js --dry-run     (report only)
 *   node server/scripts/backfill-bin-stock.js               (apply)
 * Uses MONGODB_URI in production (NODE_ENV=production), otherwise MONGODB_URI_LOCAL.
 *
 * Source: StockQuant.location (the bin the last GRN named for that store + project + item). Matched to a
 * StoreLocation of the same store by its `legacy` rack/shelf/bin text, or by code (text that already is a code).
 * Quantity: the store + project ledger balance (never more). Stock whose text matches nothing stays "No bin".
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });
const mongoose = require('mongoose');

const DRY = process.argv.includes('--dry-run');
const uri = process.env.NODE_ENV === 'production' ? process.env.MONGODB_URI : (process.env.MONGODB_URI_LOCAL || process.env.MONGODB_URI);
const norm = (s) => String(s ?? '').trim().toUpperCase().replace(/\s+/g, '');

(async () => {
  await mongoose.connect(uri, uri.includes(':27018') ? { directConnection: true } : {});
  require('../models/procurement/Inventory');
  const StockQuant = require('../models/procurement/StockQuant');
  const StockTransaction = require('../models/procurement/StockTransaction');
  const StoreLocation = require('../models/procurement/StoreLocation');
  const BinStock = require('../models/procurement/BinStock');

  const quants = await StockQuant.find({
    onHandQuantity: { $gt: 0 },
    $or: [{ 'location.rack': { $nin: ['', null] } }, { 'location.shelf': { $nin: ['', null] } }, { 'location.bin': { $nin: ['', null] } }]
  }).populate('item', 'itemCode name').lean();

  const locCache = new Map();
  const storeLocs = async (storeId) => {
    const k = String(storeId);
    if (!locCache.has(k)) {
      const rows = await StoreLocation.find({ store: storeId, isActive: true }).lean();
      const parents = new Set(rows.filter((r) => r.parent).map((r) => String(r.parent)));
      locCache.set(k, rows.map((r) => ({ ...r, leaf: !parents.has(String(r._id)) })));
    }
    return locCache.get(k);
  };

  let placed = 0;
  let skipped = 0;
  const unmatched = [];
  for (const q of quants) {
    const label = `${q.item?.itemCode || q.item?._id} ${q.item?.name || ''}`.trim();
    const text = `${q.location.rack || ''}/${q.location.shelf || ''}/${q.location.bin || ''}`;
    if (await BinStock.exists({ store: q.store, project: q.project, item: q.item?._id || q.item })) { skipped += 1; continue; }

    const locs = await storeLocs(q.store);
    const want = { rack: norm(q.location.rack), shelf: norm(q.location.shelf), bin: norm(q.location.bin) };
    const legacyMatch = locs.find((l) => l.leaf
      && norm(l.legacy?.rack) === want.rack && norm(l.legacy?.shelf) === want.shelf && norm(l.legacy?.bin) === want.bin);
    const codeMatch = locs.find((l) => l.leaf && [want.bin, want.shelf, want.rack].filter(Boolean)[0] === l.code);
    const loc = legacyMatch || codeMatch;
    if (!loc) { unmatched.push(`${label}: "${text}" matches no bin in its store`); continue; }

    const balance = await StockTransaction.getBalance(q.store, q.project, q.item?._id || q.item);
    const qty = Math.min(Number(q.onHandQuantity) || 0, Number(balance) || 0);
    if (!(qty > 0)) { unmatched.push(`${label}: ledger balance is ${balance} — nothing to place`); continue; }
    console.log(`${label}: ${qty} → ${loc.code}`);
    if (!DRY) {
      await BinStock.updateOne(
        { store: q.store, project: q.project, item: q.item?._id || q.item, location: loc._id },
        { $set: { quantity: qty } },
        { upsert: true }
      );
    }
    placed += 1;
  }

  console.log(`\n${DRY ? '[dry run] would place' : 'Placed'} ${placed}; already had bin stock ${skipped}; not placed ${unmatched.length}`);
  if (unmatched.length) console.log(`\nStays "No bin":\n- ${unmatched.join('\n- ')}`);
  await mongoose.disconnect();
})().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});

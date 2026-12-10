/**
 * Deal 535 was entered as two purchase records, but the import linked all 8 transfers to LP-025:
 *   LP-025  Naveed Abbas        23-17-5  ← Inteqal 501/509 (23-7-5) + 465 (0-10-0)          = 23-17-5
 *   LP-128  Muhammad Rabnawaz   59-17-2  ← Inteqal 493, 502, 618, 497, 494, 606             = 59-17-2
 * This moves the 6 transfers to LP-128 and sets each transfer's "purchase area" to its own record's area.
 * Payments are already right (all 8 on LP-128 = its amount 227,472,222).
 *
 * It also lists (read-only) other deals with several purchase records whose transfer area does not add up per
 * record, for review.
 *
 *   node server/scripts/fix-deal-535-transfers.js                 dry run (MONGODB_URI)
 *   node server/scripts/fix-deal-535-transfers.js --prod          dry run on production through the SSH tunnel
 *   node server/scripts/fix-deal-535-transfers.js --prod --apply  write
 */
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const PLAN = { 'LP-025': ['501/509', '465'], 'LP-128': ['493', '502', '618', '497', '494', '606'] };

const uri = () => {
  if (!args.includes('--prod')) { require('dotenv').config(); return process.env.MONGODB_URI; }
  const text = fs.readFileSync(path.join(__dirname, '../../.env.production'), 'utf8');
  const u = new URL(text.match(/^MONGODB_URI\s*=\s*(.+)$/m)[1].trim().replace(/^['"]|['"]$/g, ''));
  u.port = '27018'; u.pathname = '/sgc_erp'; u.searchParams.set('directConnection', 'true');
  return u.toString();
};
const toSarsai = (a) => (Number(a?.kanal) || 0) * 180 + (Number(a?.marla) || 0) * 9 + (Number(a?.sarsai) || 0);
const area = (s) => `${Math.floor(s / 180)}-${Math.floor((s % 180) / 9)}-${s % 9}`;

(async () => {
  await mongoose.connect(uri(), { serverSelectionTimeoutMS: 15000 });
  const db = mongoose.connection.db;
  const purchases = await db.collection('landpurchases').find({ dealNo: 535, isActive: true }).toArray();
  const byNo = Object.fromEntries(purchases.map((p) => [p.purchaseNo, p]));
  if (!byNo['LP-025'] || !byNo['LP-128']) throw new Error('Deal 535 records LP-025 / LP-128 not found — nothing changed');
  const transfers = await db.collection('landtransfers')
    .find({ landPurchase: { $in: purchases.map((p) => p._id) }, isActive: true }).toArray();

  console.log(`${APPLY ? 'APPLY' : 'DRY RUN'} — deal 535, ${transfers.length} transfers`);
  const ops = [];
  for (const [no, intiqals] of Object.entries(PLAN)) {
    const p = byNo[no];
    let sum = 0;
    for (const n of intiqals) {
      const t = transfers.find((x) => String(x.intiqalNo).trim() === n);
      if (!t) throw new Error(`Transfer with Inteqal ${n} not found on deal 535 — nothing changed`);
      sum += toSarsai(t.transferArea);
      const moving = String(t.landPurchase) !== String(p._id);
      console.log(`  Inteqal ${n.padEnd(8)} ${area(toSarsai(t.transferArea)).padEnd(9)} ${moving ? `move → ${no}` : `stays on ${no}`}`);
      ops.push({ updateOne: { filter: { _id: t._id }, update: { $set: { landPurchase: p._id, purchaseNo: no, purchaseArea: p.totalArea } } } });
    }
    const target = toSarsai(p.totalArea);
    console.log(`  ${no}: transfers ${area(sum)} vs purchase ${area(target)} ${sum === target ? '✓' : '✗ MISMATCH'}`);
    if (sum !== target) throw new Error(`${no} transfer area does not match its purchase — nothing changed`);
  }
  if (ops.length !== transfers.length) throw new Error(`Plan covers ${ops.length} of ${transfers.length} transfers — nothing changed`);

  if (APPLY) {
    const r = await db.collection('landtransfers').bulkWrite(ops);
    console.log(`Updated ${r.modifiedCount} transfers.`);
  } else {
    console.log('Nothing written. Add --apply to save.');
  }

  // Read-only: other multi-record deals whose transfers don't add up per record
  const multi = await db.collection('landpurchases').aggregate([
    { $match: { isActive: true, dealNo: { $ne: null } } },
    { $group: { _id: '$dealNo', ids: { $push: '$_id' }, n: { $sum: 1 } } },
    { $match: { n: { $gt: 1 }, _id: { $ne: 535 } } }
  ]).toArray();
  const odd = [];
  for (const d of multi) {
    const recs = await db.collection('landpurchases').find({ _id: { $in: d.ids } }).project({ purchaseNo: 1, totalArea: 1 }).toArray();
    const ts = await db.collection('landtransfers').find({ landPurchase: { $in: d.ids }, isActive: true }).project({ landPurchase: 1, transferArea: 1 }).toArray();
    const parts = recs.map((r) => {
      const t = ts.filter((x) => String(x.landPurchase) === String(r._id)).reduce((s, x) => s + toSarsai(x.transferArea), 0);
      return { no: r.purchaseNo, p: toSarsai(r.totalArea), t, n: ts.filter((x) => String(x.landPurchase) === String(r._id)).length };
    });
    const totalP = parts.reduce((s, x) => s + x.p, 0);
    const totalT = parts.reduce((s, x) => s + x.t, 0);
    // Suspicious: one record carries more transfer area than its own purchase while another has none
    if (parts.some((x) => x.t > x.p) && parts.some((x) => x.n === 0)) {
      odd.push(`  Deal ${d._id}: ${parts.map((x) => `${x.no} purchase ${area(x.p)} / transfers ${area(x.t)} (${x.n})`).join('; ')}  [deal total ${area(totalP)} / ${area(totalT)}]`);
    }
  }
  console.log(`\nOther deals with several records that look the same (review, not changed): ${odd.length}`);
  odd.forEach((l) => console.log(l));
  await mongoose.disconnect();
})().catch(async (err) => { console.error(err.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });

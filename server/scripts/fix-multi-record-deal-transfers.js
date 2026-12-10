/**
 * Deals entered as several purchase records (one per seller) where the old import linked ALL the deal's transfers to
 * one record and none to the others (like deal 535). Each transfer is moved to the record whose land it covers,
 * worked out by area: the transfers are split so that every record's transfer area equals its own purchase area.
 *
 * A deal is changed only when that split is certain:
 *   - the deal's transfer area equals its purchase area, and
 *   - there is exactly ONE way to split the transfers so each record matches.
 * A transfer whose seller is the seller of exactly one record of the deal is kept with that record (the person who
 * signs the intiqal is the one who sold that land); this often leaves only one possible split.
 * Anything else (areas don't add up, several possible splits, too many combinations) is listed for the Land team.
 *
 *   node server/scripts/fix-multi-record-deal-transfers.js                     dry run (MONGODB_URI)
 *   node server/scripts/fix-multi-record-deal-transfers.js --prod              dry run on production (SSH tunnel)
 *   node server/scripts/fix-multi-record-deal-transfers.js --prod --apply      write (old links saved to a backup file)
 *   add --deal=241 to work on one deal only
 */
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const ONLY = (args.find((a) => a.startsWith('--deal=')) || '').split('=')[1];

const uri = () => {
  if (!args.includes('--prod')) { require('dotenv').config(); return process.env.MONGODB_URI; }
  const text = fs.readFileSync(path.join(__dirname, '../../.env.production'), 'utf8');
  const u = new URL(text.match(/^MONGODB_URI\s*=\s*(.+)$/m)[1].trim().replace(/^['"]|['"]$/g, ''));
  u.port = '27018'; u.pathname = '/sgc_erp'; u.searchParams.set('directConnection', 'true');
  return u.toString();
};

// Areas in hundredths of a sarsai (1 kanal = 20 marla = 180 sarsai); imported areas carry float noise
const units = (a) => Math.round(((Number(a?.kanal) || 0) * 180 + (Number(a?.marla) || 0) * 9 + (Number(a?.sarsai) || 0)) * 100);
const TOL = 5; // 0.05 sarsai
const area = (u) => {
  const s = u / 100;
  const k = Math.floor(s / 180);
  const m = Math.floor((s - k * 180) / 9);
  const r = Math.round((s - k * 180 - m * 9) * 100) / 100;
  return `${k}-${m}-${r}`;
};

/**
 * All ways (up to 2) to split the transfers into the records so each record's transfers add up to its area.
 * Returns { solutions, complex } — complex when the search gives up.
 */
const splits = (records, transfers, pinOf = () => null) => {
  const items = [...transfers].sort((a, b) => b.u - a.u);
  const order = [...records].sort((a, b) => a.u - b.u); // smallest record first: fewest subsets
  const solutions = [];
  let nodes = 0;
  const LIMIT = 3e6;
  const assign = new Map();

  const fillRecord = (ri, remaining) => {
    if (solutions.length > 1 || nodes > LIMIT) return;
    if (ri === order.length - 1) {
      // Last record takes everything left
      const left = remaining.reduce((s, t) => s + t.u, 0);
      if (Math.abs(left - order[ri].u) <= TOL && remaining.every((t) => !pinOf(t) || pinOf(t) === order[ri].id)) {
        const sol = new Map(assign);
        remaining.forEach((t) => sol.set(t.id, order[ri].id));
        solutions.push(sol);
      }
      return;
    }
    const target = order[ri].u;
    const suffix = [];
    for (let i = remaining.length - 1, s = 0; i >= 0; i -= 1) { s += remaining[i].u; suffix[i] = s; }
    const picked = [];
    const dfs = (i, sum) => {
      if (solutions.length > 1 || nodes > LIMIT) return;
      nodes += 1;
      // Each subset is judged once, when every transfer has been decided (taken or left)
      if (i === remaining.length && Math.abs(sum - target) <= TOL && picked.length) {
        const used = new Set(picked.map((t) => t.id));
        picked.forEach((t) => assign.set(t.id, order[ri].id));
        fillRecord(ri + 1, remaining.filter((t) => !used.has(t.id)));
        picked.forEach((t) => assign.delete(t.id));
      }
      if (i >= remaining.length || sum > target + TOL || sum + suffix[i] < target - TOL) return;
      const pin = pinOf(remaining[i]);
      if (!pin || pin === order[ri].id) {
        picked.push(remaining[i]);
        dfs(i + 1, sum + remaining[i].u);
        picked.pop();
      }
      if (pin !== order[ri].id) dfs(i + 1, sum);
    };
    dfs(0, 0);
  };
  fillRecord(0, items);
  return { solutions, complex: nodes > LIMIT };
};

(async () => {
  await mongoose.connect(uri(), { serverSelectionTimeoutMS: 15000 });
  const db = mongoose.connection.db;
  const match = { isActive: true, dealNo: { $ne: null } };
  if (ONLY) match.dealNo = Number(ONLY);
  const deals = await db.collection('landpurchases').aggregate([
    { $match: match },
    { $group: { _id: '$dealNo', ids: { $push: '$_id' }, n: { $sum: 1 } } },
    { $match: { n: { $gt: 1 } } },
    { $sort: { _id: 1 } }
  ]).toArray();

  const fixed = [];
  const review = [];
  const ops = [];
  const backup = [];
  for (const d of deals) {
    const recs = (await db.collection('landpurchases').find({ _id: { $in: d.ids } })
      .project({ purchaseNo: 1, totalArea: 1, purchaseDate: 1, seller: 1 }).toArray())
      .map((r) => ({ id: String(r._id), _id: r._id, no: r.purchaseNo, u: units(r.totalArea), totalArea: r.totalArea, seller: String(r.seller || '') }));
    const ts = (await db.collection('landtransfers').find({ landPurchase: { $in: d.ids }, isActive: true })
      .project({ landPurchase: 1, purchaseNo: 1, purchaseArea: 1, transferArea: 1, intiqalNo: 1, transferNo: 1, seller: 1 }).toArray())
      .map((t) => ({ id: String(t._id), _id: t._id, on: String(t.landPurchase), u: units(t.transferArea), doc: t }));
    const holding = recs.map((r) => ({ ...r, n: ts.filter((t) => t.on === r.id).length, t: ts.filter((t) => t.on === r.id).reduce((s, t) => s + t.u, 0) }));
    // Same import problem: some record carries more transfer area than its own land while another has no transfers
    const suspicious = holding.some((r) => r.t > r.u + TOL) && holding.some((r) => r.n === 0);
    if (!suspicious) continue;

    const label = `Deal ${d._id}: ${holding.map((r) => `${r.no} ${area(r.u)} (${r.n} transfers, ${area(r.t)})`).join('; ')}`;
    const totalP = recs.reduce((s, r) => s + r.u, 0);
    const totalT = ts.reduce((s, t) => s + t.u, 0);
    if (Math.abs(totalP - totalT) > TOL) {
      review.push(`${label}\n      → deal transfer area ${area(totalT)} ≠ purchase area ${area(totalP)}; cannot split by area`);
      continue;
    }
    // Seller of exactly one record → the transfer belongs to that record
    const recsBySeller = new Map();
    recs.forEach((r) => { if (r.seller) recsBySeller.set(r.seller, [...(recsBySeller.get(r.seller) || []), r.id]); });
    const pinOf = (t) => { const hit = recsBySeller.get(String(t.doc.seller || '')); return hit && hit.length === 1 ? hit[0] : null; };
    const pinned = ts.filter((t) => pinOf(t)).length;
    let { solutions, complex } = splits(recs, ts);
    let how = 'area';
    if (!complex && solutions.length > 1 && pinned) {
      ({ solutions, complex } = splits(recs, ts, pinOf));
      how = `area + seller (${pinned} transfer${pinned === 1 ? '' : 's'} signed by a record's own seller)`;
    }
    if (complex) { review.push(`${label}\n      → too many combinations to be sure`); continue; }
    if (!solutions.length) { review.push(`${label}\n      → no split makes every record's transfers equal its land`); continue; }
    if (solutions.length > 1) { review.push(`${label}\n      → more than one possible split; needs the Land team to say which transfer is whose`); continue; }

    const sol = solutions[0];
    // Cross-check: a transfer signed by one record's own seller must not land on another record
    const clash = ts.filter((t) => pinOf(t) && sol.get(t.id) !== pinOf(t));
    if (clash.length) {
      review.push(`${label}\n      → the area split puts ${clash.map((t) => t.doc.intiqalNo || t.doc.transferNo).join(', ')} away from its own seller's record; needs the Land team`);
      continue;
    }
    const agree = ts.filter((t) => pinOf(t)).length;
    if (agree && how === 'area') how = `area; seller check agrees on ${agree} transfer${agree === 1 ? '' : 's'}`;
    const lines = [];
    recs.forEach((r) => {
      const mine = ts.filter((t) => sol.get(t.id) === r.id);
      lines.push(`      ${r.no.padEnd(7)} ${area(r.u).padEnd(12)} ← ${mine.map((t) => `${t.doc.intiqalNo || t.doc.transferNo}${t.on === r.id ? '' : '*'}`).join(', ') || '(none)'}`);
      mine.forEach((t) => {
        backup.push({ _id: t._id, dealNo: d._id, landPurchase: t.doc.landPurchase, purchaseNo: t.doc.purchaseNo, purchaseArea: t.doc.purchaseArea });
        ops.push({ updateOne: { filter: { _id: t._id }, update: { $set: { landPurchase: r._id, purchaseNo: r.no, purchaseArea: r.totalArea } } } });
      });
    });
    fixed.push(`${label}  [by ${how}]\n${lines.join('\n')}`);
  }

  console.log(`${APPLY ? 'APPLY' : 'DRY RUN'}\n`);
  console.log(`Clean split found — ${fixed.length} deals (* = transfer moves to this record):`);
  fixed.forEach((l) => console.log(`  ${l}`));
  console.log(`\nLeft for the Land team — ${review.length} deals:`);
  review.forEach((l) => console.log(`  ${l}`));

  if (APPLY && ops.length) {
    const file = path.resolve(`land-transfer-links-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(file, JSON.stringify(backup, null, 1));
    const r = await db.collection('landtransfers').bulkWrite(ops);
    console.log(`\nBackup of old links: ${file}\nUpdated ${r.modifiedCount} transfers in ${fixed.length} deals.`);
  } else if (!APPLY) {
    console.log('\nNothing written. Add --apply to save.');
  }
  await mongoose.disconnect();
})().catch(async (err) => { console.error(err.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });

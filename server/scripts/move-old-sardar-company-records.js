/**
 * Finance decided (2026-12-12) that only "Sardar Group of Companies (Private) Limited" owns legacy finance records.
 * Two old, inactive company records — "Sardar Group" and "Sardar Group of Companies" — still carry some vouchers, ledger
 * rows, bills and accounts (the old fallback company used to be "Sardar Group of Companies"). This script moves them to
 * Sardar Group of Companies (Private) Limited.
 *
 *   node server/scripts/move-old-sardar-company-records.js                     dry run on the local database
 *   node server/scripts/move-old-sardar-company-records.js --apply             move them on the local database
 *   node server/scripts/move-old-sardar-company-records.js --prod              dry run on production (SSH tunnel, port 27018)
 *   node server/scripts/move-old-sardar-company-records.js --prod --apply      move them on production
 *   node server/scripts/move-old-sardar-company-records.js [--prod] --undo <file>   put everything back from an undo file
 *
 * What it does
 *  - companyId / payingCompanyId on the old companies → the target company, in every collection.
 *  - An old account whose number the target already has (e.g. 2001 Accounts Payable) cannot move (one number per
 *    company). If both are the same type it is merged: voucher lines, ledger rows and child accounts are pointed at the
 *    target's account, its cached balance is added to the target's, and the old account is made inactive. A clash
 *    with a different type stops the script before anything changes.
 *  - Fiscal periods / petty cash fund codes that would clash also stop it before anything changes.
 *  - Other links to the old companies (e.g. employees' placementCompany) are only listed: those are HR's to change.
 *  - --apply first writes an undo file in server/scripts/output/ and keeps it up to date step by step.
 */
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const PROD = args.includes('--prod');
const UNDO = args.includes('--undo') ? args[args.indexOf('--undo') + 1] : null;

const TARGET_RE = /^\s*sardar\s+group\s+of\s+companies\s*\(\s*(private|pvt\.?)\s*\)\s*(limited|ltd\.?)\s*$/i;
const OLD_RE = /^\s*sardar\s+group(\s+of\s+companies)?\s*$/i; // exactly "Sardar Group" or "Sardar Group of Companies"
const MOVE_FIELDS = ['companyId', 'payingCompanyId'];
const REPORT_FIELDS = ['company', 'placementCompany', 'placementCompanyId', 'targetCompanyId', 'counterpartyCompanyId'];
const SKIP_COLLECTIONS = new Set(['placementcompanies']);
// An account this script already merged stays on the old company, inactive — a re-run leaves it alone
const MERGED_NOTE = /^Merged into /;
const extraFilter = (collection, field) => (collection === 'accounts' && field === 'companyId' ? { description: { $not: MERGED_NOTE } } : {});

const uri = () => {
  if (!PROD) {
    require('dotenv').config({ path: path.join(__dirname, '../../.env.local') });
    require('dotenv').config({ path: path.join(__dirname, '../../.env') });
    return process.env.MONGODB_URI_LOCAL; // never the production URI without --prod
  }
  const text = fs.readFileSync(path.join(__dirname, '../../.env.production'), 'utf8');
  const raw = text.match(/^MONGODB_URI\s*=\s*(.+)$/m)[1].trim().replace(/^['"]|['"]$/g, '');
  const u = new URL(raw);
  u.port = '27018';
  u.pathname = '/sgc_erp';
  u.searchParams.set('directConnection', 'true');
  return u.toString();
};

const oid = (v) => new mongoose.Types.ObjectId(String(v));
const stop = (msg) => { const e = new Error(msg); e.stop = true; throw e; };

/* ─── Undo ──────────────────────────────────────────────────────────────────── */
const undo = async (db, file) => {
  const plan = JSON.parse(fs.readFileSync(file, 'utf8'));
  console.log(`Undo from ${file} (made ${plan.at}, ${plan.database})\n`);
  for (const m of [...plan.moved].reverse()) {
    let n = 0;
    for (const g of m.byOld) {
      const r = await db.collection(m.collection).updateMany(
        { _id: { $in: g.ids.map(oid) }, [m.field]: oid(plan.target._id) }, { $set: { [m.field]: oid(g.old) } });
      n += r.modifiedCount;
    }
    console.log(`  ${m.collection}.${m.field}: ${n} put back`);
  }
  for (const a of [...plan.merged].reverse()) {
    for (const j of a.journalLines) {
      const set = {};
      j.idx.forEach((i) => { set[`lines.${i}.account`] = oid(a.oldAccount); });
      await db.collection('journalentries').updateOne({ _id: oid(j._id) }, { $set: set });
    }
    await db.collection('generalledgers').updateMany({ _id: { $in: a.ledgerRows.map(oid) } }, { $set: { account: oid(a.oldAccount) } });
    await db.collection('accounts').updateMany({ _id: { $in: a.children.map(oid) } }, { $set: { parentAccount: oid(a.oldAccount) } });
    await db.collection('accounts').updateOne({ _id: oid(a.targetAccount) }, { $inc: { balance: -a.balance } });
    await db.collection('accounts').updateOne({ _id: oid(a.oldAccount) }, { $set: { isActive: a.wasActive, balance: a.balance, description: a.oldDescription } });
    console.log(`  account ${a.accountNumber}: ${a.journalLines.length} voucher(s), ${a.ledgerRows.length} ledger row(s) put back`);
  }
  console.log('\nUndo done.');
};

/* ─── Plan / apply ──────────────────────────────────────────────────────────── */
const run = async (db) => {
  const companies = db.collection('placementcompanies');
  const targets = (await companies.find({}).project({ name: 1, isActive: 1 }).toArray()).filter((c) => TARGET_RE.test(c.name || ''));
  const target = targets.find((c) => c.isActive !== false) || targets[0];
  if (!target) stop('Sardar Group of Companies (Private) Limited not found.');
  if (targets.length > 1) stop(`More than one company matches the target name: ${targets.map((c) => `${c._id} ${c.name}`).join(', ')}`);
  const olds = (await companies.find({ _id: { $ne: target._id } }).project({ name: 1, isActive: 1 }).toArray()).filter((c) => OLD_RE.test(c.name || ''));
  console.log(`Target: ${target._id}  ${target.name}`);
  olds.forEach((c) => console.log(`Old:    ${c._id}  ${c.name}${c.isActive === false ? '  (inactive)' : ''}`));
  if (!olds.length) { console.log('\nNo old company records found. Nothing to do.'); return; }
  const activeOld = olds.filter((c) => c.isActive !== false);
  if (activeOld.length) console.log(`\nNOTE: ${activeOld.map((c) => c.name).join(', ')} is still active. Its records move all the same.`);
  const oldIds = olds.map((c) => c._id);
  const nameOf = (id) => olds.find((c) => String(c._id) === String(id))?.name || String(id);

  // What points at the old companies
  const collections = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name).filter((n) => !n.startsWith('system.')).sort();
  const toMove = [];
  const reportOnly = [];
  console.log('\nRecords on the old companies:');
  for (const name of collections) {
    if (SKIP_COLLECTIONS.has(name)) continue;
    const col = db.collection(name);
    for (const field of MOVE_FIELDS) {
      const n = await col.countDocuments({ [field]: { $in: oldIds }, ...extraFilter(name, field) });
      if (n) { toMove.push({ collection: name, field, count: n }); console.log(`  ${name.padEnd(36)} ${field.padEnd(16)} ${String(n).padStart(6)}  → move`); }
    }
    for (const field of REPORT_FIELDS) {
      const n = await col.countDocuments({ [field]: { $in: oldIds } });
      if (n) { reportOnly.push({ collection: name, field, count: n }); console.log(`  ${name.padEnd(36)} ${field.padEnd(16)} ${String(n).padStart(6)}  (not moved: outside Finance)`); }
    }
  }
  if (!toMove.length) { console.log('  none — nothing to move'); return; }

  // Accounts whose number the target already has
  const oldAccounts = await db.collection('accounts').find({ companyId: { $in: oldIds }, ...extraFilter('accounts', 'companyId') }).toArray();
  const merges = [];
  const blocks = [];
  for (const a of oldAccounts) {
    const t = await db.collection('accounts').findOne({ companyId: target._id, accountNumber: a.accountNumber });
    if (!t) continue;
    if (t.type !== a.type) blocks.push(`account ${a.accountNumber}: old "${a.name}" (${a.type}) vs target "${t.name}" (${t.type})`);
    else merges.push({ old: a, target: t });
  }
  // Other unique clashes
  for (const p of await db.collection('fiscalperiods').find({ companyId: { $in: oldIds } }).toArray()) {
    if (await db.collection('fiscalperiods').findOne({ companyId: target._id, year: p.year, month: p.month })) blocks.push(`fiscal period ${p.year}-${p.month} exists on both`);
  }
  for (const f of await db.collection('pettycashfunds').find({ companyId: { $in: oldIds } }).toArray()) {
    if (await db.collection('pettycashfunds').findOne({ companyId: target._id, code: f.code })) blocks.push(`petty cash fund code ${f.code} exists on both`);
  }

  if (merges.length) {
    console.log('\nAccounts the target already has (merged into the target\'s account, old one made inactive):');
    for (const m of merges) {
      const jes = await db.collection('journalentries').countDocuments({ 'lines.account': m.old._id });
      const gls = await db.collection('generalledgers').countDocuments({ account: m.old._id });
      console.log(`  ${m.old.accountNumber} "${m.old.name}" → "${m.target.name}" (${m.target._id}): ${jes} voucher(s), ${gls} ledger row(s), cached balance ${m.old.balance || 0}`);
    }
  }
  if (blocks.length) {
    console.log('\nCannot move automatically — decide these first (nothing was changed):');
    blocks.forEach((b) => console.log(`  ${b}`));
    process.exitCode = 2;
    return;
  }
  if (!APPLY) { console.log('\nDry run: nothing changed. Run again with --apply to move them.'); return; }

  // Undo file, written before the first change and after every step
  const outDir = path.join(__dirname, 'output');
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `move-old-sardar-${PROD ? 'prod' : 'local'}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  const plan = { at: new Date().toISOString(), database: db.databaseName, target: { _id: String(target._id), name: target.name }, olds: olds.map((c) => ({ _id: String(c._id), name: c.name })), merged: [], moved: [] };
  const save = () => fs.writeFileSync(file, JSON.stringify(plan, null, 1));
  save();
  console.log(`\nUndo file: ${file}`);

  // 1. Merge clashing accounts
  for (const m of merges) {
    const jes = await db.collection('journalentries').find({ 'lines.account': m.old._id }).project({ lines: 1 }).toArray();
    const entry = {
      accountNumber: m.old.accountNumber, oldAccount: String(m.old._id), targetAccount: String(m.target._id),
      balance: Number(m.old.balance || 0), wasActive: m.old.isActive !== false, oldDescription: m.old.description || '',
      journalLines: jes.map((j) => ({ _id: String(j._id), idx: j.lines.map((l, i) => (String(l.account) === String(m.old._id) ? i : -1)).filter((i) => i >= 0) })),
      ledgerRows: (await db.collection('generalledgers').find({ account: m.old._id }).project({ _id: 1 }).toArray()).map((g) => String(g._id)),
      children: (await db.collection('accounts').find({ parentAccount: m.old._id }).project({ _id: 1 }).toArray()).map((a) => String(a._id))
    };
    plan.merged.push(entry); save();
    await db.collection('journalentries').updateMany({ 'lines.account': m.old._id }, { $set: { 'lines.$[l].account': m.target._id } }, { arrayFilters: [{ 'l.account': m.old._id }] });
    await db.collection('generalledgers').updateMany({ account: m.old._id }, { $set: { account: m.target._id } });
    await db.collection('accounts').updateMany({ parentAccount: m.old._id }, { $set: { parentAccount: m.target._id } });
    await db.collection('accounts').updateOne({ _id: m.target._id }, { $inc: { balance: entry.balance } });
    await db.collection('accounts').updateOne({ _id: m.old._id }, { $set: {
      isActive: false, balance: 0,
      description: `Merged into ${m.target.accountNumber} ${m.target.name} of ${target.name} on ${plan.at.slice(0, 10)}${m.old.description ? ` — ${m.old.description}` : ''}`
    } });
    console.log(`  merged account ${m.old.accountNumber}: ${entry.journalLines.length} voucher(s), ${entry.ledgerRows.length} ledger row(s)`);
  }
  const mergedIds = merges.map((m) => m.old._id);

  // 2. Move companyId / payingCompanyId (merged accounts stay on the old company, inactive)
  for (const t of toMove) {
    const col = db.collection(t.collection);
    const q = { [t.field]: { $in: oldIds }, ...extraFilter(t.collection, t.field), ...(t.collection === 'accounts' && t.field === 'companyId' ? { _id: { $nin: mergedIds } } : {}) };
    const docs = await col.find(q).project({ _id: 1, [t.field]: 1 }).toArray();
    if (!docs.length) continue;
    const byOld = oldIds.map((id) => ({ old: String(id), ids: docs.filter((d) => String(d[t.field]) === String(id)).map((d) => String(d._id)) })).filter((g) => g.ids.length);
    plan.moved.push({ collection: t.collection, field: t.field, byOld }); save();
    const r = await col.updateMany({ _id: { $in: docs.map((d) => d._id) } }, { $set: { [t.field]: target._id } });
    console.log(`  ${t.collection}.${t.field}: ${r.modifiedCount} moved (${byOld.map((g) => `${g.ids.length} from ${nameOf(g.old)}`).join(', ')})`);
  }
  console.log(`\nDone. Keep the undo file; to reverse: node server/scripts/move-old-sardar-company-records.js${PROD ? ' --prod' : ''} --undo "${file}"`);
  if (reportOnly.length) console.log('Not moved (outside Finance): ' + reportOnly.map((r) => `${r.count} ${r.collection}.${r.field}`).join(', '));
};

(async () => {
  await mongoose.connect(uri(), { serverSelectionTimeoutMS: 15000 });
  const db = mongoose.connection.db;
  console.log(`${PROD ? 'PRODUCTION' : `Database ${db.databaseName}`} — ${UNDO ? 'UNDO' : APPLY ? 'APPLY' : 'dry run (add --apply to move)'}\n`);
  if (UNDO) await undo(db, UNDO); else await run(db);
  await mongoose.disconnect();
})().catch(async (e) => {
  console.error(e.stop ? `Stopped: ${e.message}` : e);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});

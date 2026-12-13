/**
 * One-time move (Dec 2026): Taj Utilities & charges receivables into Taj Residencia's books.
 *
 * Property-invoice receivables (module 'taj_utilities') were posted with no company, so they landed on
 * Sardar Group of Companies (Private) Limited's accounts or on old accounts with no company. This moves:
 *   - journal entries (module taj_utilities, no company)  → companyId Taj Residencia, each line to Taj's
 *     account with the same number (4000 → Taj 4001 Sales Revenue: Taj has no 4000)
 *   - their general ledger rows                           → same company / account change
 *   - entries referencing those receivables (other modules, e.g. reversals) are reported, not moved
 *   - accounts receivable records (module taj_utilities, no company) → companyId Taj Residencia
 *   - account balances                                    → each moved line's (debit − credit) leaves the
 *     old account and is added to the Taj account
 * Nothing of any other company is touched: the script stops if a selected entry has a company, or if a
 * line sits on an account of any company other than SGC (Pvt) Ltd / no company.
 *
 * Usage:
 *   node server/scripts/moveTajReceivablesToTajResidencia.js --uri <mongodb uri> [--direct] [--write] [--backup-dir <dir>]
 * Without --write it is a dry run.
 */
const path = require('path');
const fs = require('fs');
const mongoose = require('mongoose');

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : null;
};
const URI = arg('--uri');
const WRITE = process.argv.includes('--write');
const DIRECT = process.argv.includes('--direct');
const BACKUP_DIR = arg('--backup-dir') || path.join(__dirname, '..', '..', 'prod-backups');
const MODULE = 'taj_utilities';
const SGC_NAME = /^\s*sardar group of companies \(private\) limited\s*$/i;
const TAJ_NAME = /^\s*taj residencia\s*$/i;
const NUMBER_MAP = { '4000': '4001' };
const noCompany = { $in: [null] }; // matches null and missing

const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-PK');

(async () => {
  if (!URI) throw new Error('--uri is required');
  await mongoose.connect(URI, { serverSelectionTimeoutMS: 15000, ...(DIRECT ? { directConnection: true } : {}) });
  const db = mongoose.connection.db;
  const C = (n) => db.collection(n);

  const taj = await C('placementcompanies').findOne({ name: TAJ_NAME });
  const sgc = await C('placementcompanies').findOne({ name: SGC_NAME });
  if (!taj || !sgc) throw new Error(`company not found: taj=${Boolean(taj)} sgc=${Boolean(sgc)}`);
  const TAJ = String(taj._id);
  const SGC = String(sgc._id);
  console.log(`Taj Residencia ${TAJ} | SGC (Pvt) Ltd ${SGC} | ${WRITE ? 'WRITE' : 'DRY RUN'}`);

  // 1. Entries
  const otherCompany = await C('journalentries').countDocuments({ module: MODULE, companyId: { $nin: [null, taj._id] } });
  if (otherCompany) throw new Error(`${otherCompany} ${MODULE} entries belong to another company — stopping`);
  const already = await C('journalentries').countDocuments({ module: MODULE, companyId: taj._id });
  const jes = await C('journalentries').find({ module: MODULE, companyId: noCompany }).toArray();
  console.log(`entries to move: ${jes.length} (already in Taj: ${already})`);

  // 2. Account mapping
  const accIds = [...new Set(jes.flatMap((j) => (j.lines || []).map((l) => String(l.account))))];
  const accs = await C('accounts').find({ _id: { $in: accIds.map((id) => new mongoose.Types.ObjectId(id)) } }).toArray();
  const accById = new Map(accs.map((a) => [String(a._id), a]));
  const tajAccs = await C('accounts').find({ companyId: taj._id }).toArray();
  const tajByNumber = new Map();
  tajAccs.forEach((a) => { if (!tajByNumber.has(a.accountNumber) || a.isActive !== false) tajByNumber.set(a.accountNumber, a); });
  const map = new Map(); // old account id → Taj account
  for (const id of accIds) {
    const a = accById.get(id);
    if (!a) throw new Error(`account ${id} not found`);
    const owner = a.companyId ? String(a.companyId) : null;
    if (owner === TAJ) { map.set(id, a); continue; }
    if (owner !== null && owner !== SGC) throw new Error(`line on account ${a.accountNumber} ${a.name} of another company (${owner}) — stopping`);
    const num = NUMBER_MAP[a.accountNumber] || a.accountNumber;
    const target = tajByNumber.get(num);
    if (!target) throw new Error(`Taj Residencia has no account ${num} (for ${a.accountNumber} ${a.name})`);
    map.set(id, target);
  }
  console.log('\naccount mapping:');
  for (const id of accIds) {
    const a = accById.get(id); const t = map.get(id);
    console.log(`  ${a.accountNumber} ${a.name} [${a.companyId ? (String(a.companyId) === SGC ? 'SGC' : 'Taj') : 'no company'}] → Taj ${t.accountNumber} ${t.name}`);
  }

  // 3. Planned changes
  const delta = new Map(); // account id → balance change
  const add = (id, v) => delta.set(id, (delta.get(id) || 0) + v);
  let dr = 0; let cr = 0;
  const jeOps = jes.map((j) => {
    const lines = (j.lines || []).map((l) => {
      const t = map.get(String(l.account));
      if (j.status === 'posted' && String(t._id) !== String(l.account)) {
        const eff = (Number(l.debit) || 0) - (Number(l.credit) || 0);
        add(String(l.account), -eff);
        add(String(t._id), eff);
      }
      dr += Number(l.debit) || 0; cr += Number(l.credit) || 0;
      return { ...l, account: t._id };
    });
    return { updateOne: { filter: { _id: j._id, companyId: noCompany }, update: { $set: { companyId: taj._id, lines } } } };
  });
  const jeIds = jes.map((j) => j._id);
  const gls = await C('generalledgers').find({ journalEntry: { $in: jeIds } }).toArray();
  const glOps = gls.map((g) => {
    const t = map.get(String(g.account));
    if (!t) throw new Error(`ledger row ${g._id} on unmapped account ${g.account}`);
    return { updateOne: { filter: { _id: g._id }, update: { $set: { companyId: taj._id, account: t._id } } } };
  });
  const arOther = await C('accountsreceivables').countDocuments({ module: MODULE, companyId: { $nin: [null, taj._id] } });
  if (arOther) throw new Error(`${arOther} ${MODULE} receivables belong to another company — stopping`);
  const ars = await C('accountsreceivables').find({ module: MODULE, companyId: noCompany }).toArray();
  const arOps = ars.map((r) => {
    const set = { companyId: taj._id };
    if ((r.lineItems || []).some((li) => li.account)) {
      set.lineItems = r.lineItems.map((li) => (li.account && map.get(String(li.account)) ? { ...li, account: map.get(String(li.account))._id } : li));
    }
    return { updateOne: { filter: { _id: r._id, companyId: noCompany }, update: { $set: set } } };
  });
  // Entries of other modules that point at these receivables (e.g. a reversal posted under 'general')
  const others = await C('journalentries').countDocuments({ referenceId: { $in: ars.map((r) => r._id) }, module: { $ne: MODULE } });

  console.log(`\nentries ${jeOps.length} (debits ${fmt(dr)} = credits ${fmt(cr)}), ledger rows ${glOps.length}, receivables ${arOps.length}`);
  if (others) console.log(`NOTE: ${others} entries of other modules reference these receivables — not moved, check by hand`);
  if (Math.abs(dr - cr) > 1) throw new Error('moved lines do not balance — stopping');

  console.log('\nbalance changes:');
  const touched = await C('accounts').find({ _id: { $in: [...delta.keys()].map((id) => new mongoose.Types.ObjectId(id)) } }).toArray();
  touched.forEach((a) => {
    const d = delta.get(String(a._id)) || 0;
    const who = !a.companyId ? 'no company' : String(a.companyId) === SGC ? 'SGC' : String(a.companyId) === TAJ ? 'Taj' : String(a.companyId);
    console.log(`  ${who} ${a.accountNumber} ${a.name}: ${fmt(a.balance)} → ${fmt((Number(a.balance) || 0) + d)} (${d >= 0 ? '+' : ''}${fmt(d)})`);
  });

  if (!WRITE) { console.log('\nDRY RUN — nothing written'); await mongoose.disconnect(); return; }

  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const file = path.join(BACKUP_DIR, `taj_receivables_move_backup_${Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify({ journalEntries: jes, generalLedgers: gls, receivables: ars, accounts: touched }));
  console.log(`\nbackup: ${file}`);

  const chunk = async (coll, ops) => { for (let i = 0; i < ops.length; i += 500) await C(coll).bulkWrite(ops.slice(i, i + 500), { ordered: false }); };
  await chunk('journalentries', jeOps);
  await chunk('generalledgers', glOps);
  await chunk('accountsreceivables', arOps);
  await C('accounts').bulkWrite([...delta.entries()].filter(([, d]) => Math.abs(d) > 0.004)
    .map(([id, d]) => ({ updateOne: { filter: { _id: new mongoose.Types.ObjectId(id) }, update: { $inc: { balance: Math.round(d * 100) / 100 } } } })));

  const left = await C('journalentries').countDocuments({ module: MODULE, companyId: noCompany });
  const leftAr = await C('accountsreceivables').countDocuments({ module: MODULE, companyId: noCompany });
  console.log(`written. Left without company: entries ${left}, receivables ${leftAr}`);
  await mongoose.disconnect();
})().catch(async (e) => { console.error('ERR', e.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });

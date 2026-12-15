/**
 * Back-posting of older Taj records, the same work as "Older records" on the Banks screen (server/utils/tajFinanceBackfill.js). Brings Taj Residencia's books in line with Taj:
 *
 *  1. bills      every Taj bill's receivable at its OWN charges (+ arrears brought forward on a property's first
 *                bill): one correction entry per bill for the difference against what is booked (per account,
 *                dated on the bill), a new booking for bills never booked, and receivables whose Taj bill no
 *                longer exists (or duplicates) reversed to zero. Re-running books nothing twice: the difference
 *                is worked out against everything already booked on the receivable.
 *  2. deposits   past deposits without a booking  → Dr bank (Taj bank mapping), Cr Resident Advances
 *                (a deposit restored after an invoice was deleted never touches a bank: see tajFinancePosting)
 *  3. payments   past bill payments               → Dr Resident Advances, Cr Accounts Receivable (+ surcharge)
 *  4. transfers  past resident-to-resident transfers
 *  5. receipts   past Receipts-screen / BankIslami receipts → Dr bank, Cr Accounts Receivable
 * Steps 2–5 use the same code as live posting; a deposit on an unmapped bank is left "waiting" for Post pending.
 *
 * Usage:
 *   node server/scripts/tajFinanceBackfill.js --uri <mongodb uri> [--direct] [--write] [--only bills,deposits,...] [--limit N]
 * Without --write it is a dry run (nothing written).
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
const fmt = (n) => (Math.round((Number(n) || 0) * 100) / 100).toLocaleString('en-PK');

const loadModels = (dir) => fs.readdirSync(dir).forEach((f) => {
  const p = path.join(dir, f);
  if (fs.statSync(p).isDirectory()) loadModels(p);
  else if (f.endsWith('.js')) { try { require(p); } catch (e) { /* not a model */ } }
});

(async () => {
  if (!URI) throw new Error('--uri is required');
  await mongoose.connect(URI, { serverSelectionTimeoutMS: 15000, ...(DIRECT ? { directConnection: true } : {}) });
  loadModels(path.join(__dirname, '..', 'models'));
  const { runBackfill, STEPS } = require('../utils/tajFinanceBackfill');
  const only = arg('--only') ? String(arg('--only')).split(',').map((s) => s.trim()).filter((s) => STEPS.includes(s)) : STEPS;
  const user = await mongoose.model('User').findOne({ role: { $in: ['super_admin', 'developer'] } }).select('_id').lean();
  console.log(`${WRITE ? 'WRITE' : 'DRY RUN'} | steps: ${only.join(', ')}\n`);
  const r = await runBackfill({
    write: WRITE, only, limit: Number(arg('--limit')) || 0, userId: user?._id,
    onProgress: async (step, done, total) => { if (done && done % 1000 === 0) console.log(`  ${step} ${done}/${total}…`); }
  });
  if (r.bills) {
    const b = r.bills;
    console.log(`Bills ${b.bills}: already right ${b.right}, corrected ${b.corrected}, never booked ${b.neverBooked}, bill gone ${b.gone}, duplicate ${b.duplicates}`);
    console.log(`  billed to the receivable: ${fmt(b.receivableNow)} → ${fmt(b.receivableAfter)} (brought forward ${fmt(b.broughtForward)})`);
  }
  STEPS.slice(1).filter((s) => r[s]).forEach((s) => {
    const t = r[s];
    console.log(`${s}: ${t.count} (${fmt(t.amount)}) → booked ${t.posted.count}, waiting ${t.waiting.count}, failed ${t.failed.count}, not booked ${t.skipped.count}`);
    Object.entries(t.reasons).sort((a, b) => b[1].count - a[1].count).slice(0, 8).forEach(([why, n]) => console.log(`     ${n.count} (${fmt(n.amount)}) × ${why}`));
  });
  r.errors.forEach((e) => console.log(`  ! ${e}`));
  console.log('\nFinance vs Taj:');
  r.check.rows.forEach((x) => console.log(`  ${x.label}: Finance ${fmt(x.finance)} | Taj ${fmt(x.taj)} | difference ${fmt(x.difference)}`));
  r.check.notes.forEach((n) => console.log(`  note: ${n}`));
  if (!WRITE) console.log('\nDRY RUN — nothing written');
  await mongoose.disconnect();
})().catch(async (e) => { console.error('ERR', e); await mongoose.disconnect().catch(() => {}); process.exit(1); });

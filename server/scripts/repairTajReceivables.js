/**
 * One-time tidy-up of Finance's Taj receivables after the older records were posted (Dec 2026).
 * Taj Utilities records are read, never changed (only the booking reference of a re-booked payment in step 1).
 *
 *  1. surcharge   bill payments booked with a late surcharge the bill does not have: reversed and booked again on the same date
 *  2. residents   suspense deposits counted on the new resident and still missing on suspense: moved back to the
 *                 right resident inside Resident Advances (the account's total does not change)
 *  3. settle      every payment put on the bill it paid, then the older ones (server/utils/tajReceivableSettlement.js);
 *                 status and ageing refreshed. No journal entry.
 *
 * Usage: node server/scripts/repairTajReceivables.js --uri <mongodb uri> [--direct] [--write]
 * Without --write nothing is written. Safe to run again: a second run finds nothing to do.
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
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const fmt = (n) => r2(n).toLocaleString('en-PK');
const M = (n) => mongoose.model(n);

const loadModels = (dir) => fs.readdirSync(dir).forEach((f) => {
  const p = path.join(dir, f);
  if (fs.statSync(p).isDirectory()) loadModels(p);
  else if (f.endsWith('.js')) { try { require(p); } catch (e) { /* not a model */ } }
});

(async () => {
  if (!URI) throw new Error('--uri is required');
  await mongoose.connect(URI, { serverSelectionTimeoutMS: 15000, autoIndex: false, autoCreate: false, ...(DIRECT ? { directConnection: true } : {}) });
  loadModels(path.join(__dirname, '..', 'models'));
  const TF = require('../utils/tajFinancePosting');
  const FinanceHelper = require('../utils/financeHelper');
  const { settleAll } = require('../utils/tajReceivableSettlement');
  const { getTajResidenciaCompanyId } = require('../utils/tajCompany');
  const user = await M('User').findOne({ role: { $in: ['super_admin', 'developer'] } }).select('_id').lean();
  console.log(WRITE ? 'WRITE\n' : 'DRY RUN\n');

  const companyId = await getTajResidenciaCompanyId();
  const account = async (q) => {
    const a = await M('Account').findOne({ companyId, ...q }).select('_id').lean();
    if (!a) throw new Error(`Taj Residencia account not found: ${JSON.stringify(q)}`);
    return String(a._id);
  };
  const surAcc = await account({ name: /^late payment surcharge/i });
  const advAcc = await account({ name: /^resident advances/i });

  const txs = await M('TajTransaction').find({ 'financePosting.status': 'posted' }).lean();
  const entries = await M('JournalEntry').find({ module: 'taj_utilities', status: 'posted', 'lines.account': advAcc })
    .select('date entryNumber lines.account lines.debit lines.credit lines.party').lean();
  const entryById = new Map(entries.map((e) => [String(e._id), e]));
  const invoices = new Map((await M('PropertyInvoice').find({}).lean()).map((i) => [String(i._id), i]));

  // 1. Surcharge
  let fixed = 0;
  for (const tx of txs.filter((t) => t.transactionType === 'bill_payment')) {
    const invoice = invoices.get(String(tx.referenceId));
    const found = invoice ? TF.paymentOf(invoice, tx) : null;
    const je = entryById.get(String(tx.financePosting.journalEntry));
    if (!found || !je) continue;
    const booked = r2(je.lines.filter((l) => String(l.account) === surAcc).reduce((t, l) => t + (l.credit || 0), 0));
    const right = r2(Math.min(found.surcharge, tx.amount));
    if (booked === right) continue;
    fixed += 1;
    console.log(`1. ${je.entryNumber} ${invoice.invoiceNumber}: payment ${fmt(tx.amount)}, surcharge booked ${fmt(booked)} → ${fmt(right)}`);
    if (!WRITE) continue;
    await TF.reverseEntry(je._id, { reason: 'surcharge booked twice', userId: user?._id, date: je.date });
    await M('TajTransaction').updateOne({ _id: tx._id }, { $unset: { financePosting: 1 } });
    const fp = await TF.postBillPayment(tx._id, { userId: tx.createdBy || user?._id, invoice, paymentDate: je.date });
    if (fp?.status !== 'posted') throw new Error(`${invoice.invoiceNumber} was reversed but not booked again: ${fp?.reason}. Press Post pending on the Banks screen`);
  }
  if (!fixed) console.log('1. Surcharges: all right');

  // 2. Resident by resident: what the posted records say against what the advances account says
  const diff = new Map();
  const add = (id, v) => diff.set(String(id), r2((diff.get(String(id)) || 0) + v));
  txs.forEach((t) => {
    if (t.transactionType === 'deposit') add(t.resident, t.amount);
    if (t.transactionType === 'bill_payment') add(t.resident, -t.amount);
    if (t.transactionType === 'transfer') { add(t.resident, -t.amount); add(t.targetResident, t.amount); }
  });
  entries.forEach((e) => e.lines.filter((l) => String(l.account) === advAcc).forEach((l) => add(l.party, (l.debit || 0) - (l.credit || 0))));
  const wrong = [...diff.entries()].filter(([, v]) => Math.abs(v) >= 0.01);
  const names = new Map((await M('TajResident').find({ _id: { $in: wrong.map(([id]) => id).filter((id) => mongoose.isValidObjectId(id)) } }).select('name').lean()).map((x) => [String(x._id), x.name || 'Suspense']));
  wrong.forEach(([id, v]) => console.log(`2. ${names.get(id) || id}: advance should be ${fmt(Math.abs(v))} ${v > 0 ? 'higher' : 'lower'}`));
  const off = r2(wrong.reduce((t, [, v]) => t + v, 0));
  if (!wrong.length) console.log('2. Residents: all right');
  else if (Math.abs(off) >= 0.01 || wrong.some(([id]) => !names.has(id))) console.log(`2. Not corrected: the differences do not cancel out (${fmt(off)}) or a resident is missing`);
  else if (WRITE) {
    await FinanceHelper.createAndPostJournalEntry({
      companyId,
      date: new Date(),
      reference: 'TAJ-FIX-RESIDENTS',
      description: 'Taj suspense deposits: advance put on the resident who holds it',
      department: 'general',
      module: 'taj_utilities',
      referenceType: 'adjustment',
      createdBy: user?._id,
      lines: wrong.map(([id, v]) => ({
        account: advAcc, description: `Advance of ${names.get(id)} corrected`, debit: v < 0 ? -v : 0, credit: v > 0 ? v : 0, partyType: 'Customer', party: id
      }))
    });
  }

  // 3. Settle
  const s = await settleAll({ doWrite: WRITE });
  console.log(`3. ${s.records} receivables: ${s.changed} updated (${s.paymentsMoved} with payments moved, the rest status / ageing only)`);
  const line = (b) => `open ${fmt(b.open)}, credits ${fmt(b.credits)} on ${b.creditCount} bills, net ${fmt(b.net)}`;
  console.log(`   before: ${line(s.before)}\n   after:  ${line(s.after)}`);
  if (s.unplaced.length) console.log(`   ${s.unplaced.length} payments (${fmt(s.unplaced.reduce((t, m) => t + m.amount, 0))}) have no bill to go on`);

  const check = await TF.financeCheck();
  console.log('\nFinance vs Taj:');
  check.rows.forEach((x) => console.log(`  ${x.label}: Finance ${fmt(x.finance)} | Taj ${fmt(x.taj)} | difference ${fmt(x.difference)}`));
  check.notes.forEach((n) => console.log(`  • ${n}`));
  if (!WRITE) console.log('\nDRY RUN — nothing written');
  await mongoose.disconnect();
})().catch(async (e) => { console.error('ERR', e); await mongoose.disconnect().catch(() => {}); process.exit(1); });

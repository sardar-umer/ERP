/**
 * One-time correction (Dec 2026): Taj Residencia's receivable account was 36,853 below its unpaid bills.
 *   1. JV-005192 and JV-016465 (bill INV-ELC-2026-11-1018) are dated 15 Jan 2027: moved to the bill's own date      1,353
 *   2. Four test payments of 29 Dec 2025, their bills deleted in Taj: reversed (draft voucher)                      5,500
 *      and their three test cash deposits (21,000) marked "skipped", so "Post pending" never books them
 *   3. Babar Khan (00058), Display Lily Plaza, 15,000 a month: he paid the rent of Dec 2025 and Jan 2026, but the
 *      bills were deleted with the property, so the rent was never booked: Dr 1100 / Cr 4030 (two draft vouchers)    30,000
 * Drafts count only when Sr Manager Accounts and GM Finance have signed. Each is dated as the bill or payment it corrects.
 * His later unpaid bills (110,300, deleted too) are not touched.
 *
 * Usage: node server/scripts/correctTajReceivableGap.js --uri <mongodb uri> [--direct] [--write] [--json <file>]
 * Without --write nothing is written. Safe to run again: what is done already is left alone.
 */
const path = require('path');
const fs = require('fs');
const mongoose = require('mongoose');

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : null;
};
const URI = arg('--uri');
const JSON_OUT = arg('--json');
const WRITE = process.argv.includes('--write');
const DIRECT = process.argv.includes('--direct');
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const M = (n) => mongoose.model(n);
const day = (d) => new Date(new Date(d).getTime() + 5 * 3600000).toISOString().slice(0, 10); // Pakistan date

const WRONG_DATE = { bill: 'INV-ELC-2026-11-1018', entries: ['JV-005192', 'JV-016465'] };
const TEST_PAYMENTS = { 'JV-017666': 2000, 'JV-017667': 2500, 'JV-017668': 500, 'JV-017669': 500 };
const TEST_DEPOSITS = { '69525d348207a0200abc0258': 10000, '695273ba33be42762c73523a': 10000, '6952b35c86fc11fa8755e423': 1000 };
// Bill dates and rent as on the deleted bills (older copy of the database)
const RENT = [
  { entry: 'JV-017836', bill: 'INV-REN-2026-01-1028', month: 'December 2025', date: '2026-01-02', amount: 15000 },
  { entry: 'JV-018264', bill: 'INV-REN-2026-02-1028', month: 'January 2026', date: '2026-02-09', amount: 15000 }
];
const SKIP_REASON = 'Test deposit of 29 Dec 2025, no money was received: never booked in Finance';

const loadModels = (dir) => fs.readdirSync(dir).forEach((f) => {
  const p = path.join(dir, f);
  if (fs.statSync(p).isDirectory()) loadModels(p);
  else if (f.endsWith('.js')) { try { require(p); } catch (e) { /* not a model */ } }
});
const only = (rows, what) => {
  if (rows.length !== 1) throw new Error(`${rows.length} found for ${what}: nothing was written`);
  return rows[0];
};

(async () => {
  if (!URI) throw new Error('--uri is required');
  await mongoose.connect(URI, { serverSelectionTimeoutMS: 15000, socketTimeoutMS: 30000, autoIndex: false, autoCreate: false, ...(DIRECT ? { directConnection: true } : {}) });
  loadModels(path.join(__dirname, '..', 'models'));
  console.log(WRITE ? 'WRITE\n' : 'DRY RUN\n');

  const companyId = await require('../utils/tajCompany').getTajResidenciaCompanyId();
  if (!companyId) throw new Error('Taj Residencia not found');
  const [receivable, advances, rent] = await Promise.all(['1100 Accounts Receivable', '2010 Resident Advances (Taj Utilities)', '4030 Rent Revenue'].map(async (text) => {
    const [, accountNumber, name] = text.match(/^(\S+) (.+)$/);
    return only(await M('Account').find({ companyId, accountNumber, name, isActive: true }).lean(), text);
  }));

  // ── Everything is read and checked before anything is written ──
  const numbers = [...WRONG_DATE.entries, ...Object.keys(TEST_PAYMENTS), ...RENT.map((x) => x.entry)];
  const [entries, bill, deposits, ledgerRows] = await Promise.all([
    M('JournalEntry').find({ companyId, entryNumber: { $in: numbers } }).lean(),
    M('PropertyInvoice').findOne({ invoiceNumber: WRONG_DATE.bill }).select('invoiceDate').lean(),
    M('TajTransaction').find({ _id: { $in: Object.keys(TEST_DEPOSITS) } }).lean(),
    M('GeneralLedger').find({ companyId, entryNumber: { $in: WRONG_DATE.entries } }).select('entryNumber date').lean()
  ]);
  if (!bill) throw new Error(`${WRONG_DATE.bill} not found: nothing was written`);
  const entryOf = (number) => {
    const e = only(entries.filter((x) => x.entryNumber === number), number);
    if (e.status !== 'posted' || e.isReversed) throw new Error(`${number} is ${e.isReversed ? 'reversed' : e.status}: nothing was written`);
    return e;
  };
  const payment = (number, amount) => {
    const e = entryOf(number);
    const dr = only(e.lines.filter((l) => l.debit > 0), `${number} debit`);
    const cr = only(e.lines.filter((l) => l.credit > 0), `${number} credit`);
    if (String(dr.account) !== String(advances._id) || String(cr.account) !== String(receivable._id) || r2(cr.credit) !== amount) {
      throw new Error(`${number} is not Dr 2010 / Cr 1100 of ${amount}: nothing was written`);
    }
    return { entry: e, dr, cr };
  };
  const tests = Object.entries(TEST_PAYMENTS).map(([number, amount]) => payment(number, amount));
  const rents = RENT.map((x) => ({ ...x, ...payment(x.entry, x.amount) }));
  const paidFor = await M('TajTransaction').find({ _id: { $in: [...tests, ...rents].map((x) => x.entry.referenceId) } }).select('referenceId').lean();
  if (paidFor.length !== 6) throw new Error(`${paidFor.length} of 6 Taj payments found: nothing was written`);
  if (await M('PropertyInvoice').countDocuments({ _id: { $in: paidFor.map((x) => x.referenceId) } })) throw new Error('A deleted bill exists again: nothing was written');
  for (const [id, amount] of Object.entries(TEST_DEPOSITS)) {
    const t = only(deposits.filter((x) => String(x._id) === id), `deposit ${id}`);
    if (t.amount !== amount || t.description !== 'ok' || !['pending', 'failed', 'skipped'].includes(t.financePosting?.status)) {
      throw new Error(`Deposit ${id} is not the test deposit waiting to post: nothing was written`);
    }
  }

  const dated = WRONG_DATE.entries.map(entryOf);
  const wrong = dated.filter((e) => day(e.date) !== day(bill.invoiceDate));
  const waiting = deposits.filter((t) => t.financePosting.status !== 'skipped');

  const vouchers = [
    {
      reference: 'TAJ-CORR-TEST-PAYMENTS',
      date: '2025-12-29',
      description: `Reversal of four test payments of 29 December 2025 (${Object.keys(TEST_PAYMENTS).join(', ')}). Their bills were deleted in Taj and no money was received.`,
      lines: tests.flatMap(({ entry, dr, cr }) => [
        { account: receivable, from: cr, description: `Test payment reversed: ${cr.description}`, reference: entry.entryNumber, debit: cr.credit, credit: 0 },
        { account: advances, from: dr, description: `Test payment reversed: ${dr.description}`, reference: entry.entryNumber, debit: 0, credit: dr.debit }
      ])
    },
    ...rents.map(({ entry, cr, bill: number, month, date, amount }) => ({
      reference: `TAJ-CORR-${number}`,
      date,
      description: `Rent of ${month}, Babar Khan (00058), Display Lily Plaza: bill ${number} was deleted in Taj after it was paid by ${entry.entryNumber}, so its income was missing.`,
      lines: [
        { account: receivable, from: cr, description: `Rent of ${month}, ${number}, Babar Khan (00058)`, reference: entry.entryNumber, debit: amount, credit: 0 },
        { account: rent, from: { department: cr.department }, description: `Rent of ${month}, ${number}`, reference: entry.entryNumber, debit: 0, credit: amount }
      ]
    }))
  ];

  const signers = await require('../utils/landPayment').resolveSigners();
  const user = await M('User').findOne({ role: { $in: ['super_admin', 'developer'] }, isActive: { $ne: false } }).select('_id').lean();
  if (!user) throw new Error('No super admin or developer user found');
  const dateOf = (ymd) => new Date(`${ymd}T00:00:00.000Z`);
  for (const d of [bill.invoiceDate, ...vouchers.map((v) => dateOf(v.date))]) await M('FiscalPeriod').validatePostingDate(d, companyId);
  for (const v of vouchers) {
    v.existing = await M('JournalEntry').findOne({ companyId, reference: v.reference, status: { $in: ['draft', 'posted'] }, isReversed: { $ne: true } }).select('entryNumber status').lean();
  }

  if (JSON_OUT) {
    fs.writeFileSync(JSON_OUT, JSON.stringify({
      dates: dated.map((e) => ({ number: e.entryNumber, description: e.description, from: day(e.date), to: day(bill.invoiceDate), lines: e.lines.map((l) => ({ account: String(l.account), debit: l.debit, credit: l.credit })) })),
      vouchers: vouchers.map((v) => ({ ...v, lines: v.lines.map((l) => ({ account: `${l.account.accountNumber} ${l.account.name}`, description: l.description, reference: l.reference, debit: l.debit, credit: l.credit })) })),
      deposits: deposits.map((t) => ({ id: String(t._id), amount: t.amount, date: day(t.createdAt), status: t.financePosting.status }))
    }, null, 1));
  }

  if (WRITE && (wrong.length || waiting.length)) {
    const file = path.join(__dirname, '..', '..', 'prod-backups', `taj_receivable_gap_backup_${Date.now()}.json`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ entries, ledgerRows, deposits }));
    console.log(`Backup: ${file}`);
  }

  // Drafts first: they count for nothing until signed, so a stop in between leaves the books as they were
  for (const v of vouchers) {
    const total = r2(v.lines.reduce((t, l) => t + l.debit, 0));
    const label = `${v.reference} | ${v.date} | ${total}`;
    if (v.existing || !WRITE) {
      console.log(`${label} | ${v.existing ? `has ${v.existing.entryNumber} (${v.existing.status})` : 'to make'}`);
      continue;
    }
    const entry = await require('../utils/financeHelper').createDraftJournalEntry({
      companyId,
      date: dateOf(v.date),
      voucherSeries: 'JV',
      journalCode: 'GEN',
      referenceType: 'adjustment',
      reference: v.reference,
      description: v.description,
      department: 'finance',
      module: 'finance',
      financeApprovalAuthorities: { accountsManagerUser: signers.manager, financeControllerUser: signers.gm },
      createdBy: user._id,
      lines: v.lines.map(({ account, from, ...l }) => ({
        ...l,
        account: account._id,
        department: from.department || null,
        ...(from.partyType ? { partyType: from.partyType, party: from.party } : {})
      }))
    });
    console.log(`${label} | ${entry.entryNumber} draft`);
  }

  for (const e of dated) {
    const change = `${e.entryNumber} | ${day(e.date)} -> ${day(bill.invoiceDate)}`;
    if (!wrong.includes(e)) { console.log(`${e.entryNumber} | ${day(e.date)} | right already`); continue; }
    if (WRITE) {
      await M('GeneralLedger').updateMany({ journalEntry: e._id }, { $set: { date: bill.invoiceDate } });
      await M('JournalEntry').updateOne({ _id: e._id, date: e.date }, { $set: { date: bill.invoiceDate } });
    }
    console.log(`${change} | ${WRITE ? 'done' : 'to change'}`);
  }

  for (const t of deposits) {
    if (WRITE && waiting.includes(t)) {
      await M('TajTransaction').updateOne({ _id: t._id, 'financePosting.status': { $in: ['pending', 'failed'] } }, { $set: { 'financePosting.status': 'skipped', 'financePosting.reason': SKIP_REASON } });
    }
    console.log(`Test deposit ${t._id} | ${t.amount} | ${!waiting.includes(t) ? 'skipped already' : WRITE ? 'skipped' : 'to skip'}`);
  }
  await mongoose.disconnect();
})().catch(async (err) => {
  console.error(err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});

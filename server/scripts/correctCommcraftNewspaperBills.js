/**
 * One-time correction (Dec 2026): four newspaper bills of Commcraft's clients (July - August 2026, BILL-000266 to 269) were
 * booked as an advertisement expense of SGC. SGC owes the newspapers, Commcraft owes SGC, and the clients owe Commcraft:
 *   SGC        Dr 2008 Commcraft (Private) Limited / Cr 5014 Advertisment & Marketing Expense
 *   Commcraft  Dr 1130 Newspaper Payments Recoverable from Clients / Cr 2002 Sardar Group of Companies (Private) Limited
 * Both are DRAFTS: they count only when Sr Manager Accounts and GM Finance have signed. The bills are not touched.
 * BILL-000217 (OTH256603) is the same paper entered before as one bill: void it in Finance, Accounts Payable. Not done here.
 *
 * Usage: node server/scripts/correctCommcraftNewspaperBills.js --uri <mongodb uri> [--direct] [--write]
 * Without --write nothing is written. Safe to run again: a voucher that exists is not made twice.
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
const M = (n) => mongoose.model(n);

const REFERENCE = 'HEAD-CORR-NEWSPAPERS';
const SGC = 'Sardar Group of Companies (Private) Limited';
const COMMCRAFT = 'Commcraft (Private) Limited';
const EXPENSE = '5014 Advertisment & Marketing Expense';
const BILLS = { 'BILL-000266': 13477, 'BILL-000267': 3349, 'BILL-000268': 140322.78, 'BILL-000269': 233225 };

const loadModels = (dir) => fs.readdirSync(dir).forEach((f) => {
  const p = path.join(dir, f);
  if (fs.statSync(p).isDirectory()) loadModels(p);
  else if (f.endsWith('.js')) { try { require(p); } catch (e) { /* not a model */ } }
});

const only = (rows, what) => {
  if (rows.length !== 1) throw new Error(`${rows.length} found for ${what}`);
  return rows[0];
};
const company = async (name) => only(await M('PlacementCompany').find({ name }).select('name').lean(), name);
const account = async (companyId, text) => {
  const [, accountNumber, name] = text.match(/^(\S+) (.+)$/);
  return only(await M('Account').find({ companyId, accountNumber, name, isActive: true }).lean(), text);
};

(async () => {
  if (!URI) throw new Error('--uri is required');
  await mongoose.connect(URI, { serverSelectionTimeoutMS: 15000, autoIndex: false, autoCreate: false, ...(DIRECT ? { directConnection: true } : {}) });
  loadModels(path.join(__dirname, '..', 'models'));
  console.log(WRITE ? 'WRITE (drafts)\n' : 'DRY RUN\n');

  const [sgc, commcraft] = [await company(SGC), await company(COMMCRAFT)];
  const expense = await account(sgc._id, EXPENSE);
  const dueFromCommcraft = await account(sgc._id, `2008 ${COMMCRAFT}`);
  const recoverable = await account(commcraft._id, '1130 Newspaper Payments Recoverable from Clients');
  const dueToSgc = await account(commcraft._id, `2002 ${SGC}`);

  const entries = await M('JournalEntry').find({ companyId: sgc._id, entryNumber: { $in: Object.keys(BILLS) }, status: 'posted', isReversed: { $ne: true } })
    .sort({ entryNumber: 1 }).lean();
  const bills = entries.map((entry) => ({ entry, line: only(entry.lines.filter((l) => String(l.account) === String(expense._id)), `${entry.entryNumber} on ${EXPENSE}`) }));
  for (const [number, amount] of Object.entries(BILLS)) {
    const found = bills.find((b) => b.entry.entryNumber === number);
    if (r2(found?.line.debit) !== amount) throw new Error(`${number} is not posted with ${amount}: nothing was written`);
  }

  const vouchers = [
    { company: sgc, debit: dueFromCommcraft, credit: expense, what: 'cost of Commcraft\'s clients, booked as SGC\'s own expense, now due from Commcraft' },
    { company: commcraft, debit: recoverable, credit: dueToSgc, what: 'cost of clients\' advertisements billed to SGC, to be recovered from the clients, due to SGC' }
  ];
  const { resolveSigners } = require('../utils/landPayment');
  const FinanceHelper = require('../utils/financeHelper');
  const signers = await resolveSigners();
  const user = await M('User').findOne({ role: { $in: ['super_admin', 'developer'] }, isActive: { $ne: false } }).select('_id').lean();
  if (!user) throw new Error('No super admin or developer user found');
  const date = new Date(`${new Date(Date.now() + 5 * 3600000).toISOString().slice(0, 10)}T00:00:00.000Z`);
  if (WRITE) for (const v of vouchers) await M('FiscalPeriod').validatePostingDate(date, v.company._id);

  for (const v of vouchers) {
    const label = `${v.company.name} | Dr ${v.debit.accountNumber} ${v.debit.name} | Cr ${v.credit.accountNumber} ${v.credit.name}`;
    const existing = await M('JournalEntry').findOne({ companyId: v.company._id, reference: REFERENCE, status: { $in: ['draft', 'posted'] }, isReversed: { $ne: true } })
      .select('entryNumber status').lean();
    const total = r2(bills.reduce((t, b) => t + b.line.debit, 0));
    if (existing || !WRITE) {
      console.log(`${label} | ${total} | ${existing ? `has ${existing.entryNumber} (${existing.status})` : 'to make'}`);
      continue;
    }
    const entry = await FinanceHelper.createDraftJournalEntry({
      companyId: v.company._id,
      date,
      voucherSeries: 'JV',
      journalCode: 'GEN',
      referenceType: 'adjustment',
      reference: REFERENCE,
      description: `Correction of account, newspaper bills BILL-000266 to 269 (July - August 2026): ${v.what}.`,
      department: 'finance',
      module: 'finance',
      financeApprovalAuthorities: { accountsManagerUser: signers.manager, financeControllerUser: signers.gm },
      createdBy: user._id,
      lines: bills.flatMap(({ entry: bill, line }) => {
        const side = { description: `${bill.entryNumber} (${bill.reference})`, reference: bill.entryNumber };
        // The bill's own department and cost center belong to SGC's expense line only
        const own = { ...side, department: line.department || bill.department || null, ...(line.costCenter ? { costCenter: line.costCenter } : {}) };
        return [
          { ...side, account: v.debit._id, debit: line.debit, credit: 0 },
          { ...(v.credit === expense ? own : side), account: v.credit._id, debit: 0, credit: line.debit }
        ];
      })
    });
    console.log(`${label} | ${entry.totalDebits} | ${entry.entryNumber} draft`);
  }
  await mongoose.disconnect();
})().catch(async (err) => {
  console.error(err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});

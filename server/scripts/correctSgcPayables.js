/**
 * One-time correction (Dec 2026): bills of Sardar Group of Companies (Private) Limited missing from its ledger, step 1.
 *   1. 22 bills that never got a ledger entry: Dr expense / Cr 2001, one draft per bill, dated as the bill     4,051,055
 *   2. 4 rent bills saved under SGC are moved to the company that uses the building, then entered there        1,038,500
 *   3. BILL-000141 reversed: left behind when bill OTH557114 was deleted and made again (BILL-000142 stays)      229,595
 *      BPV-000420, advance to Royal Crete Services, moved from 2001 to 1120                                    1,830,000
 * Drafts count only when Sr Manager Accounts and GM Finance have signed.
 * 37 bills of April to June 2026 without a payment voucher and 3 store bills are not touched: they may be paid or tests.
 *
 * Usage: node server/scripts/correctSgcPayables.js --uri <mongodb uri> [--direct] [--write] [--json <file>]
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

const COMPANIES = {
  SGC: 'Sardar Group of Companies (Private) Limited',
  TENACIOUS: 'The Tenacious',
  INTEGRITY: 'The Integrity Global Education System'
};
// Expense accounts: [company, or null for the shared one, number, name]
const HEAD = {
  electricity: ['SGC', '5008', 'ELECTRICITY CHARGES'],
  gas: ['SGC', '5009', 'Gas Charges'],
  animals: ['SGC', '5013', 'Expenses of Veterinary & Animal Services'],
  entertainment: ['SGC', '5006', 'Entertainment Expenses'],
  charity: [null, '5001', 'Charity/ Donation'],
  rent: [null, '6100', 'Rent Expense'],
  repairs: [null, '6400', 'Repairs & Maintenance'],
  office: [null, '6700', 'Office Supplies & Stationery'],
  professional: [null, '7000', 'Professional Fees (Legal/Audit)'],
  rentTenacious: ['TENACIOUS', '6100', 'Rent Expense'],
  rentIntegrity: ['INTEGRITY', '5004', 'Rent or lease payments']
};
// bill: [amount, head, company it belongs to]
const BILLS = {
  UB914595: [408000, 'charity', 'SGC'],
  UB471294: [340000, 'charity', 'SGC'],
  UB695703: [320000, 'charity', 'SGC'],
  UB473657: [190000, 'repairs', 'SGC'],
  OTH105394: [105010, 'animals', 'SGC'],
  UB088260: [82380, 'entertainment', 'SGC'],
  UB444857: [74153, 'electricity', 'SGC'],
  UB661163: [22570, 'gas', 'SGC'],
  UB704661: [18912, 'electricity', 'SGC'],
  UB056387: [15200, 'office', 'SGC'],
  UB476633: [8370, 'gas', 'SGC'],
  UB996088: [3540, 'gas', 'SGC'],
  UB887446: [732050, 'rent', 'SGC'],
  UB040367: [660000, 'rent', 'SGC'],
  'BILL-20261001-8300': [500025, 'professional', 'SGC'],
  UB087669: [242000, 'rent', 'SGC'],
  MAI131487: [150000, 'repairs', 'SGC'],
  'BILL-20261001-8221': [100000, 'professional', 'SGC'],
  ELE140133: [45908, 'electricity', 'SGC'],
  MAI292449: [19000, 'repairs', 'SGC'],
  UB929874: [11912, 'electricity', 'SGC'],
  UB463714: [2025, 'electricity', 'SGC'],
  REN004129: [374000, 'rentTenacious', 'TENACIOUS'],
  REN761226: [374000, 'rentTenacious', 'TENACIOUS'],
  REN177114: [145250, 'rentIntegrity', 'INTEGRITY'],
  REN380883: [145250, 'rentIntegrity', 'INTEGRITY']
};
const LEFTOVER = { number: 'BILL-000141', bill: 'OTH557114', amount: 229595 };
const ADVANCE = { number: 'BPV-000420', amount: 1830000, vendor: 'Royal Crete Services' };

const loadModels = (dir) => fs.readdirSync(dir).forEach((f) => {
  const p = path.join(dir, f);
  if (fs.statSync(p).isDirectory()) loadModels(p);
  else if (f.endsWith('.js')) { try { require(p); } catch (e) { /* not a model */ } }
});
const stop = (why) => { throw new Error(`${why}: nothing was written`); };
const only = (rows, what) => (rows.length === 1 ? rows[0] : stop(`${rows.length} found for ${what}`));

(async () => {
  if (!URI) throw new Error('--uri is required');
  await mongoose.connect(URI, { serverSelectionTimeoutMS: 15000, socketTimeoutMS: 30000, autoIndex: false, autoCreate: false, ...(DIRECT ? { directConnection: true } : {}) });
  loadModels(path.join(__dirname, '..', 'models'));
  console.log(WRITE ? 'WRITE\n' : 'DRY RUN\n');

  // ── Everything is read and checked before anything is written ──
  const co = {};
  for (const [key, name] of Object.entries(COMPANIES)) co[key] = only(await mongoose.connection.db.collection('placementcompanies').find({ name }).project({ name: 1 }).toArray(), name)._id;
  const account = async (key, accountNumber, name) => only(
    await M('Account').find({ companyId: key ? co[key] : null, accountNumber, name, isActive: true }).lean(), `account ${accountNumber} ${name}`
  );
  const heads = {};
  for (const [k, a] of Object.entries(HEAD)) heads[k] = await account(...a);
  const payable = {};
  for (const key of Object.keys(COMPANIES)) payable[key] = await account(key, '2001', 'Accounts Payable');
  const advances = await account('SGC', '1120', 'Advances to Suppliers & Contractors');

  const numbers = Object.keys(BILLS);
  const [bills, sources] = await Promise.all([
    M('AccountsPayable').find({ billNumber: { $in: numbers } }).lean(),
    M('JournalEntry').find({ entryNumber: { $in: [LEFTOVER.number, ADVANCE.number] } }).lean()
  ]);
  const made = await M('JournalEntry').find({
    status: { $in: ['draft', 'posted'] },
    isReversed: { $ne: true },
    referenceType: 'bill',
    $or: [{ referenceId: { $in: bills.map((b) => b._id) } }, { reference: { $in: numbers } }]
  }).select('entryNumber status referenceId reference companyId').lean();

  const vouchers = numbers.map((number) => {
    const [amount, headKey, key] = BILLS[number];
    const bill = only(bills.filter((b) => b.billNumber === number), number);
    if (['draft', 'cancelled'].includes(bill.status) || bill.voidedAt) stop(`${number} is ${bill.status}`);
    if (r2(bill.totalAmount) !== amount) stop(`${number} is ${bill.totalAmount}, not ${amount}`);
    const at = String(bill.companyId || '');
    if (![String(co[key]), String(co.SGC), ''].includes(at) || (!at && key !== 'SGC')) stop(`${number} is in another company`);
    const existing = made.find((e) => String(e.referenceId) === String(bill._id) || e.reference === number);
    const move = key !== 'SGC' && at !== String(co[key]);
    if (move && (existing || r2(bill.amountPaid) || r2(bill.paymentPending) || r2(bill.advanceApplied) || r2(bill.advancePending))) stop(`${number} has an entry or a payment, it cannot be moved`);
    const what = String(bill.notes || bill.lineItems?.[0]?.description || '').split('Admin utility bill')[0].replace(/\s+/g, ' ').trim() || bill.lineItems?.[0]?.description || number;
    const department = bill.department || 'admin';
    return {
      key, move, existing, bill,
      companyId: co[key],
      date: bill.billDate,
      reference: number,
      referenceType: 'bill',
      referenceId: bill._id,
      description: `Bill ${number} from ${bill.vendor?.name || 'vendor'}, never entered in the ledger: ${what}`.slice(0, 480),
      department,
      module: bill.module || 'admin',
      lines: [
        { account: heads[headKey], description: `${number}: ${what}`.slice(0, 200), debit: amount, credit: 0, department },
        { account: payable[key], description: `Payable to ${bill.vendor?.name || 'vendor'}`.slice(0, 200), debit: 0, credit: amount, department }
      ]
    };
  });

  const source = (number, amount) => {
    const e = only(sources.filter((x) => x.entryNumber === number), number);
    if (e.status !== 'posted' || e.isReversed || String(e.companyId) !== String(co.SGC)) stop(`${number} is not a posted SGC entry`);
    if (r2(e.totalDebits) !== amount) stop(`${number} is ${e.totalDebits}, not ${amount}`);
    return e;
  };
  const leftover = source(LEFTOVER.number, LEFTOVER.amount);
  if (await M('AccountsPayable').countDocuments({ _id: leftover.referenceId })) stop(`The bill of ${LEFTOVER.number} exists`);
  const again = only(await M('AccountsPayable').find({ billNumber: LEFTOVER.bill }).select('_id').lean(), LEFTOVER.bill);
  if (await M('JournalEntry').countDocuments({ referenceId: again._id, referenceType: 'bill', status: 'posted', isReversed: { $ne: true } }) !== 1) stop(`${LEFTOVER.bill} has no single entry of its own`);
  const paid = source(ADVANCE.number, ADVANCE.amount);
  const onPayable = paid.lines.filter((l) => l.debit > 0);
  if (onPayable.some((l) => String(l.account) !== String(payable.SGC._id)) || r2(onPayable.reduce((t, l) => t + l.debit, 0)) !== ADVANCE.amount) stop(`${ADVANCE.number} is not on 2001`);
  const accounts = new Map((await M('Account').find({ _id: { $in: leftover.lines.map((l) => l.account) } }).lean()).map((a) => [String(a._id), a]));

  const correction = (reference, entry, description, lines) => ({
    key: 'SGC', companyId: co.SGC, date: entry.date, reference, referenceType: 'adjustment', description, department: 'finance', module: 'finance', lines
  });
  vouchers.push(
    correction('SGC-CORR-BILL-000141', leftover, `Reversal of ${LEFTOVER.number}: bill ${LEFTOVER.bill} was deleted and made again, so it was in the ledger twice. The bill keeps its own entry.`,
      leftover.lines.map((l) => ({ account: accounts.get(String(l.account)), description: `Reversed: ${l.description}`.slice(0, 200), reference: LEFTOVER.number, debit: l.credit, credit: l.debit, department: l.department }))),
    correction('SGC-CORR-BPV-000420', paid, `Advance to ${ADVANCE.vendor} for the precast boundary wall, ${ADVANCE.number}: from Accounts Payable to Advances to Suppliers.`,
      [
        { account: advances, description: `Advance to ${ADVANCE.vendor}`, reference: ADVANCE.number, debit: ADVANCE.amount, credit: 0, department: onPayable[0].department },
        { account: payable.SGC, description: `Advance to ${ADVANCE.vendor}, taken off payables`, reference: ADVANCE.number, debit: 0, credit: ADVANCE.amount, department: onPayable[0].department }
      ])
  );
  for (const v of vouchers.slice(numbers.length)) {
    v.existing = await M('JournalEntry').findOne({ companyId: co.SGC, reference: v.reference, status: { $in: ['draft', 'posted'] }, isReversed: { $ne: true } }).select('entryNumber status').lean();
  }

  const signers = await require('../utils/landPayment').resolveSigners();
  if (!signers?.manager || !signers?.gm) stop('The two signing users were not found');
  const user = await M('User').findOne({ role: { $in: ['super_admin', 'developer'] }, isActive: { $ne: false } }).select('_id').lean();
  if (!user) stop('No super admin or developer user found');
  for (const v of vouchers) await M('FiscalPeriod').validatePostingDate(v.date, v.companyId);

  if (JSON_OUT) {
    fs.writeFileSync(JSON_OUT, JSON.stringify(vouchers.map((v) => ({
      company: COMPANIES[v.key], date: v.date, reference: v.reference, move: !!v.move, description: v.description, existing: v.existing || null,
      lines: v.lines.map((l) => ({ account: `${l.account.accountNumber} ${l.account.name}`, debit: l.debit, credit: l.credit }))
    })), null, 1));
  }

  const { changePayableCompany } = require('../utils/payableCompanyChange');
  if (WRITE && vouchers.some((v) => !v.existing || v.move)) {
    const file = path.join(__dirname, '..', '..', 'prod-backups', `sgc_payables_backup_${Date.now()}.json`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ bills, sources }));
    console.log(`Backup: ${file}`);
  }

  for (const v of vouchers) {
    const label = `${COMPANIES[v.key]} | ${v.reference} | ${new Date(v.date).toISOString().slice(0, 10)} | ${r2(v.lines.reduce((t, l) => t + l.debit, 0))} | ${v.lines.find((l) => l.debit).account.name}`;
    if (v.existing || !WRITE) {
      console.log(`${label} | ${v.existing ? `has ${v.existing.entryNumber} (${v.existing.status})` : `to make${v.move ? ', bill to be moved here from SGC' : ''}`}`);
      continue;
    }
    if (v.move) await changePayableCompany('bill', v.bill._id, v.companyId, { userId: user._id, reason: 'the building is used by this company' });
    const { key, move, existing, bill, lines, ...data } = v;
    const entry = await require('../utils/financeHelper').createDraftJournalEntry({
      ...data,
      voucherSeries: 'JV',
      journalCode: v.referenceType === 'bill' ? 'PURCH' : 'GEN',
      financeApprovalAuthorities: { accountsManagerUser: signers.manager, financeControllerUser: signers.gm },
      createdBy: user._id,
      lines: lines.map((l) => ({ ...l, account: l.account._id }))
    });
    console.log(`${label} | ${entry.entryNumber} draft${move ? ', bill moved here from SGC' : ''}`);
  }
  await mongoose.disconnect();
})().catch(async (err) => {
  console.error(/mongodb/.test(err.message) ? err.name : err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});

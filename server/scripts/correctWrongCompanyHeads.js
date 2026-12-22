/**
 * One-time correction of vouchers posted on an account outside the company's own chart (Dec 2026), from the list
 * docs/finance/Entries_on_Wrong_Company_Accounts_2026-12-22.xlsx:
 *  step 1  groups whose right account already existed
 *  step 2  groups whose company had no such account: --add-accounts adds the missing accounts first
 *
 * One correction voucher (JV) per group, in the same company: debit the right account, credit the wrong one (the other
 * way round for a line that was a credit), line by line, with the bill's own department and cost center. The old
 * vouchers are not touched. The vouchers are DRAFTS: they count only when Sr Manager Accounts and GM Finance have signed.
 *
 * Usage: node server/scripts/correctWrongCompanyHeads.js --uri <mongodb uri> [--direct] [--step 1|2]
 *          [--add-accounts] [--date YYYY-MM-DD] [--preview file.xlsx] [--write]
 * With --add-accounts only the missing accounts are added (with --write), no voucher is made.
 * Without --write nothing is written. Every group is checked first, and nothing is written when one has changed since the
 * list. Safe to run again: a group that has its correction voucher is skipped.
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
const PREVIEW = arg('--preview');
const STEP = Number(arg('--step') || 1);
const ADD_ACCOUNTS = process.argv.includes('--add-accounts');
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const fmt = (n) => r2(n).toLocaleString('en-PK');
const M = (n) => mongoose.model(n);
const PREFIX = 'HEAD-CORR-';

const SGC = 'Sardar Group of Companies (Private) Limited';
const CICON = 'Country Health Complex International (Private) Limited';
const TIGES = 'The Integrity Global Education System';
const TAJ = 'Taj Residencia';
const TENACIOUS = 'The Tenacious';
const ROYAL = 'Royal Crete Services';
const COMMCRAFT = 'Commcraft (Private) Limited';
const PRESIDENT = 'President Personal';
const COMMON = null; // the shared group chart: accounts with no company

// [group, company, wrong account, its owner, right account, lines, debit, credit]; "(common)" = right account of the group chart
const STEP_1 = [
  ['G02', CICON, '2001 Accounts Payable', SGC, '2001 Accounts Payable', 2, 0, 1271201],
  ['G03', CICON, '5008 ELECTRICITY CHARGES', SGC, '5021 Electricity Charges -Utilities Expenses', 2, 195471, 0],
  ['G04', CICON, '5010 Internet / Broadband Charges', SGC, '5022 Internet Charges', 1, 10536, 0],
  ['G05', CICON, '5014 Advertisment & Marketing Expense', SGC, '5085 Advertisment Expenses', 1, 300000, 0],
  ['G06', CICON, '6200 Utilities (Electricity/Gas)', TIGES, '6200 Utilities (Electricity/Gas)', 5, 138106, 0],
  ['G09', SGC, '5001 General Expenses', ROYAL, '5001 General Expenses', 1, 100000, 0],
  ['G10', SGC, '5001 General Expenses', TAJ, '5001 General Expenses', 11, 822964, 0],
  ['G11', SGC, '5016 Miscellaneous Expense', ROYAL, '7300 Miscellaneous Expense (common)', 3, 226839, 0],
  ['G16', TAJ, '6200 Utilities (Electricity/Gas)', TIGES, '6200 Utilities (Electricity/Gas)', 8, 8219400, 0],
  ['G17', TIGES, '5001 General Expenses', TAJ, '5001 General Expenses', 1, 1800, 0],
  ['G19', TIGES, '5008 ELECTRICITY CHARGES', SGC, '6200 Utilities (Electricity/Gas)', 16, 289654.98, 0],
  ['G24', TENACIOUS, '5008 ELECTRICITY CHARGES', SGC, '5013 Electricity Charges', 8, 70162, 0],
  ['G25', TENACIOUS, '5010 Internet / Broadband Charges', SGC, '5016 Internet Charges', 12, 112900, 0],
  ['G26', 'Usman Solar (Private) Limited', '5010 Internet / Broadband Charges', SGC, '5005 Internet Charges', 1, 13979, 0],
  ['C01', CICON, '6100 Rent Expense', COMMON, '5010 Rent Expense', 2, 2646000, 0],
  ['C02', CICON, '6200 Utilities Charges', COMMON, '6200 Utilities (Electricity/Gas)', 25, 720361, 0],
  ['C03', 'President Personal', '6200 Utilities Charges', COMMON, '6200 Utilities (Electricity/Gas)', 19, 850155, 0],
  ['C06', ROYAL, '7300 Miscellaneous Expense', COMMON, '5016 Miscellaneous Expense', 4, 205426, 0],
  ['C07', 'Taj Projects (Private) Limited', '6200 Utilities Charges', COMMON, '6200 Utilities', 1, 140464, 0],
  ['C09', TAJ, '6200 Utilities Charges', COMMON, '6200 Utilities (Electricity/Gas)', 49, 18794211, 0],
  ['C12', TIGES, '6100 Rent Expense', COMMON, '5004 Rent or lease payments', 4, 1990192, 0],
  ['C13', TIGES, '6200 Utilities Charges', COMMON, '6200 Utilities (Electricity/Gas)', 8, 172962, 0]
];
const STEP_2 = [
  // Commcraft is the clients' agent: they pay the newspaper cost back with its 15% commission (bill texts), so it is not an expense
  ['G01', COMMCRAFT, '5014 Advertisment & Marketing Expense', SGC, '1130 Newspaper Payments Recoverable from Clients', 6, 1213684.9, 0],
  ['G13', TAJ, '5006 Entertainment Expenses', SGC, '5006 Entertainment Expenses', 1, 2180000, 0],
  ['G14', TAJ, '5010 Internet / Broadband Charges', SGC, '5010 Internet Charges', 14, 95220, 0],
  ['G18', TIGES, '5005 Security Expenses', SGC, '5005 Security Expenses', 2, 17050, 0],
  ['G20', TIGES, '5010 Internet / Broadband Charges', SGC, '5010 Internet Charges', 6, 44303, 0],
  ['G21', TIGES, '5012 Water Charges', SGC, '5012 Water Charges', 2, 23408, 0],
  ['G22', TIGES, '5016 Miscellaneous Expense', ROYAL, '5016 Miscellaneous Expense', 19, 75193, 0],
  ['G23', TENACIOUS, '5004 Fee Subscription & Membership', SGC, '5017 Fee Subscription & Membership', 2, 14491.58, 0],
  ['C04', PRESIDENT, '6900 Travel & Conveyance', COMMON, '6900 Travel & Conveyance', 1, 865000, 0],
  ['C08', TAJ, '6100 Rent Expense', COMMON, '6100 Rent Expense', 1, 1732000, 0],
  ['C10', TAJ, '6300 Fuel & Transport', COMMON, '6300 Fuel & Transport', 5, 7373990, 0],
  ['C11', TAJ, '7300 Miscellaneous Expense', COMMON, '7300 Miscellaneous Expense', 2, 244854, 0],
  ['C14', TIGES, '6700 Office Supplies & Stationery', COMMON, '6700 Office Supplies & Stationery', 2, 49990, 0],
  ['C15', TENACIOUS, '6100 Rent Expense', COMMON, '6100 Rent Expense', 1, 374000, 0],
  ['C17', TENACIOUS, '6900 Travel & Conveyance', COMMON, '6900 Travel & Conveyance', 1, 8850, 0]
];
const GROUPS = STEP === 2 ? STEP_2 : STEP_1;

// Accounts missing in a company's chart: [company, number and name, detail type, type and category when not an expense]. The number is the one the bills used, where free.
// Taj's Security Expenses has no old entry; the waiting bill OTH651598 needs it.
const MISSING_ACCOUNTS = [
  [COMMCRAFT, '1130 Newspaper Payments Recoverable from Clients', 'Other current assets', 'Asset', 'Current assets'],
  [TAJ, '5005 Security Expenses', 'Office/General Administrative Expenses'],
  [TAJ, '5006 Entertainment Expenses', 'Meals and entertainment'],
  [TAJ, '5010 Internet Charges', 'Utilities'],
  [TAJ, '6100 Rent Expense', 'Rent or Lease of Buildings'],
  [TAJ, '6300 Fuel & Transport', 'Auto'],
  [TAJ, '7300 Miscellaneous Expense', 'Office/General Administrative Expenses'],
  [TIGES, '5005 Security Expenses', 'Office/General Administrative Expenses'],
  [TIGES, '5010 Internet Charges', 'Utilities'],
  [TIGES, '5012 Water Charges', 'Utilities'],
  [TIGES, '5016 Miscellaneous Expense', 'Office/General Administrative Expenses'],
  [TIGES, '6700 Office Supplies & Stationery', 'Supplies and materials'],
  [TENACIOUS, '5017 Fee Subscription & Membership', 'Dues and Subscriptions'],
  [TENACIOUS, '6100 Rent Expense', 'Rent or Lease of Buildings'],
  [TENACIOUS, '6900 Travel & Conveyance', 'Travel expenses - general and admin expense'],
  [PRESIDENT, '6900 Travel & Conveyance', 'Travel expenses - general and admin expense']
];

const loadModels = (dir) => fs.readdirSync(dir).forEach((f) => {
  const p = path.join(dir, f);
  if (fs.statSync(p).isDirectory()) loadModels(p);
  else if (f.endsWith('.js')) { try { require(p); } catch (e) { /* not a model */ } }
});

const label = (a) => `${a.accountNumber} ${a.name}`;

/** Today in Pakistan, or --date, as a date-only value */
const voucherDate = () => {
  const day = arg('--date') || new Date(Date.now() + 5 * 3600000).toISOString().slice(0, 10);
  const date = new Date(`${day}T00:00:00.000Z`);
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || Number.isNaN(date.getTime())) throw new Error('--date must be YYYY-MM-DD');
  return date;
};

const scriptUser = async () => {
  const user = await M('User').findOne({ role: { $in: ['super_admin', 'developer'] }, isActive: { $ne: false } }).select('_id').lean();
  if (!user) throw new Error('No super admin or developer user found');
  return user;
};

/** Adds the missing accounts. Stops before adding any when a number or a name is already used for another account. */
const addAccounts = async (companyId) => {
  const Account = M('Account');
  const plain = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const plan = [];
  for (const [companyName, text, detailType, type = 'Expense', category = 'Expenses'] of MISSING_ACCOUNTS) {
    const [, accountNumber, name] = text.match(/^(\S+) (.+)$/);
    const chart = await Account.find({ companyId: companyId(companyName) }).select('accountNumber name isActive').lean();
    const same = chart.find((a) => a.accountNumber === accountNumber && a.name === name && a.isActive !== false);
    const clash = same ? null : chart.find((a) => a.accountNumber === accountNumber || (a.isActive !== false && plain(a.name) === plain(name)));
    plan.push({ companyName, companyId: companyId(companyName), accountNumber, name, detailType, type, category, same, clash });
    console.log(`${companyName} | ${text} | ${same ? 'already there' : clash ? `CLASH with ${label(clash)}` : 'to add'}`);
  }
  const todo = plan.filter((p) => !p.same);
  const clashes = todo.filter((p) => p.clash);
  console.log(`\n${todo.length} accounts to add, ${plan.length - todo.length} already there, ${clashes.length} clashes`);
  if (!WRITE || !todo.length) return;
  if (clashes.length) throw new Error('Nothing was added: settle the clashes first');
  const user = await scriptUser();
  for (const p of todo) {
    await Account.create({
      companyId: p.companyId, accountNumber: p.accountNumber, name: p.name, type: p.type, category: p.category, detailType: p.detailType,
      department: 'general', module: 'general', metadata: { createdBy: user._id }
    });
  }
  console.log(`${todo.length} accounts added`);
};

/** One group: its lines as they stand in the books, and what is wrong with it, if anything */
const readGroup = async ([id, companyName, wrong, owner, right, count, debit, credit], companyId) => {
  const Account = M('Account');
  const oneAccount = async (text, ownerId, what) => {
    const [, accountNumber, name] = text.match(/^(\S+) (.+)$/);
    const found = await Account.find({ companyId: ownerId, accountNumber, name: name.trim() }).lean();
    const planned = MISSING_ACCOUNTS.find(([c, t]) => t === text && String(companyId(c)) === String(ownerId));
    if (!found.length && what === 'right account' && planned) return { accountNumber, name, type: planned[3] || 'Expense', toAdd: true };
    if (found.length !== 1) throw new Error(`${id}: ${found.length} accounts found for the ${what} ${text}`);
    return found[0];
  };
  const common = / \(common\)$/.test(right);
  const from = await oneAccount(wrong, owner ? companyId(owner) : null, 'wrong account');
  const to = await oneAccount(right.replace(/ \(common\)$/, ''), common ? null : companyId(companyName), 'right account');
  if (to.isActive === false) throw new Error(`${id}: ${label(to)} is not active`);
  if (to.type !== from.type && id !== 'G01') throw new Error(`${id}: ${label(from)} is ${from.type}, ${label(to)} is ${to.type}`);

  const company = companyId(companyName);
  const entries = await M('JournalEntry').find({
    companyId: company, status: 'posted', 'lines.account': from._id, reference: { $not: new RegExp(`^${PREFIX}`) }
  }).sort({ date: 1, entryNumber: 1 }).lean();
  const lines = entries.flatMap((e) => e.lines.filter((l) => String(l.account) === String(from._id)).map((l) => ({ entry: e, line: l })));
  const sum = (k) => r2(lines.reduce((t, l) => t + (l.line[k] || 0), 0));
  const changed = lines.length !== count || sum('debit') !== debit || sum('credit') !== credit
    ? `changed since the list: ${lines.length} lines, debit ${fmt(sum('debit'))}, credit ${fmt(sum('credit'))}; the list has ${count}, ${fmt(debit)}, ${fmt(credit)}`
    : '';
  const problem = changed || (to.toAdd ? `${label(to)} must be added first (--add-accounts)` : '');
  const existing = await M('JournalEntry').findOne({ reference: `${PREFIX}${id}`, status: { $in: ['draft', 'posted'] }, isReversed: { $ne: true } })
    .select('entryNumber status').lean();
  return { id, companyName, company, from, to, owner, lines, debit, credit, problem, existing };
};

const voucherOf = (g, date, createdBy, signers) => ({
  companyId: g.company,
  date,
  voucherSeries: 'JV',
  referenceType: 'adjustment',
  reference: `${PREFIX}${g.id}`,
  description: `Correction of account${g.id === 'G01' ? ': newspaper cost of clients\' advertisements, to be recovered from the clients' : ', no change in amount'}. ${g.lines.length} line(s) posted on ${label(g.from)} of ${g.owner || 'the common group chart'}, moved to ${label(g.to)}. List group ${g.id}.`.slice(0, 500),
  department: 'finance',
  module: 'finance',
  financeApprovalAuthorities: { accountsManagerUser: signers.manager, financeControllerUser: signers.gm },
  createdBy,
  lines: g.lines.flatMap(({ entry, line }) => {
    const text = `${entry.entryNumber}: ${String(line.description || entry.description || '').replace(/\s+/g, ' ')}`.slice(0, 300);
    const side = { description: text, reference: entry.entryNumber, department: line.department || entry.department || null, ...(line.costCenter ? { costCenter: line.costCenter } : {}) };
    return [
      { ...side, account: g.to._id, debit: line.debit || 0, credit: line.credit || 0 },
      { ...side, account: g.from._id, debit: line.credit || 0, credit: line.debit || 0 }
    ];
  })
});

/** Excel for Finance: one row per voucher, and every line */
const writePreview = async (groups, date, file) => {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  const font = (o = {}) => ({ name: 'Arial', size: 10, ...o });
  const money = '#,##0.00;(#,##0.00);"-"';
  const make = (name, title, note, heads, widths) => {
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 4 }], pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    ws.columns = widths.map((width) => ({ width }));
    ws.getCell('A1').value = title; ws.getCell('A1').font = font({ size: 14, bold: true, color: { argb: 'FF1F3A5F' } });
    ws.getCell('A2').value = note; ws.getCell('A2').font = font({ color: { argb: 'FF404040' } });
    heads.forEach((h, i) => {
      const c = ws.getCell(4, i + 1);
      c.value = h; c.font = font({ bold: true, color: { argb: 'FFFFFFFF' } }); c.alignment = { wrapText: true, vertical: 'middle' };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3A5F' } };
    });
    return ws;
  };
  const put = (ws, values, moneyCols, bold) => {
    const row = ws.addRow(values);
    row.eachCell({ includeEmpty: true }, (c, i) => {
      c.font = font({ bold }); c.alignment = { wrapText: true, vertical: 'top' };
      if (moneyCols.includes(i)) c.numFmt = money;
      if (c.value instanceof Date) c.numFmt = 'dd-mmm-yyyy';
    });
    return row.number;
  };
  const amountOf = (g) => r2(g.debit + g.credit);
  const all = make('Vouchers', `Correction vouchers, Step ${STEP}: preview`, `One draft voucher per row, dated ${date.toISOString().slice(0, 10)}. They count only after Sr Manager Accounts and GM Finance sign.`,
    ['Group', 'Company', 'Debit account', 'Credit account', 'Credit account belongs to', 'Lines', 'Amount (Rs)'], [8, 36, 38, 38, 32, 8, 18]);
  const detail = make('Lines', 'Every line of the vouchers', 'Each row is one line of an old bill: its amount moves from the credit account to the debit account.',
    ['Group', 'Company', 'Old entry', 'Date', 'Description', 'Debit account', 'Credit account', 'Amount (Rs)'], [8, 32, 14, 13, 60, 34, 34, 16]);
  const count = groups.reduce((t, g) => t + g.lines.length, 0);
  groups.forEach((g) => {
    const flip = g.credit > 0; // a credit line moves the other way: the wrong account is debited
    const [dr, cr] = flip ? [g.from, g.to] : [g.to, g.from];
    const owner = flip ? g.companyName : (g.owner || 'No company (common)');
    const n = all.rowCount + 1;
    put(all, [g.id, g.companyName, label(dr), label(cr), owner,
      { formula: `COUNTIF(Lines!$A$5:$A$${4 + count},A${n})`, result: g.lines.length },
      { formula: `SUMIFS(Lines!$H$5:$H$${4 + count},Lines!$A$5:$A$${4 + count},A${n})`, result: amountOf(g) }], [7]);
    g.lines.forEach(({ entry, line }) => put(detail, [g.id, g.companyName, entry.entryNumber, new Date(entry.date),
      String(line.description || entry.description || '').replace(/\s+/g, ' ').slice(0, 300), label(dr), label(cr), r2((line.debit || 0) + (line.credit || 0))], [8]));
  });
  const last = all.rowCount;
  put(all, ['', 'Total', '', '', '', { formula: `SUM(F5:F${last})`, result: count }, { formula: `SUM(G5:G${last})`, result: r2(groups.reduce((t, g) => t + amountOf(g), 0)) }], [7], true);
  detail.autoFilter = `A4:H${4 + count}`;
  await wb.xlsx.writeFile(file);
  console.log(`Preview: ${file}`);
};

(async () => {
  if (!URI) throw new Error('--uri is required');
  if (![1, 2].includes(STEP)) throw new Error('--step must be 1 or 2');
  await mongoose.connect(URI, { serverSelectionTimeoutMS: 15000, autoIndex: false, autoCreate: false, ...(DIRECT ? { directConnection: true } : {}) });
  loadModels(path.join(__dirname, '..', 'models'));
  console.log(WRITE ? 'WRITE (drafts)\n' : 'DRY RUN\n');
  const date = voucherDate();

  const companies = await M('PlacementCompany').find({ name: { $in: [...new Set([...STEP_1, ...STEP_2].flatMap((g) => [g[1], g[3]]).filter(Boolean))] } }).select('name').lean();
  const companyId = (name) => {
    const found = companies.filter((c) => c.name === name);
    if (found.length !== 1) throw new Error(`${found.length} companies are named ${name}`);
    return found[0]._id;
  };

  if (ADD_ACCOUNTS) {
    await addAccounts(companyId);
    await mongoose.disconnect();
    return;
  }

  const groups = [];
  for (const g of GROUPS) groups.push(await readGroup(g, companyId));
  for (const g of groups) {
    const state = g.existing ? `has ${g.existing.entryNumber} (${g.existing.status})` : g.problem || 'ready';
    console.log(`${g.id} | ${g.companyName} | ${label(g.from)} → ${label(g.to)} | ${g.lines.length} lines | ${fmt(g.debit + g.credit)} | ${state}`);
  }
  if (PREVIEW) await writePreview(groups, date, PREVIEW);

  const todo = groups.filter((g) => !g.existing);
  const changed = todo.filter((g) => g.problem);
  console.log(`\n${todo.length} vouchers to make, ${groups.length - todo.length} already made, ${changed.length} not ready`);
  if (WRITE && todo.length) {
    if (changed.length) throw new Error('Nothing was written: check the groups that are not ready');
    const { resolveSigners } = require('../utils/landPayment');
    const FinanceHelper = require('../utils/financeHelper');
    const FiscalPeriod = M('FiscalPeriod');
    const signers = await resolveSigners();
    const user = await scriptUser();
    for (const g of todo) await FiscalPeriod.validatePostingDate(date, g.company);
    for (const g of todo) {
      const entry = await FinanceHelper.createDraftJournalEntry({ ...voucherOf(g, date, user._id, signers), journalCode: 'GEN' });
      console.log(`${g.id}: ${entry.entryNumber} draft, ${fmt(entry.totalDebits)}`);
    }
  }
  await mongoose.disconnect();
})().catch(async (err) => {
  console.error(err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});

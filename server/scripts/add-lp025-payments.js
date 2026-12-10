/**
 * Deal 535 / LP-025 (Naveed Abbas, 90,735,556): the old import missed all 15 of its payments (BPV-372, BPV-477).
 * They are read from the Land team's sheet (Land Purchase Detail Report, LP-025 block, columns S–X) and added as
 * paid installments in the same format as the other imported payments (e.g. LP-128): voucher no. in refNo,
 * cheque no. in narration, payee in drawnOn.
 *
 * Refuses to write if LP-025 already has installments, or if the payments do not add up to its agreed amount.
 *
 *   node server/scripts/add-lp025-payments.js --file=/path/987.xlsx                 dry run (MONGODB_URI)
 *   node server/scripts/add-lp025-payments.js --file=/path/987.xlsx --prod          dry run on production (SSH tunnel)
 *   node server/scripts/add-lp025-payments.js --file=/path/987.xlsx --prod --apply  write
 */
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const ExcelJS = require('exceljs');

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const FILE = (args.find((a) => a.startsWith('--file=')) || '').slice(7);

const uri = () => {
  if (!args.includes('--prod')) { require('dotenv').config(); return process.env.MONGODB_URI; }
  const text = fs.readFileSync(path.join(__dirname, '../../.env.production'), 'utf8');
  const u = new URL(text.match(/^MONGODB_URI\s*=\s*(.+)$/m)[1].trim().replace(/^['"]|['"]$/g, ''));
  u.port = '27018'; u.pathname = '/sgc_erp'; u.searchParams.set('directConnection', 'true');
  return u.toString();
};
const money = (n) => Number(n).toLocaleString('en-PK');

/** Payment rows of the "Naveed Abbas" block: from its "Ref No." header to its "Total" line */
const readPayments = async (file) => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  const ws = wb.worksheets[0];
  let start = null;
  for (let r = 1; r <= ws.rowCount; r += 1) {
    if (String(ws.getCell(`D${r}`).value || '').trim() === 'Naveed Abbas' && String(ws.getCell(`S${r}`).value || '').trim() === 'Ref No.') { start = r + 1; break; }
  }
  if (!start) throw new Error('Naveed Abbas block (with a Ref No. header) not found in the sheet');
  const rows = [];
  for (let r = start; r <= ws.rowCount; r += 1) {
    const ref = String(ws.getCell(`S${r}`).value || '').trim();
    if (ref === 'Total') return { rows, total: Number(ws.getCell(`U${r}`).value) || 0 };
    const date = ws.getCell(`W${r}`).value;
    if (!(date instanceof Date)) throw new Error(`Row ${r}: cheque date missing`);
    rows.push({
      refNo: ref,
      description: String(ws.getCell(`T${r}`).value || '').trim(),
      amount: Number(ws.getCell(`U${r}`).value) || 0,
      chequeNo: String(ws.getCell(`V${r}`).value ?? '').trim(),
      date: new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())),
      payee: String(ws.getCell(`X${r}`).value || '').trim()
    });
  }
  throw new Error('Total line of the Naveed Abbas payments not found');
};

(async () => {
  if (!FILE) throw new Error('Give --file=<the Land Purchase Detail Report xlsx>');
  const { rows, total } = await readPayments(FILE);
  const sum = rows.reduce((s, x) => s + x.amount, 0);

  await mongoose.connect(uri(), { serverSelectionTimeoutMS: 15000 });
  const db = mongoose.connection.db;
  const lp = await db.collection('landpurchases').findOne({ purchaseNo: 'LP-025', dealNo: 535, isActive: true });
  if (!lp) throw new Error('LP-025 (deal 535) not found');

  console.log(`${APPLY ? 'APPLY' : 'DRY RUN'} — LP-025 Naveed Abbas, agreed amount ${money(lp.agreedAmount)}`);
  rows.forEach((x) => console.log(`  ${x.refNo}  ${x.description.padEnd(13)} ${money(x.amount).padStart(12)}  cheque ${x.chequeNo.padEnd(9)} ${x.date.toISOString().slice(0, 10)}  ${x.payee}`));
  console.log(`  ${rows.length} payments, total ${money(sum)} (sheet total ${money(total)})`);

  if (Math.round(sum) !== Math.round(total)) throw new Error('Payments do not add up to the sheet total — nothing changed');
  if (Math.round(sum) !== Math.round(lp.agreedAmount)) throw new Error('Payments do not equal LP-025 agreed amount — nothing changed');
  if ((lp.installments || []).length) throw new Error(`LP-025 already has ${lp.installments.length} installments — nothing changed`);

  const now = new Date();
  const installments = rows.map((x) => ({
    _id: new mongoose.Types.ObjectId(),
    description: x.description,
    amount: x.amount,
    paidAmount: x.amount,
    dueDate: x.date,
    status: 'Paid',
    paymentDate: x.date,
    paymentMode: '',
    paymentRemarks: `Payee: ${x.payee}`,
    whtRate: 0,
    drawnOn: x.payee,
    refNo: x.refNo,
    narration: x.chequeNo,
    createdAt: now,
    updatedAt: now
  }));

  if (APPLY) {
    const r = await db.collection('landpurchases').updateOne(
      { _id: lp._id, $or: [{ installments: { $size: 0 } }, { installments: { $exists: false } }] },
      { $set: { installments, balanceAmount: 0, updatedAt: now } }
    );
    console.log(r.modifiedCount === 1 ? `Added ${installments.length} payments to LP-025.` : 'Nothing changed (LP-025 changed meanwhile).');
  } else {
    console.log('Nothing written. Add --apply to save.');
  }
  await mongoose.disconnect();
})().catch(async (err) => { console.error(err.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });

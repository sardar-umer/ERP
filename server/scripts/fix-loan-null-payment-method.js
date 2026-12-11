/**
 * Loans whose unpaid installment rows carry paymentMethod: null (imported loans). The Loan model refused that null,
 * so every save of such a loan failed — payroll Mark as Paid deducted the salary but never reduced the loan.
 * This removes the null from those rows (an unpaid row has no payment method). Nothing else on the loan changes.
 *
 *   node server/scripts/fix-loan-null-payment-method.js                 dry run on MONGODB_URI (lists, changes nothing)
 *   node server/scripts/fix-loan-null-payment-method.js --apply         fix on MONGODB_URI
 *   node server/scripts/fix-loan-null-payment-method.js --prod          dry run on production (SSH tunnel, port 27018)
 *   node server/scripts/fix-loan-null-payment-method.js --prod --apply  fix production
 */
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const PROD = args.includes('--prod');

const uri = () => {
  if (!PROD) {
    require('dotenv').config();
    return process.env.MONGODB_URI;
  }
  const text = fs.readFileSync(path.join(__dirname, '../../.env.production'), 'utf8');
  const raw = text.match(/^MONGODB_URI\s*=\s*(.+)$/m)[1].trim().replace(/^['"]|['"]$/g, '');
  const u = new URL(raw);
  u.port = '27018';
  u.pathname = '/sgc_erp';
  u.searchParams.set('directConnection', 'true');
  return u.toString();
};

const NULL_ROW = { loanSchedule: { $elemMatch: { paymentMethod: { $type: 'null' } } } };

(async () => {
  await mongoose.connect(uri(), { serverSelectionTimeoutMS: 15000 });
  const db = mongoose.connection.db;
  console.log(`${PROD ? 'PRODUCTION' : `Database ${db.databaseName}`} — ${APPLY ? 'APPLY' : 'dry run (add --apply to fix)'}\n`);

  const loans = await db.collection('loans').find(NULL_ROW).project({ employee: 1, status: 1, loanType: 1, loanSchedule: 1 }).toArray();
  const employees = await db.collection('employees')
    .find({ _id: { $in: loans.map((l) => l.employee).filter(Boolean) } })
    .project({ employeeId: 1, firstName: 1, lastName: 1 }).toArray();
  const empById = new Map(employees.map((e) => [String(e._id), e]));

  let rows = 0;
  loans.forEach((l) => {
    const nullRows = (l.loanSchedule || []).filter((r) => r.paymentMethod === null);
    const paidWithNull = nullRows.filter((r) => ['Paid', 'Partial'].includes(r.status)).length;
    rows += nullRows.length;
    const e = empById.get(String(l.employee));
    console.log(`${String(e?.employeeId || '?').padEnd(8)} ${[e?.firstName, e?.lastName].filter(Boolean).join(' ').padEnd(28)} `
      + `${String(l.loanType || '').padEnd(10)} ${String(l.status).padEnd(10)} ${nullRows.length} row(s)`
      + `${paidWithNull ? `  (${paidWithNull} of them Paid/Partial)` : ''}`);
  });
  console.log(`\n${loans.length} loan(s), ${rows} installment row(s) with paymentMethod null`);

  if (!APPLY || !loans.length) {
    await mongoose.disconnect();
    return;
  }

  const res = await db.collection('loans').updateMany(
    NULL_ROW,
    { $unset: { 'loanSchedule.$[row].paymentMethod': '' } },
    { arrayFilters: [{ 'row.paymentMethod': { $type: 'null' } }] }
  );
  const left = await db.collection('loans').countDocuments(NULL_ROW);
  console.log(`\nFixed ${res.modifiedCount} loan(s). Loans still with a null payment method: ${left}`);

  // Check: each loan now passes the Loan model's validation (what Mark as Paid needs to save it)
  require('../models/hr/Loan');
  const Loan = mongoose.model('Loan');
  const fixed = await Loan.find({ _id: { $in: loans.map((l) => l._id) } });
  const invalid = fixed.filter((l) => l.validateSync());
  console.log(invalid.length
    ? `Still failing validation: ${invalid.map((l) => `${l._id} (${Object.keys(l.validateSync().errors).join(', ')})`).join('; ')}`
    : `All ${fixed.length} loan(s) now pass validation.`);
  await mongoose.disconnect();
})().catch(async (err) => { console.error(err.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });

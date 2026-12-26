#!/usr/bin/env node
/**
 * December 2026: conveyance of 2 employees was lowered on the employee record for a 30/31-day month, so tax (and
 * pay from January) treated it as permanent. Puts the normal conveyance back on the employee and keeps the lower
 * amount for December only (One-Month Allowance Change), then corrects the tax of the Draft December payroll.
 * The December conveyance paid does not change.
 *
 *   node server/scripts/fix-one-month-conveyance.js            dry run, writes nothing
 *   node server/scripts/fix-one-month-conveyance.js --write    apply
 * Options: --uri=<mongodb uri> (default MONGODB_URI), --direct
 */
require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });
const mongoose = require('mongoose');

const write = process.argv.includes('--write');
const arg = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const MONTH = 12;
const YEAR = 2026;
const FIXES = [
  { ids: ['2646', '02646'], normal: 12000, december: 11613 },
  { ids: ['4297', '04297'], normal: 10000, december: 9677 }
];

(async () => {
  await mongoose.connect(arg('uri') || process.env.MONGODB_URI, {
    autoIndex: false,
    autoCreate: false,
    serverSelectionTimeoutMS: 10000,
    ...(process.argv.includes('--direct') ? { directConnection: true, dbName: 'sgc_erp' } : {})
  });
  const Employee = require('../models/hr/Employee');
  const Payroll = require('../models/hr/Payroll');
  require('../models/hr/PayrollTaxSettings');
  const { calculateTaxForExistingPayroll, loadPayrollTaxSettings, toStoredTaxCalculation } = require('../utils/allowanceTaxCalculator');
  const { allowancesForPayrollMonth, activeAmount, resolveEmployeeIncomeTax } = require('../utils/allowanceHelpers');
  const settings = await loadPayrollTaxSettings();

  for (const fix of FIXES) {
    const employee = await Employee.findOne({ employeeId: { $in: fix.ids } }).lean();
    const payroll = employee && await Payroll.findOne({ employee: employee._id, month: MONTH, year: YEAR }).lean();
    const label = `${fix.ids[0]} ${employee?.firstName || ''} ${employee?.lastName || ''}`;
    // Only the exact situation found on 26 Dec 2026 is corrected
    if (!payroll || payroll.status !== 'Draft'
      || activeAmount(employee.allowances?.conveyance) !== fix.december
      || activeAmount(payroll.allowances?.conveyance) !== fix.december
      || (employee.monthlyAllowanceOverrides || []).some((o) => o.month === MONTH && o.year === YEAR)) {
      console.log(`${label}: skipped, the record is not as expected (already corrected, or payroll no longer Draft)`);
      continue;
    }
    const override = { month: MONTH, year: YEAR, amounts: { conveyance: fix.december }, arrears: {}, note: '30 of 31 days in December' };
    const fixed = {
      ...employee,
      allowances: { ...employee.allowances, conveyance: { ...employee.allowances.conveyance, isActive: true, amount: fix.normal } },
      monthlyAllowanceOverrides: [...(employee.monthlyAllowanceOverrides || []), override]
    };
    const calc = await calculateTaxForExistingPayroll({ payroll, employee: fixed, settings });
    const tax = resolveEmployeeIncomeTax(fixed, calc.totalTax).tax;
    const change = tax - payroll.incomeTax;
    const december = activeAmount(allowancesForPayrollMonth(fixed, MONTH, YEAR).allowances.conveyance);
    const january = activeAmount(allowancesForPayrollMonth(fixed, 1, YEAR + 1).allowances.conveyance);
    console.log(`${label}: December conveyance ${december} (no change), January onwards ${fix.december} -> ${january}, `
      + `December tax ${payroll.incomeTax} -> ${tax}, net ${payroll.netSalary} -> ${payroll.netSalary - change}`);
    if (!write) continue;

    await Employee.updateOne({ _id: employee._id }, {
      $set: { 'allowances.conveyance.amount': fix.normal },
      $push: { monthlyAllowanceOverrides: override }
    });
    const saved = await Payroll.updateOne({ _id: payroll._id, status: 'Draft', netSalary: payroll.netSalary }, {
      $set: {
        incomeTax: tax,
        totalDeductions: payroll.totalDeductions + change,
        netSalary: payroll.netSalary - change,
        taxCalculation: toStoredTaxCalculation(calc)
      }
    });
    console.log(`  saved (payroll ${saved.modifiedCount ? 'updated' : 'NOT updated, it changed meanwhile'})`);
  }
  console.log(write ? 'Done.' : 'Dry run: nothing was written.');
  await mongoose.disconnect();
})().catch((e) => {
  console.error(String(e.message).replace(/\/\/.*@/, '//'));
  process.exit(1);
});

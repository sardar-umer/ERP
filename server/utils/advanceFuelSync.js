/**
 * Advance salary: the held part (fuel + 5%) follows the fuel allowance of the month.
 *
 * An advance payroll is made early, so it carries the fuel the employee had that day. When the month's fuel is
 * updated later, only the held part changes: the advance (95%) and its Finance payment stay as they were.
 * - The payroll itself (fuel, total earnings, tax, net, held) shows the new figures: payslip and HR reports.
 * - An allowance the employee was given only after the advance was approved (e.g. food) is not in the advance, so it
 *   is added to the held part in full (advanceSplit.laterAllowances). Allowances the advance had are left alone.
 * - payroll.fuelAdjustment keeps the figures the advance was approved on. The advance payment voucher is always
 *   booked on those (advanceBookedPayroll); the month's regular payment books the difference.
 */
const mongoose = require('mongoose');
const { activeAmount, fuelAllowanceAmount, vehicleAllowanceAmount, resolveEmployeeIncomeTax } = require('./allowanceHelpers');
const { advanceSplitOf, computeAdvanceSalarySplit } = require('./advanceSalarySplit');

const plain = (doc) => (doc?.toObject ? doc.toObject() : doc);
const rupee = (n) => Math.round(Number(n) || 0);

const LATER_ALLOWANCES = [
  ['conveyance', 'Conveyance'], ['food', 'Food'], ['mobile', 'Mobile'], ['vehicle', 'Vehicle'], ['medical', 'Medical'],
  ['houseRent', 'House'], ['special', 'Special'], ['other', 'Other']
];
const amountOf = (allowances, key) => rupee(key === 'vehicle' ? vehicleAllowanceAmount(allowances) : activeAmount(allowances?.[key]));

const hasFuelAdjustment = (payroll) => Boolean(payroll?.isAdvancePayroll && payroll?.fuelAdjustment?.adjustedAt);

/** The payroll with the figures its advance was approved and booked on (unchanged when fuel was never updated) */
const advanceBookedPayroll = (payroll) => {
  if (!hasFuelAdjustment(payroll)) return payroll;
  const row = plain(payroll);
  const was = row.fuelAdjustment;
  const { laterAllowances = [], ...split } = row.advanceSplit || {};
  const notYetGiven = Object.fromEntries((laterAllowances || []).map((a) => [a.key, { isActive: false, amount: 0 }]));
  return {
    ...row,
    allowances: { ...row.allowances, ...notYetGiven, fuel: { isActive: was.fuel > 0, amount: was.fuel } },
    totalEarnings: was.totalEarnings,
    incomeTax: was.incomeTax,
    totalDeductions: was.totalDeductions,
    netSalary: was.netSalary,
    advanceSplit: { ...split, netSalary: rupee(was.netSalary), fuelHeld: was.fuelHeld, heldAmount: was.heldAmount }
  };
};

/**
 * What the regular payment books for one advance balance, in whole rupees:
 * booked = owed in Salaries Payable by the advance voucher, held = what is paid now,
 * tax / earnings = change of income tax and of salary expense (booked + earnings = held + tax).
 */
const advanceBalanceBooking = (payroll) => {
  const held = advanceSplitOf(payroll).heldAmount;
  if (!hasFuelAdjustment(payroll)) return { booked: held, held, tax: 0, earnings: 0 };
  const booked = rupee(payroll.fuelAdjustment.heldAmount);
  const tax = rupee(payroll.incomeTax) - rupee(payroll.fuelAdjustment.incomeTax);
  return { booked, held, tax, earnings: held - booked + tax };
};

/** The employee's allowances for the payroll month, the way the regular payroll takes them (null = no pay) */
const allowancesForMonth = (payroll, employee) => {
  const { applyPayrollProration } = require('./payrollPartialSalaryPay');
  const { allowances, skipPayroll } = applyPayrollProration(employee, payroll.month, payroll.year, payroll.grossSalary);
  if (skipPayroll) return null;
  const cut = Number(payroll.salaryPercentageCut?.percentage) || 0;
  const afterCut = (amount) => (cut > 0 ? rupee((amount * (100 - cut)) / 100) : amount);
  return { fuel: afterCut(fuelAllowanceAmount(allowances)), of: (key) => afterCut(amountOf(allowances, key)) };
};

/**
 * Update the held part of a month's advance payrolls from the employees' current fuel allowance and the allowances
 * given to them after the advance.
 * Left as they are (reported in skipped): paid, on hold, or already in the month's regular payment.
 */
const syncAdvanceHeldFuel = async ({ month, year, employeeIds = null, userId = null }) => {
  const Payroll = mongoose.model('Payroll');
  const Employee = mongoose.model('Employee');
  const PaymentApplication = require('../models/finance/PayrollPeriodPaymentApplication');
  const { loadPayrollTaxSettings, calculateTaxForExistingPayroll, toStoredTaxCalculation } = require('./allowanceTaxCalculator');
  const result = { updated: [], skipped: [] };

  const payrolls = await Payroll.find({
    month: Number(month),
    year: Number(year),
    isAdvancePayroll: true,
    status: { $nin: ['Paid', 'Cancelled'] },
    'advancePayment.balancePaidAt': null,
    ...(employeeIds ? { employee: { $in: employeeIds } } : {})
  }).lean();
  if (!payrolls.length) return result;

  const employees = new Map((await Employee.find({ _id: { $in: payrolls.map((p) => p.employee) } }).lean())
    .map((e) => [String(e._id), e]));
  const regularPayments = await PaymentApplication.find({
    month: Number(month),
    year: Number(year),
    isAdvance: { $ne: true },
    workflowStatus: { $in: ['draft', 'pending_authority', 'fully_approved'] }
  }).select('advanceBalancePayrollIds heldAdvanceBalancePayrollIds').lean();
  const inRegularPayment = new Set(regularPayments
    .flatMap((app) => [...(app.advanceBalancePayrollIds || []), ...(app.heldAdvanceBalancePayrollIds || [])])
    .map(String));
  let settings = null;

  for (const payroll of payrolls) {
    const employee = employees.get(String(payroll.employee));
    if (!employee) continue;
    const oldFuel = fuelAllowanceAmount(payroll.allowances);
    const now = allowancesForMonth(payroll, employee);
    if (!now) continue;
    const { fuel } = now;
    // Only what the advance did not have at all, or what an earlier update added
    const before = payroll.advanceSplit?.laterAllowances || [];
    const later = LATER_ALLOWANCES
      .filter(([key]) => amountOf(payroll.allowances, key) === 0 || before.some((a) => a.key === key))
      .map(([key, label]) => ({ key, label, old: amountOf(payroll.allowances, key), amount: now.of(key) }));
    const laterChanged = later.filter((a) => a.old !== a.amount);
    if (rupee(oldFuel) === rupee(fuel) && !laterChanged.length) continue;
    const laterChange = laterChanged.reduce((t, a) => t + a.amount - a.old, 0);

    const who = {
      employeeId: employee.employeeId,
      name: `${employee.firstName || ''} ${employee.lastName || ''}`.trim(),
      batchNumber: payroll.advanceBatchNumber || '',
      oldFuel: rupee(oldFuel),
      newFuel: rupee(fuel),
      allowances: laterChanged.map(({ label, old, amount }) => ({ label, old, amount }))
    };
    if (payroll.salaryHold?.isHeld) {
      result.skipped.push({ ...who, reason: 'Salary is on hold' });
      continue;
    }
    if (inRegularPayment.has(String(payroll._id)) || payroll.advancePayment?.balancePaymentApplication) {
      result.skipped.push({ ...who, reason: 'Held balance is already in the regular payroll payment' });
      continue;
    }

    settings = settings || await loadPayrollTaxSettings();
    const allowances = {
      ...payroll.allowances,
      ...Object.fromEntries(laterChanged.map((a) => [a.key, { isActive: a.amount > 0, amount: a.amount }])),
      fuel: { isActive: fuel > 0, amount: fuel }
    };
    // Only the change of tax caused by this update is applied, so a tax corrected by hand is kept
    const taxOf = (allow) => calculateTaxForExistingPayroll({ payroll: { ...payroll, allowances: allow }, employee, settings });
    const [taxBefore, taxAfter] = [await taxOf(payroll.allowances), await taxOf(allowances)];
    const taxChange = resolveEmployeeIncomeTax(employee, taxAfter.totalTax).tax
      - resolveEmployeeIncomeTax(employee, taxBefore.totalTax).tax;

    const next = {
      allowances,
      totalEarnings: (Number(payroll.totalEarnings) || 0) - oldFuel + fuel + laterChange,
      incomeTax: Math.max(0, (Number(payroll.incomeTax) || 0) + taxChange)
    };
    const appliedTaxChange = next.incomeTax - (Number(payroll.incomeTax) || 0);
    next.totalDeductions = (Number(payroll.totalDeductions) || 0) + appliedTaxChange;
    next.netSalary = (Number(payroll.netSalary) || 0) - oldFuel + fuel + laterChange - appliedTaxChange;

    // Still Draft: nothing approved or booked yet, so the whole split is simply worked out again
    const isDraft = payroll.status === 'Draft';
    const split = isDraft ? computeAdvanceSalarySplit({ ...payroll, ...next }) : advanceSplitOf(payroll);
    const oldHeld = advanceSplitOf(payroll).heldAmount;
    const heldAmount = rupee(next.netSalary) - split.advanceAmount;
    if (heldAmount <= 0) {
      result.skipped.push({ ...who, reason: 'Nothing would be left to pay after the advance' });
      continue;
    }

    const laterAllowances = later.filter((a) => a.amount > 0).map(({ key, label, amount }) => ({ key, label, amount }));
    const { laterAllowances: _earlier, ...splitFigures } = split;
    const set = {
      'allowances.fuel': allowances.fuel,
      ...Object.fromEntries(laterChanged.map((a) => [`allowances.${a.key}`, allowances[a.key]])),
      totalEarnings: next.totalEarnings,
      incomeTax: next.incomeTax,
      totalDeductions: next.totalDeductions,
      netSalary: next.netSalary,
      advanceSplit: {
        ...splitFigures,
        netSalary: rupee(next.netSalary),
        fuelHeld: rupee(fuel),
        heldAmount,
        ...(!isDraft && laterAllowances.length ? { laterAllowances } : {})
      },
      // First update keeps the figures the advance was approved on; later ones never replace them
      fuelAdjustment: isDraft ? null : {
        ...(hasFuelAdjustment(payroll) ? payroll.fuelAdjustment : {
          fuel: oldFuel,
          totalEarnings: payroll.totalEarnings,
          incomeTax: payroll.incomeTax,
          totalDeductions: payroll.totalDeductions,
          netSalary: payroll.netSalary,
          fuelHeld: split.fuelHeld,
          heldAmount: split.heldAmount
        }),
        adjustedAt: new Date(),
        adjustedBy: userId
      }
    };
    if (appliedTaxChange) set.taxCalculation = toStoredTaxCalculation(taxAfter);
    // Direct update: an approved payroll is locked for every other change. The guard drops a payroll that
    // entered a payment or was edited meanwhile.
    const saved = await Payroll.updateOne({
      _id: payroll._id,
      netSalary: payroll.netSalary,
      status: payroll.status,
      'advancePayment.balancePaymentApplication': null
    }, { $set: set });
    if (!saved.modifiedCount) {
      result.skipped.push({ ...who, reason: 'Payroll changed at the same time, run again' });
      continue;
    }
    result.updated.push({ ...who, advanceAmount: split.advanceAmount, oldHeld, newHeld: heldAmount });
  }
  return result;
};

module.exports = { hasFuelAdjustment, advanceBookedPayroll, advanceBalanceBooking, syncAdvanceHeldFuel };

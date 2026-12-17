/**
 * Arrears paid with an advance salary payroll (HR, Dec 2026).
 *
 * An employee's arrears are kept one per type on the employee (arrears.salaryAdjustment, …), each with a
 * month / year and a status. A regular payroll pays only the arrears dated its own month. An advance can
 * pay any pending arrears HR picks (an older month left unpaid, or one dated later), and they are paid in
 * full with the advance (outside the 95% / held split).
 *
 * The advance payroll records exactly which arrears it paid (payroll.appliedArrears), so removing the
 * employee from a Draft batch puts those arrears back to Pending.
 */
const Employee = require('../models/hr/Employee');
const { ARREARS_TYPES } = require('./employeeArrearsUpdate');
const {
  calculateTaxForExistingPayroll,
  loadPayrollTaxSettings
} = require('./allowanceTaxCalculator');
const { resolveEmployeeIncomeTax } = require('./allowanceHelpers');

const ARREARS_LABELS = {
  salaryAdjustment: 'Salary adjustment',
  bonusPayment: 'Bonus payment',
  overtimePayment: 'Overtime payment',
  allowanceAdjustment: 'Allowance adjustment',
  deductionReversal: 'Deduction reversal',
  other: 'Other'
};

const r0 = (n) => Math.round(Number(n) || 0);

/** Pending arrears of one employee (active, not Paid / Cancelled, amount above 0), oldest first */
const pendingArrearsOf = (employee) => {
  const list = [];
  for (const arrearsType of ARREARS_TYPES) {
    const a = employee?.arrears?.[arrearsType];
    if (!a || !a.isActive || a.status === 'Paid' || a.status === 'Cancelled' || !(Number(a.amount) > 0)) continue;
    list.push({
      arrearsType,
      label: ARREARS_LABELS[arrearsType] || arrearsType,
      month: Number(a.month) || null,
      year: Number(a.year) || null,
      amount: r0(a.amount),
      description: a.description || '',
      status: a.status || 'Pending'
    });
  }
  return list.sort((x, y) => ((x.year || 0) * 12 + (x.month || 0)) - ((y.year || 0) * 12 + (y.month || 0)));
};

/** The arrears a payroll month pays by default: those dated that month (what the regular payroll pays) */
const isDueInMonth = (entry, month, year) => entry.month === Number(month) && entry.year === Number(year);

/** Pending arrears for many employees: Map(employeeId → entries) — only employees that have some */
const loadPendingArrearsByEmployee = async (employeeIds = null) => {
  const filter = { $or: ARREARS_TYPES.map((t) => ({ [`arrears.${t}.isActive`]: true })) };
  if (employeeIds) filter._id = { $in: employeeIds };
  const employees = await Employee.find(filter).select('arrears').lean();
  const map = new Map();
  employees.forEach((e) => {
    const list = pendingArrearsOf(e);
    if (list.length) map.set(String(e._id), list);
  });
  return map;
};

/**
 * Mark the given arrears of an employee Paid or back to Pending. Each entry only changes while the employee's
 * arrears of that type still has the same month / year (so a later edit of that arrears is never touched).
 */
const setArrearsEntriesStatus = async (employeeId, entries, status) => {
  if (!entries?.length) return 0;
  const employee = await Employee.findById(employeeId).select('arrears').lean();
  if (!employee?.arrears) return 0;
  const set = {};
  entries.forEach((entry) => {
    const a = employee.arrears[entry.arrearsType];
    if (!a || Number(a.month) !== Number(entry.month) || Number(a.year) !== Number(entry.year)) return;
    if (status === 'Paid' && (a.status === 'Paid' || a.status === 'Cancelled')) return;
    if (status === 'Pending' && a.status !== 'Paid') return;
    set[`arrears.${entry.arrearsType}.status`] = status;
    set[`arrears.${entry.arrearsType}.paidDate`] = status === 'Paid' ? new Date() : null;
  });
  if (!Object.keys(set).length) return 0;
  await Employee.findByIdAndUpdate(employeeId, { $set: set }, { runValidators: false });
  return Object.keys(set).length / 2;
};

/** Pick the arrears to pay: the chosen types (any month), or by default the ones dated the payroll month */
const pickArrears = (pending, month, year, chosenTypes = null) => (Array.isArray(chosenTypes)
  ? pending.filter((e) => chosenTypes.includes(e.arrearsType))
  : pending.filter((e) => isDueInMonth(e, month, year)));

const toApplied = (entries) => entries.map((e) => ({
  arrearsType: e.arrearsType,
  month: e.month,
  year: e.year,
  amount: r0(e.amount),
  description: e.description || ''
}));

/**
 * Add arrears to a Draft advance payroll (mongoose doc): earnings, tax and net salary change by the arrears;
 * the 95% / held split is redone by the payroll's save hook. Returns { added, taxChange }.
 */
const addArrearsToAdvancePayroll = async (payroll, entries, { settings = null, employee = null } = {}) => {
  const fresh = entries.filter((e) => !(payroll.appliedArrears || []).some((x) => x.arrearsType === e.arrearsType
    && Number(x.month) === Number(e.month) && Number(x.year) === Number(e.year)));
  const added = fresh.reduce((t, e) => t + r0(e.amount), 0);
  if (!added) return { added: 0, taxChange: 0, entries: [] };

  const taxSettings = settings || await loadPayrollTaxSettings();
  const emp = employee || await Employee.findById(payroll.employee)
    .select('manualTax eobi hireDate appointmentDate allowances monthlyAllowanceOverrides')
    .lean();
  const plain = payroll.toObject ? payroll.toObject() : payroll;
  const taxOf = async (arrears) => {
    const calc = await calculateTaxForExistingPayroll({ payroll: { ...plain, arrears }, employee: emp, settings: taxSettings });
    return { calc, tax: r0(resolveEmployeeIncomeTax(emp, calc.totalTax).tax) };
  };
  const before = await taxOf(r0(payroll.arrears));
  const after = await taxOf(r0(payroll.arrears) + added);
  // Only the change the arrears make, so any earlier adjustment of this payroll's tax is kept
  const taxChange = after.tax - before.tax;

  payroll.arrears = r0(payroll.arrears) + added;
  payroll.totalEarnings = r0(payroll.totalEarnings) + added;
  payroll.incomeTax = Math.max(0, r0(payroll.incomeTax) + taxChange);
  payroll.totalDeductions = r0(payroll.totalDeductions) + taxChange;
  payroll.netSalary = r0(payroll.netSalary) + added - taxChange;
  if (payroll.taxCalculation) {
    payroll.taxCalculation.totalTax = payroll.incomeTax;
    payroll.taxCalculation.arrearsTax = r0(after.calc.arrearsTax);
    payroll.taxCalculation.arrearsTaxableIncome = r0(after.calc.arrearsTaxableIncome);
    payroll.taxCalculation.annualTaxableIncome = r0(after.calc.annualTaxableIncome);
    payroll.taxCalculation.annualTax = r0(after.calc.annualTax);
  }
  payroll.appliedArrears = [...(payroll.appliedArrears || []), ...toApplied(fresh)];
  return { added, taxChange, entries: fresh };
};

module.exports = {
  ARREARS_LABELS,
  pendingArrearsOf,
  isDueInMonth,
  loadPendingArrearsByEmployee,
  setArrearsEntriesStatus,
  pickArrears,
  toApplied,
  addArrearsToAdvancePayroll
};

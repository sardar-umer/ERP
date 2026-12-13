/**
 * One-time special allowance (HR, Dec 2026): an amount for one payroll month only, e.g. Christmas
 * 10,000 for Christian staff.
 *   - Tax free: added to total earnings and net salary, never to taxable income (tax is unchanged)
 *   - One time: kept per employee + month in PayrollOneTimeAllowance, never on the employee master
 *   - Advance salary: paid 100% with the advance (see advanceSalarySplit)
 *   - A one-month salary % cut does not cut it
 */
const mongoose = require('mongoose');

const roundPKR = (n) => Math.round(Number(n) || 0);

/** One-time allowance amount on a payroll (doc or plain object) */
const oneTimeAllowanceAmount = (payroll) => Math.max(0, roundPKR(payroll?.oneTimeAllowance?.amount));

/**
 * Put this month's one-time allowance on a payroll (replacing any earlier one): total earnings and net
 * salary move by the difference; tax and deductions stay as they are. entry null/0 removes it.
 * @returns {number} the change in net salary
 */
const setOneTimeAllowanceOnPayrollData = (data, entry) => {
  if (!data) return 0;
  const prev = oneTimeAllowanceAmount(data);
  const next = Math.max(0, roundPKR(entry?.amount));
  const delta = next - prev;
  if (delta) {
    data.totalEarnings = roundPKR((Number(data.totalEarnings) || 0) + delta);
    data.netSalary = roundPKR((Number(data.netSalary) || 0) + delta);
  }
  data.oneTimeAllowance = next > 0
    ? { amount: next, reason: String(entry?.reason || '').trim().slice(0, 300) }
    : { amount: 0, reason: '' };
  if (typeof data.markModified === 'function') data.markModified('oneTimeAllowance');
  return delta;
};

/** employeeId → { amount, reason } for the month */
const loadOneTimeAllowanceMap = async (month, year, employeeIds = null) => {
  const PayrollOneTimeAllowance = require('../models/hr/PayrollOneTimeAllowance');
  const filter = { month: Number(month), year: Number(year) };
  if (employeeIds) filter.employee = { $in: employeeIds };
  const rows = await PayrollOneTimeAllowance.find(filter).select('employee amount reason').lean();
  return new Map(rows.map((r) => [String(r.employee), { amount: r.amount, reason: r.reason || '' }]));
};

/**
 * Save one-time allowances for a month (bulk). Amount 0 / blank removes the employee's entry.
 * Each employee's Draft payroll for the month (regular or advance) is updated at once; a payroll past
 * Draft is left as it is and reported.
 * @param {{ month:number, year:number, reason?:string, entries:Array<{employeeId:string, amount:number, reason?:string}>, userId?:string }} args
 */
const saveOneTimeAllowances = async ({ month, year, reason = '', entries = [], userId = null }) => {
  const PayrollOneTimeAllowance = require('../models/hr/PayrollOneTimeAllowance');
  const Payroll = require('../models/hr/Payroll');
  const { isPayrollRecordLocked } = require('./payrollLock');

  const m = Number(month);
  const y = Number(year);
  const defaultReason = String(reason || '').trim().slice(0, 300);
  const byEmployee = new Map();
  entries.forEach((e) => {
    const id = String(e?.employeeId || '');
    if (!mongoose.Types.ObjectId.isValid(id)) return;
    const amount = Math.max(0, roundPKR(e.amount));
    byEmployee.set(id, { amount, reason: String(e.reason ?? defaultReason).trim().slice(0, 300) || defaultReason });
  });

  let saved = 0;
  let removed = 0;
  for (const [employee, { amount, reason: r }] of byEmployee) {
    if (amount > 0) {
      await PayrollOneTimeAllowance.findOneAndUpdate(
        { employee, month: m, year: y },
        { $set: { amount, reason: r, updatedBy: userId }, $setOnInsert: { createdBy: userId } },
        { upsert: true, new: true, runValidators: true }
      );
      saved += 1;
    } else {
      const res = await PayrollOneTimeAllowance.deleteOne({ employee, month: m, year: y });
      removed += res.deletedCount || 0;
    }
  }

  // Payrolls already made for the month
  const payrolls = await Payroll.find({
    employee: { $in: [...byEmployee.keys()] },
    month: m,
    year: y,
    status: { $ne: 'Cancelled' }
  }).populate('employee', 'employeeId firstName lastName');

  let payrollsUpdated = 0;
  const lockedPayrolls = [];
  for (const payroll of payrolls) {
    const id = String(payroll.employee?._id || payroll.employee);
    const entry = byEmployee.get(id);
    const next = entry?.amount > 0 ? entry : null;
    const same = oneTimeAllowanceAmount(payroll) === (next ? next.amount : 0)
      && String(payroll.oneTimeAllowance?.reason || '') === String(next?.reason || '');
    if (same) continue;
    if (isPayrollRecordLocked(payroll.status)) {
      lockedPayrolls.push({
        employeeId: payroll.employee?.employeeId || '',
        name: `${payroll.employee?.firstName || ''} ${payroll.employee?.lastName || ''}`.trim(),
        status: payroll.status
      });
      continue;
    }
    setOneTimeAllowanceOnPayrollData(payroll, next);
    if (userId) payroll.updatedBy = userId;
    await payroll.save(); // advance payroll: the save hook re-works the advance split
    payrollsUpdated += 1;
  }

  return { saved, removed, payrollsUpdated, lockedPayrolls };
};

module.exports = {
  oneTimeAllowanceAmount,
  setOneTimeAllowanceOnPayrollData,
  loadOneTimeAllowanceMap,
  saveOneTimeAllowances
};

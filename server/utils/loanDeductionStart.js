/**
 * First payroll month of a loan, together with the payrolls already made:
 *  - Draft payroll: the installment is put in / taken out at once;
 *  - payroll past Draft: its figures are signed, so they are never changed.
 * Payrolls made later follow the loan's start month (utils/loanPayrollDeduction).
 */
const { isPayrollRecordLocked } = require('./payrollLock');
const { effectiveLoanDeductionForPayroll } = require('./loanPayrollDeduction');
const { saveWithPayrolls, label } = require('./loanPause');

const payrollsOfEmployee = (loan) => require('../models/hr/Payroll').find({ employee: loan.employee?._id || loan.employee });

/** { month, year } has a payroll that is already past Draft */
const monthIsSigned = async (loan, { month, year }) =>
  (await payrollsOfEmployee(loan).where({ month, year }).select('status').lean()).some((p) => isPayrollRecordLocked(p.status));

/**
 * `change()` edits the loan (start month, status, schedule). Saves it and corrects the Draft payrolls by the
 * difference for THIS loan. refuseSigned: throw, with nothing saved, when a signed payroll would need changing.
 * Returns the text about corrected payrolls ('' when none).
 */
const saveStartChange = async (loan, change, { refuseSigned = false } = {}) => {
  const payrolls = await payrollsOfEmployee(loan);
  const amount = (p) => effectiveLoanDeductionForPayroll(loan, p.month, p.year);
  const before = new Map(payrolls.map((p) => [String(p._id), Number(p.loanDeductions) > 0 ? amount(p) : 0]));
  change();
  const difference = (p) => amount(p) - before.get(String(p._id));
  const affected = payrolls.filter((p) => difference(p) !== 0);
  const signed = affected.filter((p) => isPayrollRecordLocked(p.status));
  if (refuseSigned && signed.length) {
    throw Object.assign(new Error(`The start month was not changed. ${signed
      .map((p) => `The ${label(p)} payroll is already "${p.status}" ${before.get(String(p._id)) > 0 ? 'with' : 'without'} the installment`).join('; ')}.`), { statusCode: 400 });
  }
  return saveWithPayrolls(loan, affected.filter((p) => !isPayrollRecordLocked(p.status)), difference);
};

module.exports = { saveStartChange, monthIsSigned };

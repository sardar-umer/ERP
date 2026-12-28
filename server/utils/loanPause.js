/**
 * Pause / resume a loan's salary deduction, together with the payrolls already made for those months:
 *  - Draft payroll: its loan deduction is taken out (pause) or put back (resume) at once;
 *  - payroll past Draft: its figures are signed, so that month is refused with the reason.
 * Payrolls made later follow loan.pausedMonths (utils/loanPayrollDeduction).
 */
const Payroll = require('../models/hr/Payroll');
const { isPayrollRecordLocked } = require('./payrollLock');
const { effectiveLoanDeductionForPayroll, ACTIVE_LOAN_STATUSES } = require('./loanPayrollDeduction');
const { changePauses, recordedMonthProblem, lastPaidKey, keyOf } = require('./loanPauseSchedule');

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const label = ({ month, year }) => `${MONTHS[month - 1]} ${year}`;
const listOf = (months) => months.map(label).join(', ');
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

class LoanPauseError extends Error {
  constructor(message) { super(message); this.statusCode = 400; }
}

const cleanMonths = (months) => {
  const seen = new Map();
  (months || []).forEach((p) => {
    const month = Number(p.month);
    const year = Number(p.year);
    if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 2020 || year > 2100) {
      throw new LoanPauseError('Choose a valid month and year');
    }
    seen.set(keyOf(month, year), { month, year });
  });
  if (!seen.size) throw new LoanPauseError('Choose the months');
  if (seen.size > 36) throw new LoanPauseError('A loan can be paused for at most 36 months at a time');
  return [...seen.entries()].sort((a, b) => a[0] - b[0]).map(([, p]) => p);
};

const payrollsOf = (loan, months) => Payroll.find({
  employee: loan.employee?._id || loan.employee,
  $or: months.map(({ month, year }) => ({ month, year }))
});

const isPaused = (loan, p) => (loan.pausedMonths || []).some((x) => x.month === p.month && x.year === p.year);

const changeDraftDeduction = async (payroll, change) => {
  const before = Number(payroll.loanDeductions) || 0;
  const after = round2(Math.max(0, before + change));
  const moved = round2(after - before);
  if (!moved) return false;
  payroll.loanDeductions = after;
  payroll.totalDeductions = round2((Number(payroll.totalDeductions) || 0) + moved);
  payroll.netSalary = round2((Number(payroll.netSalary) || 0) - moved);
  await payroll.save();
  return true;
};

/** Saves the loan, then corrects the Draft payrolls. `changeOf(payroll)` is the rupees added to its loan deduction. */
const saveWithPayrolls = async (loan, payrolls, changeOf) => {
  await loan.save();
  const updated = [];
  const failed = [];
  for (const payroll of payrolls) {
    try {
      if (await changeDraftDeduction(payroll, changeOf(payroll))) updated.push({ month: payroll.month, year: payroll.year });
    } catch (err) {
      console.error('Loan pause: draft payroll not corrected', String(payroll._id), err.message);
      failed.push({ month: payroll.month, year: payroll.year });
    }
  }
  return [
    updated.length ? ` Draft payroll corrected: ${listOf(updated)}.` : '',
    failed.length ? ` The Draft payroll of ${listOf(failed)} could NOT be corrected: please regenerate it.` : ''
  ].join('');
};

const pauseLoan = async (loan, { months, reason, userId }) => {
  if (!ACTIVE_LOAN_STATUSES.includes(loan.status)) {
    throw new LoanPauseError(`Only an approved, disbursed or active loan can be paused (this loan is ${loan.status})`);
  }
  const wanted = cleanMonths(months).filter((p) => !isPaused(loan, p));
  if (!wanted.length) throw new LoanPauseError('The loan is already paused for these months');

  const payrolls = await payrollsOf(loan, wanted);
  // What each payroll holds for THIS loan, read before the pause
  const held = new Map(payrolls.map((p) => [String(p._id),
    Number(p.loanDeductions) > 0 ? effectiveLoanDeductionForPayroll(loan, p.month, p.year) : 0]));
  const blocked = wanted.map((p) => {
    const recorded = recordedMonthProblem(loan, p.month, p.year);
    if (recorded) return `${label(p)}: ${recorded}`;
    const signed = payrolls.find((x) => x.month === p.month && x.year === p.year
      && held.get(String(x._id)) > 0 && isPayrollRecordLocked(x.status));
    return signed ? `${label(p)}: its payroll already has the installment deducted and is "${signed.status}"` : '';
  }).filter(Boolean);
  if (blocked.length) throw new LoanPauseError(`Nothing was paused. ${blocked.join('; ')}. Please pause from a later month.`);

  const note = String(reason || '').trim();
  changePauses(loan, { add: wanted.map((p) => ({ ...p, reason: note, pausedBy: userId, pausedAt: new Date() })) });
  loan.notes.push({ content: `Loan deduction paused for ${listOf(wanted)}.${note ? ` Reason: ${note}` : ''}`, addedBy: userId });
  loan.updatedBy = userId;
  const payrollText = await saveWithPayrolls(loan, payrolls, (p) => -held.get(String(p._id)));
  return { added: wanted, message: `Loan paused for ${listOf(wanted)}.${payrollText}` };
};

const resumeLoan = async (loan, { months, userId }) => {
  const wanted = cleanMonths(months).filter((p) => isPaused(loan, p));
  if (!wanted.length) throw new LoanPauseError('The loan is not paused for these months');

  const payrolls = await payrollsOf(loan, wanted);
  const paidUpTo = lastPaidKey(loan);
  const blocked = wanted.map((p) => {
    if (keyOf(p.month, p.year) <= paidUpTo) return `${label(p)}: later installments are already paid`;
    const signed = payrolls.find((x) => x.month === p.month && x.year === p.year && isPayrollRecordLocked(x.status));
    return signed ? `${label(p)}: its payroll is already "${signed.status}" without the deduction` : '';
  }).filter(Boolean);
  if (blocked.length) throw new LoanPauseError(`Nothing was resumed. ${blocked.join('; ')}.`);

  changePauses(loan, { remove: wanted });
  loan.notes.push({ content: `Loan deduction resumed for ${listOf(wanted)}.`, addedBy: userId });
  loan.updatedBy = userId;
  const payrollText = await saveWithPayrolls(loan, payrolls, (p) => effectiveLoanDeductionForPayroll(loan, p.month, p.year));
  return { removed: wanted, message: `Loan deduction resumed for ${listOf(wanted)}.${payrollText}` };
};

module.exports = { pauseLoan, resumeLoan, saveWithPayrolls, label };

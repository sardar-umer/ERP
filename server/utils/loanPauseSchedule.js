/**
 * Pausing a loan: payroll deducts nothing in the paused months (loan.pausedMonths), and the unpaid installments move
 * forward by those months. A pause never changes the installment or the amount still owed; only due dates move.
 *
 * pausedMonths[].scheduleShifted says whether that month really moved the schedule (it does not when no installment
 * fell in it), so removing the pause moves back exactly what was moved.
 */
const { pkParts, pkDate } = require('./pakistanDay');

const UNPAID = ['Pending', 'Overdue', 'Partial'];
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const keyOf = (month, year) => Number(year) * 12 + Number(month) - 1;
const pauseKey = (p) => keyOf(p.month, p.year);
const dateKey = (date) => {
  const { y, m } = pkParts(date);
  return y * 12 + m;
};
const isUnpaid = (row) => UNPAID.includes(row.status);

/** Same day and time, n months later or earlier (the last day of a shorter month) */
const moveMonths = (date, n) => {
  const { y, m, d } = pkParts(date);
  const lastDay = new Date(Date.UTC(y, m + n + 1, 0)).getUTCDate();
  const time = new Date(date).getTime() - pkDate(y, m, d).getTime();
  return new Date(pkDate(y, m + n, Math.min(d, lastDay)).getTime() + time);
};

const moveUnpaid = (loan, isMoved, n) => (loan.loanSchedule || []).forEach((row) => {
  if (isUnpaid(row) && isMoved(dateKey(row.dueDate))) row.dueDate = moveMonths(row.dueDate, n);
});

/** Month of the last installment already recorded; pauses up to it belong to the past and stay as they are */
const lastPaidKey = (loan) => (loan.loanSchedule || [])
  .filter((r) => r.status === 'Paid' && !r.isLumpSum && r.dueDate)
  .reduce((max, r) => Math.max(max, dateKey(r.dueDate)), -Infinity);

/**
 * Loans paused before Dec 2026 hold a 'Paused' row plus an extra row at the end for the same money, and counted both as
 * owed. Bring back the original rows: the Paused row is unpaid again and its extra row goes (or, when the extra row
 * already received money, that one stays instead).
 */
const cleanOldPauseRows = (loan) => {
  const rows = loan.loanSchedule || [];
  if (!rows.some((r) => r.status === 'Paused' || (r.isPauseExtension && isUnpaid(r)))) return;

  const hasMoney = (r) => r.status === 'Paid' || Number(r.paidAmount) > 0;
  const settled = new Set(rows.filter((r) => r.isPauseExtension && hasMoney(r)).map((r) => keyOf(r.pauseMonth, r.pauseYear)));
  const kept = rows.filter((r) => (r.status === 'Paused'
    ? !settled.has(keyOf(r.pauseCalendarMonth, r.pauseCalendarYear))
    : !r.isPauseExtension || hasMoney(r)));
  (loan.pausedMonths || []).forEach((p) => { p.scheduleShifted = false; });

  let after = 0;
  for (let i = kept.length - 1; i >= 0; i -= 1) {
    const row = kept[i];
    row.installmentNumber = i + 1;
    if (row.status === 'Paused') {
      row.status = Number(row.paidAmount) > 0 ? 'Partial' : 'Pending';
      row.pauseCalendarMonth = undefined;
      row.pauseCalendarYear = undefined;
    }
    if (isUnpaid(row)) {
      row.balance = round2(after);
      after += Number(row.principal) || 0;
    }
  }
  loan.loanSchedule = kept;
  loan.emiManuallyAdjusted = true; // the model must not work out a new installment from the row count
  loan.loanTerm = kept.length;
  loan.outstandingBalance = round2(kept.filter(isUnpaid).reduce((t, r) => t + r.amount - (r.paidAmount || 0), 0));
  loan.totalPayable = round2((loan.totalPaid || 0) + loan.outstandingBalance);
};

const applyPauses = (loan, pauses) => pauses
  .sort((a, b) => pauseKey(a) - pauseKey(b))
  .forEach((p) => {
    const key = pauseKey(p);
    p.scheduleShifted = (loan.loanSchedule || []).some((r) => isUnpaid(r) && dateKey(r.dueDate) === key);
    if (p.scheduleShifted) moveUnpaid(loan, (k) => k >= key, 1);
  });

const livePauses = (loan) => {
  const paidUpTo = lastPaidKey(loan);
  return (loan.pausedMonths || []).filter((p) => pauseKey(p) > paidUpTo);
};

/** Add and remove paused months, and move the unpaid installments to match */
const changePauses = (loan, { add = [], remove = [] }) => {
  cleanOldPauseRows(loan);
  livePauses(loan)
    .sort((a, b) => pauseKey(b) - pauseKey(a))
    .forEach((p) => { if (p.scheduleShifted) moveUnpaid(loan, (k) => k > pauseKey(p), -1); });

  const removed = new Set(remove.map(pauseKey));
  loan.pausedMonths = [...(loan.pausedMonths || []).filter((p) => !removed.has(pauseKey(p))), ...add];
  applyPauses(loan, livePauses(loan));
};

/** After the unpaid schedule was built afresh (new installment or start month): skip the paused months again */
const reconcileScheduleWithPauses = (loan) => applyPauses(loan, livePauses(loan));

/** Why a month can no longer be paused or resumed, or '' */
const recordedMonthProblem = (loan, month, year) => ((loan.loanSchedule || []).some((r) => r.status === 'Paid'
  && !r.isLumpSum && dateKey(r.dueDate) === keyOf(month, year)) ? 'its installment is already paid' : '');

module.exports = { changePauses, reconcileScheduleWithPauses, recordedMonthProblem, lastPaidKey, keyOf };

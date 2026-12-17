/**
 * Days a payslip is paid for, e.g. { paidDays: 22, daysInMonth: 31 }.
 * - Full month: every calendar day of the month.
 * - Joining-month or partial-days pay: the prorated payable days.
 * - Attendance deduction taken: minus the absent days it was charged for.
 * Display only; nothing is calculated from it.
 * Keep in step with client/src/utils/payslipPaidDays.js
 */
const payslipPaidDays = (payroll = {}) => {
  const month = Number(payroll.month);
  const year = Number(payroll.year);
  const calendarDays = month && year ? new Date(year, month, 0).getDate() : 30;
  const pr = payroll.proration || {};
  const daysInMonth = Number(pr.daysInMonth) || calendarDays;
  let paidDays = pr.isProrated && Number(pr.payableDays) > 0 ? Number(pr.payableDays) : daysInMonth;
  if (Number(payroll.attendanceDeduction) > 0 && Number(payroll.absentDays) > 0) {
    paidDays -= Number(payroll.absentDays);
  }
  return { paidDays: Math.max(0, Math.min(daysInMonth, Math.round(paidDays))), daysInMonth };
};

module.exports = { payslipPaidDays };

/**
 * Advance salary split (HR rule, Dec 2026):
 *   base    = net salary − fuel allowance
 *   advance = 95% of base, rounded down to the rupee (paid early)
 *   held    = net salary − advance  (= fuel allowance + 5%), paid with the regular monthly payroll
 * No fuel allowance → advance is 95% of net. The 95% is fixed.
 */
const { fuelAllowanceAmount } = require('./allowanceHelpers');

const ADVANCE_SALARY_PERCENT = 95;

const computeAdvanceSalarySplit = (payrollLike) => {
  const net = Math.max(0, Math.round(Number(payrollLike?.netSalary) || 0));
  const fuel = Math.max(0, Math.round(fuelAllowanceAmount(payrollLike?.allowances)));
  const fuelHeld = Math.min(fuel, net);
  const baseAmount = net - fuelHeld;
  const advanceAmount = Math.floor((baseAmount * ADVANCE_SALARY_PERCENT) / 100);
  return {
    percent: ADVANCE_SALARY_PERCENT,
    netSalary: net,
    fuelHeld,
    baseAmount,
    advanceAmount,
    heldAmount: net - advanceAmount
  };
};

/** Set payroll.advanceSplit for an advance payroll (plain object or mongoose doc). */
const applyAdvanceSalarySplit = (payroll) => {
  if (!payroll?.isAdvancePayroll) return payroll;
  payroll.advanceSplit = computeAdvanceSalarySplit(payroll);
  return payroll;
};

/** The split of an advance payroll: the stored one when it matches the net salary, else worked out now */
const advanceSplitOf = (payroll) => {
  const fresh = computeAdvanceSalarySplit(payroll);
  const stored = payroll?.advanceSplit;
  if (stored && stored.advanceAmount != null && Number(stored.netSalary) === fresh.netSalary
    && Number(stored.advanceAmount) + Number(stored.heldAmount) === fresh.netSalary) {
    return { ...fresh, ...(stored.toObject ? stored.toObject() : stored) };
  }
  return fresh;
};

/** Advance paid, balance (fuel + 5%) not yet paid */
const isAdvanceBalancePending = (payroll) => Boolean(
  payroll?.isAdvancePayroll && payroll?.advancePayment?.advancePaidAt && !payroll?.advancePayment?.balancePaidAt
  && payroll?.status !== 'Paid'
);

const fmtRs = (n) => Math.round(Number(n) || 0).toLocaleString('en-PK');
const fmtDay = (d) => new Date(d).toLocaleDateString('en-GB');

/** Payslip / report wording of an advance payroll's two parts and where each stands */
const advanceSplitStatus = (payroll) => {
  const sp = advanceSplitOf(payroll);
  const ap = payroll?.advancePayment || {};
  const paidInFull = payroll?.status === 'Paid';
  const advanceStatus = ap.advancePaidAt
    ? `paid ${fmtDay(ap.advancePaidAt)}`
    : paidInFull && payroll?.paymentDate ? `paid ${fmtDay(payroll.paymentDate)}` : 'not paid yet';
  const balanceStatus = sp.heldAmount <= 0
    ? 'none'
    : ap.balancePaidAt
      ? `paid ${fmtDay(ap.balancePaidAt)}`
      : paidInFull ? 'paid' : 'held, paid with the monthly payroll';
  return { ...sp, advanceStatus, balanceStatus };
};

const advanceSplitNote = (payroll) => {
  const sp = advanceSplitStatus(payroll);
  const base = sp.fuelHeld > 0
    ? `Net ${fmtRs(sp.netSalary)} − fuel allowance ${fmtRs(sp.fuelHeld)} = ${fmtRs(sp.baseAmount)}. `
    : `Net ${fmtRs(sp.netSalary)}. `;
  return `Payment split: ${base}Advance (95%) ${fmtRs(sp.advanceAmount)} — ${sp.advanceStatus}. `
    + `Balance (${sp.fuelHeld > 0 ? 'fuel + 5%' : '5%'}) ${fmtRs(sp.heldAmount)} — ${sp.balanceStatus}.`;
};

module.exports = {
  advanceSplitStatus,
  advanceSplitNote,
  ADVANCE_SALARY_PERCENT,
  computeAdvanceSalarySplit,
  applyAdvanceSalarySplit,
  advanceSplitOf,
  isAdvanceBalancePending
};

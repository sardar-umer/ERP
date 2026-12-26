/**
 * Advance salary split (HR rule, Dec 2026):
 *   base    = net salary − fuel allowance
 *   advance = 95% of base, rounded down to the rupee (paid early)
 *   held    = net salary − advance  (= fuel allowance + 5%), paid with the regular monthly payroll
 * No fuel allowance → advance is 95% of net. The 95% is fixed.
 * A one-time special allowance (tax free, e.g. Christmas) is paid 100% with the advance:
 *   base    = net − fuel − one-time allowance
 *   advance = 95% of base + one-time allowance
 * Arrears picked for the advance (payroll.appliedArrears) are paid 100% with it the same way:
 *   base    = net − fuel − one-time allowance − arrears
 *   advance = 95% of base + one-time allowance + arrears
 * (tax on the arrears is part of the payroll's tax, so it comes out of the base.)
 */
const { activeAmount, fuelAllowanceAmount, vehicleAllowanceAmount } = require('./allowanceHelpers');

const ADVANCE_SALARY_PERCENT = 95;

const computeAdvanceSalarySplit = (payrollLike) => {
  const net = Math.max(0, Math.round(Number(payrollLike?.netSalary) || 0));
  const fuel = Math.max(0, Math.round(fuelAllowanceAmount(payrollLike?.allowances)));
  const oneTime = Math.min(net, Math.max(0, Math.round(Number(payrollLike?.oneTimeAllowance?.amount) || 0)));
  const appliedArrears = (payrollLike?.appliedArrears || []).reduce((t, a) => t + (Number(a?.amount) || 0), 0);
  const arrears = Math.min(net - oneTime, Math.max(0, Math.round(appliedArrears)));
  const fuelHeld = Math.min(fuel, net - oneTime - arrears);
  const baseAmount = net - fuelHeld - oneTime - arrears;
  const advanceAmount = Math.floor((baseAmount * ADVANCE_SALARY_PERCENT) / 100) + oneTime + arrears;
  return {
    percent: ADVANCE_SALARY_PERCENT,
    netSalary: net,
    fuelHeld,
    baseAmount,
    advanceAmount,
    heldAmount: net - advanceAmount,
    oneTimeAllowance: oneTime,
    arrears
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

/** What the held balance is made of: "fuel + food + 5%" */
const advanceBalanceLabel = (sp) => [
  sp?.fuelHeld > 0 ? 'fuel' : '', ...(sp?.laterAllowances || []).map((a) => a.label.toLowerCase()), '5%'
].filter(Boolean).join(' + ');

const advanceSplitNote = (payroll) => {
  const sp = advanceSplitStatus(payroll);
  const special = Number(sp.oneTimeAllowance) || 0;
  const arrears = Number(sp.arrears) || 0;
  const later = sp.laterAllowances || [];
  const minus = [
    sp.fuelHeld > 0 ? ` − fuel allowance ${fmtRs(sp.fuelHeld)}` : '',
    ...later.map((a) => ` − ${a.label.toLowerCase()} allowance ${fmtRs(a.amount)}`),
    special > 0 ? ` − festival allowance ${fmtRs(special)}` : '',
    arrears > 0 ? ` − arrears ${fmtRs(arrears)}` : ''
  ].join('');
  const base = minus
    ? `Net ${fmtRs(sp.netSalary)}${minus} = ${fmtRs(sp.baseAmount)}. `
    : `Net ${fmtRs(sp.netSalary)}. `;
  const inFull = [special > 0 ? `festival ${fmtRs(special)}` : '', arrears > 0 ? `arrears ${fmtRs(arrears)}` : ''].filter(Boolean);
  const advLabel = inFull.length ? `Advance (95% + ${inFull.join(' + ')} in full)` : 'Advance (95%)';
  return `Payment split: ${base}${advLabel} ${fmtRs(sp.advanceAmount)} — ${sp.advanceStatus}. `
    + `Balance (${advanceBalanceLabel(sp)}) ${fmtRs(sp.heldAmount)} — ${sp.balanceStatus}.`;
};

/**
 * Allowances the advance already covers, for the "Given in advance" label of reports (same rule as
 * advanceAllowancesOf in client/src/utils/advanceSalarySplit.js). Fuel is not one: it is paid with the regular
 * payroll. inFull = paid 100% with the advance, the others 95%.
 */
const advanceAllowanceItems = (payroll) => {
  if (!payroll?.isAdvancePayroll) return [];
  const a = payroll.allowances || {};
  const sp = advanceSplitOf(payroll);
  const arrearsInFull = Number(sp.arrears) || 0;
  // Given after the advance: paid with the held balance, not in the advance
  const later = new Set((sp.laterAllowances || []).map((a) => `${a.label}`));
  return [
    ['conveyanceAllowance', 'Conveyance', activeAmount(a.conveyance)],
    ['houseAllowance', 'House', activeAmount(a.houseRent)],
    ['foodAllowance', 'Food', activeAmount(a.food)],
    ['mobileAllowance', 'Mobile', activeAmount(a.mobile)],
    ['vehicleAllowance', 'Vehicle', vehicleAllowanceAmount(a)],
    ['medicalAllowance', 'Medical', activeAmount(a.medical)],
    ['specialAllowance', 'Special', activeAmount(a.special)],
    ['otherAllowance', 'Other', activeAmount(a.other)],
    ['arrears', 'Arrears', arrearsInFull || payroll.arrears, arrearsInFull > 0],
    ['oneTimeAllowance', 'Festival', sp.oneTimeAllowance, true]
  ]
    .map(([key, label, amount, inFull = false]) => ({ key, label, amount: Math.round(Number(amount) || 0), inFull }))
    .filter((i) => i.amount > 0 && !later.has(i.label));
};

const isAdvancePaid = (payroll) => Boolean(
  payroll?.isAdvancePayroll && (payroll?.advancePayment?.advancePaidAt || payroll?.status === 'Paid')
);

module.exports = {
  advanceAllowanceItems,
  isAdvancePaid,
  advanceSplitStatus,
  advanceSplitNote,
  advanceBalanceLabel,
  ADVANCE_SALARY_PERCENT,
  computeAdvanceSalarySplit,
  applyAdvanceSalarySplit,
  advanceSplitOf,
  isAdvanceBalancePending
};

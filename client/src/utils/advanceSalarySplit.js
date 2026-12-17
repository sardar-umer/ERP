import { fuelAllowanceAmount } from './allowanceHelpers';

/**
 * Advance salary split (same rule as server/utils/advanceSalarySplit.js):
 * advance = 95% of (net − fuel − festival − arrears), rounded down, + festival + arrears in full;
 * held = net − advance (= fuel + 5%),
 * paid with the regular monthly payroll.
 */
export const advanceSplitOf = (payroll) => {
  const net = Math.max(0, Math.round(Number(payroll?.netSalary) || 0));
  const stored = payroll?.advanceSplit;
  if (stored && stored.advanceAmount != null && Number(stored.netSalary) === net) return stored;
  // One-time special allowance (tax free) is paid in full with the advance
  const oneTime = Math.min(net, Math.max(0, Math.round(Number(payroll?.oneTimeAllowance?.amount ?? payroll?.oneTimeAllowance) || 0)));
  // Arrears picked for the advance are paid in full with it too
  const appliedArrears = (payroll?.appliedArrears || []).reduce((t, a) => t + (Number(a?.amount) || 0), 0);
  const arrears = Math.min(net - oneTime, Math.max(0, Math.round(appliedArrears)));
  const fuelHeld = Math.min(net - oneTime - arrears, Math.max(0, Math.round(fuelAllowanceAmount(payroll?.allowances))));
  const baseAmount = net - fuelHeld - oneTime - arrears;
  const advanceAmount = Math.floor((baseAmount * 95) / 100) + oneTime + arrears;
  return { percent: 95, netSalary: net, fuelHeld, baseAmount, advanceAmount, heldAmount: net - advanceAmount, oneTimeAllowance: oneTime, arrears };
};

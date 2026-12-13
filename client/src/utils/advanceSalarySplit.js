import { fuelAllowanceAmount } from './allowanceHelpers';

/**
 * Advance salary split (same rule as server/utils/advanceSalarySplit.js):
 * advance = 95% of (net − fuel allowance), rounded down; held = net − advance (= fuel + 5%),
 * paid with the regular monthly payroll.
 */
export const advanceSplitOf = (payroll) => {
  const net = Math.max(0, Math.round(Number(payroll?.netSalary) || 0));
  const stored = payroll?.advanceSplit;
  if (stored && stored.advanceAmount != null && Number(stored.netSalary) === net) return stored;
  // One-time special allowance (tax free) is paid in full with the advance
  const oneTime = Math.min(net, Math.max(0, Math.round(Number(payroll?.oneTimeAllowance?.amount ?? payroll?.oneTimeAllowance) || 0)));
  const fuelHeld = Math.min(net - oneTime, Math.max(0, Math.round(fuelAllowanceAmount(payroll?.allowances))));
  const baseAmount = net - fuelHeld - oneTime;
  const advanceAmount = Math.floor((baseAmount * 95) / 100) + oneTime;
  return { percent: 95, netSalary: net, fuelHeld, baseAmount, advanceAmount, heldAmount: net - advanceAmount, oneTimeAllowance: oneTime };
};

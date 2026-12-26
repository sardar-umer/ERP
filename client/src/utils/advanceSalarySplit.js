import { activeAmount, fuelAllowanceAmount, vehicleAllowanceAmount } from './allowanceHelpers';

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

/** What the held balance is made of: "fuel + 5%", or "fuel + food + 5%" when food was given after the advance */
export const advanceBalanceLabel = (split) => [
  'fuel', ...(split?.laterAllowances || []).map((a) => a.label.toLowerCase()), '5%'
].join(' + ');

/** Allowance lines an advance salary includes (fuel is not one: it is paid with the regular payroll) */
export const ADVANCE_ALLOWANCE_LINES = [
  ['conveyanceAllowance', 'Conveyance', (a) => activeAmount(a.conveyance)],
  ['houseAllowance', 'House', (a) => activeAmount(a.houseRent)],
  ['foodAllowance', 'Food', (a) => activeAmount(a.food)],
  ['mobileAllowance', 'Mobile', (a) => activeAmount(a.mobile)],
  ['vehicleAllowance', 'Vehicle', (a) => vehicleAllowanceAmount(a)],
  ['medicalAllowance', 'Medical', (a) => activeAmount(a.medical)],
  ['specialAllowance', 'Special', (a) => activeAmount(a.special)],
  ['otherAllowance', 'Other', (a) => activeAmount(a.other)]
];

/**
 * Allowances of an advance payroll that the advance already covers (same rule as advanceAllowanceItems on the
 * server). Works on a payroll, a Finance row (flat allowance columns) and a report row (list made by the server).
 * Returns null for a normal payroll.
 */
export const advanceAllowancesOf = (payroll) => {
  if (!payroll?.isAdvancePayroll) return null;
  const isPaid = Boolean(payroll.advancePayment?.advancePaidAt || payroll.advancePaidAt || payroll.advanceIsPaid || payroll.status === 'Paid');
  if (payroll.advanceAllowances) return { isPaid, items: payroll.advanceAllowances };

  const items = ADVANCE_ALLOWANCE_LINES.map(([key, label, amountOf]) => ({
    key,
    label,
    amount: Math.round(Number(payroll.allowances ? amountOf(payroll.allowances) : payroll[key]) || 0),
    inFull: false
  }));
  const split = advanceSplitOf(payroll);
  const arrearsInFull = Number(split.arrears) || 0;
  items.push(
    { key: 'arrears', label: 'Arrears', amount: arrearsInFull || Math.round(Number(payroll.arrears) || 0), inFull: arrearsInFull > 0 },
    { key: 'oneTimeAllowance', label: 'Festival', amount: Number(split.oneTimeAllowance) || 0, inFull: true }
  );
  // Given after the advance: paid with the held balance, not in the advance
  const later = new Set((split.laterAllowances || []).map((a) => a.label));
  return { isPaid, items: items.filter((i) => i.amount > 0 && !later.has(i.label)) };
};

/** What an update of the held part changed: "fuel 27,775 → 24,664, food 0 → 5,200" */
export const advanceUpdateText = (row) => {
  const fmt = (n) => Math.round(Number(n) || 0).toLocaleString();
  return [
    row.oldFuel !== row.newFuel ? `fuel ${fmt(row.oldFuel)} → ${fmt(row.newFuel)}` : '',
    ...(row.allowances || []).map((a) => `${a.label.toLowerCase()} ${fmt(a.old)} → ${fmt(a.amount)}`)
  ].filter(Boolean).join(', ');
};

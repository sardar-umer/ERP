/**
 * Payroll batches kept apart from the month's general payroll: advance salary (ADV-…, isAdvance) and employees left
 * out of the month's run (LEFT-…, full salary). Same rule as server/utils/payrollBatchLabel.js.
 */
export const isLeftPayment = (app) => !app?.isAdvance && Boolean(app?.advanceBatchNumber);
export const isLeftPayroll = (payroll) => !payroll?.isAdvancePayroll && Boolean(payroll?.advanceBatchNumber);

/** 'Advance ADV-2026-12-01' / 'Left employees LEFT-2026-12-01' / 'Regular' */
export const paymentKindLabel = (app) => {
  if (app?.isAdvance) return `Advance ${app.advanceBatchNumber || ''}`.trim();
  return isLeftPayment(app) ? `Left employees ${app.advanceBatchNumber}` : 'Regular';
};

/**
 * What a payroll payment pays, in words. A payment with a batch pays only that batch:
 * advance salary (isAdvance, ADV-…) or employees left out of the month's run (LEFT-…, full salary).
 * No batch and not an advance = the month's general payroll ('').
 */
const paymentBatchName = ({ isAdvance = false, advanceBatchNumber = '' } = {}) => {
  if (isAdvance) return `advance salary${advanceBatchNumber ? ` ${advanceBatchNumber}` : ''}`;
  return advanceBatchNumber ? `left employees ${advanceBatchNumber}` : '';
};

/** " (advance salary ADV-2026-12-01)" for the end of a period label, or '' */
const paymentBatchSuffix = (app) => {
  const name = paymentBatchName(app);
  return name ? ` (${name})` : '';
};

const paymentBatchTitle = (app) => {
  const name = paymentBatchName(app);
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : '';
};

module.exports = { paymentBatchName, paymentBatchSuffix, paymentBatchTitle };

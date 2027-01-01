/**
 * Partial-advance purchase orders (Jan 2027): the PO carries the agreed advance, and Finance releases it the same way
 * as a full-advance PO — vendor advance entered, three signatures, voucher marked signed, then the PO is approved.
 * The agreed advance is a percentage of the PO total (it follows the total when rates change) or a fixed amount.
 */
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const termsOf = (paymentTerms) => String(paymentTerms || '').toLowerCase().trim();
const isFullAdvanceTerm = (paymentTerms) => {
  const t = termsOf(paymentTerms);
  return t.includes('full advance') || (t.includes('advance') && !t.includes('partial'));
};
const isPartialAdvanceTerm = (paymentTerms) => termsOf(paymentTerms).includes('advance') && !isFullAdvanceTerm(paymentTerms);

/** PO total as the PO model calculates it on save */
const computePoTotal = (po) => round2((po?.items || []).reduce((sum, it) => {
  const net = (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0) - (Number(it.discount) || 0);
  return sum + net + (net * (Number(it.taxRate) || 0)) / 100;
}, 0) + (Number(po?.shippingCost) || 0) - (Number(po?.orderDiscount) || 0));

/** '' / undefined → null, otherwise a number (NaN when it is not one) */
const toNumberOrNull = (v) => (v === undefined || v === null || v === '' ? null : Number(v));

/** Why the agreed advance cannot be accepted ('' when fine, or when the PO is not on partial-advance terms) */
const agreedAdvanceProblem = ({ paymentTerms, advancePercent, advanceAmount, total }) => {
  if (!isPartialAdvanceTerm(paymentTerms)) return '';
  const pct = toNumberOrNull(advancePercent);
  const amt = toNumberOrNull(advanceAmount);
  if (pct !== null) {
    return pct > 0 && pct < 100 ? '' : 'The advance percentage must be more than 0 and less than 100. For 100%, use Full Advance as the payment terms.';
  }
  if (amt === null) return 'Payment terms are Partial Advance: enter the agreed advance as a percentage or an amount.';
  if (!(amt > 0)) return 'The agreed advance must be more than 0.';
  if (round2(amt) >= round2(total)) return 'The agreed advance must be less than the PO total. For the whole amount, use Full Advance as the payment terms.';
  return '';
};

/** Keep the stored advance in step with the total and the terms (called when the PO is saved) */
const syncAgreedAdvance = (po) => {
  if (!isPartialAdvanceTerm(po.paymentTerms)) {
    if (po.advancePercent != null) po.advancePercent = null;
    if (po.advanceAmount != null) po.advanceAmount = null;
    return;
  }
  if (Number(po.advancePercent) > 0) po.advanceAmount = round2((Number(po.totalAmount) || 0) * Number(po.advancePercent) / 100);
};

/** Advance that must be paid and signed before Finance releases the PO: 0 when not on advance terms or not agreed yet */
const getRequiredAdvance = (po) => {
  const total = round2(po?.totalAmount);
  if (isFullAdvanceTerm(po?.paymentTerms)) return total;
  if (!isPartialAdvanceTerm(po?.paymentTerms)) return 0;
  return Math.min(round2(po.advanceAmount), total);
};

/** Partial-advance PO whose agreed advance was never written (raised before this rule) */
const needsAgreedAdvance = (po) => isPartialAdvanceTerm(po?.paymentTerms) && !(Number(po?.advanceAmount) > 0);

module.exports = {
  isFullAdvanceTerm, isPartialAdvanceTerm, computePoTotal, toNumberOrNull,
  agreedAdvanceProblem, syncAgreedAdvance, getRequiredAdvance, needsAgreedAdvance
};

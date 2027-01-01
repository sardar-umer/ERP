import { formatPKR } from './currency';

const termsOf = (v) => String(v || '').toLowerCase().trim();

export const isFullAdvanceTerm = (paymentTerms) => {
  const t = termsOf(paymentTerms);
  return t.includes('full advance') || (t.includes('advance') && !t.includes('partial'));
};

/** Same rule as server/utils/poAdvance.js */
export const isPartialAdvanceTerm = (paymentTerms) => termsOf(paymentTerms).includes('advance') && !isFullAdvanceTerm(paymentTerms);

/** "Partial Advance — 50% (PKR 50,000) in advance" */
export const formatPoPaymentTerms = (po, fallback = '—') => {
  const terms = po?.paymentTerms || fallback;
  if (!isPartialAdvanceTerm(po?.paymentTerms) || !(Number(po?.advanceAmount) > 0)) return terms;
  const amount = formatPKR(po.advanceAmount);
  return `${terms} — ${Number(po.advancePercent) > 0 ? `${po.advancePercent}% (${amount})` : amount} in advance`;
};

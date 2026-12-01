/**
 * Centralized store bills: one company per bill, a cost center on each item row.
 *
 * - The bill's own `costCenter` (header) becomes the row cost center with the largest amount ("main" cost
 *   center). It is still used for payment checks, bill lists and the payment voucher; the expense itself is booked
 *   to each row's cost center (utilityBillFinance → one journal line per row).
 * - Rows without a cost center (bills from before rows had one) fall back to the header.
 */
const mongoose = require('mongoose');

const idOf = (v) => (v && typeof v === 'object' ? (v._id || v) : v);
const cleanId = (v) => {
  const s = String(idOf(v) || '').trim();
  return s && s !== 'null' && s !== 'undefined' && mongoose.Types.ObjectId.isValid(s) ? s : null;
};

/** Distinct, non-empty company names (row "site") on the bill */
const lineCompanies = (lines = []) => [...new Set((lines || []).map((l) => String(l?.site || '').trim()).filter(Boolean))];

/** Distinct row cost center ids */
const lineCostCenterIds = (lines = []) => [...new Set((lines || []).map((l) => cleanId(l?.costCenter)).filter(Boolean))];

/** True when at least one row has its own cost center */
const hasLineCostCenters = (lines = []) => lineCostCenterIds(lines).length > 0;

/**
 * Normalise row cost centers and set the header to the main one. Mutates `bill` (plain object or document).
 * Returns the header cost center id (or null).
 */
const applyLineCostCenters = (bill) => {
  const lines = Array.isArray(bill?.billLines) ? bill.billLines : [];
  if (!lines.length) return cleanId(bill?.costCenter);
  const totals = new Map();
  lines.forEach((l) => {
    const cc = cleanId(l.costCenter);
    l.costCenter = cc || null;
    if (cc) totals.set(cc, (totals.get(cc) || 0) + (Number(l.amount) || 0));
  });
  if (!totals.size) return cleanId(bill.costCenter);
  const main = [...totals.entries()].sort((a, b) => b[1] - a[1])[0][0];
  lines.forEach((l) => { if (!l.costCenter) l.costCenter = main; });
  bill.costCenter = main;
  return main;
};

/**
 * Map store cost centers to the company's Finance cost centers (what journal lines carry), with a small cache.
 * Usage: const toFinance = financeCostCenterMapper(companyId); await toFinance(storeCcId) → id | null
 */
const financeCostCenterMapper = (companyId) => {
  const cache = new Map();
  return async (storeCostCenterId) => {
    const id = cleanId(storeCostCenterId);
    if (!id || !companyId) return null;
    if (!cache.has(id)) {
      const { resolveFinanceCostCenter } = require('./costCenterLink');
      cache.set(id, resolveFinanceCostCenter(id, companyId).catch(() => null));
    }
    return cache.get(id);
  };
};

module.exports = {
  cleanId, lineCompanies, lineCostCenterIds, hasLineCostCenters, applyLineCostCenters, financeCostCenterMapper
};

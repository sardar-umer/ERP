/**
 * Which finance company owns a record, by the ERP's own rule (companyQuery / isHistoricalCompany in financeCompanyContext):
 * a record with no companyId belongs to the historical companies (names containing "Sardar Group", or code SGC) only;
 * every other company sees only records carrying its own companyId.
 *
 * Used by the Finance reconciliation, cheque, tax and petty cash routes so that an account, cost center or record of one
 * company can never be used under another, and nothing new is saved without a company.
 */
const { findHistoricalCompany, isHistoricalCompany } = require('./financeCompanyContext');

/** Does this company also own records with no companyId? Same test as companyQuery. Cached per company. */
const historicalCache = new Map();
const isHistoricalCompanyId = async (companyId) => {
  if (!companyId) return false;
  const key = String(companyId._id || companyId);
  if (!historicalCache.has(key)) {
    historicalCache.set(key, (async () => {
      const PlacementCompany = require('../models/hr/Company');
      const c = await PlacementCompany.findById(key).select('name companyCode').lean();
      return isHistoricalCompany(c);
    })().catch(() => { historicalCache.delete(key); return false; }));
  }
  return historicalCache.get(key);
};

let historicalIdPromise = null;
const historicalCompanyId = async () => {
  if (!historicalIdPromise) {
    historicalIdPromise = findHistoricalCompany()
      .then((c) => (c?._id ? String(c._id) : null))
      .catch(() => { historicalIdPromise = null; return null; });
  }
  return historicalIdPromise;
};

/** Company id (string) that owns the record: its companyId, else the historical company */
const ownerCompanyId = async (doc) => {
  const own = doc?.companyId?._id || doc?.companyId;
  if (own) return String(own);
  return historicalCompanyId();
};

const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });

/**
 * Throws 403 unless the record belongs to companyId. With no companyId (All companies selected) nothing is checked.
 * label: what the record is, for the message ("bank account", "cost center", "fund" …)
 */
const assertOwnedBy = async (doc, companyId, label = 'record') => {
  if (!doc || !companyId) return;
  const own = doc.companyId?._id || doc.companyId;
  const ok = own ? String(own) === String(companyId) : await isHistoricalCompanyId(companyId);
  if (!ok) throw httpError(403, `This ${label} belongs to another company`);
};

/** The company a new record is saved under: the selected company, else the account's company (no company: the historical one) */
const companyForNewRecord = async (selectedCompanyId, account) => {
  if (selectedCompanyId) return String(selectedCompanyId);
  return ownerCompanyId(account);
};

/** A cost center id of this company, or null when none is given. Throws when it is another company's. */
const costCenterOfCompany = async (id, companyId) => {
  if (!/^[0-9a-fA-F]{24}$/.test(String(id || ''))) return null;
  const CostCenter = require('../models/finance/CostCenter');
  const cc = await CostCenter.findById(id).select('companyId name').lean();
  if (!cc) throw httpError(400, 'Cost center not found');
  await assertOwnedBy(cc, companyId, 'cost center');
  return cc._id;
};

/**
 * Query fragment for "records of this company": { companyId } — for the historical company also records with no
 * companyId. {} when no company is given. Uses $in, so it can be spread next to an $or of the caller's own.
 */
const companyMatch = async (companyId) => {
  if (!companyId) return {};
  const mongoose = require('mongoose');
  const id = new mongoose.Types.ObjectId(String(companyId._id || companyId));
  return (await isHistoricalCompanyId(id)) ? { companyId: { $in: [id, null] } } : { companyId: id };
};

module.exports = { historicalCompanyId, isHistoricalCompanyId, ownerCompanyId, assertOwnedBy, companyForNewRecord, costCenterOfCompany, companyMatch };

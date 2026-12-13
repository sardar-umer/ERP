/**
 * Taj Residencia company (PlacementCompany). Taj Utilities & charges receivables (property invoices) are
 * Taj Residencia's: they are booked in its books, never in Sardar Group of Companies' (Dec 2026).
 * Found by name; TAJ_RESIDENCIA_COMPANY_ID in the environment overrides it.
 */
const mongoose = require('mongoose');

let cached = null;

const getTajResidenciaCompanyId = async () => {
  if (cached) return cached;
  const fromEnv = String(process.env.TAJ_RESIDENCIA_COMPANY_ID || '').trim();
  if (fromEnv && mongoose.Types.ObjectId.isValid(fromEnv)) {
    cached = new mongoose.Types.ObjectId(fromEnv);
    return cached;
  }
  const co = await mongoose.model('PlacementCompany')
    .findOne({ name: { $regex: /^\s*taj\s+residencia\s*$/i } })
    .select('_id')
    .lean();
  if (co?._id) cached = co._id;
  return cached;
};

/** Modules whose receivables belong to Taj Residencia */
const TAJ_RECEIVABLE_MODULES = new Set(['taj_utilities']);

module.exports = { getTajResidenciaCompanyId, TAJ_RECEIVABLE_MODULES };

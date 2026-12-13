/**
 * Ledger reconciliations (mounted at /api/finance/ledger-reconciliations) — read-only.
 *
 * GET /control-accounts              this finance company's control accounts against their subledgers (as at today)
 * GET /intercompany?asOf=YYYY-MM-DD  inter-company account pairs, unallocated related-party postings, vouchers in transit
 *                                    (all companies, or only the selected finance company's pairs)
 */
const express = require('express');
const { authorize } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { resolveCompanyForFinanceRoute } = require('../utils/financeCompanyContext');
const { controlAccountChecks, intercompanyReconciliation } = require('../utils/ledgerReconciliation');

const router = express.Router();
const FINANCE_ROLES = ['super_admin', 'admin', 'finance_manager'];

const endOfDay = (ymd) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ymd || ''));
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59, 999);
  return d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]) ? d : null; // refuses 2026-13-01, 2026-02-30
};

router.get('/control-accounts', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const company = await resolveCompanyForFinanceRoute(req);
  if (!company || company.isAll) {
    return res.status(400).json({ success: false, message: 'Select one finance company to check its control accounts' });
  }
  const checks = await controlAccountChecks(company._id);
  res.json({ success: true, data: { company: { _id: company._id, name: company.name }, asOf: new Date(), checks } });
}));

router.get('/intercompany', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const asOf = req.query.asOf ? endOfDay(req.query.asOf) : null;
  if (req.query.asOf && !asOf) return res.status(400).json({ success: false, message: 'Date must be YYYY-MM-DD' });
  const company = await resolveCompanyForFinanceRoute(req).catch(() => null);
  const companyId = company && !company.isAll ? company._id : null;
  const data = await intercompanyReconciliation({ asOf, companyId });
  res.json({ success: true, data: { ...data, company: companyId ? { _id: company._id, name: company.name } : null } });
}));

module.exports = router;

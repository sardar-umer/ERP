/**
 * Finance → Approved Employee Loans (read-only): CEO-approved and Loan – Direct Approval loans.
 * Mounted at /api/finance/approved-loans (authMiddleware applied in index.js).
 */
const express = require('express');
const { authorize } = require('../middleware/auth');
const { financeScope } = require('../utils/financeRouteScope');
const { listApprovedLoans, getApprovedLoan } = require('../utils/loanFinanceView');

const router = express.Router();
const financeOnly = authorize('super_admin', 'admin', 'finance_manager');

const handle = (label, fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    if (error.statusCode && error.statusCode < 500) {
      return res.status(error.statusCode).json({ success: false, message: error.message });
    }
    console.error(`Approved loans — ${label}:`, error);
    return res.status(500).json({ success: false, message: error.message || `Error ${label}` });
  }
};

const companyOf = async (req) => (await financeScope(req).catch(() => ({ companyId: null }))).companyId;

// GET /api/finance/approved-loans
router.get('/', financeOnly, handle('listing', async (req, res) => {
  const data = await listApprovedLoans({ companyId: await companyOf(req) });
  res.json({ success: true, data });
}));

// GET /api/finance/approved-loans/:id
router.get('/:id', financeOnly, handle('loading', async (req, res) => {
  const data = await getApprovedLoan(req.params.id, { companyId: await companyOf(req) });
  res.json({ success: true, data });
}));

module.exports = router;

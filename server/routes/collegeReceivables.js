/**
 * Finance → Colleges Receivable: the colleges' fee recovery report. Read only, nothing is posted to the books.
 * Mounted at /api/finance/college-receivables (authMiddleware applied in index.js).
 */
const express = require('express');
const { authorize } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { getCollegeReport, getCollegeReceivable } = require('../utils/collegeErp');
const { financeScope } = require('../utils/financeRouteScope');

const router = express.Router();
const financeOnly = authorize('super_admin', 'admin', 'finance_manager', 'developer');

// ?refresh=1 reads the college system now instead of using a copy less than 10 minutes old
router.get('/report', financeOnly, asyncHandler(async (req, res) => {
  try {
    res.json({ success: true, data: await getCollegeReport({ refresh: req.query.refresh === '1' }) });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, message: err.message });
    throw err;
  }
}));

// College fees owed, for the company chosen on the Finance Dashboard (null for companies without a college)
router.get('/not-in-books', financeOnly, asyncHandler(async (req, res) => {
  const { companyId } = await financeScope(req);
  res.json({ success: true, data: await getCollegeReceivable(companyId) });
}));

module.exports = router;

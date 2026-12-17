const express = require('express');
const { authorize } = require('../middleware/auth');
const { callTajProcedure } = require('../utils/tajErpApi');

/**
 * Taj Residencia → Society Management, read from the Taj ERP API until the data moves into Tovus.
 * Each page has its own endpoint running only its own procedure(s): the browser never names a procedure.
 */
const router = express.Router();
const SOCIETY_ROLES = ['super_admin', 'taj_residencia_manager'];

const STATUS_ORDER = ['Sold', 'Active', 'Hold', 'Reserve', 'Generated', 'InActive', 'Not set'];

// @route GET /api/taj-residencia/society-management/dashboard[?refresh=1]
// Plot inventory by type and status (SP_InventoryDashBoardStats)
router.get('/dashboard', authorize(...SOCIETY_ROLES), async (req, res) => {
  try {
    const { rows, fetchedAt, cached } = await callTajProcedure('SP_InventoryDashBoardStats', {}, {
      cacheMs: req.query.refresh ? 0 : 2 * 60 * 1000
    });

    // One cell per type + status (the procedure can return the same pair twice)
    const byType = new Map();
    const statusTotals = {};
    rows.forEach((r) => {
      const type = String(r.ItemTypeTitle || 'Other').trim();
      const status = String(r.Status || '').trim() || 'Not set';
      const count = Number(r.TotalPlots) || 0;
      if (!byType.has(type)) byType.set(type, { type, total: 0, statuses: {} });
      const t = byType.get(type);
      t.statuses[status] = (t.statuses[status] || 0) + count;
      t.total += count;
      statusTotals[status] = (statusTotals[status] || 0) + count;
    });
    const statuses = Object.keys(statusTotals).sort((a, b) => {
      const ia = STATUS_ORDER.indexOf(a); const ib = STATUS_ORDER.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
    });
    const types = [...byType.values()].sort((a, b) => b.total - a.total);
    const total = types.reduce((s, t) => s + t.total, 0);

    res.json({
      success: true,
      data: { total, statuses, statusTotals, types, fetchedAt, cached, source: 'Taj ERP · SP_InventoryDashBoardStats' }
    });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
});

module.exports = router;

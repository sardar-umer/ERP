/**
 * Finance → Death Assistance (read-only): every case HR records, from the moment it is created.
 * Mounted at /api/finance/death-assistance (authMiddleware applied in index.js).
 */
const express = require('express');
const mongoose = require('mongoose');
const { authorize } = require('../middleware/auth');
const { financeScope } = require('../utils/financeRouteScope');
const DeathAssistance = require('../models/hr/DeathAssistance');
const { syncDeathAssistancePayments } = require('../utils/deathAssistanceFinance');

const router = express.Router();
const financeOnly = authorize('super_admin', 'admin', 'finance_manager');

const companyOf = async (req) => (await financeScope(req).catch(() => ({ companyId: null }))).companyId;
const handle = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (!err.statusCode || err.statusCode >= 500) console.error('Finance death assistance:', err);
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

// GET /api/finance/death-assistance — all cases except cancelled ones
router.get('/', financeOnly, handle(async (req, res) => {
  const companyId = await companyOf(req);
  const q = { status: { $nin: ['Cancelled', 'Rejected'] } };
  // Cases without a company show under every company
  if (companyId) q.$or = [{ companyId }, { companyId: null }];
  const rows = await DeathAssistance.find(q).sort({ createdAt: -1 }).limit(2000)
    .populate('createdBy', 'firstName lastName').populate('gmHrApprovedBy', 'firstName lastName')
    .populate('assignedGmHr', 'firstName lastName').select('-history').lean();
  await syncDeathAssistancePayments(rows);
  res.json({ success: true, data: rows });
}));

// GET /api/finance/death-assistance/:id
router.get('/:id', financeOnly, handle(async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) throw Object.assign(new Error('Invalid case'), { statusCode: 400 });
  const c = await DeathAssistance.findById(req.params.id)
    .populate('createdBy', 'firstName lastName')
    .populate('costCenter', 'code name path')
    .populate('financePostedBy', 'firstName lastName')
    .populate('gmHrApprovedBy', 'firstName lastName digitalSignature')
    .populate('assignedGmHr', 'firstName lastName')
    .populate('forwardedBy', 'firstName lastName')
    .populate('history.by', 'firstName lastName')
    .lean();
  if (!c) throw Object.assign(new Error('Case not found'), { statusCode: 404 });
  const companyId = await companyOf(req);
  if (companyId && c.companyId && String(c.companyId) !== String(companyId)) {
    throw Object.assign(new Error('This case belongs to another finance company'), { statusCode: 403 });
  }
  await syncDeathAssistancePayments([c]);
  res.json({ success: true, data: c });
}));

module.exports = router;

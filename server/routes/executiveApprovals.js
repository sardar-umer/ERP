const express = require('express');
const router = express.Router();
const { asyncHandler } = require('../middleware/errorHandler');
const mongoose = require('mongoose');
const { buildExecutiveMyApprovals } = require('../utils/executiveMyApprovals');
const {
  listApprovedSalaryMonths,
  listCeoSalaryPayments,
  getCeoSalaryPaymentDetail
} = require('../utils/ceoSalaryPayments');
const { selectableCompanies, financeForCompany } = require('../utils/groupFinance');
const {
  isDesignatedCeoApprover,
  isCeoSecretariatPsRole,
  canViewCeoForwardedQueue,
  isExecutiveOverride
} = require('../utils/executiveAccess');

/**
 * GET /api/executive/my-approvals
 * Personal approval inbox for the logged-in user (CEO / Higher Management / assigned approvers).
 */
router.get('/my-approvals', asyncHandler(async (req, res) => {
  const result = await buildExecutiveMyApprovals(req.user);
  res.json({
    success: true,
    data: {
      items: result.items,
      counts: result.counts,
      isDesignatedCeo: result.isDesignatedCeo,
      canApproveAsCeo: result.canApproveAsCeo,
      isCeoSecretariatPs: result.isCeoSecretariatPs,
      canViewCeoForwardedQueue: result.canViewCeoForwardedQueue,
      viewer: {
        id: String(req.user?._id || req.user?.id || ''),
        name: `${req.user?.firstName || ''} ${req.user?.lastName || ''}`.trim(),
        role: req.user?.role || null,
        isOverride: isExecutiveOverride(req.user)
      }
    }
  });
}));

/**
 * GET /api/executive/me
 * Lightweight flags for the dashboard widget.
 */
router.get('/me', asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: {
      isDesignatedCeo: isDesignatedCeoApprover(req.user),
      canApproveAsCeo: isDesignatedCeoApprover(req.user),
      isCeoSecretariatPs: isCeoSecretariatPsRole(req.user),
      canViewCeoForwardedQueue: canViewCeoForwardedQueue(req.user),
      isOverride: isExecutiveOverride(req.user),
      role: req.user?.role || null
    }
  });
}));

/** CEO Dashboard → Payroll tab: CEO (and admin overrides) only, view only */
const requireCeo = (req, res, next) => {
  if (isDesignatedCeoApprover(req.user)) return next();
  return res.status(403).json({ success: false, message: 'Only the CEO can view approved salary payments here' });
};

/**
 * GET /api/executive/salary-payments?month=&year=
 * GM Finance-approved monthly payroll and manual salary payments, plus the months that have any.
 */
router.get('/salary-payments', requireCeo, asyncHandler(async (req, res) => {
  const [months, payments] = await Promise.all([
    listApprovedSalaryMonths(),
    listCeoSalaryPayments({ month: req.query.month, year: req.query.year })
  ]);
  res.json({ success: true, data: { months, ...payments } });
}));

/**
 * GET /api/executive/salary-payments/:kind/:id   (kind: payroll | manual)
 * One approved payment with its employees.
 */
router.get('/salary-payments/:kind/:id', requireCeo, asyncHandler(async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ success: false, message: 'Invalid payment id' });
  }
  const detail = await getCeoSalaryPaymentDetail(req.params.kind, req.params.id);
  res.json({ success: true, data: detail });
}));

/**
 * GET /api/executive/finance-overview?companyId= (without companyId: the whole group)
 * Group finance section at the end of the CEO dashboard: same figures as the President Dashboard. CEO (and admin overrides) only.
 */
router.get('/finance-overview', asyncHandler(async (req, res) => {
  if (!isDesignatedCeoApprover(req.user)) {
    return res.status(403).json({ success: false, message: 'Only the CEO can view the group finance figures here' });
  }
  const [companies, finance] = await Promise.all([selectableCompanies(), financeForCompany(req.query.companyId)]);
  return res.json({ success: true, data: { generatedAt: new Date(), companies, finance } });
}));

module.exports = router;

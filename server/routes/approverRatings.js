/**
 * Approver ratings (5 stars).
 *
 * GET /api/approver-ratings/me          the logged-in user's own rating (everyone)
 * GET /api/approver-ratings             leaderboard of all approvers (CEO dashboard: CEO / admin overrides)
 * GET /api/approver-ratings/user/:id    one person's full breakdown (CEO dashboard)
 * POST /api/approver-ratings/refresh    recalculate now instead of waiting for the cache (CEO dashboard)
 */
const express = require('express');
const mongoose = require('mongoose');
const { asyncHandler } = require('../middleware/errorHandler');
const { isDesignatedCeoApprover } = require('../utils/executiveAccess');
const { getLeaderboard, getUserRating, clearCache } = require('../services/approverRatingService');

const router = express.Router();

const requireCeoDashboard = (req, res, next) => {
  if (isDesignatedCeoApprover(req.user)) return next();
  return res.status(403).json({ success: false, message: 'Only the CEO can see everyone\'s ratings' });
};

router.get('/me', asyncHandler(async (req, res) => {
  const data = await getUserRating(req.user._id || req.user.id);
  res.json({ success: true, data });
}));

router.get('/', requireCeoDashboard, asyncHandler(async (req, res) => {
  const data = await getLeaderboard();
  res.json({ success: true, data });
}));

router.get('/user/:id', requireCeoDashboard, asyncHandler(async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ success: false, message: 'Invalid user' });
  }
  const data = await getUserRating(req.params.id);
  res.json({ success: true, data });
}));

router.post('/refresh', requireCeoDashboard, asyncHandler(async (req, res) => {
  clearCache();
  const data = await getLeaderboard();
  res.json({ success: true, data });
}));

module.exports = router;

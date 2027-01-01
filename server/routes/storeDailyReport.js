/** Procurement → Store → Daily Store Report (utils/storeDailyReport) */
const express = require('express');
const { asyncHandler } = require('../middleware/errorHandler');
const { authorize } = require('../middleware/auth');
const { checkSubRoleAccess } = require('../config/permissions');
const report = require('../utils/storeDailyReport');

const router = express.Router();
router.use(authorize('super_admin', 'admin', 'procurement_manager'));

const mayApprove = async (user) => ['admin', 'procurement_manager'].includes(user.role)
  || checkSubRoleAccess(user._id, 'procurement', 'inventory', 'approve');

const answer = (work) => asyncHandler(async (req, res) => {
  try {
    const input = req.method === 'GET' ? req.query : req.body;
    const allowed = await mayApprove(req.user);
    await work(input || {}, req.user, allowed);
    res.json({ success: true, data: report.view(await report.load(input || {}), req.user, allowed) });
  } catch (err) {
    if (!err.statusCode) throw err;
    res.status(err.statusCode).json({ success: false, message: err.message });
  }
});

// @route GET / ?date=YYYY-MM-DD[&store=<id>]
router.get('/', answer(async () => {}));
// @route POST /submit { date, store, rows } — signs as Prepared By; again after a change = next revision
router.post('/submit', answer((body, user) => report.submit(body, user)));
// @route POST /approve { date, store, revision }
router.post('/approve', answer((body, user, allowed) => {
  if (!allowed) throw Object.assign(new Error('You need the approve right on the store to approve this report'), { statusCode: 403 });
  return report.approve(body, user);
}));

module.exports = router;

const express = require('express');
const plans = require('../utils/auditPlan');
const { requirePlanRead, requirePlanUpdate, requirePlanApprove } = require('../middleware/auditPlanAccess');

/** Audit → Annual Plan: /api/audit/annual-plan/… */
const router = express.Router();
const answer = (fn) => async (req, res) => {
  try {
    res.json({ success: true, data: (await fn(req)) ?? null });
  } catch (err) {
    if (!err.statusCode) console.error('Annual audit plan:', err);
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};

router.use(requirePlanRead);
router.get('/', answer((req) => plans.view(req.query.year, req.user)));
router.post('/', requirePlanUpdate, answer((req) => plans.create(req.body, req.user)));
router.put('/:id', requirePlanUpdate, answer((req) => plans.setObjective(req.params.id, req.body, req.user)));
router.post('/:id/audits', requirePlanUpdate, answer((req) => plans.addAudit(req.params.id, req.body, req.user)));
router.put('/:id/audits/:audit', requirePlanUpdate, answer((req) => plans.editAudit(req.params.id, req.params.audit, req.body, req.user)));
router.post('/:id/audits/:audit/remove', requirePlanUpdate, answer((req) => plans.removeAudit(req.params.id, req.params.audit, req.user)));
router.post('/:id/submit', requirePlanUpdate, answer((req) => plans.submit(req.params.id, req.body, req.user)));
router.post('/:id/approve', requirePlanApprove, answer((req) => plans.approve(req.params.id, req.body, req.user)));
router.post('/:id/return', requirePlanApprove, answer((req) => plans.sendBack(req.params.id, req.body, req.user)));
router.post('/:id/reopen', requirePlanApprove, answer((req) => plans.reopen(req.params.id, req.body, req.user)));

module.exports = router;

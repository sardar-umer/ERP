const express = require('express');
const charges = require('../utils/tajSocietyCharges');
const { requireSocietyAccess, requireSocietyUpdate, canUseSociety } = require('../middleware/societyAccess');

/** Charges of a society order, its account statement and challans: /api/taj-residencia/society-management/charges */
const router = express.Router();
const answer = (fn) => async (req, res) => {
  try {
    res.json({ success: true, data: (await fn(req)) ?? null });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};
/** Changing, waiving or deleting what a customer owes: the role's "approve" tick (the Taj ERP allowed it to a few named people) */
const requireApprove = (req, res, next) => {
  if (canUseSociety(req.user, 'approve')) return next();
  return res.status(403).json({ success: false, message: 'Your role needs the "approve" right on Society Management for this.' });
};

router.use(requireSocietyAccess);

router.get('/setup', answer((req) => ({ ...charges.setup(), canAdd: canUseSociety(req.user, 'update'), canChange: canUseSociety(req.user, 'approve') })));

router.get('/surcharge-runs', answer(() => charges.surchargeRuns()));
router.post('/surcharge-runs', requireApprove, answer((req) => charges.applySurcharge(req.body, req.user)));
router.post('/surcharge-runs/:id/undo', requireApprove, answer((req) => charges.undoSurcharge(req.params.id, req.body, req.user)));

router.get('/:orderNumber/statement', answer((req) => charges.statement(req.params.orderNumber)));
router.get('/:orderNumber/:voucherCode/challan', answer((req) => charges.challan(req.params.orderNumber, req.params.voucherCode)));
router.post('/:orderNumber', requireSocietyUpdate, answer((req) => charges.add(req.params.orderNumber, req.body, req.user)));
router.put('/:orderNumber/:voucherCode', requireApprove, answer((req) => charges.edit(req.params.orderNumber, req.params.voucherCode, req.body, req.user)));
router.post('/:orderNumber/:voucherCode/delete', requireApprove, answer((req) => charges.remove(req.params.orderNumber, req.params.voucherCode, req.body, req.user)));

module.exports = router;

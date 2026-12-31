const express = require('express');
const bookings = require('../utils/tajSocietyBookings');
const agents = require('../utils/tajSocietyAgents');
const { paymentsInTovus } = require('../utils/tajSocietyMaster');
const { requireSocietyAccess, requireSocietyUpdate, canUseSociety } = require('../middleware/societyAccess');

/** New bookings, the plot price list and joint owners: /api/taj-residencia/society-management/bookings */
const router = express.Router();
const answer = (fn) => async (req, res) => {
  try {
    res.json({ success: true, data: (await fn(req)) ?? null });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};
const requireApprove = (req, res, next) => {
  if (canUseSociety(req.user, 'approve')) return next();
  return res.status(403).json({ success: false, message: 'Your role needs the "approve" right on Society Management for this.' });
};

router.use(requireSocietyAccess);

router.get('/setup', answer(async (req) => ({ ...await bookings.setup(), canBook: canUseSociety(req.user, 'update'), canChange: canUseSociety(req.user, 'approve') })));
router.get('/plots', answer((req) => bookings.plots(req.query.size)));
router.get('/prices', answer(() => bookings.prices()));
router.put('/prices/:code', requireApprove, answer((req) => bookings.editPrice(req.params.code, req.body, req.user)));
router.get('/agents', answer(async (req) => ({ agents: await agents.agents(), canAdd: paymentsInTovus() && canUseSociety(req.user, 'update') })));
router.post('/agents', requireSocietyUpdate, answer((req) => agents.add(req.body, req.user)));
router.get('/form/:tajId', requireSocietyUpdate, answer((req) => bookings.fromForm(req.params.tajId)));
router.post('/preview', requireSocietyUpdate, answer((req) => bookings.preview(req.body)));
router.post('/', requireSocietyUpdate, answer((req) => bookings.create(req.body, req.user)));

router.get('/:orderNumber/owners', answer((req) => bookings.owners(req.params.orderNumber)));
router.post('/:orderNumber/owners', requireSocietyUpdate, answer((req) => bookings.addOwner(req.params.orderNumber, req.body, req.user)));
router.post('/:orderNumber/owners/remove', requireApprove, answer((req) => bookings.removeOwner(req.params.orderNumber, req.body, req.user)));

module.exports = router;

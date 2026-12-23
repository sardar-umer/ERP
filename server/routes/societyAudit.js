const express = require('express');
const audit = require('../utils/tajSocietyAudit');
const notes = require('../utils/tajSocietyCreditNotes');
const { searchUsers } = require('../utils/tajSocietyApprovals');
const { canAuditSociety, requireAuditRead, requireAuditUpdate, requireAuditApprove } = require('../middleware/societyAuditAccess');

/** Audit → Society Audit: /api/audit/society/… */
const router = express.Router();
const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (!err.statusCode) console.error('Society Audit:', err);
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};
const answer = (fn) => wrap(async (req, res) => { res.json({ success: true, data: (await fn(req)) ?? null }); });

router.use(requireAuditRead);

router.get('/summary', answer(async (req) => ({ ...await audit.summary(), may: { save: canAuditSociety(req.user, 'update'), reopen: canAuditSociety(req.user, 'approve') } })));
router.get('/changes', answer((req) => audit.changes(req.query)));
router.get('/waivers', answer((req) => audit.waivers(req.query)));
router.get('/decisions', answer((req) => audit.decisions(req.query)));
router.get('/orders/:order', answer((req) => audit.orderToCheck(req.params.order)));
router.get('/people', requireAuditUpdate, answer((req) => searchUsers(typeof req.query.search === 'string' ? req.query.search.slice(0, 100) : '')));
router.post('/review', requireAuditUpdate, answer((req) => audit.review(req.body, req.user)));
router.post('/clear', requireAuditUpdate, answer((req) => audit.clearMany(req.body, req.user)));

// Credit notes are made in Society Management; Audit closes them
router.get('/credit-notes', answer((req) => notes.list(req.query)));
router.get('/credit-notes/:id', answer((req) => notes.details(req.params.id)));
router.get('/credit-notes/:id/file', wrap(async (req, res) => {
  const f = await notes.fileOf(req.params.id);
  res.setHeader('Content-Type', f.type);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`);
  res.send(f.data);
}));
router.post('/credit-notes/:id/close', requireAuditUpdate, answer((req) => notes.setStatus(req.params.id, { ...req.body, status: 'Closed' }, req.user)));
router.post('/credit-notes/:id/open', requireAuditApprove, answer((req) => notes.setStatus(req.params.id, { ...req.body, status: 'Open' }, req.user)));

module.exports = router;

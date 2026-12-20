const express = require('express');
const multer = require('multer');
const approvals = require('../utils/tajSocietyApprovals');
const { requireSocietyAccess, requireSocietyUpdate, requireSocietyAdmin, canUseSociety, isSocietyAdmin } = require('../middleware/societyAccess');

/** Society Management → Approval Master: /api/taj-residencia/society-management/approval-master */
const router = express.Router();
const PAGE_SIZES = [10, 25, 50, 100];
const text = (v) => (typeof v === 'string' ? v.trim().slice(0, 100) : '');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: approvals.MAX_FILE_MB * 1024 * 1024, files: 1 } });

const oneFile = (req, res, next) => upload.single('file')(req, res, (err) => {
  if (!err) return next();
  const message = err.code === 'LIMIT_FILE_SIZE' ? `The file can be up to ${approvals.MAX_FILE_MB} MB` : 'The file could not be read';
  return res.status(400).json({ success: false, message });
});
/** Runs the handler and sends what it returns, or its error */
const answer = (fn) => async (req, res) => {
  try {
    await approvals.prepare();
    res.json({ success: true, data: (await fn(req)) ?? null });
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};
const paging = (req) => ({
  page: Math.max(1, Math.floor(Number(req.query.page)) || 1),
  limit: PAGE_SIZES.includes(Number(req.query.limit)) ? Number(req.query.limit) : 10,
  user: req.user
});

router.use(requireSocietyAccess);

router.get('/setup', answer(async (req) => ({
  ...await approvals.getSetup(), isAdmin: isSocietyAdmin(req.user), canEdit: canUseSociety(req.user, 'update')
})));

// Who approves what: administrators only
router.get('/users', requireSocietyAdmin, answer((req) => approvals.searchUsers(text(req.query.search))));
Object.entries({ types: ['type', 'document type'], authorities: ['authority', 'authority'] }).forEach(([url, [kind, label]]) => {
  router.post(`/${url}`, requireSocietyAdmin, answer((req) => approvals.saveNamed(kind, label, null, req.body, req.user)));
  router.put(`/${url}/:id`, requireSocietyAdmin, answer((req) => approvals.saveNamed(kind, label, req.params.id, req.body, req.user)));
  router.delete(`/${url}/:id`, requireSocietyAdmin, answer((req) => approvals.remove(kind, label, req.params.id, req.user)));
});
router.put('/authorities/:id/users', requireSocietyAdmin, answer((req) => approvals.setUsers(req.params.id, req.body, req.user)));
router.post('/stages', requireSocietyAdmin, answer((req) => approvals.saveStage(null, req.body, req.user)));
router.put('/stages/:id', requireSocietyAdmin, answer((req) => approvals.saveStage(req.params.id, req.body, req.user)));
router.delete('/stages/:id', requireSocietyAdmin, answer((req) => approvals.remove('stage', 'stage', req.params.id, req.user)));

router.get('/documents', answer((req) => approvals.documents({
  ...paging(req), name: text(req.query.name), type: text(req.query.type), state: text(req.query.state)
})));
router.post('/documents', requireSocietyUpdate, oneFile, answer((req) => approvals.addDocument(req.body, req.file, req.user)));
router.post('/transfers/:tajId', requireSocietyUpdate, oneFile, answer((req) => approvals.sendTransfer(Number(req.params.tajId), req.file, req.user)));
router.put('/documents/:id', requireSocietyUpdate, oneFile, answer((req) => approvals.editDocument(req.params.id, req.body, req.file, req.user, isSocietyAdmin(req.user))));
router.delete('/documents/:id', requireSocietyUpdate, answer((req) => approvals.deleteDocument(req.params.id, req.user, isSocietyAdmin(req.user))));

// Being in the stage's authority is what counts here, not the role's update tick
router.get('/my-approvals', answer((req) => approvals.myApprovals({ ...paging(req), view: text(req.query.view) })));
router.post('/documents/:id/approve', oneFile, answer((req) => approvals.decide(req.params.id, 'approved', req.body, req.file, req.user)));
router.post('/documents/:id/reject', oneFile, answer((req) => approvals.decide(req.params.id, 'rejected', req.body, req.file, req.user)));

router.get('/files/:id', async (req, res) => {
  try {
    const file = await approvals.readFile(req.params.id);
    res.setHeader('Content-Type', file.type);
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(file.data);
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
});

module.exports = router;

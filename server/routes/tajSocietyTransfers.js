const express = require('express');
const multer = require('multer');
const work = require('../utils/tajSocietyTransferWork');
const { MAX_FILE_MB } = require('../utils/tajSocietyApprovals');
const { requireSocietyAccess, requireSocietyUpdate, canUseSociety } = require('../middleware/societyAccess');

/** Working on plot transfers in Tovus: /api/taj-residencia/society-management/transfers (the lists are in tajSocietyManagement.js) */
const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_MB * 1024 * 1024, files: 1 } });
const onePhoto = (req, res, next) => upload.single('file')(req, res, (err) => {
  if (!err) return next();
  const message = err.code === 'LIMIT_FILE_SIZE' ? `The picture can be up to ${MAX_FILE_MB} MB` : 'The picture could not be read';
  return res.status(400).json({ success: false, message });
});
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

router.post('/', requireSocietyUpdate, answer((req) => work.create(req.body, req.user)));
router.put('/:tajId(\\d+)', requireSocietyUpdate, answer((req) => work.edit(req.params.tajId, req.body, req.user)));
router.post('/:tajId(\\d+)/cancel', requireApprove, answer((req) => work.cancel(req.params.tajId, req.body, req.user)));
// All approvals are given: this only does again what was cut off
router.post('/:tajId(\\d+)/finish', requireSocietyUpdate, answer((req) => work.finish(req.params.tajId, req.user)));
router.post('/:tajId(\\d+)/photos/:kind', requireSocietyUpdate, onePhoto, answer((req) => work.savePhoto(req.params.tajId, req.params.kind, req.file, req.user)));
router.get('/:tajId(\\d+)/photos/:kind', async (req, res) => {
  try {
    const file = await work.photo(req.params.tajId, req.params.kind);
    res.setHeader('Content-Type', file.type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(file.data);
  } catch (err) {
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
});

module.exports = router;

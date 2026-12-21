const express = require('express');
const multer = require('multer');
const receipts = require('../utils/tajSocietyReceipts');
const { MAX_FILE_MB } = require('../utils/tajSocietyApprovals');
const finance = require('../utils/tajSocietyReceiptFinance');
const { requireSocietyAccess, requireSocietyUpdate, requireSocietyAdmin, canUseSociety, isSocietyAdmin } = require('../middleware/societyAccess');

/** Society Management → Bank Deposits: /api/taj-residencia/society-management/receipts */
const router = express.Router();
const PAGE_SIZES = [25, 50, 100, 200];
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_MB * 1024 * 1024, files: 1 } });
const oneFile = (req, res, next) => upload.single('file')(req, res, (err) => {
  if (!err) return next();
  const message = err.code === 'LIMIT_FILE_SIZE' ? `The file can be up to ${MAX_FILE_MB} MB` : 'The file could not be read';
  return res.status(400).json({ success: false, message });
});
const fail = (res, err) => res.status(err.statusCode || 500).json({ success: false, message: err.message });
/** Runs the handler and sends what it returns, or its error */
const answer = (fn) => async (req, res) => {
  try {
    res.json({ success: true, data: (await fn(req)) ?? null });
  } catch (err) {
    fail(res, err);
  }
};

/** Checking the bank and taking things back: the role's "approve" tick (the Taj ERP allowed it to a few named people) */
const requireApprove = (req, res, next) => {
  if (canUseSociety(req.user, 'approve')) return next();
  return res.status(403).json({ success: false, message: 'Your role needs the "approve" right on Society Management for this.' });
};

router.use(requireSocietyAccess);

router.get('/setup', answer(async (req) => ({ ...await receipts.setup(), canEdit: canUseSociety(req.user, 'update'), canVerify: canUseSociety(req.user, 'approve'), isAdmin: isSocietyAdmin(req.user) })));
router.get('/finance', requireSocietyAdmin, answer(() => finance.getSetup()));
router.put('/finance', requireSocietyAdmin, answer((req) => finance.saveSetup(req.body, receipts.nameOf(req.user))));
router.post('/finance/book', requireSocietyAdmin, answer((req) => finance.bookWaiting(req.user)));
router.get('/', answer((req) => receipts.list(req.query, {
  page: Math.max(1, Math.floor(Number(req.query.page)) || 1),
  limit: PAGE_SIZES.includes(Number(req.query.limit)) ? Number(req.query.limit) : 25
})));
router.get('/export', async (req, res) => {
  try {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="Society-Bank-Deposits.csv"');
    await receipts.exportCsv(req.query, res);
  } catch (err) {
    if (res.headersSent) res.destroy(err); else fail(res, err);
  }
});
router.get('/:id', answer((req) => receipts.details(req.params.id)));
router.get('/:id/vouchers', answer((req) => receipts.vouchers(req.params.id)));
router.get('/:id/file', async (req, res) => {
  try {
    const file = await receipts.fileOf(req.params.id);
    res.setHeader('Content-Type', file.type);
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(file.data);
  } catch (err) {
    fail(res, err);
  }
});

router.post('/', requireSocietyUpdate, oneFile, answer((req) => receipts.add(req.body, req.file, req.user)));
router.put('/:id', requireSocietyUpdate, oneFile, answer((req) => receipts.edit(req.params.id, req.body, req.file, req.user)));
router.post('/:id/apply', requireSocietyUpdate, answer((req) => receipts.apply(req.params.id, req.body, req.user)));
router.post('/:id/move', requireSocietyUpdate, answer((req) => receipts.move(req.params.id, req.body, req.user, canUseSociety(req.user, 'approve'))));
router.post('/:id/verify', requireApprove, answer((req) => receipts.verify(req.params.id, req.body, req.user)));
router.post('/:id/unverify', requireApprove, answer((req) => receipts.unverify(req.params.id, req.body, req.user)));
router.post('/:id/unapply', requireApprove, answer((req) => receipts.unapply(req.params.id, req.body, req.user)));
router.post('/:id/delete', requireSocietyUpdate, answer((req) => receipts.remove(req.params.id, req.body, req.user)));

module.exports = router;

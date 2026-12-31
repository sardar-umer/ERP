const express = require('express');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const portal = require('../utils/tajSocietyAgentPortal');

/** The Agent Portal's own API, signed in with an agent login and not with a Tovus user: /api/agent-portal */
const MAX_FILE_MB = 10;
const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_MB * 1024 * 1024, files: 1 } });
const oneFile = (req, res, next) => upload.single('file')(req, res, (err) => (err
  ? res.status(400).json({ success: false, message: err.code === 'LIMIT_FILE_SIZE' ? `The file can be up to ${MAX_FILE_MB} MB` : 'The file could not be read' })
  : next()));
const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (!err.statusCode) console.error('Agent Portal:', err);
    res.status(err.statusCode || 500).json({ success: false, message: err.statusCode ? err.message : 'Something went wrong. Try again.' });
  }
};
const answer = (fn) => wrap(async (req, res) => { res.json({ success: true, data: (await fn(req)) ?? null }); });
const limit = (max, message, keyGenerator) => rateLimit({
  windowMs: 15 * 60 * 1000, max, standardHeaders: true, legacyHeaders: false, keyGenerator, handler: (req, res) => res.status(429).json({ success: false, message })
});
const TOO_MANY = 'Too many tries. Wait 15 minutes and try again.';
const wrongLogins = (max, keyGenerator) => rateLimit({
  windowMs: 15 * 60 * 1000, max, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false, keyGenerator, handler: (req, res) => res.status(429).json({ success: false, message: TOO_MANY })
});

router.post('/login', wrongLogins(30, (req) => req.ip), wrongLogins(8, (req) => `email:${String(req.body?.email || '').trim().toLowerCase().slice(0, 150)}`), answer((req) => portal.login(req.body)));

router.use(async (req, res, next) => {
  try {
    req.agent = await portal.agentOf(String(req.header('Authorization') || '').replace('Bearer ', ''));
  } catch (err) {
    return next(err);
  }
  return req.agent ? next() : res.status(401).json({ success: false, message: 'Sign in again.' });
});
const byAgent = (req) => String(req.agent._id);

router.get('/me', answer((req) => ({ name: req.agent.name, email: req.agent.email })));
router.post('/password', limit(10, TOO_MANY, byAgent), answer((req) => portal.changePassword(req.agent, req.body)));
router.get('/forms', answer((req) => portal.myForms(req.agent)));
router.post('/forms/:id/customer', limit(100, TOO_MANY, byAgent), answer((req) => portal.tagCustomer(req.agent, req.params.id, req.body)));
router.post('/forms/:id/files', limit(60, TOO_MANY, byAgent), oneFile, answer((req) => portal.addFile(req.agent, req.params.id, req.file)));
router.get('/forms/:id/files/:fileId', wrap(async (req, res) => {
  const f = await portal.fileOf(req.agent, req.params.id, req.params.fileId);
  res.setHeader('Content-Type', f.type);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`);
  res.send(f.data);
}));
router.get('/customers', answer((req) => portal.myCustomers(req.agent)));
router.post('/customers', limit(60, TOO_MANY, byAgent), answer((req) => portal.addCustomer(req.agent, req.body)));
router.post('/customers/find', limit(40, TOO_MANY, byAgent), answer((req) => portal.findCustomer(req.body)));

module.exports = router;

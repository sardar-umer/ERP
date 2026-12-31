const express = require('express');
const multer = require('multer');
const notes = require('../utils/tajSocietyCreditNotes');
const restrictions = require('../utils/tajSocietyRestrictions');
const liens = require('../utils/tajSocietyLiens');
const forms = require('../utils/tajSocietyForms');
const portal = require('../utils/tajSocietyAgentPortal');
const stock = require('../utils/tajSocietyInventoryEdit');
const orders = require('../utils/tajSocietyOrderEdit');
const customers = require('../utils/tajSocietyCustomers');
const letters = require('../utils/tajSocietyLetters');
const documents = require('../utils/tajSocietyDocuments');
const reports = require('../utils/tajSocietyReports');
const financeLink = require('../utils/tajSocietyFinanceDesk');
const receipts = require('../utils/tajSocietyReceipts');
const receiptFinance = require('../utils/tajSocietyReceiptFinance');
const { MAX_FILE_MB } = require('../utils/tajSocietyApprovals');
const { requireSocietyAccess, requireSocietyUpdate, requireSocietyAdmin, canUseSociety, isSocietyAdmin } = require('../middleware/societyAccess');

/**
 * Credit notes, plot restrictions, liens, form series, inventory and changes to orders, once Tovus keeps them; letters, documents and reports:
 * /api/taj-residencia/society-management/work/…
 */
const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_MB * 1024 * 1024, files: 1 } });
const oneFile = (req, res, next) => upload.single('file')(req, res, (err) => (err
  ? res.status(400).json({ success: false, message: err.code === 'LIMIT_FILE_SIZE' ? `The file can be up to ${MAX_FILE_MB} MB` : 'The file could not be read' })
  : next()));
const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (!err.statusCode) console.error('Society Management:', err);
    res.status(err.statusCode || 500).json({ success: false, message: err.message });
  }
};
const mayOf = (user) => ({ save: canUseSociety(user, 'update'), change: canUseSociety(user, 'approve') });
/** The answer, with what this user may do */
const show = (fn) => wrap(async (req, res) => { res.json({ success: true, data: { ...await fn(req), may: mayOf(req.user) } }); });
const answer = (fn) => wrap(async (req, res) => { res.json({ success: true, data: (await fn(req)) ?? null }); });
const excel = (name, fn) => wrap(async (req, res) => {
  const buffer = await fn(req);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`);
  res.send(buffer);
});
const file = (fn) => wrap(async (req, res) => {
  const f = await fn(req);
  res.setHeader('Content-Type', f.type);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`);
  res.send(f.data);
});
const requireApprove = (req, res, next) => {
  if (canUseSociety(req.user, 'approve')) return next();
  return res.status(403).json({ success: false, message: 'Your role needs the "approve" right on Society Management for this.' });
};
const save = requireSocietyUpdate;

router.use(requireSocietyAccess);

// ─── Credit notes ───
router.get('/credit-notes', show((req) => notes.list(req.query)));
router.get('/credit-notes/export', excel('Society-Credit-Notes', (req) => notes.exportExcel(req.query)));
router.get('/credit-notes/sample', excel('Credit-Note-Orders-Sample', () => notes.sampleExcel()));
router.get('/credit-notes/order/:order', answer((req) => notes.orderInfo(req.params.order, { type: req.query.type, id: req.query.id })));
router.post('/credit-notes/read-excel', save, oneFile, answer((req) => notes.readExcel(req.file, { type: req.body.type, id: req.body.id })));
router.post('/credit-notes', save, answer((req) => notes.add(req.body, req.user, mayOf(req.user))));
router.get('/credit-notes/:id', answer((req) => notes.details(req.params.id)));
router.put('/credit-notes/:id', save, answer((req) => notes.edit(req.params.id, req.body, req.user, mayOf(req.user))));
// Closing a note (audited) and opening it again: routes/societyAudit.js
router.post('/credit-notes/:id/delete', requireApprove, answer((req) => notes.remove(req.params.id, req.body, req.user)));
router.post('/credit-notes/:id/file', save, oneFile, answer((req) => notes.saveFile(req.params.id, req.file, req.user)));
router.get('/credit-notes/:id/file', file((req) => notes.fileOf(req.params.id)));

// ─── Plot restrictions ───
router.get('/restrictions', show((req) => restrictions.list(req.query)));
router.post('/restrictions', save, oneFile, answer((req) => restrictions.add(req.body, req.file, req.user)));
router.post('/restrictions/:id/lift', requireApprove, answer((req) => restrictions.lift(req.params.id, req.body, req.user)));
router.get('/restrictions/:id/file', file((req) => restrictions.fileOf(req.params.id)));

// ─── Liens (the list is in tajSocietyManagement.js) ───
router.get('/liens/setup', show(async () => ({})));
router.post('/liens', save, answer((req) => liens.addLien(req.body, req.user)));
router.put('/liens/:id', save, answer((req) => liens.editLien(req.params.id, req.body, req.user)));
router.post('/liens/:id/delete', requireApprove, answer((req) => liens.removeLien(req.params.id, req.body, req.user)));

// ─── Form series ───
router.get('/forms/setup', show(() => forms.setup()));
router.get('/forms', answer((req) => forms.list(req.query)));
router.get('/forms/export', excel('Society-Form-Series', (req) => forms.exportExcel(req.query)));
router.get('/forms/verify', answer((req) => forms.verify(req.query)));
router.post('/forms', save, answer((req) => forms.add(req.body, req.user)));
router.post('/forms/many', save, answer((req) => forms.many(req.body, req.user)));
router.put('/forms/:id', save, answer((req) => forms.edit(req.params.id, req.body, req.user)));
router.post('/forms/:id/delete', requireApprove, answer((req) => forms.remove(req.params.id, req.body, req.user)));

router.get('/forms/:id/files/:fileId', file((req) => forms.fileOf(req.params.id, req.params.fileId)));

// ─── Agent Portal: who may sign in (the portal itself: routes/societyAgentPortal.js) ───
router.get('/agent-logins', show(() => portal.logins()));
router.post('/agent-logins', requireApprove, answer((req) => portal.addLogin(req.body, req.user)));
router.put('/agent-logins/:id', requireApprove, answer((req) => portal.editLogin(req.params.id, req.body, req.user)));

// ─── Inventory ───
router.get('/inventory/setup', show(() => stock.setup()));
router.post('/inventory/sizes', requireApprove, answer((req) => stock.addSize(req.body, req.user)));
router.post('/inventory/plots', save, answer((req) => stock.addPlot(req.body, req.user)));
router.get('/inventory/plots/:id', answer((req) => stock.plotDetails(req.params.id)));
router.put('/inventory/plots/:id', requireApprove, answer((req) => stock.editPlot(req.params.id, req.body, req.user)));
router.post('/inventory/plots/:id/status', save, answer((req) => stock.setPlotStatus(req.params.id, req.body, req.user)));
router.post('/inventory/plots/:id/possession', save, answer((req) => stock.markPossession(req.params.id, req.body, req.user)));
router.post('/inventory/plots/:id/delete', requireApprove, answer((req) => stock.removePlot(req.params.id, req.body, req.user)));
router.post('/inventory/items/:kind', save, answer((req) => stock.addItem(req.params.kind, req.body, req.user)));
router.put('/inventory/items/:kind/:code', requireApprove, answer((req) => stock.editItem(req.params.kind, req.params.code, req.body, req.user)));
router.post('/inventory/items/:kind/:code/delete', requireApprove, answer((req) => stock.removeItem(req.params.kind, req.params.code, req.body, req.user)));

// ─── Order Master ───
router.get('/orders/hidden', answer(() => orders.hiddenOrders()));
router.get('/orders/:order', show((req) => orders.setup(req.params.order)));
router.get('/orders/:order/plots', answer((req) => orders.freePlots(req.params.order, req.query.sector)));
router.post('/orders/:order/plot', save, answer((req) => orders.allot(req.params.order, req.body, req.user, mayOf(req.user))));
router.post('/orders/:order/plot/take-off', requireApprove, answer((req) => orders.takeOff(req.params.order, req.body, req.user)));
router.put('/orders/:order/info', save, answer((req) => orders.editInfo(req.params.order, req.body, req.user)));
router.put('/orders/:order/customer', requireApprove, answer((req) => orders.editCustomer(req.params.order, req.body, req.user)));
router.put('/orders/:order/price', requireApprove, answer((req) => orders.editPrice(req.params.order, req.body, req.user)));
router.put('/orders/:order/plan', requireApprove, answer((req) => orders.editPlan(req.params.order, req.body, req.user)));
router.put('/orders/:order/status', requireApprove, answer((req) => orders.editStatus(req.params.order, req.body, req.user)));
router.put('/orders/:order/hidden', requireApprove, answer((req) => orders.setHidden(req.params.order, req.body, req.user)));
router.put('/orders/:order/restricted-till', requireApprove, answer((req) => orders.restrictTill(req.params.order, req.body, req.user)));

// ─── Customer's picture ───
router.post('/customers/:id/photo', save, oneFile, answer((req) => customers.savePhoto(req.params.id, req.file, req.user)));
router.get('/customers/:id/photo', file((req) => customers.photoOf(req.params.id)));

// ─── Letters: one that has its number is printed again, also before the switch-over ───
router.get('/letters', show((req) => letters.list(req.query)));
router.get('/letters/texts', show(async (req) => ({ ...await letters.texts(), canWrite: isSocietyAdmin(req.user) })));
router.put('/letters/texts/:type', requireSocietyAdmin, answer((req) => letters.saveText(req.params.type, req.body, req.user)));
router.get('/letters/paper/:kind/:id(\\d+)', show((req) => letters.paper(req.params.kind, req.params.id)));
router.post('/letters', save, answer((req) => letters.issue(req.body, req.user)));

// ─── Documents of the orders ───
router.get('/documents', show((req) => documents.list(req.query)));
router.post('/documents', save, oneFile, answer((req) => documents.add(req.body, req.file, req.user)));
router.post('/documents/:id/file', save, oneFile, answer((req) => documents.attach(req.params.id, req.file, req.user)));
router.get('/documents/:id/file', file((req) => documents.fileOf(req.params.id)));
router.post('/documents/:id/delete', requireApprove, answer((req) => documents.remove(req.params.id, req.body, req.user)));

// ─── Reports ───
router.get('/reports', answer(() => reports.setup()));
router.get('/reports/:key', answer((req) => reports.read(req.params.key, req.query)));
router.get('/reports/:key/export', excel('Society-Report', (req) => reports.exportExcel(req.params.key, req.query)));

// ─── Finance link: accounts are chosen by an administrator, the rest needs the "approve" right ───
const admin = requireSocietyAdmin;
router.use('/finance', requireApprove);
router.get('/finance/check', wrap(async (req, res) => { res.json({ success: true, data: { ...await financeLink.check(), on: receiptFinance.isOn(), isAdmin: isSocietyAdmin(req.user) } }); }));
router.get('/finance/vouchers', show((req) => financeLink.vouchers(req.query)));
router.post('/finance/vouchers', answer((req) => receiptFinance.bookWaiting(req.user)));
router.get('/finance/compare', answer((req) => financeLink.compare(req.query)));
router.get('/finance/refunds', show((req) => financeLink.refunds(req.query)));
router.post('/finance/refunds/:id/:cheque', answer((req) => financeLink.bookRefund(req.params.id, req.params.cheque, req.body, req.user)));
router.post('/finance/fees', answer((req) => financeLink.bookFees(req.body, req.user)));
router.post('/finance/opening', admin, answer((req) => financeLink.bookOpening(req.body, req.user)));
router.get('/finance/setup', admin, answer(() => receiptFinance.getSetup()));
router.put('/finance/setup', admin, answer((req) => receiptFinance.saveSetup(req.body, receipts.nameOf(req.user))));
router.post('/finance/accounts', admin, answer((req) => financeLink.openAccounts(req.user)));

module.exports = router;

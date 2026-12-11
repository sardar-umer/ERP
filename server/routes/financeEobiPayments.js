/**
 * Finance → EOBI Payments: pay the EOBI (employee + employer share) that signed salary vouchers credited to
 * EOBI Payable. Mounted at /api/finance/eobi-payments.
 */
const express = require('express');
const mongoose = require('mongoose');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { body, validationResult } = require('express-validator');
const { authorize } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const Eobi = require('../utils/eobiPayment');
const EobiPaymentApplication = require('../models/finance/EobiPaymentApplication');

const router = express.Router();

// Bank receipt of an EOBI payment: same folder as other Finance attachments (/uploads/finance/…)
const receiptUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      const dir = path.join(__dirname, '..', 'uploads', 'finance');
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename: (req, file, cb) => cb(null, `eobi-receipt-${Date.now()}-${Math.round(Math.random() * 1e9)}${path.extname(file.originalname)}`)
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const okType = /^(image\/|application\/pdf$)/.test(file.mimetype || '');
    cb(okType ? null : Object.assign(new Error('Receipt must be a PDF or an image'), { statusCode: 400 }), okType);
  }
});
const withReceipt = (req, res, next) => receiptUpload.single('receipt')(req, res, (err) => {
  if (!err) return next();
  const message = err.code === 'LIMIT_FILE_SIZE' ? 'Receipt is larger than 10 MB' : err.message;
  return res.status(400).json({ success: false, message });
});
const removeUploaded = (req) => { if (req.file?.path) fs.unlink(req.file.path, () => {}); };
const FINANCE_ROLES = ['super_admin', 'admin', 'finance_manager', 'developer'];

const fail = (res, err) => {
  if (err.statusCode) return res.status(err.statusCode).json({ success: false, message: err.message });
  throw err;
};
const validated = (req, res) => {
  const errors = validationResult(req);
  if (errors.isEmpty()) return true;
  res.status(400).json({ success: false, message: errors.array()[0].msg, errors: errors.array() });
  return false;
};
const paymentOptions = (req) => ({
  companyId: req.body.companyId,
  paymentMethod: req.body.paymentMethod || 'bank_transfer',
  reference: req.body.reference || '',
  narration: req.body.narration || '',
  paymentDate: req.body.paymentDate,
  bankAccountId: req.body.bankAccountId || null,
  costCenterId: req.body.costCenterId || null,
  payingCompanyId: req.body.payingCompanyId || null
});
const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-PK');

// @route GET /api/finance/eobi-payments/payables?year=2026 — month × company: owed, in progress, paid
router.get('/payables', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const data = await Eobi.listEobiPayables({ year: req.query.year || null });
  res.json({ success: true, data });
}));

// @route GET /api/finance/eobi-payments/employees?month=&year=&companyId= (owed) or ?eobiPaymentId=
router.get('/employees', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  try {
    const data = await Eobi.listEobiEmployees({
      month: req.query.month,
      year: req.query.year,
      companyId: req.query.companyId,
      eobiPaymentId: mongoose.Types.ObjectId.isValid(String(req.query.eobiPaymentId || '')) ? req.query.eobiPaymentId : null
    });
    res.json({ success: true, data });
  } catch (err) { fail(res, err); }
}));

// @route POST /api/finance/eobi-payments/:month/:year/save-draft — make or update the draft BPV
router.post('/:month/:year/save-draft', authorize(...FINANCE_ROLES), [
  body('companyId').notEmpty().withMessage('Company is required'),
  body('costCenterId').notEmpty().withMessage('Select a cost center'),
  body('paymentMethod').optional().isIn(['bank_transfer', 'cash', 'check']).withMessage('Invalid payment method')
], asyncHandler(async (req, res) => {
  if (!validated(req, res)) return;
  try {
    const { application, ctx } = await Eobi.saveEobiPaymentDraft(req.params.month, req.params.year, {
      ...paymentOptions(req),
      draftId: req.body.draftId || null,
      createdBy: req.user._id || req.user.id
    });
    res.json({
      success: true,
      message: `EOBI draft saved for ${ctx.companyName} — ${ctx.periodLabel}: ${fmt(ctx.amount)} (employee ${fmt(ctx.employeeShare)}, employer ${fmt(ctx.employerShare)}). Review the BPV, then submit it for GM Finance approval.`,
      data: application
    });
  } catch (err) { fail(res, err); }
}));

// Paid together: several companies' EOBI of one month paid by one company with one cheque (one BPV / CPV)
const batchOptions = (req) => ({
  batchId: req.body.batchId || null,
  members: Array.isArray(req.body.members) ? req.body.members : [],
  payingCompanyId: req.body.payingCompanyId || null,
  paymentMethod: req.body.paymentMethod || 'bank_transfer',
  reference: req.body.reference || '',
  narration: req.body.narration || '',
  paymentDate: req.body.paymentDate,
  bankAccountId: req.body.bankAccountId || null,
  createdBy: req.user._id || req.user.id
});
const batchValidators = [
  body('payingCompanyId').notEmpty().withMessage('Select the paying company'),
  body('members').isArray({ min: 2 }).withMessage('Select at least two companies to pay together'),
  body('paymentMethod').optional().isIn(['bank_transfer', 'cash', 'check']).withMessage('Invalid payment method')
];

// @route POST /api/finance/eobi-payments/:month/:year/batch/save-draft — make or update a batch draft
router.post('/:month/:year/batch/save-draft', authorize(...FINANCE_ROLES), batchValidators, asyncHandler(async (req, res) => {
  if (!validated(req, res)) return;
  try {
    const { ctx, batchId } = await Eobi.saveEobiBatchDraft(req.params.month, req.params.year, batchOptions(req));
    res.json({
      success: true,
      message: `EOBI ${ctx.periodLabel} draft saved for ${ctx.members.length} companies, paid by ${ctx.payingCompanyName}: ${fmt(ctx.amount)} on one ${ctx.paymentMeta.paymentMethod === 'cash' ? 'CPV' : 'BPV'}. Review it, then submit it for GM Finance approval.`,
      data: { batchId }
    });
  } catch (err) { fail(res, err); }
}));

// @route POST /api/finance/eobi-payments/:month/:year/batch/submit — save and send the batch for approval
router.post('/:month/:year/batch/submit', authorize(...FINANCE_ROLES), [
  ...batchValidators,
  body('financeControllerUser').notEmpty().withMessage('Select GM Finance')
], asyncHandler(async (req, res) => {
  if (!validated(req, res)) return;
  try {
    const { applications, ctx, batchId } = await Eobi.submitEobiBatch(req.params.month, req.params.year, {
      ...batchOptions(req),
      financeControllerUser: req.body.financeControllerUser
    });
    const signedBySrManager = (applications[0]?.financeAuthorityApprovals || []).length > 0;
    res.json({
      success: true,
      message: `EOBI ${ctx.periodLabel} for ${ctx.members.length} companies (${fmt(ctx.amount)}, paid by ${ctx.payingCompanyName}) is waiting for ${signedBySrManager ? 'GM Finance' : 'Sr Manager Accounts, then GM Finance'} approval.`,
      data: { batchId }
    });
  } catch (err) { fail(res, err); }
}));

// @route DELETE /api/finance/eobi-payments/batch/:batchId — delete a draft batch (all its vouchers are cancelled)
router.delete('/batch/:batchId', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  try {
    const members = await Eobi.deleteEobiBatch(req.params.batchId);
    res.json({ success: true, message: `Draft EOBI batch deleted (${members.map((m) => m.companyName).join(', ')}) — their EOBI is owed again.` });
  } catch (err) { fail(res, err); }
}));

// @route POST /api/finance/eobi-payments/:id/submit — Sr Manager Accounts (auto) → GM Finance
router.post('/:id/submit', authorize(...FINANCE_ROLES), [
  body('financeControllerUser').notEmpty().withMessage('Select GM Finance'),
  body('paymentMethod').optional().isIn(['bank_transfer', 'cash', 'check']).withMessage('Invalid payment method')
], asyncHandler(async (req, res) => {
  if (!validated(req, res)) return;
  try {
    const { application, ctx } = await Eobi.submitEobiPaymentDraft(req.params.id, {
      ...paymentOptions(req),
      financeControllerUser: req.body.financeControllerUser,
      actorId: req.user._id || req.user.id
    });
    res.json({
      success: true,
      message: `EOBI payment for ${ctx.companyName} — ${ctx.periodLabel} (${fmt(ctx.amount)}) is waiting for ${(application.financeAuthorityApprovals || []).length ? 'GM Finance' : 'Sr Manager Accounts, then GM Finance'} approval.`,
      data: application
    });
  } catch (err) { fail(res, err); }
}));

// @route DELETE /api/finance/eobi-payments/:id — delete a draft (its draft voucher is cancelled)
router.delete('/:id', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  try {
    const app = await Eobi.deleteEobiPaymentDraft(req.params.id);
    res.json({ success: true, message: `Draft EOBI payment for ${app.companyName} — ${app.periodLabel} deleted.` });
  } catch (err) { fail(res, err); }
}));

// @route GET /api/finance/eobi-payments/by-journal-entry/:journalEntryId
router.get('/by-journal-entry/:journalEntryId', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const jid = req.params.journalEntryId;
  const doc = mongoose.Types.ObjectId.isValid(jid)
    ? await Eobi.populateEobiPayment({ $or: [{ journalEntryId: jid }, { payingJournalEntryId: jid }] })
    : null;
  if (!doc) return res.status(404).json({ success: false, message: 'EOBI payment not found for this voucher' });
  res.json({ success: true, data: doc.toObject() });
}));

// @route GET /api/finance/eobi-payments/:id
router.get('/:id', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  if (!mongoose.Types.ObjectId.isValid(String(req.params.id))) {
    return res.status(404).json({ success: false, message: 'EOBI payment not found' });
  }
  const doc = await Eobi.populateEobiPayment({ _id: req.params.id });
  if (!doc) return res.status(404).json({ success: false, message: 'EOBI payment not found' });
  res.json({ success: true, data: doc.toObject() });
}));

// @route PUT /api/finance/eobi-payments/:id/finance-approve — signer approves; last signature posts the BPV
router.put('/:id/finance-approve', asyncHandler(async (req, res) => {
  const app = await EobiPaymentApplication.findById(req.params.id);
  if (!app) return res.status(404).json({ success: false, message: 'EOBI payment not found' });
  try {
    const { finalized, batchSize } = await Eobi.recordEobiAuthorityApproval(app, req.user, req.body?.comments || '');
    const total = app.batchId ? app.batchSummary?.amount : app.amount;
    const what = batchSize > 1 ? `EOBI batch (${batchSize} companies)` : 'EOBI payment';
    res.json({
      success: true,
      message: finalized
        ? `${what} approved — vouchers posted (EOBI Payable cleared, ${fmt(total)} from the bank).`
        : `Sr Manager Accounts approved — the ${what} now goes to GM Finance.`,
      data: { _id: app._id, workflowStatus: app.workflowStatus }
    });
  } catch (err) { fail(res, err); }
}));

// @route PUT /api/finance/eobi-payments/:id/finance-reject — back to draft with the observation
router.put('/:id/finance-reject', asyncHandler(async (req, res) => {
  const app = await EobiPaymentApplication.findById(req.params.id);
  if (!app) return res.status(404).json({ success: false, message: 'EOBI payment not found' });
  try {
    await Eobi.recordEobiAuthorityRejection(app, req.user, req.body?.comments || '');
    res.json({ success: true, message: app.batchId ? 'EOBI batch returned to Sr Manager Accounts as a draft (all its companies).' : 'EOBI payment returned to Sr Manager Accounts as a draft.', data: { _id: app._id, workflowStatus: app.workflowStatus } });
  } catch (err) { fail(res, err); }
}));

// @route PUT /api/finance/eobi-payments/:id/mark-paid — challan / PSID, date, optional receipt (multipart)
router.put('/:id/mark-paid', authorize(...FINANCE_ROLES), withReceipt, asyncHandler(async (req, res) => {
  const app = await EobiPaymentApplication.findById(req.params.id);
  if (!app) { removeUploaded(req); return res.status(404).json({ success: false, message: 'EOBI payment not found' }); }
  try {
    await Eobi.markEobiPaymentPaid(app, {
      challanNumber: req.body.challanNumber,
      challanDate: req.body.challanDate,
      remarks: req.body.remarks,
      receipt: req.file || null,
      user: req.user
    });
    res.json({
      success: true,
      message: app.batchId
        ? `EOBI ${app.periodLabel} marked as paid for ${(app.batchSummary?.companies || []).join(', ')} (challan / PSID ${app.challanNumber}).`
        : `EOBI ${app.periodLabel} — ${app.companyName} marked as paid (challan / PSID ${app.challanNumber}).`,
      data: { _id: app._id, paidAt: app.paidAt, challanNumber: app.challanNumber, receipt: app.receipt }
    });
  } catch (err) { removeUploaded(req); fail(res, err); }
}));

// @route PUT /api/finance/eobi-payments/:id/cheque-number — add / correct the cheque no. until marked paid
// (a batch: every company and all its vouchers)
router.put('/:id/cheque-number', authorize(...FINANCE_ROLES), [
  body('chequeNumber').trim().notEmpty().withMessage('Enter the cheque number')
], asyncHandler(async (req, res) => {
  if (!validated(req, res)) return;
  const app = await EobiPaymentApplication.findById(req.params.id);
  if (!app) return res.status(404).json({ success: false, message: 'EOBI payment not found' });
  try {
    const { members, previous } = await Eobi.setEobiChequeNumber(app, req.body.chequeNumber, req.user);
    const who = members.length > 1 ? `${members.length} companies paid together` : `${app.companyName} — ${app.periodLabel}`;
    res.json({
      success: true,
      message: `Cheque no. ${app.paymentMeta.reference}${previous ? ` (was ${previous})` : ''} saved on the EOBI payment of ${who} and its vouchers.`,
      data: { _id: app._id, reference: app.paymentMeta.reference }
    });
  } catch (err) { fail(res, err); }
}));

// @route POST /api/finance/eobi-payments/:id/receipt — add / replace the bank receipt after Mark as Paid
router.post('/:id/receipt', authorize(...FINANCE_ROLES), withReceipt, asyncHandler(async (req, res) => {
  const app = await EobiPaymentApplication.findById(req.params.id);
  if (!app) { removeUploaded(req); return res.status(404).json({ success: false, message: 'EOBI payment not found' }); }
  if (!req.file) return res.status(400).json({ success: false, message: 'Choose the receipt file (PDF or image)' });
  if (app.workflowStatus !== 'fully_approved') { removeUploaded(req); return res.status(400).json({ success: false, message: 'A receipt is attached after GM Finance approval' }); }
  await Eobi.attachEobiReceipt(app, req.file, req.user._id || req.user.id);
  res.json({ success: true, message: 'Receipt attached to the EOBI payment and its voucher.', data: { _id: app._id, receipt: app.receipt } });
}));

module.exports = router;

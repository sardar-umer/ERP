/**
 * Finance → land payments of Taj Residencia: signatures and lookups. Mounted at /api/finance/land-payments.
 * The payments themselves are made on the Land Acquisition screens (utils/landPayment.js).
 */
const express = require('express');
const mongoose = require('mongoose');
const { authorize } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const Account = require('../models/finance/Account');
const PlacementCompany = require('../models/hr/Company');
const LandPaymentApplication = require('../models/finance/LandPaymentApplication');
const { landAccountOptions, approveLandPayment, rejectLandPayment } = require('../utils/landPayment');

const router = express.Router();
const SIGNER_FIELDS = 'firstName lastName email digitalSignature';

const fail = (res, err) => {
  if (err.statusCode) return res.status(err.statusCode).json({ success: false, message: err.message });
  throw err;
};
const load = (id) => (mongoose.Types.ObjectId.isValid(String(id)) ? LandPaymentApplication.findById(id) : null);
const notFound = (res) => res.status(404).json({ success: false, message: 'Land payment not found' });

// @route GET /api/finance/land-payments/accounts — land accounts of Taj Residencia, the defaults, and who can pay
router.get('/accounts', authorize('super_admin', 'admin', 'finance_manager', 'procurement_manager'), asyncHandler(async (req, res) => {
  try {
    const { company, accounts, defaults } = await landAccountOptions();
    // Companies that keep accounts in Finance: any of them may pay
    const ids = (await Account.distinct('companyId', { isActive: { $ne: false } })).filter(Boolean);
    const companies = await PlacementCompany.find({ _id: { $in: ids } }).select('name').sort({ name: 1 }).lean();
    res.json({ success: true, data: { companyId: company._id, companyName: company.name, accounts, defaults, companies } });
  } catch (err) { fail(res, err); }
}));

// @route GET /api/finance/land-payments/by-journal-entry/:journalEntryId
router.get('/by-journal-entry/:journalEntryId', authorize('super_admin', 'admin', 'finance_manager', 'developer'), asyncHandler(async (req, res) => {
  const jid = req.params.journalEntryId;
  const doc = mongoose.Types.ObjectId.isValid(jid)
    ? await LandPaymentApplication.findOne({ $or: [{ journalEntryId: jid }, { payingJournalEntryId: jid }] })
      .populate('financeApprovalAuthorities.accountsManagerUser', SIGNER_FIELDS)
      .populate('financeApprovalAuthorities.financeControllerUser', SIGNER_FIELDS)
      .populate('financeAuthorityApprovals.approver', SIGNER_FIELDS)
      .lean()
    : null;
  if (!doc) return notFound(res);
  res.json({ success: true, data: doc });
}));

// @route PUT /api/finance/land-payments/:id/finance-approve — the last signature posts the voucher(s)
router.put('/:id/finance-approve', asyncHandler(async (req, res) => {
  const app = await load(req.params.id);
  if (!app) return notFound(res);
  try {
    const { finalized } = await approveLandPayment(app, req.user, req.body?.comments || '');
    res.json({
      success: true,
      message: finalized
        ? `Land payment ${app.sourceNo} approved and posted to the ledger.`
        : 'Sr Manager Accounts approved. The land payment now goes to GM Finance.',
      data: { _id: app._id, workflowStatus: app.workflowStatus }
    });
  } catch (err) { fail(res, err); }
}));

// @route PUT /api/finance/land-payments/:id/finance-reject — vouchers cancelled, the land goes back to unpaid
router.put('/:id/finance-reject', asyncHandler(async (req, res) => {
  const app = await load(req.params.id);
  if (!app) return notFound(res);
  try {
    await rejectLandPayment(app, req.user, req.body?.comments || '');
    res.json({
      success: true,
      message: `Land payment ${app.sourceNo} returned. Its voucher is cancelled and the land record shows it as unpaid again.`,
      data: { _id: app._id, workflowStatus: app.workflowStatus }
    });
  } catch (err) { fail(res, err); }
}));

module.exports = router;

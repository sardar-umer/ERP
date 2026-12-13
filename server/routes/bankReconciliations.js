/**
 * Bank Reconciliation Statements (mounted at /api/finance/bank-reconciliations).
 *
 * Draft (figures frozen from Bank Statement Matching) → Submit → Sr Manager Accounts signs → GM Finance signs →
 * Approved: printable, and clearance changes that would alter it are locked (utils/bankRecLock).
 * Developer / super admin can reopen an approved statement with a reason (logged).
 * The signers also see it in Finance → Approvals (routes/financeMyApprovals.js, type bank_reconciliation).
 */
const express = require('express');
const mongoose = require('mongoose');
const { authorize } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { financeScope } = require('../utils/financeRouteScope');
const { resolveIftikharAccountsManager } = require('../utils/payrollFinanceAuthorities');
const { lockedThroughFor } = require('../utils/bankRecLock');
const Statement = require('../models/finance/BankReconciliationStatement');
const User = require('../models/User');

const router = express.Router();
const FINANCE_ROLES = ['super_admin', 'admin', 'finance_manager'];
const REOPEN_ROLES = ['super_admin', 'developer'];
const OBJECT_ID_RE = /^[0-9a-fA-F]{24}$/;
const SLOTS = [
  { key: 'accountsManagerUser', label: 'Sr Manager Accounts' },
  { key: 'financeControllerUser', label: 'GM Finance' }
];
const SIGNER_FIELDS = 'firstName lastName email digitalSignature';

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const isoYmd = (d) => new Date(d).toISOString().slice(0, 10);
const idOf = (v) => String(v?._id || v || '');
const statements = () => require('./bankStatements');

const { assertOwnedBy } = require('../utils/financeCompanyOwnership');

const loadStatement = async (req, id) => {
  if (!OBJECT_ID_RE.test(String(id || ''))) throw httpError(400, 'Invalid reconciliation statement');
  const doc = await Statement.findById(id);
  if (!doc) throw httpError(404, 'Reconciliation statement not found');
  const { companyId } = await financeScope(req);
  await assertOwnedBy(doc, companyId, 'reconciliation statement');
  return doc;
};

const log = (doc, req, action, note = '') => doc.history.push({ action, by: req.user._id, at: new Date(), note });

/** Freeze the reconciliation figures and item lists into the statement. */
const takeSnapshot = async (req, doc, { statementBalance } = {}) => {
  const rec = await statements().computeReconciliation(req, doc.account, isoYmd(doc.asOfDate));
  const t = rec.totals;
  const manual = statementBalance !== undefined && statementBalance !== null && statementBalance !== ''
    && Number.isFinite(Number(statementBalance));
  if (manual) {
    doc.statementBalance = r2(statementBalance);
    doc.statementBalanceSource = 'manual';
    doc.statementBalanceDate = doc.asOfDate;
  } else if (t.statementBalance !== null) {
    doc.statementBalance = t.statementBalance;
    doc.statementBalanceSource = 'import';
    doc.statementBalanceDate = t.statementBalanceDate;
  } else if (doc.statementBalanceSource !== 'manual') {
    doc.statementBalance = null;
    doc.statementBalanceSource = null;
    doc.statementBalanceDate = null;
  }
  doc.bookBalance = t.bookBalance;
  doc.bookOnlyDr = t.bookOnlyDr;
  doc.bookOnlyCr = t.bookOnlyCr;
  doc.bankOnlyIn = t.bankOnlyIn;
  doc.bankOnlyOut = t.bankOnlyOut;
  doc.expectedStatement = t.expectedStatement;
  doc.difference = doc.statementBalance === null ? null : r2(doc.statementBalance - t.expectedStatement);
  doc.bookOnly = rec.bookOnly.map((x) => ({
    glId: String(x._id), vrNo: x.vrNo, date: x.date, reference: x.reference, narration: x.narration, type: x.type, amount: x.amount
  }));
  const bankItem = (l) => ({
    lineId: String(l._id), date: l.date, description: l.description, chequeNo: l.chequeNo, reference: l.reference,
    debit: l.debit, credit: l.credit, reason: l.excludedReason || ''
  });
  doc.bankOnly = rec.bankOnly.map(bankItem);
  doc.excluded = rec.excluded.map(bankItem);
  const BankStatementLine = mongoose.model('BankStatementLine');
  doc.matchedCount = await BankStatementLine.countDocuments({ account: doc.account, status: 'matched', date: { $lte: rec.asOfEnd } });
  doc.snapshotAt = new Date();
  return doc;
};

/** The figures that must still be the same when a signer signs. */
const fingerprint = (d) => JSON.stringify([
  r2(d.bookBalance), r2(d.bookOnlyDr), r2(d.bookOnlyCr), r2(d.bankOnlyIn), r2(d.bankOnlyOut),
  (d.bookOnly || []).length, (d.bankOnly || []).length, (d.excluded || []).length
]);

const assertAfterLock = async (doc) => {
  const locked = await lockedThroughFor(doc.account);
  if (locked && new Date(doc.asOfDate) <= locked) {
    throw httpError(400, `This account is already reconciled and signed up to ${isoYmd(locked)}. Prepare a statement for a later date.`);
  }
};

const nextNumber = async (account, asOfYmd) => {
  const base = `BRS-${String(account.accountNumber || 'BANK').replace(/\s+/g, '')}-${asOfYmd.replace(/-/g, '')}`;
  const taken = await Statement.countDocuments({ number: { $regex: `^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(-\\d+)?$` } });
  return taken ? `${base}-${taken + 1}` : base;
};

const populateFull = (q) => q
  .populate('financeApprovalAuthorities.accountsManagerUser', SIGNER_FIELDS)
  .populate('financeApprovalAuthorities.financeControllerUser', SIGNER_FIELDS)
  .populate('financeAuthorityApprovals.approver', SIGNER_FIELDS)
  .populate('createdBy', 'firstName lastName email')
  .populate('submittedBy', SIGNER_FIELDS)
  .populate('history.by', 'firstName lastName email');

const present = async (doc, req) => {
  const full = await populateFull(Statement.findById(doc._id)).lean();
  const done = new Set((full.financeAuthorityApprovals || []).filter((a) => a.decision !== 'rejected').map((a) => a.authorityKey));
  const uid = String(req.user._id);
  const nextSlot = SLOTS.find((s) => full.financeApprovalAuthorities?.[s.key] && !done.has(s.key));
  return {
    ...full,
    canSign: full.workflowStatus === 'pending_authority' && !!nextSlot
      && idOf(full.financeApprovalAuthorities[nextSlot.key]) === uid,
    nextSigner: nextSlot ? nextSlot.label : null,
    canPrint: full.workflowStatus === 'approved',
    canReopen: full.workflowStatus === 'approved' && REOPEN_ROLES.includes(String(req.user.role || ''))
  };
};

// ── Routes ──────────────────────────────────────────────────────────────────────────────────────────────────────

// GET /?accountId — statements of a bank account, newest first
router.get('/', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const { account } = await statements().loadBankAccount(req, req.query.accountId);
  const list = await Statement.find({ account: account._id, workflowStatus: { $ne: 'cancelled' } })
    .sort({ asOfDate: -1, createdAt: -1 }).limit(60)
    .select('number asOfDate workflowStatus statementBalance expectedStatement difference bookBalance submittedAt approvedAt financeAuthorityApprovals createdAt')
    .populate('financeAuthorityApprovals.approver', 'firstName lastName')
    .lean();
  res.json({ success: true, data: { list, lockedThrough: await lockedThroughFor(account._id) } });
}));

// Finance users, and the assigned signers (who may not have a finance role), can open a statement
router.get('/:id', asyncHandler(async (req, res) => {
  const doc = await loadStatement(req, req.params.id);
  const isSigner = SLOTS.some((s) => idOf(doc.financeApprovalAuthorities?.[s.key]) === String(req.user._id));
  if (!isSigner && ![...FINANCE_ROLES, 'developer'].includes(String(req.user.role || ''))) {
    throw httpError(403, 'Not authorized to view this reconciliation statement');
  }
  res.json({ success: true, data: await present(doc, req) });
}));

// POST / { accountId, asOfDate, statementBalance?, notes? } — prepare (or refresh the existing draft for that date)
router.post('/', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const { account, companyId } = await statements().loadBankAccount(req, req.body.accountId);
  const asOfYmd = String(req.body.asOfDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfYmd)) throw httpError(400, 'Choose the statement date (As of Date)');
  const asOfDate = new Date(`${asOfYmd}T00:00:00.000Z`);
  if (asOfDate > new Date()) throw httpError(400, 'The statement date cannot be in the future');

  let doc = await Statement.findOne({ account: account._id, asOfDate, workflowStatus: { $in: ['draft', 'pending_authority', 'approved'] } });
  if (doc && doc.workflowStatus !== 'draft') {
    throw httpError(400, `${doc.number} for this date is already ${doc.workflowStatus === 'approved' ? 'signed' : 'waiting for signatures'}`);
  }
  const isNew = !doc;
  if (!doc) {
    doc = new Statement({
      number: await nextNumber(account, asOfYmd),
      companyId,
      account: account._id,
      accountName: account.name,
      accountNumber: account.accountNumber,
      asOfDate,
      createdBy: req.user._id
    });
  }
  await assertAfterLock(doc);
  if (req.body.notes !== undefined) doc.notes = String(req.body.notes || '').trim();
  await takeSnapshot(req, doc, { statementBalance: req.body.statementBalance });
  log(doc, req, isNew ? 'prepared' : 'refreshed');
  await doc.save();
  res.status(isNew ? 201 : 200).json({
    success: true,
    message: `${doc.number} ${isNew ? 'prepared' : 'refreshed'} as a draft`,
    data: await present(doc, req)
  });
}));

// POST /:id/refresh { statementBalance?, notes? } — re-take the figures of a draft
router.post('/:id/refresh', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const doc = await loadStatement(req, req.params.id);
  if (doc.workflowStatus !== 'draft') throw httpError(400, 'Only a draft can be refreshed');
  await assertAfterLock(doc);
  if (req.body.notes !== undefined) doc.notes = String(req.body.notes || '').trim();
  await takeSnapshot(req, doc, { statementBalance: req.body.statementBalance });
  log(doc, req, 'refreshed');
  await doc.save();
  res.json({ success: true, message: 'Figures refreshed', data: await present(doc, req) });
}));

// POST /:id/submit { financeControllerUser, differenceExplanation?, statementBalance? }
router.post('/:id/submit', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const doc = await loadStatement(req, req.params.id);
  if (doc.workflowStatus !== 'draft') throw httpError(400, 'Only a draft can be submitted');
  await assertAfterLock(doc);
  await takeSnapshot(req, doc, { statementBalance: req.body.statementBalance });
  if (doc.statementBalance === null) {
    throw httpError(400, 'Enter the bank statement balance (or import the bank statement) before submitting');
  }
  const explanation = String(req.body.differenceExplanation || '').trim();
  if (Math.abs(doc.difference || 0) >= 0.01 && explanation.length < 10) {
    throw httpError(400, `The statement does not reconcile (difference ${doc.difference.toLocaleString('en-PK')}). Explain the difference to submit it, or match / correct the items first.`);
  }
  doc.differenceExplanation = Math.abs(doc.difference || 0) >= 0.01 ? explanation : '';

  const gm = OBJECT_ID_RE.test(String(req.body.financeControllerUser || ''))
    ? await User.findOne({ _id: req.body.financeControllerUser, isActive: { $ne: false } }).select('_id').lean()
    : null;
  if (!gm) throw httpError(400, 'Choose GM Finance');
  const srm = await resolveIftikharAccountsManager().catch(() => null);
  if (!srm?._id) throw httpError(400, 'Sr Manager Accounts (Muhammad Iftikhar Rashid) user was not found. Add the user in User Management.');
  if (String(srm._id) === String(gm._id)) throw httpError(400, 'GM Finance must be a different person from Sr Manager Accounts');

  doc.financeApprovalAuthorities = { accountsManagerUser: srm._id, financeControllerUser: gm._id };
  doc.financeAuthorityApprovals = [];
  // Sr Manager Accounts submitting it himself: his submission is his signature
  if (String(srm._id) === String(req.user._id)) {
    doc.financeAuthorityApprovals.push({
      authorityKey: 'accountsManagerUser', authorityLabel: 'Sr Manager Accounts', approver: srm._id,
      decision: 'approved', approvedAt: new Date(), comments: 'Signed on submission (prepared by Sr Manager Accounts)'
    });
  }
  doc.workflowStatus = 'pending_authority';
  doc.returnNote = '';
  doc.submittedBy = req.user._id;
  doc.submittedAt = new Date();
  log(doc, req, 'submitted', doc.differenceExplanation ? `Difference explained: ${doc.differenceExplanation}` : '');
  await doc.save();
  res.json({
    success: true,
    message: `${doc.number} submitted — waiting for ${doc.financeAuthorityApprovals.length ? 'GM Finance' : 'Sr Manager Accounts'} to sign (Finance → Approvals)`,
    data: await present(doc, req)
  });
}));

// PUT /:id/finance-approve { comments } — Sr Manager Accounts, then GM Finance
// Signing depends on being the assigned signer (as for EOBI and other finance documents), not on the role
router.put('/:id/finance-approve', asyncHandler(async (req, res) => {
  const doc = await loadStatement(req, req.params.id);
  if (doc.workflowStatus !== 'pending_authority') throw httpError(400, 'This statement is not waiting for signatures');
  const done = new Set(doc.financeAuthorityApprovals.filter((a) => a.decision !== 'rejected').map((a) => a.authorityKey));
  const slot = SLOTS.find((s) => doc.financeApprovalAuthorities?.[s.key] && !done.has(s.key));
  if (!slot) throw httpError(400, 'All signatures are already done');
  if (idOf(doc.financeApprovalAuthorities[slot.key]) !== String(req.user._id)) {
    throw httpError(403, `Waiting for ${slot.label} to sign; you are not the assigned ${slot.label}`);
  }
  await assertAfterLock(doc);

  // The figures must still be what was submitted — otherwise the preparer refreshes and resubmits
  const before = fingerprint(doc);
  const check = await takeSnapshot(req, Statement.hydrate(doc.toObject()), {});
  if (fingerprint(check) !== before) {
    throw httpError(400, 'The bank ledger or statement matching changed after this was submitted, so the figures are no longer the same. Return it so the preparer refreshes and resubmits it.');
  }

  doc.financeAuthorityApprovals.push({
    authorityKey: slot.key, authorityLabel: slot.label, approver: req.user._id,
    decision: 'approved', approvedAt: new Date(), comments: String(req.body.comments || '').trim()
  });
  const finished = SLOTS.every((s) => !doc.financeApprovalAuthorities?.[s.key]
    || doc.financeAuthorityApprovals.some((a) => a.authorityKey === s.key && a.decision !== 'rejected'));
  if (finished) {
    doc.workflowStatus = 'approved';
    doc.approvedAt = new Date();
  }
  log(doc, req, `signed (${slot.label})`, String(req.body.comments || '').trim());
  await doc.save();
  res.json({
    success: true,
    message: finished
      ? `${doc.number} signed by GM Finance — approved and locked up to ${isoYmd(doc.asOfDate)}. It can be printed now.`
      : `${doc.number} signed by ${slot.label} — now waiting for GM Finance`,
    data: { _id: doc._id, workflowStatus: doc.workflowStatus }
  });
}));

// PUT /:id/finance-reject { comments } — back to draft with the signer's observation
router.put('/:id/finance-reject', asyncHandler(async (req, res) => {
  const doc = await loadStatement(req, req.params.id);
  if (doc.workflowStatus !== 'pending_authority') throw httpError(400, 'This statement is not waiting for signatures');
  const uid = String(req.user._id);
  const isSigner = SLOTS.some((s) => idOf(doc.financeApprovalAuthorities?.[s.key]) === uid);
  if (!isSigner && !REOPEN_ROLES.includes(String(req.user.role || ''))) throw httpError(403, 'Only an assigned signer can return it');
  const note = String(req.body.comments || '').trim();
  if (note.length < 3) throw httpError(400, 'Write why it is being returned');
  doc.workflowStatus = 'draft';
  doc.returnNote = note;
  doc.financeAuthorityApprovals = [];
  log(doc, req, 'returned', note);
  await doc.save();
  res.json({ success: true, message: `${doc.number} returned to the preparer as a draft`, data: { _id: doc._id, workflowStatus: doc.workflowStatus } });
}));

// POST /:id/cancel — drop a draft
router.post('/:id/cancel', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const doc = await loadStatement(req, req.params.id);
  if (doc.workflowStatus !== 'draft') throw httpError(400, 'Only a draft can be cancelled');
  doc.workflowStatus = 'cancelled';
  log(doc, req, 'cancelled');
  await doc.save();
  res.json({ success: true, message: `${doc.number} cancelled` });
}));

// POST /:id/reopen { reason } — developer / super admin: unlock a signed statement (it goes back to draft)
router.post('/:id/reopen', asyncHandler(async (req, res) => {
  if (!REOPEN_ROLES.includes(String(req.user.role || ''))) throw httpError(403, 'Only a super admin or developer can reopen a signed reconciliation');
  const doc = await loadStatement(req, req.params.id);
  if (doc.workflowStatus !== 'approved') throw httpError(400, 'Only a signed statement can be reopened');
  const later = await Statement.findOne({ account: doc.account, workflowStatus: 'approved', asOfDate: { $gt: doc.asOfDate } }).select('number').lean();
  if (later) throw httpError(400, `${later.number} (a later date) is also signed. Reopen that one first.`);
  const reason = String(req.body.reason || '').trim();
  if (reason.length < 10) throw httpError(400, 'Write the reason for reopening (at least 10 characters)');
  doc.workflowStatus = 'draft';
  doc.financeAuthorityApprovals = [];
  doc.approvedAt = null;
  doc.returnNote = `Reopened: ${reason}`;
  log(doc, req, 'reopened', reason);
  await doc.save();
  res.json({ success: true, message: `${doc.number} reopened — the lock is lifted until it is signed again` });
}));

router.use((err, req, res, next) => {
  if (err?.statusCode && err.statusCode < 500) return res.status(err.statusCode).json({ success: false, message: err.message });
  return next(err);
});

module.exports = router;

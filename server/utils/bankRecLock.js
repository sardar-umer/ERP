/**
 * Signed bank reconciliation lock.
 *
 * When a Bank Reconciliation Statement is signed by Sr Manager Accounts and GM Finance, its figures must not change
 * afterwards. Those figures depend on which ledger lines of the bank account dated on or before the statement date were
 * cleared on or before that date. So for a ledger line dated on or before the locked date, a clearance change is refused
 * when the old or the new clearing date falls on or before the locked date. Lines dated after it are free, so an item
 * that was outstanding at month end can still be cleared next month.
 */
const mongoose = require('mongoose');

const OBJECT_ID_RE = /^[0-9a-fA-F]{24}$/;
const ymd = (d) => {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};

/** End of the statement date, the same way the Bank Reconciliation report reads its As of Date. */
const endOfAsOf = (asOfDate) => {
  const d = new Date(asOfDate);
  d.setHours(23, 59, 59, 999);
  return d;
};

/** Latest signed statement date of a bank GL account (end of that day), or null. */
const lockedThroughFor = async (accountId) => {
  if (!OBJECT_ID_RE.test(String(accountId || ''))) return null;
  const Statement = mongoose.models.BankReconciliationStatement || require('../models/finance/BankReconciliationStatement');
  const last = await Statement.findOne({ account: accountId, workflowStatus: 'approved' })
    .sort({ asOfDate: -1 }).select('asOfDate').lean();
  return last ? endOfAsOf(last.asOfDate) : null;
};

const clearedAtOf = (gl) => {
  const cleared = gl.clearanceStatus === 'cleared' || gl.isReconciled;
  if (!cleared) return null;
  return gl.clearedAt || gl.reconciledAt || gl.date || null;
};

/**
 * Throws (statusCode 400) when a Bank Reconciliation clear / un-clear request would change a signed statement.
 * body: the /reports/bank-reconciliation/reconcile request body; newClearDate: the clearing date being set, or null.
 */
const assertClearanceChangeAllowed = async (body = {}, newClearDate = null) => {
  const GeneralLedger = mongoose.models.GeneralLedger || require('../models/finance/GeneralLedger');
  const JournalEntry = mongoose.models.JournalEntry || require('../models/finance/JournalEntry');
  const rawIds = [
    ...(Array.isArray(body.transactionIds) ? body.transactionIds : []),
    ...(Array.isArray(body.linkedGlIds) ? body.linkedGlIds : [])
  ].map((x) => String(x || '').trim());
  const glIds = [...new Set(rawIds.filter((x) => OBJECT_ID_RE.test(x)))];
  // Composite row ids (jeId-accountId-…) for journal lines that have no ledger row yet
  const composite = rawIds
    .map((x) => x.match(/^([0-9a-fA-F]{24})-([0-9a-fA-F]{24})(?:-|$)/))
    .filter(Boolean)
    .map((m) => ({ jeId: m[1], accountId: m[2] }));

  const gls = glIds.length
    ? await GeneralLedger.find({ _id: { $in: glIds } }).select('account date clearedAt reconciledAt clearanceStatus isReconciled').lean()
    : [];

  const lockCache = new Map();
  const lockOf = async (accountId) => {
    const key = String(accountId || '');
    if (!lockCache.has(key)) lockCache.set(key, await lockedThroughFor(key));
    return lockCache.get(key);
  };
  const newDate = newClearDate ? new Date(newClearDate) : null;
  const refuse = (locked) => {
    const err = new Error(`The bank reconciliation of this account is signed up to ${ymd(locked)}. This change would alter that signed statement, so it is not allowed. Use a clearing date after ${ymd(locked)}, or ask a super admin to reopen the statement.`);
    err.statusCode = 400;
    throw err;
  };

  for (const gl of gls) {
    const locked = await lockOf(gl.account);
    if (!locked || new Date(gl.date) > locked) continue;
    const old = clearedAtOf(gl);
    if ((old && new Date(old) <= locked) || (newDate && newDate <= locked)) refuse(locked);
  }

  const checkJe = async (jeId, accountId) => {
    const locked = await lockOf(accountId);
    if (!locked || !newDate || newDate > locked) return;
    const je = await JournalEntry.findById(jeId).select('date').lean();
    if (je && new Date(je.date) <= locked) refuse(locked);
  };
  for (const c of composite) await checkJe(c.jeId, c.accountId);
  if (!gls.length && !composite.length && OBJECT_ID_RE.test(String(body.journalEntryId || '')) && OBJECT_ID_RE.test(String(body.accountId || ''))) {
    await checkJe(body.journalEntryId, body.accountId);
  }
};

module.exports = { lockedThroughFor, assertClearanceChangeAllowed, endOfAsOf };

/**
 * Month-end close checklist (mounted at /api/finance/month-end).
 *
 * GET  /:periodId                 automatic checks (worked out live) + manual ticks for one fiscal period
 * PUT  /:periodId/manual/:key     tick / untick a manual item { done, note }
 * POST /:periodId/close           close the period { overrideReason } — a reason is required while anything is open
 *
 * Closing a period still blocks posting into it (FiscalPeriod.validatePostingDate), exactly as before.
 */
const express = require('express');
const { authorize } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { resolveCompanyForFinanceRoute } = require('../utils/financeCompanyContext');
const { lockedThroughFor } = require('../utils/bankRecLock');
const FiscalPeriod = require('../models/finance/FiscalPeriod');
const JournalEntry = require('../models/finance/JournalEntry');
const GeneralLedger = require('../models/finance/GeneralLedger');
const Account = require('../models/finance/Account');
const FixedAsset = require('../models/finance/FixedAsset');
const DeferredEntry = require('../models/finance/DeferredEntry');
const RecurringJournal = require('../models/finance/RecurringJournal');
const MonthEndChecklist = require('../models/finance/MonthEndChecklist');
const BankReconciliationStatement = require('../models/finance/BankReconciliationStatement');
const { controlAccountChecks, intercompanyReconciliation } = require('../utils/ledgerReconciliation');
const { chequeRegister, STALE_MONTHS } = require('../utils/chequeRegister');
const PostDatedCheque = require('../models/finance/PostDatedCheque');
const { taxRegister } = require('../utils/taxRegister');
const { PettyCashFund } = require('../models/finance/PettyCash');

const router = express.Router();
const FINANCE_ROLES = ['super_admin', 'admin', 'finance_manager'];
const OBJECT_ID_RE = /^[0-9a-fA-F]{24}$/;
const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const pad = (n) => String(n).padStart(2, '0');
const ymdLocal = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const MANUAL_ITEMS = [
  { key: 'payroll_posted', label: 'Payroll for the month is posted to the ledger' },
  { key: 'accruals_booked', label: 'Accruals and prepayments for the month are booked' },
  { key: 'posting_exceptions', label: 'Posting exceptions reviewed and cleared (Finance → Payables Hub warnings)' },
  { key: 'reports_reviewed', label: 'Trial Balance, P&L and Balance Sheet reviewed by Sr Manager Accounts' }
];

const loadPeriod = async (req) => {
  if (!OBJECT_ID_RE.test(String(req.params.periodId || ''))) throw httpError(400, 'Invalid fiscal period');
  const period = await FiscalPeriod.findById(req.params.periodId);
  if (!period) throw httpError(404, 'Fiscal period not found');
  const company = await resolveCompanyForFinanceRoute(req).catch(() => null);
  if (company && !company.isAll && period.companyId && String(period.companyId) !== String(company._id)) {
    throw httpError(403, 'This period belongs to another finance company');
  }
  return period;
};

const { companyMatch } = require('../utils/financeCompanyOwnership');

/** Automatic checks for one period. Each: { key, label, status: pass | fail | na, detail, items?, link? } */
const runChecks = async (period) => {
  const from = period.startDate;
  const to = period.endDate;
  const companyId = period.companyId || null;
  // This company's records (the historical company also owns records with no company)
  const co = await companyMatch(companyId);
  const coScope = () => co;
  const ym = `${period.year}-${pad(period.month)}`;
  const checks = [];

  // 1. The month before is closed
  const prev = await FiscalPeriod.findOne({ ...(companyId ? { companyId } : {}), endDate: { $lt: from } })
    .sort({ endDate: -1 }).select('name status').lean();
  checks.push({
    key: 'previous_closed',
    label: 'Previous month is closed',
    status: !prev ? 'na' : (prev.status === 'open' ? 'fail' : 'pass'),
    detail: !prev ? 'No earlier period set up' : `${prev.name}: ${prev.status}`,
    link: '/finance/fiscal-periods'
  });

  // 2. No draft vouchers dated in the month
  const drafts = await JournalEntry.find({ ...coScope(companyId), status: 'draft', date: { $gte: from, $lte: to } })
    .select('entryNumber description totalDebits date').sort({ date: 1 }).limit(15).lean();
  const draftCount = drafts.length < 15 ? drafts.length
    : await JournalEntry.countDocuments({ ...coScope(companyId), status: 'draft', date: { $gte: from, $lte: to } });
  checks.push({
    key: 'no_draft_vouchers',
    label: 'No draft (unposted) vouchers dated in the month',
    status: draftCount ? 'fail' : 'pass',
    detail: draftCount ? `${draftCount} draft voucher(s) — post them through their approvals, or cancel them` : 'None',
    items: drafts.map((d) => `${d.entryNumber || 'Draft'} · ${ymdLocal(new Date(d.date))} · ${(d.description || '').slice(0, 70)} · ${Number(d.totalDebits || 0).toLocaleString('en-PK')}`),
    link: '/finance/vouchers'
  });

  // 3. Every bank account used in the month has a signed reconciliation up to month end
  const bankAccounts = await Account.find({
    ...coScope(companyId),
    type: 'Asset',
    isActive: { $ne: false },
    $or: [{ detailType: /bank/i }, { category: /bank/i }, { name: /bank/i }],
    name: { $not: /cash/i }
  }).select('name accountNumber').lean();
  const used = bankAccounts.length
    ? new Set((await GeneralLedger.distinct('account', {
      account: { $in: bankAccounts.map((a) => a._id) }, status: 'posted', date: { $gte: from, $lte: to }
    })).map(String))
    : new Set();
  const bankItems = [];
  let bankFails = 0;
  for (const acc of bankAccounts.filter((a) => used.has(String(a._id)))) {
    const locked = await lockedThroughFor(acc._id);
    if (locked && locked >= new Date(ymdLocal(to))) {
      bankItems.push(`${acc.accountNumber} ${acc.name}: signed up to ${ymdLocal(locked)}`);
      continue;
    }
    bankFails += 1;
    const pending = await BankReconciliationStatement.findOne({ account: acc._id, workflowStatus: { $in: ['draft', 'pending_authority'] } })
      .sort({ asOfDate: -1 }).select('number workflowStatus asOfDate').lean();
    bankItems.push(`${acc.accountNumber} ${acc.name}: ${pending
      ? `${pending.number} is ${pending.workflowStatus === 'draft' ? 'a draft' : 'waiting for signatures'}`
      : `not reconciled${locked ? ` (signed only up to ${ymdLocal(locked)})` : ''}`}`);
  }
  checks.push({
    key: 'bank_reconciled',
    label: 'Every bank account used in the month is reconciled and signed up to month end',
    status: !used.size ? 'na' : (bankFails ? 'fail' : 'pass'),
    detail: !used.size ? 'No bank account had activity in the month' : `${used.size - bankFails} of ${used.size} signed`,
    items: bankItems,
    link: '/finance/bank-reconciliation'
  });

  // 4. Depreciation posted up to this month
  const assetsDue = await FixedAsset.find({
    ...coScope(companyId), status: 'active',
    depreciationSchedule: { $elemMatch: { period: { $lte: ym }, status: 'pending' } }
  }).select('name assetNumber').limit(15).lean();
  const anyAssets = await FixedAsset.exists({ ...coScope(companyId), status: 'active' });
  checks.push({
    key: 'depreciation_posted',
    label: 'Fixed asset depreciation is posted up to this month',
    status: !anyAssets ? 'na' : (assetsDue.length ? 'fail' : 'pass'),
    detail: !anyAssets ? 'No active fixed assets' : (assetsDue.length ? `${assetsDue.length}${assetsDue.length === 15 ? '+' : ''} asset(s) have depreciation due — run Depreciate All` : 'Up to date'),
    items: assetsDue.map((a) => `${a.assetNumber || ''} ${a.name || ''}`.trim()),
    link: '/finance/fixed-assets'
  });

  // 5. Deferred entries (prepaids / deferred revenue) recognised up to this month
  const deferredDue = await DeferredEntry.find({
    ...coScope(companyId), status: 'active',
    schedule: { $elemMatch: { period: { $lte: ym }, status: 'pending' } }
  }).select('name description').limit(15).lean();
  const anyDeferred = await DeferredEntry.exists({ ...coScope(companyId), status: 'active' });
  checks.push({
    key: 'deferred_recognised',
    label: 'Deferred entries (prepaids / deferred revenue) are recognised up to this month',
    status: !anyDeferred ? 'na' : (deferredDue.length ? 'fail' : 'pass'),
    detail: !anyDeferred ? 'No active deferred entries' : (deferredDue.length ? `${deferredDue.length} entry(ies) have a pending month` : 'Up to date'),
    items: deferredDue.map((d) => d.name || d.description || 'Deferred entry'),
    link: '/finance/deferred-entries'
  });

  // 6. Recurring journals due in the month have run
  const recurringDue = await RecurringJournal.find({
    ...coScope(companyId), isActive: true, nextRunDate: { $lte: to },
    $or: [{ endDate: null }, { endDate: { $exists: false } }, { endDate: { $gte: from } }]
  }).select('name description nextRunDate').limit(15).lean();
  const anyRecurring = await RecurringJournal.exists({ ...coScope(companyId), isActive: true });
  checks.push({
    key: 'recurring_run',
    label: 'Recurring journals due in the month have run',
    status: !anyRecurring ? 'na' : (recurringDue.length ? 'fail' : 'pass'),
    detail: !anyRecurring ? 'No active recurring journals' : (recurringDue.length ? `${recurringDue.length} due on or before ${ymdLocal(to)}` : 'Up to date'),
    items: recurringDue.map((r) => `${r.name || r.description || 'Recurring journal'} · due ${ymdLocal(new Date(r.nextRunDate))}`),
    link: '/finance/recurring-journals'
  });

  // 7. Posted vouchers of the month balance (debits = credits)
  const [tot] = await JournalEntry.aggregate([
    { $match: { ...coScope(companyId), status: 'posted', date: { $gte: from, $lte: to } } },
    { $unwind: '$lines' },
    { $group: { _id: null, dr: { $sum: '$lines.debit' }, cr: { $sum: '$lines.credit' }, n: { $addToSet: '$_id' } } },
    { $project: { dr: 1, cr: 1, n: { $size: '$n' } } }
  ]);
  const diff = tot ? Math.round((tot.dr - tot.cr) * 100) / 100 : 0;
  checks.push({
    key: 'ledger_balanced',
    label: 'Posted vouchers of the month balance (total debits = total credits)',
    status: !tot ? 'na' : (Math.abs(diff) < 0.01 ? 'pass' : 'fail'),
    detail: !tot ? 'No posted vouchers in the month'
      : `${tot.n} voucher(s) · Dr ${tot.dr.toLocaleString('en-PK')} · Cr ${tot.cr.toLocaleString('en-PK')}${Math.abs(diff) >= 0.01 ? ` · difference ${diff.toLocaleString('en-PK')}` : ''}`,
    link: '/finance/trial-balance'
  });

  // 8. Control accounts agree with their subledgers. Documents carry only their current state, so this is as at today.
  if (companyId) {
    const controls = await controlAccountChecks(companyId);
    const failing = controls.filter((c) => c.status === 'fail');
    checks.push({
      key: 'control_accounts',
      label: 'Control accounts agree with their subledgers (as at today)',
      status: !controls.length ? 'na' : (failing.length ? 'fail' : 'pass'),
      detail: !controls.length ? 'No payables, advances or receivables on this company'
        : (failing.length ? `${failing.length} of ${controls.length} differ` : `${controls.length} checked, all agree`),
      items: controls.map((c) => `${c.status === 'pass' ? '✓' : '✗'} ${c.label} — ${c.detail}`),
      link: '/finance/ledger-reconciliations'
    });

    // 9. Inter-company balances agree as at month end
    const ic = await intercompanyReconciliation({ asOf: to, companyId });
    const icFails = ic.pairs.filter((p) => p.status === 'fail');
    const icItems = [
      ...icFails.slice(0, 10).map((p) => `${p.companyA.name} ${p.aBalance.toLocaleString('en-PK')} vs ${p.companyB.name} ${p.bBalance.toLocaleString('en-PK')}: difference ${p.difference.toLocaleString('en-PK')}${p.missingAccount ? ` (${p.missingAccount} has no account for the other company)` : ''}`),
      ...ic.unallocated.map((u) => `${u.company}: ${u.balance.toLocaleString('en-PK')} on ${u.accountNumber} ${u.name} — ${u.reason}`),
      ...(ic.inTransit.length ? [`${ic.inTransit.length} inter-company voucher pair(s) with only one side posted`] : [])
    ];
    const icProblems = icFails.length + ic.unallocated.length + ic.inTransit.length;
    checks.push({
      key: 'intercompany',
      label: 'Inter-company balances agree with the other companies at month end',
      status: !ic.pairs.length && !ic.unallocated.length && !ic.inTransit.length ? 'na' : (icProblems ? 'fail' : 'pass'),
      detail: !ic.pairs.length && !ic.unallocated.length && !ic.inTransit.length ? 'No inter-company balances'
        : `${ic.pairs.length - icFails.length} of ${ic.pairs.length} company pair(s) agree`,
      items: icItems,
      link: '/finance/ledger-reconciliations'
    });
  }

  if (companyId) {
    // 10. Post-dated cheques due by month end have been presented
    const dueHeld = await PostDatedCheque.find({ companyId, status: 'held', chequeDate: { $lte: to } })
      .select('direction partyName chequeNo chequeDate amount').sort({ chequeDate: 1 }).lean();
    const anyPdc = await PostDatedCheque.exists({ companyId });
    checks.push({
      key: 'pdc_presented',
      label: 'Post-dated cheques due by month end are deposited / presented',
      status: !anyPdc ? 'na' : (dueHeld.length ? 'fail' : 'pass'),
      detail: !anyPdc ? 'No post-dated cheques recorded'
        : (dueHeld.length ? `${dueHeld.length} cheque(s) due but still held — ${dueHeld.reduce((t, p) => t + p.amount, 0).toLocaleString('en-PK')}` : 'None due and held'),
      items: dueHeld.slice(0, 15).map((p) => `${p.direction === 'received' ? 'From' : 'To'} ${p.partyName} · cheque ${p.chequeNo} · ${ymdLocal(new Date(p.chequeDate))} · ${p.amount.toLocaleString('en-PK')}`),
      link: '/finance/cheque-register'
    });

    // 11. Issued cheques: none stale at month end, no missing or duplicate cheque numbers
    const reg = await chequeRegister({ companyId, asOf: to });
    const stale = reg.cheques.filter((c) => c.status === 'stale');
    const missing = reg.books.reduce((t, b) => t + b.counts.missing, 0);
    const problems = stale.length + missing + reg.duplicates.length;
    checks.push({
      key: 'cheque_register',
      label: `Issued cheques: none stale (uncleared over ${STALE_MONTHS} months), no missing or duplicate cheque numbers`,
      status: !reg.cheques.length && !reg.books.length ? 'na' : (problems ? 'fail' : 'pass'),
      detail: !reg.cheques.length && !reg.books.length ? 'No cheques issued'
        : `${stale.length} stale · ${missing} missing leaf(s) · ${reg.duplicates.length} duplicate number(s)`,
      items: [
        ...stale.slice(0, 10).map((c) => `Stale: cheque ${c.chequeNo} · ${c.entryNumber} · ${ymdLocal(new Date(c.date))} · ${c.amount.toLocaleString('en-PK')} — reverse it or have it re-issued`),
        ...reg.duplicates.slice(0, 5).map((d) => `Duplicate: cheque ${d[0].chequeNo} on ${d.map((c) => c.entryNumber).join(', ')}`),
        ...(missing ? [`${missing} cheque leaf(s) skipped in a cheque book — record them as cancelled or find the voucher`] : [])
      ],
      link: '/finance/cheque-register'
    });
  }

  if (companyId) {
    // 12. Withholding tax deducted in earlier months of the financial year is deposited, with its CPR
    const { fyRange, fyStartYearOf } = require('../utils/fiscalYear');
    const fyFrom = fyRange(fyStartYearOf(from)).from;
    const prevEnd = new Date(from.getTime() - 1);
    if (prevEnd >= fyFrom) {
      const wht = await taxRegister({ companyId, kind: 'wht', from: fyFrom, to: prevEnd });
      const short = [];
      wht.accounts.forEach((a) => a.months.forEach((m) => {
        if (m.outstanding > 1) short.push(`${a.accountNumber} ${a.name} · ${m.period}: deducted ${m.credits.toLocaleString('en-PK')}, deposited ${m.deposited.toLocaleString('en-PK')}`);
        if (m.cprMissing) short.push(`${a.accountNumber} ${a.name} · ${m.period}: ${m.cprMissing} deposit(s) without a CPR number`);
      }));
      const used = wht.accounts.some((a) => a.months.length);
      checks.push({
        key: 'wht_deposited',
        label: 'Withholding tax deducted in earlier months of the year is deposited (with CPR)',
        status: !used ? 'na' : (short.length ? 'fail' : 'pass'),
        detail: !used ? 'No withholding tax this financial year' : (short.length ? `${short.length} month(s) not fully deposited or without CPR` : 'All deposited'),
        items: short.slice(0, 12),
        link: '/finance/tax-registers'
      });
    }

    // 13. Every active petty cash fund was counted during the month, and its count agrees (or the difference is explained)
    const funds = await PettyCashFund.find({ companyId, status: 'active' }).select('name counts').lean();
    const notCounted = [];
    const unexplained = [];
    funds.forEach((f) => {
      const inMonth = (f.counts || []).filter((c) => new Date(c.date) >= from && new Date(c.date) <= to);
      if (!inMonth.length) { notCounted.push(f.name); return; }
      const last = inMonth[inMonth.length - 1];
      if (Math.abs(last.variance) >= 1 && !last.explanation) unexplained.push(f.name);
    });
    checks.push({
      key: 'petty_cash_counted',
      label: 'Petty cash funds counted during the month',
      status: !funds.length ? 'na' : (notCounted.length || unexplained.length ? 'fail' : 'pass'),
      detail: !funds.length ? 'No petty cash funds' : `${funds.length - notCounted.length} of ${funds.length} counted`,
      items: [...notCounted.map((n) => `${n}: no cash count dated in the month`), ...unexplained.map((n) => `${n}: difference not explained`)],
      link: '/finance/petty-cash'
    });
  }

  return checks;
};

const present = async (period) => {
  const checklist = await MonthEndChecklist.findOne({ fiscalPeriod: period._id })
    .populate('manual.by', 'firstName lastName').populate('history.by', 'firstName lastName').lean();
  const checks = await runChecks(period);
  const manual = MANUAL_ITEMS.map((m) => {
    const saved = (checklist?.manual || []).find((x) => x.key === m.key);
    return { ...m, done: !!saved?.done, by: saved?.by || null, at: saved?.at || null, note: saved?.note || '' };
  });
  const open = [
    ...checks.filter((c) => c.status === 'fail').map((c) => ({ key: c.key, label: c.label, detail: c.detail })),
    ...manual.filter((m) => !m.done).map((m) => ({ key: m.key, label: m.label, detail: 'Not ticked' }))
  ];
  return {
    period: {
      _id: period._id, name: period.name, status: period.status, startDate: period.startDate, endDate: period.endDate,
      fiscalYearLabel: period.fiscalYearLabel, closedAt: period.closedAt
    },
    checks,
    manual,
    openItems: open,
    readyToClose: open.length === 0,
    overrideReason: checklist?.overrideReason || '',
    closedWithOpenItems: checklist?.closedWithOpenItems || [],
    history: checklist?.history || []
  };
};

router.get('/:periodId', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const period = await loadPeriod(req);
  res.json({ success: true, data: await present(period) });
}));

router.put('/:periodId/manual/:key', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const period = await loadPeriod(req);
  if (period.status !== 'open') throw httpError(400, `${period.name} is ${period.status}; its checklist can no longer change`);
  const item = MANUAL_ITEMS.find((m) => m.key === req.params.key);
  if (!item) throw httpError(400, 'Unknown checklist item');
  const done = req.body.done === true || req.body.done === 'true';
  const checklist = await MonthEndChecklist.findOneAndUpdate(
    { fiscalPeriod: period._id },
    { $setOnInsert: { fiscalPeriod: period._id, companyId: period.companyId || null } },
    { upsert: true, new: true }
  );
  const existing = checklist.manual.find((m) => m.key === item.key);
  const row = { key: item.key, done, by: req.user._id, at: new Date(), note: String(req.body.note || '').trim() };
  if (existing) Object.assign(existing, row); else checklist.manual.push(row);
  checklist.history.push({ action: `${done ? 'ticked' : 'unticked'}: ${item.label}`, by: req.user._id, note: row.note });
  await checklist.save();
  res.json({ success: true, data: await present(period) });
}));

router.post('/:periodId/close', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const period = await loadPeriod(req);
  if (period.status !== 'open') throw httpError(400, `${period.name} is already ${period.status}`);
  const state = await present(period);
  const reason = String(req.body.overrideReason || '').trim();
  if (!state.readyToClose && reason.length < 15) {
    throw httpError(400, `${state.openItems.length} checklist item(s) are still open. Complete them, or write why the month is being closed anyway (at least 15 characters).`);
  }
  const checklist = await MonthEndChecklist.findOneAndUpdate(
    { fiscalPeriod: period._id },
    { $setOnInsert: { fiscalPeriod: period._id, companyId: period.companyId || null } },
    { upsert: true, new: true }
  );
  checklist.closedWithOpenItems = state.readyToClose ? [] : state.openItems;
  checklist.overrideReason = state.readyToClose ? '' : reason;
  checklist.history.push({
    action: state.readyToClose ? 'closed the month (checklist complete)' : `closed the month with ${state.openItems.length} open item(s)`,
    by: req.user._id,
    note: state.readyToClose ? '' : reason
  });
  await checklist.save();

  period.status = 'closed';
  period.closedBy = req.user._id;
  period.closedAt = new Date();
  if (!state.readyToClose) period.notes = `Closed with open checklist items: ${reason}`;
  await period.save();
  res.json({
    success: true,
    message: `${period.name} closed${state.readyToClose ? '' : ` with ${state.openItems.length} open item(s) (reason recorded)`}. Posting into it is now blocked.`,
    data: await present(period)
  });
}));

router.use((err, req, res, next) => {
  if (err?.statusCode && err.statusCode < 500) return res.status(err.statusCode).json({ success: false, message: err.message });
  return next(err);
});

module.exports = router;

/**
 * Approver ratings (0–5 stars) for everyone who approves documents.
 *
 * Every approve / reject / return a person makes is collected from the documents themselves:
 *   - approval chains (indent, comparative statement, vendor bill department chain, cash approval department chain)
 *   - signature blocks (PO and cash approval authorities, finance signatures on vouchers and payments)
 *   - workflow history (pre-audit, Audit Director, CEO office, CEO, finance stages)
 * For each action: when did the document reach the person, and when did they act (working hours only).
 *
 * Factors: speed 40%, overdue backlog 20%, decisions later overturned 25%, reasons on rejections 10%,
 * reminders needed 5%. Attendance and leaves are never used.
 */
const cfg = require('../config/approverRatings');
const { FINANCE_AUTHORITY_SLOT_CONFIG } = require('../utils/financeAuthoritySlots');
const { resolveDesignatedCeoUserIds } = require('../utils/executiveAccess');

const Indent = require('../models/general/Indent');
const PurchaseOrder = require('../models/procurement/PurchaseOrder');
const CashApproval = require('../models/procurement/CashApproval');
const AccountsPayable = require('../models/finance/AccountsPayable');
const JournalEntry = require('../models/finance/JournalEntry');
const ApPaymentApplication = require('../models/finance/ApPaymentApplication');
const VendorAdvance = require('../models/finance/VendorAdvance');
const PayrollPeriodPaymentApplication = require('../models/finance/PayrollPeriodPaymentApplication');
const ManualSalaryPaymentApplication = require('../models/finance/ManualSalaryPaymentApplication');
const EobiPaymentApplication = require('../models/finance/EobiPaymentApplication');
const LandPaymentApplication = require('../models/finance/LandPaymentApplication');
const BankReconciliationStatement = require('../models/finance/BankReconciliationStatement');
const PayrollMonthlyApproval = require('../models/hr/PayrollMonthlyApproval');
const PayrollAdvanceBatch = require('../models/hr/PayrollAdvanceBatch');
const Notification = require('../models/hr/Notification');
const User = require('../models/User');

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const SAME_MOMENT_MS = 10 * 1000;

const idOf = (v) => String(v?._id || v || '').trim();
const toDate = (v) => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const round1 = (n) => Math.round(n * 10) / 10;
const clamp5 = (n) => Math.max(0, Math.min(5, n));

/* ───────────────────────── working hours ───────────────────────── */

const holidaySet = new Set(cfg.holidays || []);

/** Working milliseconds between two moments (Pakistan office hours, no Sundays / holidays). */
function workingMs(from, to) {
  if (!from || !to || to <= from) return 0;
  const { utcOffsetMinutes, startHour, endHour, workingDays } = cfg.workingHours;
  const off = utcOffsetMinutes * 60 * 1000;
  const s = from.getTime() + off;
  const e = to.getTime() + off;
  let total = 0;
  for (let d = Math.floor(s / DAY) * DAY; d < e; d += DAY) {
    const day = new Date(d);
    if (!workingDays.includes(day.getUTCDay())) continue;
    if (holidaySet.has(day.toISOString().slice(0, 10))) continue;
    const lo = Math.max(s, d + startHour * HOUR);
    const hi = Math.min(e, d + endHour * HOUR);
    if (hi > lo) total += hi - lo;
  }
  return total;
}
const workingHours = (from, to) => workingMs(from, to) / HOUR;

const speedStars = (hours) => {
  const step = cfg.speedScale.find((s) => hours <= s.maxHours);
  return step ? step.stars : 0;
};
const backlogStars = (count) => {
  const step = cfg.backlogScale.find((s) => count <= s.maxCount);
  return step ? step.stars : 0;
};

/* ───────────────────────── document timelines ───────────────────────── */

/**
 * A document becomes { type, id, number, path, events[], pending[] }.
 * event: { at, user, kind: approve|reject|return|submit|move|cut, stage, parallel, comment, arrivedAt?, source }
 * pending: { user, stage, parallel, arrivedAt? }  (someone has the document right now)
 */
const WAITING_STATUS = /^(pending|forwarded to|send to|submitted|under review)/i;

function classifyWorkflow(h) {
  const to = String(h.toStatus || '');
  const from = String(h.fromStatus || '');
  // Procurement turning back an already-approved indent is not an approval decision (and not an overturn)
  if (/in procurement/i.test(to)) return 'move';
  if (/reject/i.test(to)) return 'reject';
  if (/return/i.test(to)) return 'return';
  if (!from || /return|reject|draft/i.test(from)) return 'submit';
  if (WAITING_STATUS.test(from) && from !== to) return 'approve';
  return 'move';
}

function workflowEvents(history) {
  return (history || [])
    .map((h) => ({
      at: toDate(h.changedAt),
      user: idOf(h.changedBy),
      kind: classifyWorkflow(h),
      stage: `wf:${h.fromStatus || ''}`,
      parallel: false,
      comment: h.comments || '',
      source: 'workflow'
    }))
    .filter((e) => e.at);
}

function chainEvents(chain, { stagePrefix, parallel, arrivedAtFor }) {
  return (chain || [])
    .map((step, i) => {
      const status = String(step.status || '').toLowerCase();
      if (!['approved', 'rejected'].includes(status)) return null;
      const at = toDate(step.actedAt);
      if (!at) return null;
      return {
        at,
        user: idOf(step.approver),
        kind: status === 'rejected' ? 'reject' : 'approve',
        stage: parallel ? stagePrefix : `${stagePrefix}:${i}`,
        parallel,
        comment: step.comment || '',
        arrivedAt: arrivedAtFor ? arrivedAtFor(at) : null,
        source: 'chain'
      };
    })
    .filter(Boolean);
}

/** Signature blocks: [{ authorityKey, approver, approvedAt, decision?, comments?, skipped? }] */
function signatureEvents(list, { stagePrefix, parallel }) {
  return (list || [])
    .filter((a) => !a.skipped && a.approver && toDate(a.approvedAt))
    .map((a) => ({
      at: toDate(a.approvedAt),
      user: idOf(a.approver),
      kind: a.decision === 'rejected' ? 'reject' : 'approve',
      stage: parallel ? stagePrefix : `${stagePrefix}:${a.authorityKey || ''}`,
      parallel,
      comment: a.comments || '',
      source: 'chain'
    }));
}

/** Drop workflow entries that record the same action as a chain / signature event. */
function mergeEvents(primary, workflow) {
  const kept = workflow.filter((w) => !primary.some(
    (p) => p.user && p.user === w.user && Math.abs(p.at - w.at) <= SAME_MOMENT_MS
  ));
  return [...primary, ...kept].sort((a, b) => a.at - b.at);
}

/** Last submission (to a parallel chain) at or before the moment: { at, user } */
const lastSubmitBefore = (events, at, fallback) => {
  let best = null;
  events.forEach((e) => {
    if (e.kind === 'submit' && e.at <= at && (!best || e.at > best.at)) best = { at: e.at, user: e.user };
  });
  return best || (fallback ? { at: fallback, user: '' } : null);
};

const firstPendingStep = (chain) => (chain || []).find((s) => String(s.status || '').toLowerCase() === 'pending');

/* ── one builder per document type ── */

function buildIndent(doc) {
  const wf = workflowEvents(doc.workflowHistory);
  const created = toDate(doc.createdAt);
  const submitAt = (at) => lastSubmitBefore(wf, at, created);
  const primary = [...chainEvents(doc.approvalChain, { stagePrefix: 'indent', parallel: true, arrivedAtFor: submitAt })];

  // Lot-based comparative statements replace the single legacy block (which is left behind, stale, when lots exist)
  const lots = (doc.comparativeApprovals || []).filter((b) => b && Array.isArray(b.approvers) && b.approvers.length);
  const comparativeBlocks = lots.length
    ? lots
    : [doc.comparativeApproval].filter((b) => b && Array.isArray(b.approvers) && b.approvers.length);
  comparativeBlocks.forEach((block, bi) => {
    const sentAt = (at) => {
      const candidates = [toDate(block.lastResubmittedAt), toDate(block.submittedAt)].filter((d) => d && d <= at);
      return candidates.length
        ? { at: new Date(Math.max(...candidates)), user: idOf(block.submittedBy) }
        : submitAt(at);
    };
    primary.push(...chainEvents(block.approvers, { stagePrefix: `cs${bi}`, parallel: true, arrivedAtFor: sentAt }));
  });

  const pending = [];
  if (['Submitted', 'Under Review'].includes(doc.status)) {
    const arrivedAt = submitAt(new Date())?.at || null;
    (doc.approvalChain || []).forEach((s) => {
      if (String(s.status).toLowerCase() === 'pending') pending.push({ user: idOf(s.approver), stage: 'indent', parallel: true, arrivedAt });
    });
  }
  comparativeBlocks.forEach((block, bi) => {
    if (!['submitted', 'pending'].includes(String(block.status || ''))) return;
    const arrivedAt = toDate(block.lastResubmittedAt) || toDate(block.submittedAt);
    block.approvers.forEach((a) => {
      if (String(a.status).toLowerCase() === 'pending') pending.push({ user: idOf(a.approver), stage: `cs${bi}`, parallel: true, arrivedAt });
    });
  });

  return {
    type: 'indent',
    id: idOf(doc._id),
    number: doc.indentNumber,
    path: `/general/indents/${doc._id}`,
    created,
    events: mergeEvents(primary, wf),
    pending
  };
}

function buildPurchaseOrder(doc, ceoIds) {
  const primary = signatureEvents(doc.authorityApprovals, { stagePrefix: 'po-authority', parallel: false });
  (doc.auditRateRevision?.rounds || []).forEach((r) => {
    const at = toDate(r.revisedAt);
    if (at) primary.push({ at, user: idOf(r.revisedBy), kind: 'cut', stage: 'po-rate-cut', parallel: false, comment: r.reason || '', source: 'cut' });
  });
  const pending = [];
  if (doc.status === 'Forwarded to CEO') ceoIds.forEach((u) => pending.push({ user: u, stage: 'wf:Forwarded to CEO', parallel: false }));
  return {
    type: 'purchase_order',
    id: idOf(doc._id),
    number: doc.orderNumber,
    path: `/procurement/purchase-orders/${doc._id}`,
    created: toDate(doc.createdAt),
    events: mergeEvents(primary, workflowEvents(doc.workflowHistory)),
    pending
  };
}

function buildCashApproval(doc, ceoIds) {
  const primary = [
    ...chainEvents(doc.departmentApprovalChain, { stagePrefix: 'ca-dept', parallel: false }),
    ...signatureEvents(doc.authorityApprovals, { stagePrefix: 'ca-authority', parallel: false }),
    ...signatureEvents(doc.financeAuthorityApprovals, { stagePrefix: 'fin', parallel: false })
  ];
  const pending = [];
  if (doc.departmentApprovalStatus === 'Submitted') {
    const step = firstPendingStep(doc.departmentApprovalChain);
    if (step) pending.push({ user: idOf(step.approver), stage: 'ca-dept', parallel: false });
  }
  if (doc.status === 'Forwarded to CEO') ceoIds.forEach((u) => pending.push({ user: u, stage: 'wf:Forwarded to CEO', parallel: false }));
  return {
    type: 'cash_approval',
    id: idOf(doc._id),
    number: doc.caNumber,
    path: `/general/cash-approvals/${doc._id}`,
    created: toDate(doc.createdAt),
    events: mergeEvents(primary, workflowEvents(doc.workflowHistory)),
    pending
  };
}

function buildVendorBill(doc) {
  const primary = [
    ...chainEvents(doc.approvalChain, { stagePrefix: 'bill-dept', parallel: false }),
    ...(doc.financeApprovalAuthorities || [])
      .filter((a) => a.assignedUser && toDate(a.actedAt) && ['approved', 'rejected'].includes(String(a.status).toLowerCase()))
      .map((a) => ({
        at: toDate(a.actedAt),
        user: idOf(a.assignedUser),
        kind: String(a.status).toLowerCase() === 'rejected' ? 'reject' : 'approve',
        stage: `bill-fin:${a.levelKey || ''}`,
        parallel: false,
        comment: a.comments || '',
        source: 'chain'
      }))
  ];
  const pending = [];
  if (doc.approvalStatus === 'Submitted') {
    const step = firstPendingStep(doc.approvalChain);
    if (step) pending.push({ user: idOf(step.approver), stage: 'bill-dept', parallel: false });
  }
  return {
    type: 'vendor_bill',
    id: idOf(doc._id),
    number: doc.billNumber,
    path: `/finance/accounts-payable?search=${encodeURIComponent(doc.billNumber || '')}`,
    created: toDate(doc.createdAt),
    events: mergeEvents(primary, workflowEvents(doc.workflowHistory)),
    pending
  };
}

/** Finance signature documents: Accounts Officer → Sr Manager Accounts → GM Finance, in order. */
function buildSignatureDoc(doc, meta) {
  const created = toDate(doc.createdAt);
  const assignedAt = toDate(doc.financeAuthoritiesAssignedAt) || created;
  const events = [];
  if (assignedAt) {
    events.push({ at: assignedAt, user: idOf(doc.financeAuthoritiesAssignedBy || doc.createdBy), kind: 'submit', stage: 'fin-assign', parallel: false, comment: '', source: 'assign' });
  }
  events.push(...signatureEvents(doc.financeAuthorityApprovals, { stagePrefix: 'fin', parallel: false }));
  events.sort((a, b) => a.at - b.at);

  const pending = [];
  if (meta.isPending(doc)) {
    const authorities = doc.financeApprovalAuthorities || {};
    const approved = new Set((doc.financeAuthorityApprovals || []).filter((a) => a.decision !== 'rejected').map((a) => a.authorityKey));
    const keys = FINANCE_AUTHORITY_SLOT_CONFIG.map((s) => s.key).filter((k) => k in authorities);
    Object.keys(authorities).forEach((k) => { if (!keys.includes(k)) keys.push(k); });
    const next = keys.find((k) => idOf(authorities[k]) && !approved.has(k));
    if (next) pending.push({ user: idOf(authorities[next]), stage: `fin:${next}`, parallel: false });
  }

  return {
    type: meta.type,
    id: idOf(doc._id),
    number: meta.number(doc),
    path: meta.path(doc),
    created,
    events,
    pending
  };
}

const pendingAuthority = (d) => d.workflowStatus === 'pending_authority';
const SIGNATURE_SOURCES = [
  { model: ApPaymentApplication, type: 'bill_payment', isPending: pendingAuthority, number: (d) => d.billNumber || d.reference || 'Bill payment', path: () => '/finance/my-approvals' },
  { model: VendorAdvance, type: 'vendor_advance', isPending: pendingAuthority, number: (d) => d.reference || d.chequeNumber || 'Vendor advance', path: () => '/finance/my-approvals' },
  { model: PayrollPeriodPaymentApplication, type: 'payroll_payment', isPending: pendingAuthority, number: (d) => `Payroll ${d.month}/${d.year}${d.companyName ? ` ${d.companyName}` : ''}`, path: () => '/finance/my-approvals' },
  { model: ManualSalaryPaymentApplication, type: 'manual_salary_payment', isPending: pendingAuthority, number: (d) => `Manual salary ${d.month}/${d.year}`, path: () => '/finance/my-approvals' },
  { model: EobiPaymentApplication, type: 'eobi_payment', isPending: pendingAuthority, number: (d) => `EOBI ${d.month}/${d.year}`, path: () => '/finance/my-approvals' },
  { model: LandPaymentApplication, type: 'land_payment', isPending: pendingAuthority, number: (d) => d.sourceNo || d.dealNo || 'Land payment', path: () => '/finance/my-approvals' },
  { model: BankReconciliationStatement, type: 'bank_reconciliation', isPending: pendingAuthority, number: (d) => d.reference || 'Bank reconciliation', path: () => '/finance/bank-reconciliations' },
  { model: JournalEntry, type: 'voucher', isPending: () => false, number: (d) => d.entryNumber, path: (d) => `/finance/journal-entries/${d._id}` },
  { model: PayrollMonthlyApproval, type: 'payroll_approval', isPending: (d) => d.authorityStatus === 'pending' && Boolean(d.financeAuthoritiesAssignedAt), number: (d) => `Payroll approval ${d.month}/${d.year}`, path: () => '/hr/payroll' },
  { model: PayrollAdvanceBatch, type: 'advance_batch', isPending: (d) => d.authorityStatus === 'pending' && Boolean(d.financeAuthoritiesAssignedAt), number: (d) => d.batchNumber, path: () => '/hr/payroll' }
];

const TYPE_LABELS = {
  indent: 'Indents',
  purchase_order: 'Purchase Orders',
  cash_approval: 'Cash Approvals',
  vendor_bill: 'Vendor Bills',
  bill_payment: 'Bill Payments',
  vendor_advance: 'Vendor Advances',
  payroll_payment: 'Payroll Payments',
  manual_salary_payment: 'Manual Salary Payments',
  eobi_payment: 'EOBI Payments',
  land_payment: 'Land Payments',
  bank_reconciliation: 'Bank Reconciliations',
  voucher: 'Vouchers',
  payroll_approval: 'Payroll Approvals',
  advance_batch: 'Advance Salary Batches'
};

/* ───────────────────────── actions from timelines ───────────────────────── */

/**
 * When did the document reach the person, and from whom: the last thing that happened to it before
 * (peers on a parallel step excluded). Returns { at, user }.
 */
function arrivalFor(doc, ev) {
  if (ev.arrivedAt) return ev.arrivedAt;
  let best = null;
  doc.events.forEach((e) => {
    if (e === ev) return;
    if (e.at > ev.at - 2000) return;
    if (ev.parallel && e.stage === ev.stage) return;
    if (!best || e.at > best.at) best = e;
  });
  if (best) return { at: best.at, user: best.user };
  return doc.created ? { at: doc.created, user: '' } : null;
}

/** Control stages whose reject / return counts against earlier approvers: audit, CEO office, finance, rate cuts */
const CONTROL_STAGE = /audit|ceo|finance|^fin:|^bill-fin:|rate-cut/i;
const chainStep = (stage) => {
  const m = /^(indent|ca-dept|bill-dept):(\d+)$/.exec(stage || '');
  return m ? { chain: m[1], index: Number(m[2]) } : null;
};

/**
 * Was this approval overturned: a higher level (audit, CEO office, finance, or a later step of the same
 * department chain) rejected / returned the document, or the Audit Director cut its rates, before it was resubmitted.
 * A peer on the same level saying no (e.g. "not in my domain") does not count.
 */
function isOverturned(doc, ev) {
  const mine = chainStep(ev.stage);
  for (const e of doc.events) {
    if (e.at <= ev.at) continue;
    if (e.kind === 'submit') return false;
    if (!['reject', 'return', 'cut'].includes(e.kind) || e.user === ev.user || e.stage === ev.stage) continue;
    if (CONTROL_STAGE.test(e.stage)) return true;
    const theirs = chainStep(e.stage);
    if (mine && theirs && mine.chain === theirs.chain && theirs.index > mine.index) return true;
  }
  return false;
}

function extractActions(doc) {
  const actions = [];
  const seen = new Set();
  doc.events.forEach((ev) => {
    if (!['approve', 'reject', 'return'].includes(ev.kind) || !ev.user) return;
    // One person signing two slots at the same moment is one action
    const key = `${ev.user}:${Math.floor(ev.at.getTime() / SAME_MOMENT_MS)}`;
    if (seen.has(key)) return;
    seen.add(key);
    const arrival = arrivalFor(doc, ev);
    if (!arrival || !arrival.at || arrival.at > ev.at) return;
    // Signing your own submission or your own previous step is not an approval of someone else's work
    if (arrival.user && arrival.user === ev.user) return;
    const arrivedAt = arrival.at;
    actions.push({
      user: ev.user,
      type: doc.type,
      docId: doc.id,
      number: doc.number || '—',
      path: doc.path,
      kind: ev.kind,
      arrivedAt,
      actedAt: ev.at,
      hours: workingHours(arrivedAt, ev.at),
      overturned: ev.kind === 'approve' ? isOverturned(doc, ev) : false,
      hasReason: ev.kind !== 'approve' && String(ev.comment || '').trim().length >= cfg.minReasonLength
    });
  });
  return actions;
}

function extractOpen(doc) {
  return doc.pending
    .filter((p) => p.user)
    .map((p) => {
      let arrivedAt = p.arrivedAt;
      if (!arrivedAt) {
        doc.events.forEach((e) => {
          if (p.parallel && e.stage === p.stage) return;
          if (!arrivedAt || e.at > arrivedAt) arrivedAt = e.at;
        });
      }
      return {
        user: p.user,
        type: doc.type,
        docId: doc.id,
        number: doc.number || '—',
        path: doc.path,
        arrivedAt: arrivedAt || doc.created
      };
    })
    .filter((o) => o.arrivedAt);
}

/* ───────────────────────── loading ───────────────────────── */

let dataCache = null; // { loadedAt, actions, open, reminders, users }

async function loadData() {
  if (dataCache && Date.now() - dataCache.loadedAt < cfg.cacheMinutes * 60 * 1000) return dataCache;

  // Enough history for the rolling window plus a 6-month trend
  const since = new Date(Date.now() - (cfg.windowDays + 200) * DAY);
  const recentOr = (pendingFilter) => ({ $or: [{ updatedAt: { $gte: since } }, pendingFilter] });
  const ceoIds = await resolveDesignatedCeoUserIds();

  const [indents, pos, cas, bills, ...sigDocs] = await Promise.all([
    Indent.find(recentOr({ status: { $in: ['Submitted', 'Under Review'] } }))
      .select('indentNumber status createdAt approvalChain workflowHistory comparativeApproval comparativeApprovals')
      .lean(),
    PurchaseOrder.find(recentOr({ status: 'Forwarded to CEO' }))
      .select('orderNumber status createdAt authorityApprovals workflowHistory auditRateRevision.rounds')
      .lean(),
    CashApproval.find(recentOr({ $or: [{ status: 'Forwarded to CEO' }, { departmentApprovalStatus: 'Submitted' }] }))
      .select('caNumber status createdAt departmentApprovalStatus departmentApprovalChain authorityApprovals financeAuthorityApprovals workflowHistory')
      .lean(),
    AccountsPayable.find(recentOr({ approvalStatus: 'Submitted' }))
      .select('billNumber status createdAt approvalStatus approvalChain financeApprovalAuthorities workflowHistory')
      .lean(),
    ...SIGNATURE_SOURCES.map((s) => s.model.find({
      'financeAuthorityApprovals.0': { $exists: true },
      ...(s.type === 'voucher' ? { updatedAt: { $gte: since } } : {})
    }).lean().then(async (withSigs) => {
      if (s.type === 'voucher') return withSigs;
      // Documents still waiting for their first signature
      const waiting = await s.model.find({ 'financeAuthorityApprovals.0': { $exists: false } }).lean();
      return [...withSigs, ...waiting.filter((d) => s.isPending(d))];
    }))
  ]);

  const docs = [
    ...indents.map(buildIndent),
    ...pos.map((d) => buildPurchaseOrder(d, ceoIds)),
    ...cas.map((d) => buildCashApproval(d, ceoIds)),
    ...bills.map(buildVendorBill),
    ...sigDocs.flatMap((list, i) => list.map((d) => buildSignatureDoc(d, SIGNATURE_SOURCES[i])))
  ];

  const actions = docs.flatMap(extractActions);
  // A document waiting on the same person twice (e.g. comparative statement stored in two places) counts once
  const openSeen = new Set();
  const open = docs.flatMap(extractOpen).filter((o) => {
    const key = `${o.user}:${o.type}:${o.docId}`;
    if (openSeen.has(key)) return false;
    openSeen.add(key);
    return true;
  });

  const reminders = (await Notification.find({ title: /^Please sign/i, createdAt: { $gte: since } })
    .select('recipient createdAt')
    .lean())
    .map((n) => ({ user: idOf(n.recipient), at: toDate(n.createdAt) }))
    .filter((r) => r.user && r.at);

  const userIds = [...new Set([...actions.map((a) => a.user), ...open.map((o) => o.user)])];
  const users = await User.find({ _id: { $in: userIds }, isActive: { $ne: false } })
    .select('firstName lastName email role position department profileImage employeeId')
    .lean();

  dataCache = {
    loadedAt: Date.now(),
    actions,
    open,
    reminders,
    users: new Map(users.map((u) => [idOf(u._id), u]))
  };
  return dataCache;
}

const clearCache = () => { dataCache = null; };

/* ───────────────────────── who is rated ───────────────────────── */

/** Manager and above, by designation */
const isRatedDesignation = (user) => {
  const title = String(user?.position || '').trim();
  if (!title) return false;
  return cfg.seniorTitlePattern.test(title) && !cfg.juniorTitlePattern.test(title);
};

/* ───────────────────────── scoring ───────────────────────── */

function scoreUser(user, acts, backlogItems, reminderCount) {
  const approvals = acts.filter((a) => a.kind === 'approve');
  const rejections = acts.filter((a) => a.kind !== 'approve');
  const hours = acts.map((a) => a.hours).sort((a, b) => a - b);
  const enoughData = acts.length >= cfg.minActions;

  const speedScore = acts.length ? acts.reduce((s, a) => s + speedStars(a.hours), 0) / acts.length : 0;
  const overdue = backlogItems.filter((b) => b.overdue).length;
  const backlogScore = backlogStars(overdue);
  const overturned = approvals.filter((a) => a.overturned).length;
  const overturnPct = approvals.length ? (overturned / approvals.length) * 100 : 0;
  const qualityScore = clamp5(5 - overturnPct * cfg.qualityPenaltyPerPercent);
  const withReason = rejections.filter((a) => a.hasReason).length;
  const reasonsScore = rejections.length ? (withReason / rejections.length) * 5 : 5;
  const reminderPct = acts.length ? (reminderCount / acts.length) * 100 : 0;
  const remindersScore = clamp5(5 - reminderPct * cfg.reminderPenaltyPerPercent);

  const w = cfg.weights;
  const rating = speedScore * w.speed + backlogScore * w.backlog + qualityScore * w.quality
    + reasonsScore * w.reasons + remindersScore * w.reminders;

  const byType = {};
  acts.forEach((a) => { byType[a.type] = (byType[a.type] || 0) + 1; });

  return {
    userId: idOf(user._id),
    name: `${user.firstName || ''} ${user.lastName || ''}`.trim() || user.email,
    position: user.position || '',
    department: user.department || '',
    role: user.role || '',
    profileImage: user.profileImage || null,
    employeeId: user.employeeId || '',
    enoughData,
    rating: enoughData ? round1(rating) : null,
    stars: enoughData ? Math.round(rating * 2) / 2 : null,
    actions: acts.length,
    approvals: approvals.length,
    rejections: rejections.length,
    factors: {
      speed: {
        score: round1(speedScore),
        weight: w.speed,
        avgHours: hours.length ? round1(hours.reduce((s, h) => s + h, 0) / hours.length) : null,
        medianHours: hours.length ? round1(hours[Math.floor(hours.length / 2)]) : null,
        within5hPct: hours.length ? Math.round((hours.filter((h) => h <= 5).length / hours.length) * 100) : null
      },
      backlog: { score: backlogScore, weight: w.backlog, overdue, waiting: backlogItems.length },
      quality: { score: round1(qualityScore), weight: w.quality, overturned, approvals: approvals.length, overturnPct: round1(overturnPct) },
      reasons: { score: round1(reasonsScore), weight: w.reasons, withReason, rejections: rejections.length },
      reminders: { score: round1(remindersScore), weight: w.reminders, count: reminderCount, pct: round1(reminderPct) }
    },
    byType: Object.entries(byType)
      .map(([type, count]) => ({ type, label: TYPE_LABELS[type] || type, count }))
      .sort((a, b) => b.count - a.count)
  };
}

/**
 * Ratings for everyone with actions in the 90 days up to `asOf`.
 * Backlog at `asOf`: documents that had reached the person by then and were still waiting.
 */
async function computeRatings({ asOf = new Date() } = {}) {
  const data = await loadData();
  const end = toDate(asOf) || new Date();
  const start = new Date(end.getTime() - cfg.windowDays * DAY);

  const actsByUser = new Map();
  data.actions.forEach((a) => {
    if (a.actedAt <= start || a.actedAt > end) return;
    if (!actsByUser.has(a.user)) actsByUser.set(a.user, []);
    actsByUser.get(a.user).push(a);
  });

  // Backlog: only documents that reached the person inside the window are scored; older ones are
  // listed as old items (mostly abandoned drafts) so they can be cleaned up, without sinking the rating forever.
  const backlogByUser = new Map();
  const staleByUser = new Map();
  const addBacklog = (item) => {
    if (item.arrivedAt > end) return;
    const waited = workingHours(item.arrivedAt, end);
    const target = item.arrivedAt < start ? staleByUser : backlogByUser;
    if (!target.has(item.user)) target.set(item.user, []);
    target.get(item.user).push({ ...item, waitedHours: round1(waited), overdue: waited > cfg.overdueAfterHours });
  };
  data.actions.forEach((a) => { if (a.actedAt > end) addBacklog(a); });
  data.open.forEach(addBacklog);

  const remindersByUser = new Map();
  data.reminders.forEach((r) => {
    if (r.at <= start || r.at > end) return;
    remindersByUser.set(r.user, (remindersByUser.get(r.user) || 0) + 1);
  });

  const results = [];
  actsByUser.forEach((acts, uid) => {
    const user = data.users.get(uid);
    if (!user || !isRatedDesignation(user)) return;
    const r = scoreUser(user, acts, backlogByUser.get(uid) || [], remindersByUser.get(uid) || 0);
    r.factors.backlog.oldItems = (staleByUser.get(uid) || []).length;
    results.push(r);
  });

  results.sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1) || b.actions - a.actions);
  let rank = 0;
  results.forEach((r) => { r.rank = r.enoughData ? ++rank : null; });

  return {
    asOf: end,
    windowStart: start,
    windowDays: cfg.windowDays,
    minActions: cfg.minActions,
    ratedCount: rank,
    results,
    backlogByUser,
    staleByUser,
    actsByUser
  };
}

/** Month ends for the last `months` months, plus now */
function trendPoints(months = 6) {
  const now = new Date();
  const points = [];
  for (let i = months - 1; i >= 1; i -= 1) {
    points.push(new Date(now.getFullYear(), now.getMonth() - i + 1, 0, 23, 59, 59));
  }
  points.push(now);
  return points;
}

/** Leaderboard for the CEO dashboard, with last month's rating for the trend arrow. */
async function getLeaderboard() {
  const current = await computeRatings();
  const now = new Date();
  const lastMonth = await computeRatings({ asOf: new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59) });
  const prev = new Map(lastMonth.results.map((r) => [r.userId, r.rating]));
  return {
    asOf: current.asOf,
    windowStart: current.windowStart,
    windowDays: current.windowDays,
    minActions: current.minActions,
    ratedCount: current.ratedCount,
    weights: cfg.weights,
    results: current.results.map((r) => ({
      ...r,
      previousRating: prev.get(r.userId) ?? null,
      change: r.rating != null && prev.get(r.userId) != null ? round1(r.rating - prev.get(r.userId)) : null
    }))
  };
}

/** One person's rating: factors, 6-month trend, slowest recent actions and what is waiting on them. */
async function getUserRating(userId) {
  const uid = idOf(userId);
  const current = await computeRatings();

  // Below Manager: not rated, so nothing to show
  const person = (await loadData()).users.get(uid) || await User.findById(uid).select('position').lean();
  if (!isRatedDesignation(person)) {
    return {
      eligible: false,
      asOf: current.asOf,
      windowDays: current.windowDays,
      minActions: current.minActions,
      ratedCount: current.ratedCount,
      weights: cfg.weights,
      speedScale: cfg.speedScale,
      oldItems: [],
      rating: null,
      trend: [],
      recent: [],
      slowest: [],
      overturned: [],
      waiting: []
    };
  }
  const mine = current.results.find((r) => r.userId === uid) || null;

  const trend = [];
  for (const point of trendPoints(6)) {
    const at = point.getTime() === current.asOf.getTime() ? current : await computeRatings({ asOf: point });
    const r = at.results.find((x) => x.userId === uid);
    trend.push({ month: point.toISOString().slice(0, 7), rating: r?.rating ?? null, actions: r?.actions || 0 });
  }

  const acts = (current.actsByUser.get(uid) || []).slice().sort((a, b) => b.actedAt - a.actedAt);
  const slim = (a) => ({
    type: a.type,
    typeLabel: TYPE_LABELS[a.type] || a.type,
    number: a.number,
    path: a.path,
    kind: a.kind,
    arrivedAt: a.arrivedAt,
    actedAt: a.actedAt,
    hours: round1(a.hours),
    stars: speedStars(a.hours),
    overturned: a.overturned
  });
  const waiting = (current.backlogByUser.get(uid) || [])
    .slice()
    .sort((a, b) => b.waitedHours - a.waitedHours)
    .map((b) => ({
      type: b.type,
      typeLabel: TYPE_LABELS[b.type] || b.type,
      number: b.number,
      path: b.path,
      arrivedAt: b.arrivedAt,
      waitedHours: b.waitedHours,
      overdue: b.overdue
    }));

  const oldItems = (current.staleByUser.get(uid) || [])
    .slice()
    .sort((a, b) => b.waitedHours - a.waitedHours)
    .map((b) => ({
      type: b.type,
      typeLabel: TYPE_LABELS[b.type] || b.type,
      number: b.number,
      path: b.path,
      arrivedAt: b.arrivedAt,
      waitedHours: b.waitedHours
    }));

  return {
    eligible: true,
    asOf: current.asOf,
    windowDays: current.windowDays,
    minActions: current.minActions,
    ratedCount: current.ratedCount,
    weights: cfg.weights,
    speedScale: cfg.speedScale,
    oldItems,
    rating: mine,
    trend,
    recent: acts.slice(0, 15).map(slim),
    slowest: acts.slice().sort((a, b) => b.hours - a.hours).slice(0, 5).map(slim),
    overturned: acts.filter((a) => a.overturned).slice(0, 10).map(slim),
    waiting
  };
}

module.exports = {
  computeRatings,
  getLeaderboard,
  getUserRating,
  clearCache,
  // exported for tests
  workingHours,
  speedStars,
  classifyWorkflow
};

/**
 * Print gate: a voucher or bill prints only once its digital signatures are complete, so officers stop
 * printing documents for Sr Manager Accounts / GM Finance to sign by hand (which leaves the ERP stuck).
 *
 * GET  /api/finance/print-gate/voucher/:id   readiness of a voucher (journal entry)
 * GET  /api/finance/print-gate/bill/:id      readiness of a vendor bill
 * GET  /api/finance/print-gate/cash_approval/:id  readiness of a cash approval (signed in its Pending Finance stage)
 * GET  /api/finance/print-gate/po_advance/:id     a PO's documents while an advance on it waits for signatures
 * POST /api/finance/print-gate/remind        notify whoever has to sign next  { kind, id }
 * POST /api/finance/print-gate/override      developer / super admin print before signatures, logged  { kind, id, reason }
 *
 * Readiness says what stage the document is at and what to do next, so the popup works as a guide.
 */
const express = require('express');
const mongoose = require('mongoose');
const { asyncHandler } = require('../middleware/errorHandler');
const { FINANCE_AUTHORITY_SLOT_CONFIG } = require('../utils/financeAuthoritySlots');
const JournalEntry = require('../models/finance/JournalEntry');
const AccountsPayable = require('../models/finance/AccountsPayable');
const ApPaymentApplication = require('../models/finance/ApPaymentApplication');
const VendorAdvance = require('../models/finance/VendorAdvance');
const PayrollPeriodPaymentApplication = require('../models/finance/PayrollPeriodPaymentApplication');
const ManualSalaryPaymentApplication = require('../models/finance/ManualSalaryPaymentApplication');
const EobiPaymentApplication = require('../models/finance/EobiPaymentApplication');
const LandPaymentApplication = require('../models/finance/LandPaymentApplication');
const CashApproval = require('../models/procurement/CashApproval');
const PrintOverrideLog = require('../models/finance/PrintOverrideLog');
const Notification = require('../models/hr/Notification');
const realtimeNotificationGateway = require('../services/realtimeNotificationGateway');
require('../models/User');

const router = express.Router();

const OVERRIDE_ROLES = ['super_admin', 'developer'];
const SLOT_LABELS = {
  accountsOfficerUser: 'Accounts Officer',
  accountsManagerUser: 'Sr Manager Accounts',
  financeControllerUser: 'GM Finance'
};
const USER_FIELDS = 'firstName lastName email';

const idOf = (v) => String(v?._id || v || '').trim();
const nameOf = (u) => (u && typeof u === 'object'
  ? [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || u.email || ''
  : '');
const canOverride = (req) => OVERRIDE_ROLES.includes(String(req.user?.role || ''));
const voucherUrl = (id) => `/finance/journal-entries/${id}`;
const billUrl = (billNumber) => `/finance/accounts-payable?search=${encodeURIComponent(billNumber || '')}`;
const READY = { ready: true, stage: 'ready', steps: [] };
const SIGN_NOTE = 'Printing opens automatically once everyone has signed. No paper signature is needed.';

/** Source documents a voucher is signed through, in the order they are looked for. */
const VOUCHER_SOURCES = [
  {
    label: 'bill payment',
    model: ApPaymentApplication,
    find: (je) => ({ $or: [{ journalEntryId: je._id }, { payingJournalEntryId: je._id }] }),
    status: (d) => d.workflowStatus,
    openUrl: (d, je) => voucherUrl(je._id)
  },
  {
    label: 'vendor advance',
    model: VendorAdvance,
    find: (je) => ({ $or: [{ journalEntryId: je._id }, { payingJournalEntryId: je._id }] }),
    status: (d) => d.voucherWorkflowStatus,
    openUrl: () => '/finance/vendor-advance'
  },
  {
    label: 'payroll payment',
    model: PayrollPeriodPaymentApplication,
    find: (je) => ({ $or: [{ journalEntryId: je._id }, { payingJournalEntryId: je._id }] }),
    status: (d) => d.workflowStatus,
    openUrl: () => '/finance/payroll-queue'
  },
  {
    label: 'manual salary payment',
    model: ManualSalaryPaymentApplication,
    find: (je) => ({ journalEntryId: je._id }),
    status: (d) => d.workflowStatus,
    openUrl: () => '/finance/payroll-queue'
  },
  {
    label: 'EOBI payment',
    model: EobiPaymentApplication,
    find: (je) => ({ $or: [{ journalEntryId: je._id }, { payingJournalEntryId: je._id }] }),
    status: (d) => d.workflowStatus,
    openUrl: () => '/finance/eobi-payments'
  },
  {
    label: 'land payment',
    model: LandPaymentApplication,
    find: (je) => ({ $or: [{ journalEntryId: je._id }, { payingJournalEntryId: je._id }] }),
    status: (d) => d.workflowStatus,
    openUrl: (d, je) => voucherUrl(je._id)
  },
  {
    label: 'cash approval',
    model: CashApproval,
    find: (je) => ({ $or: [{ voucherEntryId: je._id }, { _id: je.referenceId || null }] }),
    // Cash approvals use their own statuses; map them onto the payment workflow
    status: (d) => {
      if (d.status === 'Pending Finance') return 'pending_authority';
      if (d.status === 'Rejected' || d.status === 'Cancelled') return 'rejected';
      if (d.status === 'Draft') return 'draft';
      return 'fully_approved';
    },
    openUrl: (d) => `/finance/payables-hub/document/cash-approval/${d._id}`
  }
];

const loadWithSigners = (query) => query
  // EOBI and land payments have no Accounts Officer slot in their schema
  .populate(FINANCE_AUTHORITY_SLOT_CONFIG.map((s) => ({ path: `financeApprovalAuthorities.${s.key}`, select: USER_FIELDS, strictPopulate: false })))
  .populate('financeAuthorityApprovals.approver', USER_FIELDS)
  .lean();

/**
 * Signing steps of a document with finance authorities: assigned slots in signing order.
 * status: done | current (the one to sign next) | waiting | rejected
 */
const signerSteps = (doc) => {
  const approvals = Array.isArray(doc.financeAuthorityApprovals) ? doc.financeAuthorityApprovals : [];
  const byKey = new Map();
  approvals.forEach((a) => { if (a?.authorityKey) byKey.set(String(a.authorityKey), a); });
  let currentSet = false;
  return FINANCE_AUTHORITY_SLOT_CONFIG
    .filter((slot) => doc.financeApprovalAuthorities?.[slot.key])
    .map((slot) => {
      const user = doc.financeApprovalAuthorities[slot.key];
      const decision = byKey.get(slot.key);
      let status = 'waiting';
      if (decision && String(decision.decision || 'approved') === 'rejected') status = 'rejected';
      else if (decision) status = 'done';
      else if (!currentSet) { status = 'current'; currentSet = true; }
      return {
        key: slot.key,
        label: SLOT_LABELS[slot.key] || slot.label,
        name: nameOf(user) || nameOf(decision?.approver),
        userId: idOf(user),
        status,
        at: decision?.approvedAt || null,
        comment: decision?.comments || ''
      };
    });
};

const withSubmitted = (steps) => [{ key: 'submitted', label: 'Submitted', status: 'done' }, ...steps];

/** Guide while signers are pending (or one of them rejected) */
const signingGuide = ({ steps, documentLabel, openUrl, openLabel }) => {
  const rejected = steps.find((s) => s.status === 'rejected');
  if (rejected) {
    return {
      ready: false,
      stage: 'rejected',
      title: `Rejected by ${rejected.name || rejected.label}`,
      message: `${rejected.label}${rejected.name ? ` (${rejected.name})` : ''} rejected this ${documentLabel}`
        + `${rejected.comment ? `. Reason: "${rejected.comment}"` : ''}. Fix the issue and submit it again from its own page. It will then go back to the signers.`,
      steps: withSubmitted(steps),
      action: openUrl ? { label: openLabel || 'Open document', url: openUrl } : null
    };
  }
  const current = steps.find((s) => s.status === 'current');
  if (!current) return READY;
  const position = steps.indexOf(current) + 1;
  const signedBefore = steps.filter((s) => s.status === 'done');
  const lastSigned = signedBefore[signedBefore.length - 1];
  return {
    ready: false,
    stage: 'awaiting_signatures',
    title: `Waiting for ${current.label} to sign`,
    message: [
      `Step ${position} of ${steps.length}: waiting for ${current.name || current.label} (${current.label}) to sign digitally.`,
      lastSigned ? `${lastSigned.label} signed${lastSigned.at ? ` on ${new Date(lastSigned.at).toLocaleString('en-PK', { dateStyle: 'medium', timeStyle: 'short' })}` : ''}.` : '',
      'You don\'t need to change anything. Don\'t print it for a manual signature. Press "Remind" so they can sign it in the ERP.'
    ].filter(Boolean).join(' '),
    steps: withSubmitted(steps),
    remind: { userId: current.userId, name: current.name, label: current.label }
  };
};

/**
 * Guide while a payment of a bill waits for the Finance signers (null when none is waiting).
 * Used by the bill itself and by the bill's own voucher (Voucher Type: BILL), so neither prints
 * while the payment is still unsigned.
 */
const billPaymentPendingGuide = async (billId, billNumber) => {
  const payment = await loadWithSigners(ApPaymentApplication.findOne({
    workflowStatus: 'pending_authority',
    $or: [{ accountsPayableId: billId }, { 'bills.billId': billId }]
  }).sort({ createdAt: -1 }));
  if (!payment) return null;
  const steps = signerSteps(payment);
  const url = payment.journalEntryId ? voucherUrl(idOf(payment.journalEntryId)) : billUrl(billNumber);
  const guide = steps.length
    ? signingGuide({ steps, documentLabel: 'payment', openUrl: url, openLabel: 'Open payment voucher' })
    : {
      ready: false,
      stage: 'no_signers',
      title: 'No signers assigned to the payment',
      message: `The payment of this bill has no Finance signers. Open its voucher and assign Sr Manager Accounts and GM Finance. ${SIGN_NOTE}`,
      steps: []
    };
  // a payment with every signer done is not waiting any more
  if (guide.ready) return null;
  return {
    ...guide,
    action: guide.action || { label: 'Open payment voucher', url },
    // Remind sends the signer to the payment voucher, the one they have to sign
    ...(payment.journalEntryId ? { remindKind: 'voucher', remindId: idOf(payment.journalEntryId) } : {})
  };
};

/** Readiness of a voucher (journal entry) */
const voucherReadiness = async (jeId) => {
  const je = await loadWithSigners(JournalEntry.findById(jeId));
  if (!je) return null;
  const number = je.entryNumber || '';
  const base = { documentNumber: number, documentLabel: `voucher ${number}`.trim() };

  // A bill's own voucher (Voucher Type: BILL) is posted when the bill is booked; it still waits while a
  // payment of that bill waits for Sr Manager Accounts / GM Finance, like the bill itself
  if (je.status !== 'cancelled' && (je.referenceType === 'bill' || je.voucherSeries === 'BILL')) {
    const bill = await AccountsPayable.findOne({
      $or: [{ journalEntry: je._id }, ...(je.referenceId ? [{ _id: je.referenceId }] : [])]
    }).select('billNumber status voidedAt').lean();
    if (bill && !bill.voidedAt && bill.status !== 'cancelled') {
      const paymentGuide = await billPaymentPendingGuide(bill._id, bill.billNumber);
      if (paymentGuide) {
        return {
          ...base,
          ...paymentGuide,
          // the signer signs the payment, not this voucher: name it that way in the reminder
          documentLabel: `payment of bill ${bill.billNumber || ''}`.trim(),
          message: `This is the voucher of bill ${bill.billNumber || ''}`.replace(/ $/, '')
            + `, and the payment of that bill is waiting for its signatures. ${paymentGuide.message}`
        };
      }
    }
  }

  // Posted vouchers have been through their approvals; cancelled ones are not ours to stop
  if (je.status !== 'draft') return { ...base, ...READY };

  let source = null;
  let doc = null;
  for (const src of VOUCHER_SOURCES) {
    const filter = src.find(je);
    // eslint-disable-next-line no-await-in-loop
    doc = await loadWithSigners(src.model.findOne(filter));
    if (doc) { source = src; break; }
  }
  if (!doc) {
    // A voucher with no payment document: only a manual JV carries its own signers
    const steps = signerSteps(je);
    if (!steps.length) return { ...base, ...READY };
    return { ...base, ...signingGuide({ steps, documentLabel: 'voucher' }) };
  }

  const status = source.status(doc);
  const openUrl = source.openUrl(doc, je);
  if (status === 'draft') {
    return {
      ...base,
      ready: false,
      stage: 'not_submitted',
      title: `The ${source.label} hasn't been submitted for approval`,
      message: `Open the ${source.label} and press Submit for Approval. It will then go to Sr Manager Accounts and GM Finance to sign digitally. ${SIGN_NOTE}`,
      steps: [{ key: 'submitted', label: 'Submitted', status: 'current' }, ...signerSteps(doc).map((s) => ({ ...s, status: 'waiting' }))],
      action: { label: `Open ${source.label}`, url: openUrl }
    };
  }
  if (status === 'rejected') {
    const steps = signerSteps(doc);
    const guide = signingGuide({ steps, documentLabel: source.label, openUrl, openLabel: `Open ${source.label}` });
    if (guide.stage === 'rejected') return { ...base, ...guide };
    return {
      ...base,
      ready: false,
      stage: 'rejected',
      title: `The ${source.label} was rejected`,
      message: `This ${source.label} was rejected${doc.rejectionObservation ? `. Reason: "${doc.rejectionObservation}"` : ''}. This voucher can't be used. Fix it and submit it again from its own page.`,
      steps: withSubmitted(steps),
      action: { label: `Open ${source.label}`, url: openUrl }
    };
  }
  if (status !== 'pending_authority') return { ...base, ...READY };

  const steps = signerSteps(doc);
  if (!steps.length) {
    return {
      ...base,
      ready: false,
      stage: 'no_signers',
      title: 'No signers assigned yet',
      message: `This ${source.label} has no Finance signers. Open it and assign Sr Manager Accounts and GM Finance, so they can sign digitally. ${SIGN_NOTE}`,
      steps: [],
      action: { label: `Open ${source.label}`, url: openUrl }
    };
  }
  return { ...base, ...signingGuide({ steps, documentLabel: source.label, openUrl }) };
};

/** Readiness of a vendor bill */
const billReadiness = async (billId) => {
  const bill = await AccountsPayable.findById(billId)
    .select('billNumber status approvalStatus approvalChain rejectionReason voidedAt')
    .populate('approvalChain.approver', USER_FIELDS)
    .lean();
  if (!bill) return null;
  const number = bill.billNumber || '';
  const base = { documentNumber: number, documentLabel: `bill ${number}`.trim() };
  if (bill.voidedAt || bill.status === 'cancelled' || bill.status === 'paid') return { ...base, ...READY };

  // 1. A payment of this bill waiting for the Finance signers
  const paymentGuide = await billPaymentPendingGuide(bill._id, number);
  if (paymentGuide) return { ...base, ...paymentGuide };

  // 2. Department approval chain (Chart of Accounts bills: Sr Manager Finance → GM Finance)
  const chain = Array.isArray(bill.approvalChain) ? bill.approvalChain : [];
  if (chain.length && bill.approvalStatus !== 'Approved') {
    const chainSteps = chain.map((step, i) => ({
      key: `chain${i}`,
      label: step.roleLabel || `Approver ${i + 1}`,
      name: nameOf(step.approver),
      userId: idOf(step.approver),
      status: step.status === 'approved' || step.status === 'skipped' ? 'done' : (step.status === 'rejected' ? 'rejected' : 'waiting'),
      at: step.actedAt || null,
      comment: step.comment || ''
    }));
    const firstOpen = chainSteps.find((s) => s.status === 'waiting');
    if (bill.approvalStatus === 'Draft') {
      return {
        ...base,
        ready: false,
        stage: 'not_submitted',
        title: 'The bill hasn\'t been submitted for approval',
        message: `Open the bill and press Submit for Approval. It will go to ${chainSteps.map((s) => s.label).join(' → ')} to approve digitally. ${SIGN_NOTE}`,
        steps: [{ key: 'submitted', label: 'Submitted', status: 'current' }, ...chainSteps.map((s) => ({ ...s, status: 'waiting' }))],
        action: { label: 'Open bill', url: billUrl(number) }
      };
    }
    if (bill.approvalStatus === 'Rejected' || chainSteps.some((s) => s.status === 'rejected')) {
      const who = chainSteps.find((s) => s.status === 'rejected');
      const reason = bill.rejectionReason || who?.comment || '';
      return {
        ...base,
        ready: false,
        stage: 'rejected',
        title: `Rejected${who ? ` by ${who.name || who.label}` : ''}`,
        message: `This bill was rejected${reason ? `. Reason: "${reason}"` : ''}. Fix the issue and submit it again from the bill page.`,
        steps: withSubmitted(chainSteps),
        action: { label: 'Open bill', url: billUrl(number) }
      };
    }
    if (firstOpen) {
      firstOpen.status = 'current';
      const position = chainSteps.indexOf(firstOpen) + 1;
      return {
        ...base,
        ready: false,
        stage: 'department_approval',
        title: `Waiting for ${firstOpen.label} to approve`,
        message: `Bill approval, step ${position} of ${chainSteps.length}: waiting for ${firstOpen.name || firstOpen.label} (${firstOpen.label}) to approve digitally. After that it goes to audit and then to Finance for payment. You don't need to change anything. Press "Remind" so they can approve it in the ERP.`,
        steps: withSubmitted(chainSteps),
        remind: { userId: firstOpen.userId, name: firstOpen.name, label: firstOpen.label }
      };
    }
  }

  // No payment waiting for signatures (incl. approved bills not paid yet, or still with the requester / audit):
  // prints as before
  return { ...base, ...READY };
};

const caDocUrl = (id) => `/finance/payables-hub/document/cash-approval/${id}`;

/**
 * Readiness of a cash approval. Earlier stages (department, audit, CEO) are not the Finance signers' and
 * print as before; in Pending Finance it waits for the finance authorities.
 */
const cashApprovalReadiness = async (caId) => {
  const ca = await loadWithSigners(CashApproval.findById(caId).select('caNumber status financeApprovalAuthorities financeAuthorityApprovals voucherEntryId'));
  if (!ca) return null;
  const number = ca.caNumber || '';
  const base = { documentNumber: number, documentLabel: `cash approval ${number}`.trim() };
  const steps = signerSteps(ca);
  if (ca.status === 'Rejected' && steps.some((s) => s.status === 'rejected')) {
    return { ...base, ...signingGuide({ steps, documentLabel: 'cash approval', openUrl: caDocUrl(ca._id), openLabel: 'Open cash approval' }) };
  }
  if (ca.status !== 'Pending Finance') return { ...base, ...READY };
  if (!steps.length) {
    return {
      ...base,
      ready: false,
      stage: 'no_signers',
      title: 'No signers assigned yet',
      message: `This cash approval is with Finance but has no Finance signers. Open it and assign Sr Manager Accounts and GM Finance, so they can sign digitally. ${SIGN_NOTE}`,
      steps: [],
      action: { label: 'Open cash approval', url: caDocUrl(ca._id) }
    };
  }
  const guide = signingGuide({ steps, documentLabel: 'cash approval', openUrl: caDocUrl(ca._id) });
  return { ...base, ...guide, action: guide.action || { label: 'Open cash approval', url: caDocUrl(ca._id) } };
};

/** A purchase order's documents (Vendor Advance page): blocked while an advance on it waits for signatures */
const poAdvanceReadiness = async (poId) => {
  const advance = await VendorAdvance.findOne({
    referenceId: poId,
    voucherWorkflowStatus: 'pending_authority'
  }).select('journalEntryId').sort({ createdAt: -1 }).lean();
  if (!advance?.journalEntryId) return { documentNumber: '', documentLabel: 'purchase order', ...READY };
  const voucher = await voucherReadiness(advance.journalEntryId);
  if (!voucher || voucher.ready) return { documentNumber: '', documentLabel: 'purchase order', ...READY };
  return {
    ...voucher,
    documentLabel: `advance ${voucher.documentNumber ? `voucher ${voucher.documentNumber}` : 'payment'}`.trim(),
    message: `${voucher.message} The PO documents can be printed once the advance is signed.`,
    remindKind: 'voucher',
    remindId: String(advance.journalEntryId),
    action: voucher.action || { label: 'Open advance voucher', url: voucherUrl(advance.journalEntryId) }
  };
};

const READINESS = {
  voucher: voucherReadiness,
  bill: billReadiness,
  cash_approval: cashApprovalReadiness,
  po_advance: poAdvanceReadiness
};

const readinessFor = (kind, id) => {
  if (!mongoose.Types.ObjectId.isValid(id) || !READINESS[kind]) return null;
  return READINESS[kind](id);
};

const NOT_FOUND = { voucher: 'Voucher', bill: 'Bill', cash_approval: 'Cash approval', po_advance: 'Purchase order' };

const respond = async (req, res, kind) => {
  const result = await readinessFor(kind, req.params.id);
  if (!result) return res.status(404).json({ success: false, message: `${NOT_FOUND[kind] || 'Document'} not found` });
  return res.json({
    success: true,
    data: {
      ...result,
      kind,
      id: req.params.id,
      note: result.ready ? '' : SIGN_NOTE,
      canRemind: Boolean(result.remind?.userId),
      canOverride: !result.ready && canOverride(req)
    }
  });
};

router.get('/:kind(voucher|bill|cash_approval|po_advance)/:id', asyncHandler((req, res) => respond(req, res, req.params.kind)));

// One reminder per document every 10 minutes, so the signer isn't flooded
const lastReminder = new Map();
const REMIND_GAP_MS = 10 * 60 * 1000;

router.post('/remind', asyncHandler(async (req, res) => {
  const { kind, id } = req.body || {};
  const result = await readinessFor(kind, String(id || ''));
  if (!result) return res.status(404).json({ success: false, message: 'Document not found' });
  if (result.ready || !result.remind?.userId) {
    return res.status(400).json({ success: false, message: 'There is no one to remind for this document right now.' });
  }
  const key = `${result.remindKind || kind}:${result.remindId || id}:${result.remind.userId}`;
  const last = lastReminder.get(key) || 0;
  if (Date.now() - last < REMIND_GAP_MS) {
    const mins = Math.ceil((REMIND_GAP_MS - (Date.now() - last)) / 60000);
    return res.status(429).json({ success: false, message: `${result.remind.name || result.remind.label} was reminded a few minutes ago. You can remind again in ${mins} min.` });
  }

  const asker = nameOf(req.user) || 'Finance';
  let actionUrl = billUrl(result.documentNumber);
  // the document the signer has to sign comes first (e.g. a bill's payment voucher)
  if (result.remindKind === 'voucher') actionUrl = voucherUrl(result.remindId);
  else if (kind === 'voucher') actionUrl = voucherUrl(id);
  else if (kind === 'cash_approval') actionUrl = caDocUrl(id);
  else if (result.stage === 'awaiting_signatures' && result.action?.url) actionUrl = result.action.url;
  const notification = await Notification.create({
    recipient: result.remind.userId,
    title: `Please sign ${result.documentLabel}`,
    message: `${asker} is waiting to print ${result.documentLabel}. It needs your digital signature as ${result.remind.label}. Open it and sign in the ERP. It can be printed once signed.`,
    type: 'warning',
    category: 'finance',
    priority: 'high',
    actionUrl,
    actionText: 'Open and sign',
    metadata: {
      module: 'finance',
      entityId: result.remindId || id,
      entityType: { voucher: 'JournalEntry', bill: 'AccountsPayable', cash_approval: 'CashApproval' }[result.remindKind || kind] || 'JournalEntry'
    },
    createdBy: req.user._id
  });
  try { realtimeNotificationGateway.emitToUser(String(result.remind.userId), 'notification:new', notification); } catch { /* best effort */ }
  lastReminder.set(key, Date.now());
  return res.json({ success: true, message: `Reminder sent to ${result.remind.name || result.remind.label}.` });
}));

router.post('/override', asyncHandler(async (req, res) => {
  if (!canOverride(req)) {
    return res.status(403).json({ success: false, message: 'Only developer or super admin can print before the signatures are complete.' });
  }
  const { kind, id } = req.body || {};
  const reason = String(req.body?.reason || '').trim();
  if (reason.length < 5) return res.status(400).json({ success: false, message: 'Write the reason for printing before the signatures.' });
  const result = await readinessFor(kind, String(id || ''));
  if (!result) return res.status(404).json({ success: false, message: 'Document not found' });
  await PrintOverrideLog.create({
    kind,
    documentId: id,
    documentNumber: result.documentNumber || '',
    stage: result.stage || '',
    pendingSummary: result.title || '',
    reason,
    printedBy: req.user._id
  });
  return res.json({ success: true });
}));

module.exports = router;
module.exports.voucherReadiness = voucherReadiness;
module.exports.billReadiness = billReadiness;
module.exports.cashApprovalReadiness = cashApprovalReadiness;
module.exports.poAdvanceReadiness = poAdvanceReadiness;

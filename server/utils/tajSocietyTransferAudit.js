/**
 * The Internal Audit stage of a society transfer, buyback, cancellation or merger, done in Audit → Pre Audit like every other document:
 * audit staff check it and forward it, the Audit Director gives the approval, and it goes on to the next stage.
 * Returned or rejected by Audit = sent back to the transfer desk with the comments (a buyback, cancellation or merger is then closed).
 */
const Setup = require('../models/tajResidencia/TajSocietyApprovalSetup');
const Doc = require('../models/tajResidencia/TajSocietyApprovalDocument');
const approvals = require('./tajSocietyApprovals');
const { paymentsInTovus } = require('./tajSocietyMaster');
const { hasAuditAccess, canPerformInitialPreAuditActions } = require('./auditAccess');
const { canActAsAuditDirector } = require('./auditDirectorRole');

const AUTHORITIES = [30, 33]; // Manager/HOD Internal Audit, Audit Officer (numbers in the Approval Master)
const refuse = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const nameOf = (user) => [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email || '';
const words = (v) => (typeof v === 'string' ? v.trim().slice(0, 1000) : '');
const SUBJECT = { $or: [{ transfer: { $exists: true } }, { request: { $exists: true } }] };
const NAMES = { buyback: 'Plot Buyback', cancellation: 'Order Cancellation', merger: 'Order Merger' };
const typeOf = (d) => (d.request ? NAMES[d.request.kind] : 'Plot Transfer');
const isId = (v) => /^[a-f\d]{24}$/i.test(String(v));

const authorityIds = async () => (await Setup.find({ kind: 'authority', number: { $in: AUTHORITIES } }).select('_id').lean()).map((a) => String(a._id));

const notify = async ({ roles, doc, user, title, message }) => {
  try {
    const { createAndEmitNotification } = require('../services/realtimeNotificationService');
    const recipientIds = await require('./auditRecipients').userIdsForRoles(roles);
    if (!recipientIds.length) return;
    await createAndEmitNotification({
      recipientIds, title, message, type: 'info', category: 'approval', priority: 'medium', actionUrl: '/audit/pre-audit',
      createdBy: user._id, excludeUserId: user._id, metadata: { module: 'audit', entityId: doc._id, entityType: 'TajSocietyApprovalDocument' }
    });
  } catch (err) {
    console.error('Society transfer audit notification failed:', err.message);
  }
};

/** Called when a transfer or request reaches its next stage */
const tellAudit = async (doc, next, user) => {
  if (!(await authorityIds()).includes(String(next.authority))) return;
  await notify({ roles: ['auditor', 'audit_manager', 'super_admin'], doc, user, title: `${typeOf(doc)} waiting for audit`, message: `${doc.name} is waiting in Pre-Audit.` });
};

const by = (name) => ({ firstName: name, lastName: '' });

const waiting = async (id, user) => {
  if (!paymentsInTovus()) throw refuse(409, 'This is still approved in the Taj ERP');
  if (!hasAuditAccess(user)) throw refuse(403, 'Audit access required');
  const doc = isId(id) ? await Doc.findById(id).lean() : null;
  if (!doc?.transfer && !doc?.request) throw refuse(404, 'This document does not exist');
  if (doc.state !== 'pending' || !(await authorityIds()).includes(String(doc.waitingFor))) throw refuse(409, 'This document is not with Audit any more');
  return { doc, now: doc.audit?.stage === doc.stage ? doc.audit : null };
};
const save = async (doc, audit) => {
  const done = await Doc.updateOne({ _id: doc._id, state: 'pending', stage: doc.stage, updatedAt: doc.updatedAt }, { $set: { audit } });
  if (!done.modifiedCount) throw refuse(409, 'Somebody else just decided on this document. Load the page again.');
};

const approve = async (id, user, comments) => {
  const { doc, now } = await waiting(id, user);
  if (!now?.forwardedAt) {
    if (!canPerformInitialPreAuditActions(user)) throw refuse(403, 'Initial approval is done by pre-audit staff, not the Audit Director');
    if (now) throw refuse(409, 'The initial approval is recorded already. Forward it to the Audit Director.');
    await save(doc, { stage: doc.stage, initialBy: user._id, initialByName: nameOf(user), initialAt: new Date(), initialComments: words(comments) });
    return { message: 'Initial pre-audit approval recorded. Forward to Audit Director for final approval.' };
  }
  if (!canActAsAuditDirector(user)) throw refuse(403, 'Only the Audit Director can give final audit approval');
  await approvals.decide(id, 'approved', { stage: doc.stage, note: words(comments) }, null, user, { viaAudit: true });
  const next = doc.stages[doc.stage + 1];
  return { message: next ? `Approved. It goes to ${next.authorityName}.` : doc.request ? 'Approved. It is carried out now.' : 'Approved. The purchaser is the owner now.' };
};

const forward = async (id, user, comments) => {
  if (!canPerformInitialPreAuditActions(user)) throw refuse(403, 'Only General Audit / pre-audit staff can forward to Audit Director (not Audit Director).');
  const { doc, now } = await waiting(id, user);
  if (!now) throw refuse(409, 'Initial pre-audit approval is required before forwarding to Audit Director.');
  if (now.forwardedAt) throw refuse(409, 'Document is already forwarded to Audit Director');
  await save(doc, { ...now, forwardedBy: user._id, forwardedByName: nameOf(user), forwardedAt: new Date(), forwardComments: words(comments) });
  await notify({ roles: ['audit_director', 'super_admin'], doc, user, title: 'Document forwarded to Audit Director', message: `${doc.name} is waiting for your approval.` });
  return { message: 'Document forwarded to Audit Director successfully' };
};

const sendBack = async (id, user, { comments, observations }) => {
  const { doc, now } = await waiting(id, user);
  if (now?.forwardedAt && !canActAsAuditDirector(user)) throw refuse(403, 'Only the Audit Director can return a document forwarded to them');
  const points = (Array.isArray(observations) ? observations : []).map((o) => words(o?.observation)).filter(Boolean);
  const note = [words(comments), ...points].filter(Boolean).join('\n').slice(0, 1000);
  if (!note) throw refuse(400, 'Write comments or at least one observation to return it');
  await approvals.decide(id, 'rejected', { stage: doc.stage, note }, null, user, { viaAudit: true });
  return { message: doc.request ? 'Rejected with audit comments: the order has its old status back' : 'Returned to the transfer desk with audit comments' };
};

const isSocietyTransfer = async (id) => isId(id) && Boolean(await Doc.exists({ _id: id, ...SUBJECT }));

/** Rows for GET /api/pre-audit */
const listForPreAudit = async (user) => {
  if (!paymentsInTovus()) return [];
  const ids = await authorityIds();
  const found = await Doc.find({ ...SUBJECT, state: { $ne: 'deleted' }, 'stages.authority': { $in: ids } }).select('-__v -history.by').sort({ number: -1 }).limit(500).lean();
  const isAudit = (d, i) => ids.includes(String(d.stages[i]?.authority));
  const reached = found.filter((d) => (d.state === 'pending' && isAudit(d, d.stage)) || d.history.some((h) => isAudit(d, h.stage)));
  const rows = await approvals.present(reached, user);
  return rows.map((d) => {
    const here = d.state === 'pending' && isAudit(d, d.stage);
    const now = here && d.audit?.stage === d.stage ? d.audit : null;
    const decided = [...d.history].reverse().find((h) => isAudit(d, h.stage));
    let status = 'pending';
    if (now?.forwardedAt) status = 'forwarded_to_director';
    else if (now) status = 'under_review';
    else if (!here) status = decided.action === 'rejected' ? 'returned_with_observations' : 'approved';
    const a = d.audit;
    const steps = [
      a?.initialAt && { fromStatus: 'Pending Audit', toStatus: 'Initial Audit Approval', changedBy: by(a.initialByName), changedAt: a.initialAt, comments: a.initialComments || '' },
      a?.forwardedAt && { fromStatus: 'Pending Audit', toStatus: 'Forwarded to Audit Director', changedBy: by(a.forwardedByName), changedAt: a.forwardedAt, comments: a.forwardComments || '' },
      ...d.history.filter((h) => isAudit(d, h.stage)).map((h) => ({ fromStatus: a?.forwardedAt ? 'Forwarded to Audit Director' : 'Pending Audit', toStatus: h.action === 'rejected' ? 'Returned from Audit' : 'Approved', changedBy: by(h.byName), changedAt: h.at, comments: h.note || '' }))
    ].filter(Boolean);
    const { request: q, transfer: t } = d;
    const number = q ? q.label : `TR-${t.tajId}`;
    const about = q ? {
      title: `${typeOf(d)} ${q.label}: order ${q.orders.map((o) => o.orderCode).join(', ')}`,
      description: `${q.customer.name || 'No name'}${q.kind === 'merger' ? ` to ${(q.now?.targets || []).map((x) => x.name).join(', ')}` : ''}`,
      amount: (q.kind === 'merger' ? q.now?.amount : q.now?.due) || 0
    } : {
      title: `Plot Transfer ${t.tajId}: order ${t.orderCode}`, description: `${t.seller?.name || 'No name'} to ${t.purchaser?.name || 'no purchaser'}`, amount: t.now?.fee || 0
    };
    return {
      _id: d._id,
      documentNumber: d.state === 'rejected' ? `${number} (${d.number})` : number, // sent again after it was returned: both are listed
      ...about,
      sourceModule: 'taj_residencia', sourceDepartmentName: 'Society Management', sourceDepartment: null,
      documentType: typeOf(d), documentDate: d.createdAt, referenceNumber: number,
      status, workflowStatus: here ? (now?.forwardedAt ? 'Forwarded to Audit Director' : 'Pending Audit') : steps[steps.length - 1]?.toStatus || '',
      priority: 'medium', isWorkflowDocument: false, isSocietyTransfer: true,
      originalDocument: { ...d, workflowHistory: steps }, workflowHistory: steps,
      createdAt: d.createdAt, updatedAt: d.updatedAt, createdBy: { firstName: d.createdByName, lastName: '' },
      preAuditInitialApprovedAt: a?.initialAt || null, preAuditInitialComments: a?.initialComments || '', initialAuditApproved: Boolean(a?.initialAt)
    };
  });
};

module.exports = { authorityIds, tellAudit, approve, forward, sendBack, isSocietyTransfer, listForPreAudit };

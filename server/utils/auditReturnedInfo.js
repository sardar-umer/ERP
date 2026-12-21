/**
 * Documents Audit sent back (returned or rejected with observations): which ones they are,
 * and who sent them back, when and why — for the Pre-Audit "Returned" tab.
 */
const User = require('../models/User');

const AUDIT_QUEUE_STATUSES = ['Pending Audit', 'Forwarded to Audit Director', 'Sent to Audit', 'Send to Audit'];

const historyOf = (doc) => (Array.isArray(doc?.workflowHistory) ? doc.workflowHistory : []);
const text = (v) => String(v || '').trim();
const isId = (v) => /^[a-f\d]{24}$/i.test(String(v || ''));

/** Latest step that rejected / returned the document (a reply saved on a rejected document is Rejected → Rejected: skip) */
const lastSendBackEntry = (history) => {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const to = text(history[i]?.toStatus);
    if (/^(rejected|returned)/i.test(to) && to !== text(history[i]?.fromStatus)) return history[i];
  }
  return null;
};

/**
 * True when a "Rejected" cash approval / PO was rejected BY AUDIT.
 * The same status is also used when a department approver, the CEO or Finance rejects, and those are not audit returns.
 */
const isRejectedByAudit = (doc) => {
  if (doc?.status !== 'Rejected') return false;
  if (doc.returnedFromStatus) return AUDIT_QUEUE_STATUSES.includes(doc.returnedFromStatus);
  const entry = lastSendBackEntry(historyOf(doc));
  if (entry) return AUDIT_QUEUE_STATUSES.includes(text(entry.fromStatus));
  return Boolean(doc.auditRejectedAt);
};

const cleanComment = (value) => text(value)
  .replace(/^Audit:\s*/i, '')
  .replace(/^(Rejected with observations|Returned from Pre Audit with observations):\s*/i, '');
// System wording saved when the auditor typed no comment of their own
const DEFAULT_COMMENT = /^(rejected with observations|returned (from pre-?audit )?with observations)\.?$/i;

/** Who sent the document back, when and why. `by` may still be a bare user id (see addReturnedInfo). */
const buildReturnedInfo = (row) => {
  if (row.auditReturn) return row.auditReturn;
  const doc = row.originalDocument || row;
  const entry = lastSendBackEntry(historyOf(doc));
  const candidates = [
    entry && {
      // Admin documents rejected by Audit are saved as "Returned from Audit" with this wording
      rejected: /^rejected/i.test(text(entry.toStatus)) || /^rejected with observations/i.test(text(entry.comments)),
      by: entry.changedBy, at: entry.changedAt, comments: entry.comments
    },
    doc.auditRejectedAt && { rejected: true, by: doc.auditRejectedBy, at: doc.auditRejectedAt, comments: doc.auditRejectionComments },
    doc.auditReturnedAt && { rejected: false, by: doc.auditReturnedBy, at: doc.auditReturnedAt, comments: doc.auditReturnComments },
    doc.rejection?.at && { rejected: true, by: doc.rejection.by, at: doc.rejection.at, comments: doc.rejection.comments },
    doc.rejectedAt && { rejected: true, by: doc.rejectedBy, at: doc.rejectedAt, comments: doc.rejectionComments },
    doc.returnedAt && { rejected: false, by: doc.returnedBy, at: doc.returnedAt, comments: doc.returnComments }
  ].filter(Boolean);
  // History first; the document's own fields fill whatever it lacks
  const main = candidates[0] || {};
  const comments = candidates.map((c) => cleanComment(c.comments)).find((c) => c && !DEFAULT_COMMENT.test(c)) || '';

  const seen = new Set();
  const observations = [...(doc.observations || []), ...(doc.auditObservations || []), ...(doc.auditRejectObservations || [])]
    .filter((o) => {
      const key = text(o?.observation).toLowerCase();
      // Points the department already answered belong to an earlier round
      if (!key || o.resolved || text(o.answer) || text(o.initiatorResponse) || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((o) => ({ observation: text(o.observation), severity: o.severity || '', by: o.addedBy, at: o.addedAt || null }));

  return {
    action: main.rejected ? 'Rejected' : 'Returned',
    by: main.by || candidates.map((c) => c.by).find(Boolean) || null,
    at: main.at || null,
    comments,
    observations
  };
};

const nameOf = (u) => (u && typeof u === 'object'
  ? [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || u.email || ''
  : '');

/** Adds `auditReturn` { action, by, at, comments, observations: [{ observation, severity, by, at }] } with names to returned rows. */
const addReturnedInfo = async (rows) => {
  const infos = rows.map((row) => (row.status === 'returned_with_observations' ? buildReturnedInfo(row) : null));
  const people = infos.filter(Boolean).flatMap((i) => [i.by, ...(i.observations || []).map((o) => o.by)]);
  const ids = [...new Set(people.filter((p) => p && !nameOf(p) && isId(p._id || p)).map((p) => String(p._id || p)))];
  const users = ids.length ? await User.find({ _id: { $in: ids } }).select('firstName lastName email').lean() : [];
  const names = new Map(users.map((u) => [String(u._id), nameOf(u)]));
  const resolve = (p) => {
    if (!p) return '';
    const id = String(p._id || p);
    return nameOf(p) || names.get(id) || (typeof p === 'string' && !isId(p) ? p : '');
  };
  return rows.map((row, i) => (infos[i]
    ? {
      ...row,
      auditReturn: {
        ...infos[i],
        by: resolve(infos[i].by),
        observations: (infos[i].observations || []).map((o) => ({ ...o, by: resolve(o.by) }))
      }
    }
    : row));
};

module.exports = { isRejectedByAudit, buildReturnedInfo, addReturnedInfo };

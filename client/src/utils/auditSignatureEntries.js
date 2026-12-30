/**
 * Who signs as Pre-Audit Authority and as Audit Director on a bill's Approval Authority table, read from its
 * workflow history. Only real audit actions count:
 *  - Pre-Audit:      the bill moved INTO "Forwarded to Audit Director" / "Initial Audit Approval".
 *  - Audit Director: the bill moved from an audit status to approved — "Approved (from <that status>)" for
 *                    workflow documents (utility / centralized-store bills), or "approved" from Pending Audit /
 *                    Forwarded to Audit Director on vendor bills.
 * Entries that only carry an audit status along — the initiator resubmitting after a Finance return
 * ("Returned from Finance → Approved (from Forwarded to Audit Director)"), Finance posting notes, observations,
 * department approvals — never count, so the initiator's signature cannot land in an audit row.
 */
const norm = (v) => String(v || '').trim().toLowerCase();

const AUDIT_QUEUE = ['forwarded to audit director', 'pending audit', 'send to audit'];
const PRE_AUDIT_TO = ['forwarded to audit director', 'initial audit approval', 'initial pre-audit approved'];

export const isPreAuditAction = (e) => {
  const to = norm(e?.toStatus);
  const from = norm(e?.fromStatus);
  return PRE_AUDIT_TO.includes(to) && from !== to;
};

export const isAuditDirectorApproval = (e) => {
  const to = norm(e?.toStatus);
  const from = norm(e?.fromStatus);
  const m = to.match(/^approved \(from (.+)\)$/);
  if (m) return from === m[1] && AUDIT_QUEUE.includes(from);
  if (to === 'approved') return AUDIT_QUEUE.includes(from) || norm(e?.module) === 'pre-audit';
  return false;
};

/** The CEO's own approval of a store bill or a bill raised by Finance (not a later step that only carries the status along). */
export const isCeoApproval = (e) => norm(e?.fromStatus) === 'forwarded to ceo'
  && ['approved', 'approved (from forwarded to ceo)'].includes(norm(e?.toStatus));

/**
 * Bill raised in Finance (New Bill): Sr Manager Finance → GM Finance → CEO → Finance, without Audit.
 * Older ones that already went to Audit keep their audit rows.
 */
export const isFinanceCeoBill = (bill) => bill?.referenceType === 'manual'
  && !(bill.linkedGRNs || []).length
  && (bill.approvalChain || []).length > 0
  && !(bill.workflowHistory || []).some((e) => AUDIT_QUEUE.includes(norm(e?.toStatus)));

/** History since the CEO last returned the bill: signatures given before that must be given again. */
export const currentApprovalRound = (workflowHistory) => {
  const list = Array.isArray(workflowHistory) ? workflowHistory : [];
  const lastReturn = list.map((e) => norm(e?.toStatus)).lastIndexOf('returned from ceo');
  return lastReturn >= 0 ? list.slice(lastReturn + 1) : list;
};

/** Among matches prefer the one with a stamp, then one with a signature, else the latest. */
const pick = (entries) => entries.find((e) => e?.stampUsed && e?.stampImage)
  || entries.find((e) => e?.changedBy?.digitalSignature)
  || entries[0]
  || null;

/**
 * { preAuditEntry, directorEntry, ceoEntry } — each may be null (row stays Pending).
 * showCeo: false only for older bills, which went from the Audit Director straight to Finance without the CEO.
 */
export const auditSignatureEntries = (workflowHistory) => {
  const latestFirst = [...currentApprovalRound(workflowHistory)].reverse();
  const directorEntry = latestFirst.find(isAuditDirectorApproval) || null;
  // Pre-Audit: the forward that led to that approval (or the latest one while the Director has not acted)
  const before = directorEntry ? latestFirst.slice(latestFirst.indexOf(directorEntry) + 1) : latestFirst;
  const preAuditEntry = pick(before.filter(isPreAuditAction)) || pick(latestFirst.filter(isPreAuditAction));
  const ceoEntry = latestFirst.find(isCeoApproval) || null;
  const showCeo = !directorEntry || latestFirst.some((e) => norm(e?.toStatus) === 'forwarded to ceo');
  return { preAuditEntry, directorEntry, ceoEntry, showCeo };
};

export default auditSignatureEntries;

/**
 * Centralized Store bills: Pre-Audit → Audit Director → CEO (CEO Dashboard) → Finance.
 * The Audit Director's approval is kept as its own history step; the bill then waits at "Forwarded to CEO" and is
 * posted to Finance only when the CEO approves. A CEO rejection sends it back to its initiator, who corrects it and
 * resends it to Pre-Audit.
 */
const AT_CEO = 'Forwarded to CEO';
const CEO_APPROVED = `Approved (from ${AT_CEO})`;
const CEO_RETURNED = 'Returned from CEO';

/** Every store bill needs the CEO after the Audit Director; other utility bills go to Finance as before. */
const needsCeoStep = (bill) => Boolean(bill?.useCentralizedStore);

/** Director approval: record it as before, then move the bill to the CEO (the caller saves). */
const forwardToCeo = (bill, { actorId, comments, stampMeta = {} }) => {
  const from = bill.auditStatus;
  const directorApproved = `Approved (from ${from})`;
  const now = new Date();
  if (!Array.isArray(bill.workflowHistory)) bill.workflowHistory = [];
  bill.workflowHistory.push({
    fromStatus: from, toStatus: directorApproved, changedBy: actorId, changedAt: now,
    comments: comments || 'Document approved', ...stampMeta
  });
  // One moment later, so lists sorted by time keep the two steps in order
  bill.workflowHistory.push({
    fromStatus: directorApproved, toStatus: AT_CEO, changedBy: actorId, changedAt: new Date(now.getTime() + 1),
    comments: 'Sent to CEO for approval', module: 'CEO'
  });
  bill.auditStatus = AT_CEO;
};

const notify = async (recipientIds, { actorId, bill, title, message, type = 'info', actionUrl, queueStage }) => {
  try {
    const ids = [...new Set((recipientIds || []).filter(Boolean).map((r) => String(r._id || r)))];
    if (!ids.length) return;
    const { createAndEmitNotification } = require('../services/realtimeNotificationService');
    await createAndEmitNotification({
      recipientIds: ids, title, message, type, category: 'approval', priority: 'high', actionUrl,
      createdBy: actorId, excludeUserId: actorId,
      metadata: { module: 'general', entityId: bill._id, entityType: 'UtilityBill', queueStage }
    });
  } catch (err) {
    console.warn('store bill CEO step notify warning:', err.message);
  }
};

const notifyCeo = async (bill, actorId) => {
  const { resolveDesignatedCeoUserIds } = require('./executiveAccess');
  return notify(await resolveDesignatedCeoUserIds(), {
    actorId, bill, actionUrl: '/dashboard', queueStage: 'forwarded_to_ceo',
    title: 'Store bill waiting for your approval',
    message: `Bill ${bill.billId || ''} (${bill.provider || 'store bill'}) was approved by the Audit Director and needs CEO approval.`
  });
};

const notifyInitiator = (bill, actorId, { title, message, type }) => notify([bill.createdBy], {
  actorId, bill, title, message, type, queueStage: 'ceo_decision',
  actionUrl: `/general/centralized-store/bills/${bill._id}`
});

module.exports = { AT_CEO, CEO_APPROVED, CEO_RETURNED, needsCeoStep, forwardToCeo, notifyCeo, notifyInitiator };

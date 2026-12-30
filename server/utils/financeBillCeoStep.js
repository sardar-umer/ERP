/**
 * Bills Finance raises itself (Finance → Vendor Bills → New Bill):
 * Sr Manager Finance → GM Finance → CEO (CEO Dashboard) → Finance for payment. No Pre-Audit.
 * The expense / payable journal is posted when the CEO approves. A CEO rejection sends the bill back to its
 * initiator, who corrects it and resends it straight to the CEO; department approvals stay as signed.
 * GRN bills (Procurement) share the same department approval but still go to Pre-Audit.
 */
const AT_CEO = 'Forwarded to CEO';
const CEO_RETURNED = 'Returned from CEO';

const goesToCeo = (bill) => bill?.referenceType === 'manual' && !(bill.linkedGRNs || []).length;

/** A bill waiting for the CEO, or sent back by the CEO, cannot be paid or settled yet. */
const assertCeoDone = (bill) => {
  if (![AT_CEO, CEO_RETURNED].includes(bill?.status)) return;
  const err = new Error(`Bill ${bill.billNumber || ''} needs CEO approval before payment`);
  err.statusCode = 400;
  throw err;
};

const addHistory = (bill, { from, to, actorId, comments, module }) => {
  if (!Array.isArray(bill.workflowHistory)) bill.workflowHistory = [];
  bill.workflowHistory.push({ fromStatus: from, toStatus: to, changedBy: actorId, changedAt: new Date(), comments, module });
};

const notify = async (recipientIds, { actorId, bill, title, message, type = 'info', actionUrl, queueStage }) => {
  try {
    const ids = [...new Set((recipientIds || []).filter(Boolean).map((r) => String(r._id || r)))];
    if (!ids.length) return;
    const { createAndEmitNotification } = require('../services/realtimeNotificationService');
    await createAndEmitNotification({
      recipientIds: ids, title, message, type, category: 'approval', priority: 'high', actionUrl,
      createdBy: actorId, excludeUserId: actorId,
      metadata: { module: 'finance', entityId: bill._id, entityType: 'AccountsPayable', queueStage }
    });
  } catch (err) {
    console.warn('finance bill CEO step notify warning:', err.message);
  }
};

const notifyCeo = async (bill, actorId) => {
  const { resolveDesignatedCeoUserIds } = require('./executiveAccess');
  return notify(await resolveDesignatedCeoUserIds(), {
    actorId, bill, actionUrl: '/dashboard', queueStage: 'forwarded_to_ceo',
    title: 'Finance bill waiting for your approval',
    message: `Bill ${bill.billNumber || ''} (${bill.vendor?.name || 'vendor bill'}) was approved by Finance management and needs CEO approval.`
  });
};

const notifyInitiator = (bill, actorId, { title, message, type }) => notify([bill.createdBy], {
  actorId, bill, title, message, type, queueStage: 'ceo_decision', actionUrl: '/finance/accounts-payable'
});

module.exports = { AT_CEO, CEO_RETURNED, goesToCeo, assertCeoDone, addHistory, notifyCeo, notifyInitiator };

/**
 * Tells open approval inboxes (CEO Dashboard, etc.) that a document moved, so they refresh at once
 * instead of waiting for the user to reload.
 *
 * After any successful workflow action (approve / reject / return / forward / submit / delete …) it sends
 * one tiny `approvals:changed` socket event to everyone connected. Clients refetch their own inbox, so no
 * document data goes over the broadcast. Bursts (e.g. one click that saves several docs) are merged into
 * one event per second.
 */
const realtimeNotificationGateway = require('../services/realtimeNotificationGateway');

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// Path segment that names a workflow step: /:id/ceo-approve, /:id/forward-to-ceo, /:id/workflow-status …
const WORKFLOW_ACTION_RX =
  /\/(?:[a-z0-9]+-)*(?:approve|reject|return|forward|submit|resubmit|send|cancel|workflow|status|issue|paid|settle|disburse|level0)(?:[-/?]|$)/i;

// Never worth a refresh: chat, notifications, login, device sync
const SKIP_RX = /^\/api\/(?:chat|notifications|auth|attendance|zkbio|activity)/i;

const DEBOUNCE_MS = 1000;
let timer = null;

const scheduleBroadcast = () => {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    const io = realtimeNotificationGateway.getIO();
    if (io) io.emit('approvals:changed', { at: Date.now() });
  }, DEBOUNCE_MS);
};

const isWorkflowChange = (method, path) => {
  if (!MUTATING.has(method)) return false;
  if (SKIP_RX.test(path)) return false;
  return method === 'DELETE' || WORKFLOW_ACTION_RX.test(path);
};

module.exports = function approvalChangeBroadcast(req, res, next) {
  const path = String(req.originalUrl || req.url || '').split('?')[0];
  if (!isWorkflowChange(req.method, path)) return next();
  res.on('finish', () => {
    if (res.statusCode < 400) scheduleBroadcast();
  });
  return next();
};

module.exports.isWorkflowChange = isWorkflowChange;

/**
 * Workshop work order ↔ ERP Cash Approval link.
 * A work order waiting in 'approval' follows its Cash Approval:
 *   CEO approved (Pending Finance and later) → 'approved'
 *   Rejected / Cancelled                     → 'rejected' (a revised estimate raises a new Cash Approval)
 *   resubmitted after a rejection            → back to 'approval'
 * Called from the CashApproval post-save hook and again when work orders are read (covers updateOne writes).
 */
const mongoose = require('mongoose');

const CA_APPROVED = ['Pending Finance', 'Finance Authority Approved', 'Advance Issued', 'Evidence Submitted',
  'Payment Settled', 'Sent to Procurement', 'Completed'];
const CA_REJECTED = ['Rejected', 'Cancelled'];

function caOutcome(ca) {
  if (!ca) return null;
  if (CA_APPROVED.includes(ca.status)) return 'approved';
  if (CA_REJECTED.includes(ca.status) || ca.departmentApprovalStatus === 'Rejected') return 'rejected';
  return 'approval';
}

/** Short wording for the work order screen. */
function caStageText(ca) {
  if (!ca) return '';
  if (ca.status === 'Pending Approval' && ca.departmentApprovalStatus === 'Rejected') return 'Rejected by Manager / HOD';
  if (ca.status === 'Pending Approval') return 'Waiting for Manager / HOD';
  if (/Audit/.test(ca.status)) return ca.status.startsWith('Returned') ? 'Returned by Audit' : 'With Audit';
  if (/CEO/.test(ca.status)) return ca.status.startsWith('Returned') ? 'Returned by CEO Office' : 'With CEO Office';
  if (CA_APPROVED.includes(ca.status)) return `Approved · ${ca.status}`;
  return ca.status;
}

/** Bring the work order linked to this Cash Approval in line with it. Returns true when it changed. */
async function syncFromCashApproval(ca, { workOrder } = {}) {
  if (!ca?.workshopWorkOrder && !workOrder) return false;
  const WorkOrder = mongoose.model('WorkshopWorkOrder');
  const wo = workOrder || await WorkOrder.findById(ca.workshopWorkOrder);
  if (!wo || String(wo.cashApproval || '') !== String(ca._id)) return false;

  let changed = false;
  if (wo.approval?.status !== ca.status) {
    wo.set('approval.status', ca.status);
    changed = true;
  }
  if (['approval', 'approved', 'rejected'].includes(wo.stage)) {
    const outcome = caOutcome(ca);
    if (outcome && outcome !== wo.stage) {
      const last = (ca.workflowHistory || [])[ca.workflowHistory.length - 1];
      if (outcome === 'approved') {
        wo.set('approval.amount', Number(ca.totalAmount) || 0);
        wo.set('approval.date', last?.changedAt || new Date());
        wo.set('approval.remarks', last?.comments || '');
        wo.history.push({ date: new Date(), stage: 'approved', note: `Cash Approval ${ca.caNumber} approved by CEO — PKR ${Math.round(Number(ca.totalAmount) || 0).toLocaleString('en-PK')}`, by: 'ERP Cash Approval' });
      } else if (outcome === 'rejected') {
        wo.set('approval.amount', 0);
        wo.set('approval.date', last?.changedAt || new Date());
        wo.set('approval.remarks', last?.comments || '');
        wo.history.push({ date: new Date(), stage: 'rejected', note: `Cash Approval ${ca.caNumber} ${ca.status === 'Cancelled' ? 'cancelled' : 'rejected'}${last?.comments ? `: ${last.comments}` : ''}`, by: 'ERP Cash Approval' });
      } else {
        wo.history.push({ date: new Date(), stage: 'approval', note: `Cash Approval ${ca.caNumber} resubmitted`, by: 'ERP Cash Approval' });
      }
      wo.stage = outcome;
      changed = true;
    }
  }
  if (changed) await wo.save();
  return changed;
}

/** Lazy sync for a list of work orders (cheap: one query for their open Cash Approvals). */
async function syncWorkOrders(list) {
  const waiting = list.filter((w) => w.cashApproval && ['approval', 'approved', 'rejected'].includes(w.stage));
  if (!waiting.length) return false;
  const CashApproval = mongoose.model('CashApproval');
  const cas = await CashApproval.find({ _id: { $in: waiting.map((w) => w.cashApproval) } })
    .select('caNumber status departmentApprovalStatus totalAmount workflowHistory workshopWorkOrder').lean();
  const byId = Object.fromEntries(cas.map((c) => [String(c._id), c]));
  let any = false;
  for (const w of waiting) {
    const ca = byId[String(w.cashApproval)];
    if (!ca) continue;
    if (w.approval?.status === ca.status && caOutcome(ca) === w.stage) continue;
    const doc = w instanceof mongoose.Document ? w : await mongoose.model('WorkshopWorkOrder').findById(w._id);
    if (doc && await syncFromCashApproval(ca, { workOrder: doc })) any = true;
  }
  return any;
}

module.exports = { CA_APPROVED, CA_REJECTED, caOutcome, caStageText, syncFromCashApproval, syncWorkOrders };

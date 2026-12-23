/**
 * Usman Solar purchase orders (Dec 2026):
 *  - they do not go to the Audit department: after the approval authorities the PO goes to the CEO Secretariat,
 *    and a PO sent back from Procurement with its GRN goes straight to Finance;
 *  - the COO's signature is not needed: the step is closed as skipped, with no signature. Other companies keep it.
 * Company found by name; USMAN_SOLAR_COMPANY_ID in the environment overrides it.
 */
const mongoose = require('mongoose');

let cached = null;

const getUsmanSolarCompanyId = async () => {
  if (cached) return cached;
  const fromEnv = String(process.env.USMAN_SOLAR_COMPANY_ID || '').trim();
  if (fromEnv && mongoose.Types.ObjectId.isValid(fromEnv)) {
    cached = new mongoose.Types.ObjectId(fromEnv);
    return cached;
  }
  const PlacementCompany = require('../models/hr/Company');
  const co = await PlacementCompany.findOne({ name: { $regex: /^\s*usman\s+solar\b/i } }).select('_id').lean();
  if (co?._id) cached = co._id;
  return cached;
};

/** The PO's company, else its indent's company, is Usman Solar */
const isUsmanSolarPO = async (po) => {
  if (!po) return false;
  let companyId = po.companyId?._id || po.companyId;
  if (!companyId && po.indent) {
    const Indent = require('../models/general/Indent');
    const indent = await Indent.findById(po.indent._id || po.indent).select('companyId').lean();
    companyId = indent?.companyId;
  }
  if (!companyId) return false;
  const usmanId = await getUsmanSolarCompanyId();
  return Boolean(usmanId) && String(companyId) === String(usmanId);
};

/** Audit queue status → where an Usman Solar PO goes instead */
const AUDIT_SKIP_TO = { 'Pending Audit': 'Send to CEO Office', 'Sent to Audit': 'Sent to Finance' };
const NOTE = {
  'Send to CEO Office': 'Audit not required for Usman Solar — sent to CEO Secretariat',
  'Sent to Finance': 'Audit not required for Usman Solar — sent to Finance'
};
// The system's own wording for the audit step; a comment typed by the approver is kept
const DEFAULT_AUDIT_TEXT = /pre-audit|sent to audit/i;

/**
 * PO just moved into an audit queue: move it on instead. Mutates `po`, no audit signature is recorded.
 * @returns {Promise<boolean>} true when the audit step was skipped
 */
async function skipAuditOnPurchaseOrder(po) {
  const next = AUDIT_SKIP_TO[po?.status];
  if (!next || !(await isUsmanSolarPO(po))) return false;
  const from = po.status;
  const last = (po.workflowHistory || [])[(po.workflowHistory || []).length - 1];
  if (last && last.toStatus === from) {
    last.toStatus = next;
    const typed = String(last.comments || '').split('\n').filter((l) => l.trim() && !DEFAULT_AUDIT_TEXT.test(l));
    last.comments = [...typed, NOTE[next]].join('\n');
  } else {
    po.workflowHistory.push({ fromStatus: from, toStatus: next, changedBy: po.updatedBy || null, changedAt: new Date(), comments: NOTE[next], module: 'System' });
  }
  po.status = next;
  return true;
}

const COO_NOTE = 'COO approval not required for Usman Solar';
const COO_KEYS = ['chiefOperatingOfficer', 'verifiedBy']; // the same person, stored under the new and the old name

/**
 * PO in 'Pending Approval': close the unsigned COO step. When no other authority is left the PO moves on.
 * Mutates `po`. @returns {Promise<boolean>} true when the step was closed
 */
async function skipCooOnPurchaseOrder(po) {
  if (po?.status !== 'Pending Approval') return false;
  const auth = po.approvalAuthorities || {};
  if (!COO_KEYS.some((k) => String(auth[k] || '').trim()) || !(await isUsmanSolarPO(po))) return false;
  const { getRequiredAuthoritySlots, getApprovedAuthorityKeys } = require('./purchaseOrderAuthority');
  const slots = await getRequiredAuthoritySlots(po.indent?._id || po.indent, auth, po.createdAt);
  const done = getApprovedAuthorityKeys(po.authorityApprovals);
  const pending = slots.filter((s) => COO_KEYS.includes(s.key) && !done.has(s.key));
  if (!pending.length) return false;
  const now = new Date();
  pending.forEach((s) => {
    po.authorityApprovals.push({ authorityKey: s.key, authorityLabel: s.label, approver: null, approvedAt: now, comments: COO_NOTE, skipped: true });
    done.add(s.key);
  });
  const allDone = slots.every((s) => done.has(s.key));
  if (allDone) po.status = 'Pending Audit'; // skipAuditOnPurchaseOrder moves it on from here
  po.workflowHistory.push({ fromStatus: 'Pending Approval', toStatus: po.status, changedBy: null, changedAt: now, comments: COO_NOTE, module: 'System' });
  return true;
}

/**
 * Pre-save hook. Audit: only when the status has just changed, so POs already waiting in Audit are left as they are.
 * COO: not on the very first save, so the history starts with "Created in Procurement" (that route saves twice).
 */
function attachUsmanSolarRules(schema) {
  schema.pre('save', async function usmanSolarRules(next) {
    try {
      if (!this.isNew) await skipCooOnPurchaseOrder(this);
      if (this.isModified('status') && AUDIT_SKIP_TO[this.status]) await skipAuditOnPurchaseOrder(this);
      next();
    } catch (err) {
      next(err);
    }
  });
}

module.exports = { getUsmanSolarCompanyId, isUsmanSolarPO, skipCooOnPurchaseOrder, skipAuditOnPurchaseOrder, attachUsmanSolarRules };

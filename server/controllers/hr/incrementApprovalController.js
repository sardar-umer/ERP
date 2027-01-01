/**
 * Increment Approval — batch of employee increments approved like New-Hiring Approval:
 *   Draft → Pending HOD HR → Pending Chairman → Forwarded to CEO → Approved by CEO
 * (The Sr Director step was removed in Jan 2027; older records keep that signature.)
 * Any stage can return it to the initiator (with observations); the CEO can also reject.
 * The initiator answers the observations and resubmits; it goes back to the stage that returned it.
 *
 * Phase 1: workflow only. Salaries are not changed here (Phase 3 applies approved increments).
 */
const mongoose = require('mongoose');
const IncrementApproval = require('../../models/hr/IncrementApproval');
const Employee = require('../../models/hr/Employee');
const EmployeeIncrement = require('../../models/hr/EmployeeIncrement');
const { tryAuthorize } = require('../../middleware/auth');
const { applyIncrementApproval } = require('../../services/incrementApprovalApply');
const {
  sameUserId,
  isExecutiveOverride,
  isDesignatedCeoApprover,
  canViewCeoForwardedQueue,
  isDevNewEmployeeSrDirectorApprover,
  resolveDesignatedCeoUserIds
} = require('../../utils/executiveAccess');
const {
  notifyApprovalAssigned,
  notifyDocumentOutcome,
  getActiveUserIdsByRoles
} = require('../../utils/approvalNotify');

const PAGE_URL = '/hr/increment-approvals';
const DOC_TYPE = 'Increment Approval';
const STAGES = IncrementApproval.STAGES; // HOD HR → Chairman → (Sr Director, older records only) → CEO

/** Each pending stage: who may act, what fields it signs, where approval sends it. */
const STAGE_CONFIG = {
  'Pending HOD HR': { label: 'HOD HR', assigned: 'assignedHod', prefix: 'hod', next: 'Pending Chairman' },
  'Pending Chairman': { label: 'Chairman Steering Committee', assigned: 'assignedChairman', prefix: 'chairman', next: 'Forwarded to CEO' },
  // Only for requests that were already waiting here when the step was removed
  'Pending Sr Director': { label: 'Sr Director', assigned: 'assignedSrDirector', prefix: 'srDirector', next: 'Forwarded to CEO' },
  'Forwarded to CEO': { label: 'CEO Secretariat', assigned: null, prefix: 'ceo', next: 'Approved by CEO' }
};

const EDITABLE_STATUSES = new Set(['Draft', 'Returned', 'Rejected by CEO']);
/** An employee may sit in only one open request at a time */
const OPEN_STATUSES = ['Draft', ...STAGES, 'Returned', 'Rejected by CEO'];

const actorUserId = (user) => String(user?.id || user?._id || '');
const isDeveloper = (user) => user?.email === 'developer@tovus.net' || user?.role === 'developer';
const userSignature = (user) =>
  (user?.firstName ? `${user.firstName} ${user.lastName || ''}`.trim() : user?.email || '');
const isInitiator = (record, user) => sameUserId(record.initiator?._id || record.initiator, actorUserId(user));

const optionalUserId = (value) => {
  if (value === undefined || value === null || value === '' || value === 'null' || value === 'undefined') return undefined;
  return mongoose.Types.ObjectId.isValid(String(value)) ? value : undefined;
};

const parseJsonField = (raw, fallback) => {
  if (typeof raw !== 'string') return raw === undefined ? fallback : raw;
  try { return JSON.parse(raw); } catch (e) { return fallback; }
};

const parseAmount = (v) => {
  if (v === null || v === undefined || v === '') return NaN;
  const n = Number(String(v).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : NaN;
};

/** Can this user act on the record's current stage? */
const canActOnStage = (record, user) => {
  const cfg = STAGE_CONFIG[record.workflowStatus];
  if (!cfg) return false;
  if (record.workflowStatus === 'Forwarded to CEO') return isDesignatedCeoApprover(user);
  const assigned = record[cfg.assigned];
  if (record.workflowStatus === 'Pending Sr Director' && isDevNewEmployeeSrDirectorApprover(user)) return true;
  // Only the assigned approver acts; with nobody assigned, an admin/developer can
  if (!assigned) return isExecutiveOverride(user);
  return sameUserId(assigned._id || assigned, actorUserId(user));
};

/** Is the user part of this record (initiator, an approver now or before)? */
const isParticipant = (record, user) => {
  const uid = actorUserId(user);
  const fields = [
    'initiator', 'assignedHod', 'assignedChairman', 'assignedSrDirector',
    'hodApprovedBy', 'chairmanApprovedBy', 'srDirectorApprovedBy', 'ceoApprovedBy'
  ];
  return fields.some((f) => record[f] && sameUserId(record[f]._id || record[f], uid));
};

/**
 * Salary data: visible to HR users (HR module access), executives, the CEO queue,
 * and anyone who is part of the record. Drafts only to their initiator (and developer).
 */
const canSeeRecord = async (record, req) => {
  const user = req.user;
  if (!record) return false;
  if (record.workflowStatus === 'Draft') return isInitiator(record, user) || isDeveloper(user);
  if (isParticipant(record, user) || isExecutiveOverride(user)) return true;
  if (record.workflowStatus === 'Forwarded to CEO' && canViewCeoForwardedQueue(user)) return true;
  return tryAuthorize(req, 'hr_manager');
};

const populateRecord = (query) =>
  query
    .populate('initiator', 'firstName lastName email')
    .populate('assignedHod', 'firstName lastName email')
    .populate('assignedChairman', 'firstName lastName email')
    .populate('assignedSrDirector', 'firstName lastName email')
    .populate('hodApprovedBy', 'firstName lastName email')
    .populate('chairmanApprovedBy', 'firstName lastName email')
    .populate('srDirectorApprovedBy', 'firstName lastName email')
    .populate('ceoApprovedBy', 'firstName lastName email')
    .populate('returnObservations.addedBy', 'firstName lastName email')
    .populate('returnedBy', 'firstName lastName email');

/* ------------------------------------------------------------------ */
/* Employee snapshot (columns of the approval sheet)                   */
/* ------------------------------------------------------------------ */

const EMPLOYEE_SNAPSHOT_FIELDS =
  'employeeId firstName lastName joiningDate salary placementDesignation placementDepartment placementProject department position';

const populateEmployeeSnapshot = (query) =>
  query
    .select(EMPLOYEE_SNAPSHOT_FIELDS)
    .populate('placementDesignation', 'title')
    .populate('placementDepartment', 'name')
    .populate('placementProject', 'name')
    .populate('department', 'name')
    .populate('position', 'title')
    .lean();

/** Latest approved/implemented increment per employee */
const latestIncrementsFor = async (employeeIds) => {
  if (!employeeIds.length) return new Map();
  const rows = await EmployeeIncrement.aggregate([
    { $match: { employee: { $in: employeeIds }, status: { $in: ['approved', 'implemented'] }, isActive: { $ne: false } } },
    { $sort: { effectiveDate: -1, createdAt: -1 } },
    { $group: { _id: '$employee', last: { $first: '$$ROOT' } } }
  ]);
  return new Map(rows.map((r) => [String(r._id), r.last]));
};

const snapshotFromEmployee = (emp, lastInc) => ({
  employee: emp._id,
  employeeCode: String(emp.employeeId || ''),
  name: `${emp.firstName || ''} ${emp.lastName || ''}`.trim(),
  designation: emp.placementDesignation?.title || emp.position?.title || '',
  department: emp.placementDepartment?.name || emp.department?.name || '',
  project: emp.placementProject?.name || '',
  dateOfJoining: emp.joiningDate || undefined,
  lastIncrementDate: lastInc?.effectiveDate || undefined,
  lastIncrementAmount: lastInc ? Number(lastInc.incrementAmount) || 0 : undefined,
  currentGross: Number(emp.salary?.gross) || 0
});

/** Build snapshot rows for the given employee ids (order kept). */
const buildSnapshots = async (employeeIds) => {
  const ids = employeeIds.map((id) => new mongoose.Types.ObjectId(String(id)));
  const [emps, lastMap] = await Promise.all([
    populateEmployeeSnapshot(Employee.find({ _id: { $in: ids } })),
    latestIncrementsFor(ids)
  ]);
  const byId = new Map(emps.map((e) => [String(e._id), e]));
  return employeeIds.map((id) => {
    const emp = byId.get(String(id));
    return emp ? snapshotFromEmployee(emp, lastMap.get(String(id))) : null;
  });
};

/**
 * Turn the rows sent by the form into saved lines.
 * The employee columns always come from the database; only proposedGross and remarks are typed.
 */
const buildLines = async (rawRows, excludeRecordId) => {
  const rows = Array.isArray(rawRows) ? rawRows : [];
  if (!rows.length) return { error: 'Add at least one employee.' };

  const ids = rows.map((r) => String(r?.employee?._id || r?.employee || r?.employeeObjectId || ''));
  const badIdx = ids.findIndex((id) => !mongoose.Types.ObjectId.isValid(id));
  if (badIdx >= 0) return { error: `Row ${badIdx + 1}: select an employee.` };

  const seen = new Set();
  for (let i = 0; i < ids.length; i += 1) {
    if (seen.has(ids[i])) return { error: `Row ${i + 1}: this employee is already in the list.` };
    seen.add(ids[i]);
  }

  const snaps = await buildSnapshots(ids);
  const missing = snaps.findIndex((s) => !s);
  if (missing >= 0) return { error: `Row ${missing + 1}: employee not found.` };

  const lines = [];
  for (let i = 0; i < rows.length; i += 1) {
    const proposed = parseAmount(rows[i].proposedGross);
    const snap = snaps[i];
    if (!Number.isFinite(proposed) || proposed <= 0) {
      return { error: `Row ${i + 1} (${snap.name}): enter the after-increment monthly package.` };
    }
    if (proposed <= snap.currentGross) {
      return {
        error: `Row ${i + 1} (${snap.name}): after-increment package (${proposed.toLocaleString()}) must be more than the current package (${snap.currentGross.toLocaleString()}).`
      };
    }
    // Last increment: HR may type it (date + amount); otherwise it comes from Increment History
    const line = { ...snap, proposedGross: proposed, remarks: String(rows[i].remarks || '').trim() };
    if (Object.prototype.hasOwnProperty.call(rows[i], 'lastIncrementDate')) {
      const raw = rows[i].lastIncrementDate;
      if (raw === null || raw === '') line.lastIncrementDate = undefined;
      else {
        const d = new Date(raw);
        if (Number.isNaN(d.getTime())) return { error: `Row ${i + 1} (${snap.name}): last increment date is not a valid date.` };
        if (d.getTime() > Date.now()) return { error: `Row ${i + 1} (${snap.name}): last increment date cannot be in the future.` };
        line.lastIncrementDate = d;
      }
    }
    if (Object.prototype.hasOwnProperty.call(rows[i], 'lastIncrementAmount')) {
      const amt = parseAmount(rows[i].lastIncrementAmount);
      line.lastIncrementAmount = Number.isFinite(amt) && amt > 0 ? amt : undefined;
    }
    lines.push(line);
  }

  // Same employee may not be in another open request
  const clash = await IncrementApproval.findOne({
    _id: { $ne: excludeRecordId || null },
    workflowStatus: { $in: OPEN_STATUSES },
    'employees.employee': { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) }
  }).select('recordNumber workflowStatus employees.employee employees.name').lean();
  if (clash) {
    const hit = (clash.employees || []).find((e) => ids.includes(String(e.employee)));
    return {
      error: `${hit?.name || 'An employee'} is already in increment request ${clash.recordNumber} (${clash.workflowStatus}).`
    };
  }

  return { lines };
};

/* ------------------------------------------------------------------ */
/* Notifications                                                       */
/* ------------------------------------------------------------------ */

const notifyTransition = (record, actor) => {
  (async () => {
    const status = record.workflowStatus;
    const count = (record.employees || []).length;
    const base = {
      actor,
      docType: DOC_TYPE,
      docNumber: record.recordNumber || '',
      url: `${PAGE_URL}?open=${record._id}`,
      module: 'hr',
      entityId: record._id,
      entityType: 'IncrementApproval'
    };
    const line = `${count} employee${count === 1 ? '' : 's'} recommended for increment.`;
    const cfg = STAGE_CONFIG[status];

    if (cfg && cfg.assigned) {
      const assignee = record[cfg.assigned];
      if (!assignee) return;
      await notifyApprovalAssigned({
        ...base,
        recipientIds: [assignee._id || assignee],
        stageLabel: cfg.label,
        message: `${line} Waiting at: ${cfg.label}. Please review it in your approval queue.`
      });
      return;
    }
    if (status === 'Forwarded to CEO') {
      let ceoIds = await resolveDesignatedCeoUserIds().catch(() => []);
      if (!ceoIds.length) ceoIds = await getActiveUserIdsByRoles(['higher_management']);
      await notifyApprovalAssigned({
        ...base,
        recipientIds: ceoIds,
        stageLabel: cfg.label,
        message: `${line} Forwarded to CEO for final approval.`
      });
      return;
    }
    if (status === 'Approved by CEO') {
      await notifyDocumentOutcome({
        ...base,
        recipientIds: [record.initiator],
        outcome: 'final_approved',
        stageLabel: 'CEO Secretariat',
        remarks: record.ceoComments
      });
      return;
    }
    if (status === 'Returned' || status === 'Rejected by CEO') {
      await notifyDocumentOutcome({
        ...base,
        recipientIds: [record.initiator],
        outcome: status === 'Rejected by CEO' ? 'rejected' : 'returned',
        stageLabel: STAGE_CONFIG[record.returnedFromStatus]?.label || '',
        remarks: record.returnComments || record.rejectionComments
      });
    }
  })().catch((err) => console.warn('[IncrementApproval] notification failed:', err.message));
};

/* ------------------------------------------------------------------ */
/* Return / resubmit helpers                                           */
/* ------------------------------------------------------------------ */

const normalizeObservations = (observations, userId) =>
  (Array.isArray(observations) ? observations : [])
    .map((obs) => {
      const text = String(obs?.observation || obs?.text || (typeof obs === 'string' ? obs : '') || '').trim();
      if (!text) return null;
      const severity = String(obs?.severity || 'medium').toLowerCase();
      return {
        observation: text,
        severity: ['low', 'medium', 'high', 'critical'].includes(severity) ? severity : 'medium',
        addedBy: userId || undefined,
        addedAt: new Date(),
        resolved: false
      };
    })
    .filter(Boolean);

const userDisplayName = async (userId) => {
  if (!userId || !mongoose.Types.ObjectId.isValid(String(userId))) return '';
  const u = await mongoose.model('User').findById(userId).select('firstName lastName email').lean().catch(() => null);
  return u ? (`${u.firstName || ''} ${u.lastName || ''}`.trim() || u.email || '') : '';
};

/** Clear the approvals of the stage it goes back to and every later stage; keep earlier ones. */
const clearApprovalsFromStage = (record, fromStatus) => {
  const start = Math.max(0, STAGES.indexOf(fromStatus));
  STAGES.slice(start).forEach((st) => {
    const p = STAGE_CONFIG[st].prefix;
    record[`${p}ApprovedBy`] = undefined;
    record[`${p}ApprovedAt`] = undefined;
    record[`${p}Comments`] = undefined;
    record[`${p}Signature`] = undefined;
  });
};

const appendResubmissionHistory = async (record, { initiatorComment, responses, actorId, targetStatus }) => {
  const list = Array.isArray(responses) ? responses : [];
  const responseFor = (obs, idx) => {
    const id = obs?._id ? String(obs._id) : '';
    const hit = list.find((r) => id && String(r?.observationId || '') === id) || list.find((r) => Number(r?.index) === idx);
    return String(hit?.response || '').trim();
  };
  const returnedById = record.returnedBy?._id || record.returnedBy || null;
  const [returnedByName, resubmittedByName] = await Promise.all([
    userDisplayName(returnedById),
    userDisplayName(actorId)
  ]);
  record.resubmissionHistory.push({
    returnedFromStatus: record.returnedFromStatus || targetStatus || '',
    returnedBy: returnedById || undefined,
    returnedByName,
    returnedAt: record.returnedAt || undefined,
    returnComments: record.returnComments || record.rejectionComments || '',
    observations: (record.returnObservations || [])
      .filter((o) => String(o?.observation || '').trim())
      .map((o, idx) => ({ observation: o.observation, severity: o.severity || 'medium', response: responseFor(o, idx) })),
    initiatorComment,
    resubmittedBy: actorId || undefined,
    resubmittedByName,
    resubmittedAt: new Date(),
    resubmittedTo: targetStatus
  });
};

const clearReturnFeedback = (record) => {
  record.set('returnedFromStatus', undefined);
  record.returnComments = '';
  record.rejectionComments = '';
  record.returnObservations = [];
  record.set('returnedBy', undefined);
  record.set('returnedAt', undefined);
};

const sendReturned = async (res, record) => {
  const populated = await populateRecord(IncrementApproval.findById(record._id));
  return res.status(200).json({ success: true, data: populated });
};

const fail = (res, status, error) => res.status(status).json({ success: false, error });

/* ------------------------------------------------------------------ */
/* Handlers                                                            */
/* ------------------------------------------------------------------ */

/** GET /employee-snapshot/:employeeId — fills the row when HR picks an employee */
exports.getEmployeeSnapshot = async (req, res) => {
  try {
    const { employeeId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(employeeId)) return fail(res, 400, 'Invalid employee');
    const [snap] = await buildSnapshots([employeeId]);
    if (!snap) return fail(res, 404, 'Employee not found');
    const open = await IncrementApproval.findOne({
      workflowStatus: { $in: OPEN_STATUSES },
      'employees.employee': new mongoose.Types.ObjectId(employeeId),
      _id: { $ne: optionalUserId(req.query.excludeId) || null }
    }).select('recordNumber workflowStatus').lean();
    res.json({ success: true, data: { ...snap, openRequest: open || null } });
  } catch (error) {
    console.error('IncrementApproval snapshot:', error);
    fail(res, 500, 'Server Error');
  }
};

exports.createRecord = async (req, res) => {
  try {
    const effectiveDate = req.body.effectiveDate ? new Date(req.body.effectiveDate) : null;
    if (!effectiveDate || Number.isNaN(effectiveDate.getTime())) return fail(res, 400, 'Effective date is required.');

    const wantsSubmit = req.body.submit === true || req.body.submit === 'true';
    if (wantsSubmit && !optionalUserId(req.body.assignedHod)) return fail(res, 400, 'Select the HOD HR approver before submitting.');

    const { lines, error } = await buildLines(parseJsonField(req.body.employees, []), null);
    if (error) return fail(res, 400, error);

    const record = new IncrementApproval({
      effectiveDate,
      description: String(req.body.description || '').trim(),
      employees: lines,
      requesterSignature: req.body.requesterSignature || userSignature(req.user),
      assignedHod: optionalUserId(req.body.assignedHod),
      assignedChairman: optionalUserId(req.body.assignedChairman),
      workflowStatus: 'Draft',
      initiator: actorUserId(req.user)
    });
    await record.save();

    // "Save & submit" in one go
    if (wantsSubmit) {
      record.workflowStatus = 'Pending HOD HR';
      record.initiatedAt = new Date();
      await record.save();
      notifyTransition(record, req.user);
    }
    const populated = await populateRecord(IncrementApproval.findById(record._id));
    res.status(201).json({ success: true, data: populated });
  } catch (error) {
    console.error('IncrementApproval create:', error);
    fail(res, 500, error.name === 'ValidationError' ? error.message : 'Server Error');
  }
};

exports.updateRecord = async (req, res) => {
  try {
    const record = await IncrementApproval.findById(req.params.id);
    if (!record) return fail(res, 404, 'Record not found');

    const status = record.workflowStatus;
    const dev = isDeveloper(req.user);
    const mine = isInitiator(record, req.user);

    if (status === 'Approved by CEO') return fail(res, 400, 'An approved increment request cannot be changed.');
    if (!EDITABLE_STATUSES.has(status) && !(status === 'Pending HOD HR' && (mine || dev))) {
      return fail(res, 400, 'This request is in approval. It can be edited only after it is returned.');
    }
    if (!mine && !dev) return fail(res, 403, 'Only the person who raised this request can edit it.');

    if (req.body.employees !== undefined) {
      const { lines, error } = await buildLines(parseJsonField(req.body.employees, []), record._id);
      if (error) return fail(res, 400, error);
      record.employees = lines;
    }
    if (req.body.effectiveDate !== undefined) {
      const d = new Date(req.body.effectiveDate);
      if (Number.isNaN(d.getTime())) return fail(res, 400, 'Effective date is required.');
      record.effectiveDate = d;
    }
    if (req.body.description !== undefined) record.description = String(req.body.description || '').trim();
    ['assignedHod', 'assignedChairman'].forEach((f) => {
      if (req.body[f] !== undefined) record[f] = optionalUserId(req.body[f]) || null;
    });

    const wantsSubmit = req.body.submit === true || req.body.submit === 'true';
    if (status === 'Returned' || status === 'Rejected by CEO') {
      // Resubmit goes back to the stage that returned it
      // Returned by the removed Sr Director step: goes on to the CEO
      const from = record.returnedFromStatus === 'Pending Sr Director' ? 'Forwarded to CEO' : record.returnedFromStatus;
      const target = STAGES.includes(from)
        ? from
        : (status === 'Rejected by CEO' ? 'Forwarded to CEO' : 'Pending HOD HR');
      if (wantsSubmit) {
        const initiatorComment = String(req.body.resubmitComment || '').trim();
        if (!initiatorComment) return fail(res, 400, 'Please add your comment on the observations before resubmitting.');
        await appendResubmissionHistory(record, {
          initiatorComment,
          responses: parseJsonField(req.body.observationResponses, []),
          actorId: actorUserId(req.user),
          targetStatus: target
        });
        clearApprovalsFromStage(record, target);
        record.workflowStatus = target;
        clearReturnFeedback(record);
      }
    } else if (status === 'Draft' && wantsSubmit) {
      if (!record.assignedHod) return fail(res, 400, 'Select the HOD HR approver before submitting.');
      record.workflowStatus = 'Pending HOD HR';
      record.initiatedAt = new Date();
    }

    await record.save();
    if (record.workflowStatus !== status) notifyTransition(record, req.user);
    return sendReturned(res, record);
  } catch (error) {
    console.error('IncrementApproval update:', error);
    fail(res, 500, error.name === 'ValidationError' ? error.message : 'Server Error');
  }
};

exports.submitDraft = async (req, res) => {
  try {
    const record = await IncrementApproval.findById(req.params.id);
    if (!record) return fail(res, 404, 'Record not found');
    if (record.workflowStatus !== 'Draft') return fail(res, 400, 'Only a draft can be submitted.');
    if (!isInitiator(record, req.user) && !isDeveloper(req.user)) {
      return fail(res, 403, 'Only the person who raised this request can submit it.');
    }
    if (!record.assignedHod) return fail(res, 400, 'Select the HOD HR approver before submitting.');
    // Refresh the employee columns so approvers see today's figures
    const { lines, error } = await buildLines(
      record.employees.map((l) => ({
        employee: l.employee,
        proposedGross: l.proposedGross,
        remarks: l.remarks,
        lastIncrementDate: l.lastIncrementDate || '',
        lastIncrementAmount: l.lastIncrementAmount ?? ''
      })),
      record._id
    );
    if (error) return fail(res, 400, error);
    record.employees = lines;
    record.workflowStatus = 'Pending HOD HR';
    record.initiatedAt = new Date();
    await record.save();
    notifyTransition(record, req.user);
    return sendReturned(res, record);
  } catch (error) {
    console.error('IncrementApproval submit:', error);
    fail(res, 500, 'Server Error');
  }
};

exports.deleteRecord = async (req, res) => {
  try {
    const record = await IncrementApproval.findById(req.params.id);
    if (!record) return fail(res, 404, 'Record not found');
    if (!['Draft', 'Pending HOD HR', 'Returned', 'Rejected by CEO'].includes(record.workflowStatus)) {
      return fail(res, 400, 'Only draft, returned, rejected, or not-yet-reviewed requests can be deleted.');
    }
    if (!isInitiator(record, req.user) && !isDeveloper(req.user) && !isExecutiveOverride(req.user)) {
      return fail(res, 403, 'Only the person who raised this request can delete it.');
    }
    await record.deleteOne();
    res.json({ success: true, data: {} });
  } catch (error) {
    console.error('IncrementApproval delete:', error);
    fail(res, 500, 'Server Error');
  }
};

exports.getRecords = async (req, res) => {
  try {
    const filter = {};
    if (req.query.status) filter.workflowStatus = { $in: String(req.query.status).split(',') };
    const all = await populateRecord(IncrementApproval.find(filter)).sort('-createdAt');
    const visible = [];
    for (const r of all) {
      // eslint-disable-next-line no-await-in-loop
      if (await canSeeRecord(r, req)) {
        const obj = r.toObject();
        obj.canAct = canActOnStage(r, req.user);
        obj.isInitiator = isInitiator(r, req.user);
        visible.push(obj);
      }
    }
    res.json({ success: true, count: visible.length, data: visible });
  } catch (error) {
    console.error('IncrementApproval list:', error);
    fail(res, 500, 'Server Error');
  }
};

exports.getRecordById = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return fail(res, 404, 'Record not found');
    const record = await populateRecord(IncrementApproval.findById(req.params.id));
    if (!record || !(await canSeeRecord(record, req))) return fail(res, 404, 'Record not found');
    const obj = record.toObject();
    obj.canAct = canActOnStage(record, req.user);
    obj.isInitiator = isInitiator(record, req.user);
    res.json({ success: true, data: obj });
  } catch (error) {
    console.error('IncrementApproval get:', error);
    fail(res, 500, 'Server Error');
  }
};

/** PUT /:id/approve — approves the current stage and moves it to the next */
exports.approve = async (req, res) => {
  try {
    const record = await IncrementApproval.findById(req.params.id);
    if (!record) return fail(res, 404, 'Record not found');
    const cfg = STAGE_CONFIG[record.workflowStatus];
    if (!cfg) return fail(res, 400, `This request is not waiting for approval (${record.workflowStatus}).`);
    if (!canActOnStage(record, req.user)) return fail(res, 403, `You are not the ${cfg.label} approver for this request.`);

    const p = cfg.prefix;
    record[`${p}ApprovedBy`] = actorUserId(req.user);
    record[`${p}ApprovedAt`] = new Date();
    record[`${p}Comments`] = String(req.body.comments || '').trim();
    record[`${p}Signature`] = req.body.signature || userSignature(req.user);
    record.workflowStatus = cfg.next;
    await record.save();

    // CEO's final approval puts the increments into effect (now, or on the effective date)
    if (record.workflowStatus === 'Approved by CEO') {
      try {
        await applyIncrementApproval(record._id, { actorId: actorUserId(req.user) });
      } catch (applyErr) {
        console.error('IncrementApproval apply after CEO approval:', applyErr);
        await IncrementApproval.updateOne({ _id: record._id }, { $set: { applyError: applyErr.message } });
      }
    }

    notifyTransition(record, req.user);
    return sendReturned(res, record);
  } catch (error) {
    console.error('IncrementApproval approve:', error);
    fail(res, 500, 'Server Error');
  }
};

/** PUT /:id/return — current stage sends it back to the initiator with observations */
exports.returnToInitiator = async (req, res) => {
  try {
    const record = await IncrementApproval.findById(req.params.id);
    if (!record) return fail(res, 404, 'Record not found');
    const fromStatus = record.workflowStatus;
    const cfg = STAGE_CONFIG[fromStatus];
    if (!cfg) return fail(res, 400, `This request is not waiting for approval (${fromStatus}).`);
    if (!canActOnStage(record, req.user)) return fail(res, 403, `You are not the ${cfg.label} approver for this request.`);

    const comments = String(req.body.comments || '').trim();
    const observations = normalizeObservations(req.body.observations, actorUserId(req.user));
    if (!comments && !observations.length) return fail(res, 400, 'Please write why you are returning it.');

    record.workflowStatus = 'Returned';
    record.returnedFromStatus = fromStatus;
    record.returnComments = comments;
    record.rejectionComments = comments;
    record.returnedBy = actorUserId(req.user);
    record.returnedAt = new Date();
    record.returnObservations = observations;
    record[`${cfg.prefix}Comments`] = comments;
    await record.save();
    notifyTransition(record, req.user);
    return sendReturned(res, record);
  } catch (error) {
    console.error('IncrementApproval return:', error);
    fail(res, 500, 'Server Error');
  }
};

/** PUT /:id/reject — CEO only; initiator may still answer and resubmit to the CEO */
exports.rejectByCEO = async (req, res) => {
  try {
    const record = await IncrementApproval.findById(req.params.id);
    if (!record) return fail(res, 404, 'Record not found');
    if (record.workflowStatus !== 'Forwarded to CEO') return fail(res, 400, 'Only a request at the CEO can be rejected.');
    if (!isDesignatedCeoApprover(req.user)) return fail(res, 403, 'Only the CEO can reject this request.');

    const comments = String(req.body.comments || '').trim();
    const observations = normalizeObservations(req.body.observations, actorUserId(req.user));
    if (!comments && !observations.length) return fail(res, 400, 'Please write why you are rejecting it.');

    record.workflowStatus = 'Rejected by CEO';
    record.returnedFromStatus = 'Forwarded to CEO';
    record.rejectionComments = comments;
    record.returnComments = comments;
    record.ceoComments = comments;
    record.returnedBy = actorUserId(req.user);
    record.returnedAt = new Date();
    record.returnObservations = observations;
    await record.save();
    notifyTransition(record, req.user);
    return sendReturned(res, record);
  } catch (error) {
    console.error('IncrementApproval reject:', error);
    fail(res, 500, 'Server Error');
  }
};

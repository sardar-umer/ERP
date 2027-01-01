const NonEmployeeRecord = require('../../models/hr/NonEmployeeRecord');
const Employee = require('../../models/hr/Employee');
const { validationResult } = require('express-validator');
const mongoose = require('mongoose');
const {
  sameUserId,
  isDevNewEmployeeSrDirectorApprover,
  resolveDesignatedCeoUserIds
} = require('../../utils/executiveAccess');
const {
  notifyApprovalAssigned,
  notifyDocumentOutcome,
  getActiveUserIdsByRoles
} = require('../../utils/approvalNotify');

const NEW_HIRING_URL = '/hr/non-employee-onboarding';
const NEW_HIRING_STAGE_LABELS = {
  'Pending HOD HR': 'HOD HR',
  'Pending AVP': 'AVP',
  'Pending Chairman': 'Chairman Steering Committee',
  'Pending Sr Director': 'Sr Director',
  'Forwarded to CEO': 'CEO Secretariat'
};

/**
 * Tell the next approver (or the initiator) where the record now stands.
 * Fire-and-forget: never delays or fails the HTTP response.
 */
const notifyNewHiringTransition = (record, actor) => {
  (async () => {
    const status = record.workflowStatus;
    const base = {
      actor,
      docType: 'New-Hiring Approval',
      docNumber: record.recordNumber || '',
      url: NEW_HIRING_URL,
      module: 'hr',
      entityId: record._id,
      entityType: 'NonEmployeeRecord'
    };
    const count = Array.isArray(record.employees) ? record.employees.length : 0;
    const candidatesLine = count ? `${count} candidate${count === 1 ? '' : 's'} recommended for hiring.` : '';

    const assignees = {
      'Pending HOD HR': record.assignedHod,
      'Pending AVP': record.assignedAvp,
      'Pending Chairman': record.assignedChairman,
      'Pending Sr Director': record.assignedSrDirector
    };

    if (Object.prototype.hasOwnProperty.call(assignees, status)) {
      if (!assignees[status]) return;
      await notifyApprovalAssigned({
        ...base,
        recipientIds: [assignees[status]],
        stageLabel: NEW_HIRING_STAGE_LABELS[status],
        message: [candidatesLine, `Waiting at: ${NEW_HIRING_STAGE_LABELS[status]}.`, 'Please review it in your approval queue.']
          .filter(Boolean).join(' ')
      });
      return;
    }

    if (status === 'Forwarded to CEO') {
      let ceoIds = await resolveDesignatedCeoUserIds().catch(() => []);
      if (!ceoIds.length) ceoIds = await getActiveUserIdsByRoles(['higher_management']);
      await notifyApprovalAssigned({
        ...base,
        recipientIds: ceoIds,
        stageLabel: NEW_HIRING_STAGE_LABELS[status],
        message: [candidatesLine, 'Forwarded to CEO for final approval.'].filter(Boolean).join(' ')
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
        stageLabel: NEW_HIRING_STAGE_LABELS[record.returnedFromStatus] || '',
        remarks: record.returnComments || record.rejectionComments
      });
    }
  })().catch((err) => console.warn('[NewHiring] notification failed:', err.message));
};

/** Store a web-friendly relative path under /uploads/... */
const toPublicUploadUrl = (file) => {
  if (!file) return '';
  if (file.filename) return `/uploads/non-employee-attachments/${file.filename}`;
  const abs = String(file.path || '').replace(/\\/g, '/');
  const marker = '/uploads/';
  const idx = abs.toLowerCase().lastIndexOf(marker);
  if (idx >= 0) return abs.slice(idx);
  return file.path || '';
};

const mapMulterFile = (f) => ({
  filename: f.filename,
  originalName: f.originalname,
  url: toPublicUploadUrl(f),
  uploadedAt: new Date()
});

/**
 * Split uploaded files into:
 * - record-level: fieldname `attachments`
 * - per employee row: `employeeAttachments_0`, `employeeAttachments_1`, …
 * - candidate photo per row: `employeePhoto_0`, `employeePhoto_1`, …
 */
const splitUploadedFiles = (files = []) => {
  const recordAttachments = [];
  const byEmployeeIndex = {};
  const photoByEmployeeIndex = {};
  (Array.isArray(files) ? files : []).forEach((f) => {
    if (!f) return;
    const field = String(f.fieldname || '');
    const rowMatch = /^employeeAttachments_(\d+)$/.exec(field);
    if (rowMatch) {
      const idx = Number(rowMatch[1]);
      if (!byEmployeeIndex[idx]) byEmployeeIndex[idx] = [];
      byEmployeeIndex[idx].push(mapMulterFile(f));
      return;
    }
    const photoMatch = /^employeePhoto_(\d+)$/.exec(field);
    if (photoMatch) {
      photoByEmployeeIndex[Number(photoMatch[1])] = toPublicUploadUrl(f);
      return;
    }
    if (field === 'attachments' || field === 'attachment') {
      recordAttachments.push(mapMulterFile(f));
    }
  });
  return { recordAttachments, byEmployeeIndex, photoByEmployeeIndex };
};

const applyEmployeePhotos = (employees, photoByEmployeeIndex) =>
  employees.map((emp, idx) => (
    photoByEmployeeIndex[idx] ? { ...emp, photo: photoByEmployeeIndex[idx] } : emp
  ));

const applyEmployeeRowAttachments = (employees, byEmployeeIndex) =>
  (Array.isArray(employees) ? employees : []).map((emp, idx) => {
    const incoming = byEmployeeIndex[idx] || [];
    if (!incoming.length) return emp;
    return {
      ...emp,
      attachments: [...(Array.isArray(emp.attachments) ? emp.attachments : []), ...incoming]
    };
  });

const optionalUserId = (value) => {
  if (value === undefined || value === null || value === '' || value === 'null' || value === 'undefined') {
    return undefined;
  }
  return value;
};

const actorUserId = (user) => String(user?.id || user?._id || '');

const canActAsAssignedOrDevSrDirector = (assignedField, user) => {
  if (!assignedField) return true;
  if (sameUserId(assignedField, actorUserId(user))) return true;
  return isDevNewEmployeeSrDirectorApprover(user);
};

const RESUBMITTABLE_STATUSES = new Set(['Returned', 'Rejected by CEO', 'Draft']);

/** FormData sends booleans as strings */
const isTruthyFlag = (v) => v === true || v === 'true' || v === '1';

/** Drafts are private to their initiator (developer sees all). */
const canSeeRecord = (record, user) => {
  if (!record || record.workflowStatus !== 'Draft') return true;
  if (user?.email === 'developer@tovus.net') return true;
  const initiatorId = String(record.initiator?._id || record.initiator || '');
  return Boolean(initiatorId && initiatorId === actorUserId(user));
};

const RESUBMIT_TARGET_STATUSES = new Set([
  'Pending HOD HR',
  'Pending AVP',
  'Pending Chairman',
  'Pending Sr Director',
  'Forwarded to CEO'
]);

const STAGE_ORDER = [
  'Pending HOD HR',
  'Pending AVP',
  'Pending Chairman',
  'Pending Sr Director',
  'Forwarded to CEO'
];

const EMPTY_STAGE_APPROVAL = {
  by: undefined,
  at: undefined,
  comments: undefined,
  sig: undefined
};

const readStageApprovals = (record) => ({
  hod: {
    by: record.hodApprovedBy,
    at: record.hodApprovedAt,
    comments: record.hodComments,
    sig: record.hodSignature
  },
  avp: {
    by: record.avpApprovedBy,
    at: record.avpApprovedAt,
    comments: record.avpComments,
    sig: record.avpSignature
  },
  chairman: {
    by: record.chairmanApprovedBy,
    at: record.chairmanApprovedAt,
    comments: record.chairmanComments,
    sig: record.chairmanSignature
  },
  sr: {
    by: record.srDirectorApprovedBy,
    at: record.srDirectorApprovedAt,
    comments: record.srDirectorComments,
    sig: record.srDirectorSignature
  },
  ceo: {
    by: record.ceoApprovedBy,
    at: record.ceoApprovedAt,
    comments: record.ceoComments,
    sig: record.ceoSignature
  }
});

const writeStageApprovals = (record, snap) => {
  record.hodApprovedBy = snap.hod.by;
  record.hodApprovedAt = snap.hod.at;
  record.hodComments = snap.hod.comments;
  record.hodSignature = snap.hod.sig;
  record.avpApprovedBy = snap.avp.by;
  record.avpApprovedAt = snap.avp.at;
  record.avpComments = snap.avp.comments;
  record.avpSignature = snap.avp.sig;
  record.chairmanApprovedBy = snap.chairman.by;
  record.chairmanApprovedAt = snap.chairman.at;
  record.chairmanComments = snap.chairman.comments;
  record.chairmanSignature = snap.chairman.sig;
  record.srDirectorApprovedBy = snap.sr.by;
  record.srDirectorApprovedAt = snap.sr.at;
  record.srDirectorComments = snap.sr.comments;
  record.srDirectorSignature = snap.sr.sig;
  record.ceoApprovedBy = snap.ceo.by;
  record.ceoApprovedAt = snap.ceo.at;
  record.ceoComments = snap.ceo.comments;
  record.ceoSignature = snap.ceo.sig;
};

/**
 * On resubmit: keep every earlier authority's approval + signature.
 * Only clear the rejector's stage and any later stages.
 * Example: CEO return → keep HOD / AVP / Chairman / Sr Director; clear CEO only.
 */
const clearApprovalsFromStage = (record, fromStatus) => {
  const idx = STAGE_ORDER.indexOf(fromStatus);
  const start = idx < 0 ? 0 : idx;
  const snap = readStageApprovals(record);

  writeStageApprovals(record, {
    hod: start > 0 ? snap.hod : EMPTY_STAGE_APPROVAL,
    avp: start > 1 ? snap.avp : EMPTY_STAGE_APPROVAL,
    chairman: start > 2 ? snap.chairman : EMPTY_STAGE_APPROVAL,
    sr: start > 3 ? snap.sr : EMPTY_STAGE_APPROVAL,
    ceo: start > 4 ? snap.ceo : EMPTY_STAGE_APPROVAL
  });
};

const normalizeReturnObservations = (observations, userId) => {
  const list = Array.isArray(observations) ? observations : [];
  return list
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
};

const userDisplayName = async (userId) => {
  if (!userId || !mongoose.Types.ObjectId.isValid(String(userId))) return '';
  try {
    const u = await mongoose.model('User').findById(userId).select('firstName lastName email').lean();
    if (!u) return '';
    return `${u.firstName || ''} ${u.lastName || ''}`.trim() || u.email || '';
  } catch (e) {
    return '';
  }
};

/** Parse per-observation responses sent by the form (JSON string or array). */
const parseObservationResponses = (raw) => {
  let list = raw;
  if (typeof raw === 'string') {
    try { list = JSON.parse(raw); } catch (e) { list = []; }
  }
  return Array.isArray(list) ? list : [];
};

/**
 * Snapshot the current return feedback + initiator's reply into resubmissionHistory.
 * Must run before return fields are cleared.
 */
const appendResubmissionHistory = async (record, { initiatorComment, responses, actorId, targetStatus }) => {
  const responseFor = (obs, idx) => {
    const id = obs?._id ? String(obs._id) : '';
    const hit = responses.find((r) => (id && String(r?.observationId || '') === id))
      || responses.find((r) => Number(r?.index) === idx);
    return String(hit?.response || '').trim();
  };
  const observations = (record.returnObservations || [])
    .filter((o) => String(o?.observation || '').trim())
    .map((o, idx) => ({
      observation: o.observation,
      severity: o.severity || 'medium',
      response: responseFor(o, idx)
    }));

  const returnedById = record.returnedBy?._id || record.returnedBy || null;
  const [returnedByName, resubmittedByName] = await Promise.all([
    userDisplayName(returnedById),
    userDisplayName(actorId)
  ]);

  if (!Array.isArray(record.resubmissionHistory)) record.resubmissionHistory = [];
  record.resubmissionHistory.push({
    returnedFromStatus: record.returnedFromStatus || targetStatus || '',
    returnedBy: returnedById || undefined,
    returnedByName,
    returnedAt: record.returnedAt || record.updatedAt || undefined,
    returnComments: record.returnComments || record.rejectionComments || '',
    observations,
    initiatorComment,
    resubmittedBy: actorId || undefined,
    resubmittedByName,
    resubmittedAt: new Date(),
    resubmittedTo: targetStatus
  });
};

const markReturnedToInitiator = (record, comments, fromStatus, { observations, userId } = {}) => {
  const target = RESUBMIT_TARGET_STATUSES.has(fromStatus) ? fromStatus : 'Pending HOD HR';
  record.workflowStatus = 'Returned';
  record.returnedFromStatus = target;
  record.returnComments = comments || '';
  record.rejectionComments = comments || record.rejectionComments || '';
  record.returnedBy = userId || undefined;
  record.returnedAt = new Date();
  const normalizedObs = normalizeReturnObservations(observations, userId);
  if (normalizedObs.length) {
    record.returnObservations = normalizedObs;
  }
  return record;
};

/**
 * Resolve where resubmit should go.
 * Prefer saved returnedFromStatus; otherwise infer from current status / approvals
 * (covers older returns that never persisted returnedFromStatus).
 */
const resolveResubmitTarget = (record, currentStatus, bodyHint) => {
  // The AVP and Sr Director stages no longer exist — anything returned from them resumes at the next one
  const skipRemoved = (st) => ({ 'Pending AVP': 'Pending Chairman', 'Pending Sr Director': 'Forwarded to CEO' }[st] || st);
  if (RESUBMIT_TARGET_STATUSES.has(record.returnedFromStatus)) {
    return skipRemoved(record.returnedFromStatus);
  }
  if (RESUBMIT_TARGET_STATUSES.has(bodyHint)) {
    return skipRemoved(bodyHint);
  }
  if (currentStatus === 'Rejected by CEO') {
    return 'Forwarded to CEO';
  }
  // Infer from furthest intact approval (CEO/Sr return leaves prior stage approvals)
  if (record.srDirectorApprovedBy || record.chairmanApprovedBy) return 'Forwarded to CEO';
  if (record.avpApprovedBy) return 'Pending Chairman';
  if (record.hodApprovedBy) return 'Pending Chairman';
  return 'Pending HOD HR';
};

/** Full populate used whenever initiator/CEO need to see approval authorities. */
const populateApprovalAuthorities = (query) =>
  query
    .populate('initiator', 'firstName lastName email')
    .populate('assignedHod', 'firstName lastName email')
    .populate('assignedSrDirector', 'firstName lastName email')
    .populate('assignedAvp', 'firstName lastName email')
    .populate('assignedChairman', 'firstName lastName email')
    .populate('hodApprovedBy', 'firstName lastName email')
    .populate('srDirectorApprovedBy', 'firstName lastName email')
    .populate('avpApprovedBy', 'firstName lastName email')
    .populate('chairmanApprovedBy', 'firstName lastName email')
    .populate('ceoApprovedBy', 'firstName lastName email')
    .populate('returnObservations.addedBy', 'firstName lastName email')
    .populate('returnedBy', 'firstName lastName email');

/** Older approved docs stored flat candidate fields; expose them as employees[] for all clients. */
const withEmployeesShape = (record) => {
  if (!record) return record;
  const obj = typeof record.toObject === 'function' ? record.toObject() : { ...record };
  if (Array.isArray(obj.employees) && obj.employees.length > 0) return obj;
  const hasLegacy = obj.firstName || obj.lastName || obj.name || obj.cnic || obj.role || obj.designation
    || obj.expectedWages != null || obj.currentPackageMonthly != null;
  if (!hasLegacy) return obj;
  obj.employees = [NonEmployeeRecord.normalizeEmployeeLine(obj)];
  return obj;
};

const isDeveloperUser = (user) => user?.role === 'developer' || user?.email === 'developer@tovus.net';

/** The ways the same 13-digit CNIC is written on employee profiles; passports only as typed. */
const idCardVariants = (cnic) => {
  const raw = String(cnic || '').trim();
  const digits = raw.replace(/[\s-]/g, '');
  if (!/^\d{13}$/.test(digits)) return raw.length >= 6 ? [raw] : [];
  return [...new Set([raw, digits, `${digits.slice(0, 5)}-${digits.slice(5, 12)}-${digits.slice(12)}`])];
};

/**
 * Candidates who already have an employee profile with a photo get it as `profilePhoto`
 * (matched by CNIC, for display only: it is not saved on the record).
 */
const withProfilePhotos = async (records) => {
  const list = records.map(withEmployeesShape);
  const rows = list.flatMap((r) => (Array.isArray(r?.employees) ? r.employees : []));
  const variants = [...new Set(rows.filter((e) => !e.photo && !e.photoHidden).flatMap((e) => idCardVariants(e.cnic)))];
  if (!variants.length) return list;
  try {
    const profiles = await Employee.find({ idCard: { $in: variants }, profileImage: { $nin: [null, ''] } })
      .setOptions({ includeUnapproved: true })
      .select('idCard profileImage')
      .sort({ createdAt: 1 }) // the newest profile wins
      .lean();
    const photoByIdCard = new Map(profiles.map((p) => [String(p.idCard).trim(), p.profileImage]));
    rows.forEach((e) => {
      if (e.photo || e.photoHidden) return;
      const hit = idCardVariants(e.cnic).find((v) => photoByIdCard.has(v));
      if (hit) e.profilePhoto = photoByIdCard.get(hit);
    });
  } catch (error) {
    // A missing photo must never stop the record from opening
    console.error('Error loading candidate profile photos:', error);
  }
  return list;
};

exports.createRecord = async (req, res) => {
  try {
    const { employees, assignedHod, assignedAvp, assignedChairman } = req.body;
    
    // Support legacy client sending a stringified employees array in FormData
    let parsedEmployees = employees;
    if (typeof employees === 'string') {
      try {
        parsedEmployees = JSON.parse(employees);
      } catch (e) {
        parsedEmployees = [];
      }
    }

    const autoSignature = req.body.requesterSignature || (req.user.firstName ? `${req.user.firstName} ${req.user.lastName || ''}`.trim() : req.user.email);

    const { recordAttachments, byEmployeeIndex, photoByEmployeeIndex } = splitUploadedFiles(req.files);
    let normalizedEmployees = (Array.isArray(parsedEmployees) ? parsedEmployees : [])
      .map((e) => NonEmployeeRecord.normalizeEmployeeLine(e));
    normalizedEmployees = applyEmployeePhotos(
      applyEmployeeRowAttachments(normalizedEmployees, byEmployeeIndex),
      photoByEmployeeIndex
    );

    if (normalizedEmployees.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Add at least one candidate row.'
      });
    }

    const record = new NonEmployeeRecord({
      employees: normalizedEmployees,
      requesterSignature: autoSignature,
      assignedHod: optionalUserId(assignedHod),
      assignedAvp: optionalUserId(assignedAvp),
      assignedChairman: optionalUserId(assignedChairman),
      // New records start as Draft; the initiator submits them to HOD HR when ready
      workflowStatus: 'Draft',
      initiator: req.user.id,
      attachments: recordAttachments
    });

    await record.save();

    res.status(201).json({ success: true, data: record });
  } catch (error) {
    console.error('Error creating NonEmployeeRecord:', error);
    res.status(500).json({ success: false, error: 'Server Error' });
  }
};

exports.updateRecord = async (req, res) => {
  try {
    let record = await NonEmployeeRecord.findById(req.params.id);
    if (!record) {
      return res.status(404).json({ success: false, error: 'Record not found' });
    }
    
    const isDeveloper = req.user.email === 'developer@tovus.net';
    const actorId = actorUserId(req.user);
    const initiatorId = String(record.initiator?._id || record.initiator || '');
    const isInitiator = Boolean(actorId && initiatorId && actorId === initiatorId);
    const status = record.workflowStatus;

    if (!isDeveloper && status === 'Approved by CEO') {
      return res.status(400).json({ success: false, error: 'Cannot update an approved record' });
    }

    // After return/reject, only initiator (or developer) may edit and resubmit
    if (!isDeveloper && RESUBMITTABLE_STATUSES.has(status) && !isInitiator) {
      return res.status(403).json({ success: false, error: 'Only the initiator can edit and resubmit this record' });
    }

    // Mid-workflow: only initiator/developer can edit while still at first pending stage
    if (
      !isDeveloper
      && !RESUBMITTABLE_STATUSES.has(status)
      && status !== 'Pending HOD HR'
    ) {
      return res.status(400).json({
        success: false,
        error: 'Record is in approval. Wait for return/reject before editing.'
      });
    }

    if (!isDeveloper && status === 'Pending HOD HR' && !isInitiator) {
      return res.status(403).json({ success: false, error: 'Only the initiator can edit this record' });
    }

    const { employees, assignedHod, assignedAvp, assignedChairman } = req.body;
    
    let parsedEmployees = employees;
    if (typeof employees === 'string') {
      try {
        parsedEmployees = JSON.parse(employees);
      } catch (e) {
        parsedEmployees = record.employees;
      }
    }

    const { recordAttachments, byEmployeeIndex, photoByEmployeeIndex } = splitUploadedFiles(req.files);

    if (parsedEmployees) {
      let normalizedEmployees = (Array.isArray(parsedEmployees) ? parsedEmployees : [])
        .map((e) => NonEmployeeRecord.normalizeEmployeeLine(e));
      if (normalizedEmployees.length === 0) {
        return res.status(400).json({
          success: false,
          error: 'Add at least one candidate row.'
        });
      }
      normalizedEmployees = applyEmployeePhotos(
      applyEmployeeRowAttachments(normalizedEmployees, byEmployeeIndex),
      photoByEmployeeIndex
    );
      record.employees = normalizedEmployees;
    } else if (Object.keys(byEmployeeIndex).length || Object.keys(photoByEmployeeIndex).length) {
      // Files only (no employee JSON rewrite) — append onto existing rows by index
      const current = (record.employees || []).map((e) =>
        NonEmployeeRecord.normalizeEmployeeLine(typeof e.toObject === 'function' ? e.toObject() : e)
      );
      record.employees = applyEmployeePhotos(
        applyEmployeeRowAttachments(current, byEmployeeIndex),
        photoByEmployeeIndex
      );
    }

    if (recordAttachments.length) {
      record.attachments = [...(record.attachments || []), ...recordAttachments];
    }
    if (assignedHod !== undefined) record.assignedHod = optionalUserId(assignedHod) || null;
    if (assignedAvp !== undefined) record.assignedAvp = optionalUserId(assignedAvp) || null;
    if (assignedChairman !== undefined) record.assignedChairman = optionalUserId(assignedChairman) || null;

    // Resubmit: send back to the authority who rejected/returned (not a fresh HOD cycle)
    // A Draft stays a Draft on save; it moves to HOD HR only when the initiator submits it
    const submitDraft = status === 'Draft' && isTruthyFlag(req.body.submit);
    if (status === 'Returned' || status === 'Rejected by CEO' || submitDraft) {
      const bodyHint = req.body.resubmitToStatus || req.body.returnedFromStatus;
      const targetStatus = resolveResubmitTarget(record, status, bodyHint);

      // After a return/reject the initiator must reply to the observations before resubmitting
      if (status === 'Returned' || status === 'Rejected by CEO') {
        const initiatorComment = String(req.body.resubmitComment || '').trim();
        if (!initiatorComment) {
          return res.status(400).json({
            success: false,
            error: 'Please add your comment on the observations before resubmitting.'
          });
        }
        await appendResubmissionHistory(record, {
          initiatorComment,
          responses: parseObservationResponses(req.body.observationResponses),
          actorId,
          targetStatus
        });
      }

      clearApprovalsFromStage(record, targetStatus);
      record.workflowStatus = targetStatus;
      record.set('returnedFromStatus', undefined);
      // Clear return feedback after successful resubmit
      record.returnComments = '';
      record.rejectionComments = '';
      record.returnObservations = [];
      record.set('returnedBy', undefined);
      record.set('returnedAt', undefined);
      if (req.body.requesterSignature) {
        record.requesterSignature = req.body.requesterSignature;
      }
    }

    await record.save();
    if (record.workflowStatus !== status) notifyNewHiringTransition(record, req.user);
    const populated = await populateApprovalAuthorities(NonEmployeeRecord.findById(record._id));
    res.status(200).json({ success: true, data: populated });
  } catch (error) {
    console.error('Error updating NonEmployeeRecord:', error);
    res.status(500).json({ success: false, error: 'Server Error' });
  }
};

/**
 * Developer only: change or remove one candidate's photo at any stage, even after approval.
 * With a file (`employeePhoto_0`) it is changed, without one it is removed. Nothing else on the record moves.
 */
exports.updateCandidatePhoto = async (req, res) => {
  try {
    if (!isDeveloperUser(req.user)) {
      return res.status(403).json({ success: false, error: 'Only the developer can change this photo' });
    }
    const record = await NonEmployeeRecord.findById(req.params.id);
    if (!record) return res.status(404).json({ success: false, error: 'Record not found' });

    const { employees = [] } = withEmployeesShape(record);
    const index = Number(req.params.index);
    if (!Number.isInteger(index) || !employees[index]) {
      return res.status(404).json({ success: false, error: 'Candidate not found' });
    }
    const photo = splitUploadedFiles(req.files).photoByEmployeeIndex[0] || '';
    if (req.method === 'PUT' && !photo) {
      return res.status(400).json({ success: false, error: 'Select a photo' });
    }

    const rows = employees.map((e, i) => NonEmployeeRecord.normalizeEmployeeLine(
      i === index ? { ...e, photo, photoHidden: !photo } : e
    ));
    // Older approved records have no employees list yet, so theirs is written whole
    const set = record.employees?.length
      ? { [`employees.${index}.photo`]: photo, [`employees.${index}.photoHidden`]: !photo }
      : { employees: rows };
    await NonEmployeeRecord.updateOne({ _id: record._id }, { $set: set });

    const saved = await populateApprovalAuthorities(NonEmployeeRecord.findById(record._id));
    const [data] = await withProfilePhotos([saved]);
    return res.status(200).json({ success: true, data });
  } catch (error) {
    console.error('Error updating candidate photo:', error);
    return res.status(500).json({ success: false, error: 'Server Error' });
  }
};

// Initiator sends a Draft to HOD HR
exports.submitDraft = async (req, res) => {
  try {
    const record = await NonEmployeeRecord.findById(req.params.id);
    if (!record) {
      return res.status(404).json({ success: false, error: 'Record not found' });
    }
    if (record.workflowStatus !== 'Draft') {
      return res.status(400).json({ success: false, error: 'Only a Draft can be submitted' });
    }
    const isDeveloper = req.user.email === 'developer@tovus.net';
    const initiatorId = String(record.initiator || '');
    if (!isDeveloper && initiatorId !== actorUserId(req.user)) {
      return res.status(403).json({ success: false, error: 'Only the initiator can submit this draft' });
    }
    if (!Array.isArray(record.employees) || record.employees.length === 0) {
      return res.status(400).json({ success: false, error: 'Add at least one candidate row before submitting.' });
    }
    record.workflowStatus = 'Pending HOD HR';
    record.initiatedAt = new Date();
    await record.save();
    notifyNewHiringTransition(record, req.user);
    const populated = await populateApprovalAuthorities(NonEmployeeRecord.findById(record._id));
    res.status(200).json({ success: true, data: withEmployeesShape(populated) });
  } catch (error) {
    console.error('Error submitting NonEmployeeRecord draft:', error);
    res.status(500).json({ success: false, error: 'Server Error' });
  }
};

exports.deleteRecord = async (req, res) => {
  try {
    const record = await NonEmployeeRecord.findById(req.params.id);
    if (!record) {
      return res.status(404).json({ success: false, error: 'Record not found' });
    }
    
    if (
      record.workflowStatus !== 'Pending HOD HR'
      && record.workflowStatus !== 'Draft'
      && record.workflowStatus !== 'Returned'
      && record.workflowStatus !== 'Rejected by CEO'
    ) {
       return res.status(400).json({ success: false, error: 'Only pending, returned, or rejected records can be deleted' });
    }

    await record.deleteOne();
    res.status(200).json({ success: true, data: {} });
  } catch (error) {
    console.error('Error deleting NonEmployeeRecord:', error);
    res.status(500).json({ success: false, error: 'Server Error' });
  }
};

exports.getRecords = async (req, res) => {
  try {
    const all = await populateApprovalAuthorities(NonEmployeeRecord.find()).sort('-createdAt');
    const records = all.filter((r) => canSeeRecord(r, req.user));
    res.status(200).json({
      success: true,
      count: records.length,
      data: await withProfilePhotos(records)
    });
  } catch (error) {
    console.error('Error fetching NonEmployeeRecords:', error);
    res.status(500).json({ success: false, error: 'Server Error' });
  }
};

exports.getRecordById = async (req, res) => {
  try {
    const record = await populateApprovalAuthorities(NonEmployeeRecord.findById(req.params.id));
      
    if (!record || !canSeeRecord(record, req.user)) {
      return res.status(404).json({ success: false, error: 'Record not found' });
    }
    const [data] = await withProfilePhotos([record]);
    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error('Error fetching NonEmployeeRecord:', error);
    res.status(500).json({ success: false, error: 'Server Error' });
  }
};

exports.approveByHOD = async (req, res) => {
  try {
    const record = await NonEmployeeRecord.findById(req.params.id);
    if (!record) {
      return res.status(404).json({ success: false, error: 'Record not found' });
    }

    if (record.workflowStatus !== 'Pending HOD HR') {
      return res.status(400).json({ success: false, error: `Invalid status: ${record.workflowStatus}` });
    }

    if (record.assignedHod) {
      const assignedId = record.assignedHod._id ? record.assignedHod._id.toString() : record.assignedHod.toString();
      if (assignedId !== req.user.id) {
        return res.status(403).json({ success: false, error: 'You are not the assigned HOD for this record' });
      }
    }

    // AVP (Taj Fahad Farid) removed from the New-Hiring chain (Nov 2026): HOD HR → Chairman
    record.workflowStatus = 'Pending Chairman';
    record.hodApprovedBy = req.user.id;
    record.hodApprovedAt = Date.now();
    record.hodComments = req.body.comments || '';
    record.hodSignature = req.body.signature || (req.user.firstName ? `${req.user.firstName} ${req.user.lastName || ''}`.trim() : req.user.email);

    await record.save();
    notifyNewHiringTransition(record, req.user);
    res.status(200).json({ success: true, data: record });
  } catch (error) {
    console.error('Error in HOD approval:', error);
    res.status(500).json({ success: false, error: 'Server Error' });
  }
};

exports.rejectByHOD = async (req, res) => {
  try {
    const record = await NonEmployeeRecord.findById(req.params.id);
    if (!record) {
      return res.status(404).json({ success: false, error: 'Record not found' });
    }

    if (record.workflowStatus !== 'Pending HOD HR') {
      return res.status(400).json({ success: false, error: `Invalid status: ${record.workflowStatus}` });
    }

    if (record.assignedHod) {
      const assignedId = record.assignedHod._id ? record.assignedHod._id.toString() : record.assignedHod.toString();
      if (assignedId !== req.user.id) {
        return res.status(403).json({ success: false, error: 'You are not the assigned HOD for this record' });
      }
    }

    markReturnedToInitiator(record, req.body.comments || '', 'Pending HOD HR', {
      observations: req.body.observations,
      userId: req.user.id
    });
    record.hodComments = req.body.comments || '';

    await record.save();
    notifyNewHiringTransition(record, req.user);
    res.status(200).json({ success: true, data: record });
  } catch (error) {
    console.error('Error in HOD rejection:', error);
    res.status(500).json({ success: false, error: 'Server Error' });
  }
};

// Only for records that were already waiting at this stage when it was removed (Jan 2027)
exports.approveBySrDirector = async (req, res) => {
  try {
    const record = await NonEmployeeRecord.findById(req.params.id);
    if (!record) {
      return res.status(404).json({ success: false, error: 'Record not found' });
    }

    if (record.workflowStatus !== 'Pending Sr Director') {
      return res.status(400).json({ success: false, error: `Invalid status: ${record.workflowStatus}` });
    }

    if (!canActAsAssignedOrDevSrDirector(record.assignedSrDirector, req.user)) {
      return res.status(403).json({ success: false, error: 'You are not the assigned Sr Director for this record' });
    }

    record.workflowStatus = 'Forwarded to CEO';
    record.srDirectorApprovedBy = req.user.id;
    record.srDirectorApprovedAt = Date.now();
    record.srDirectorComments = req.body.comments || '';
    record.srDirectorSignature = req.body.signature
      || (req.user.firstName ? `${req.user.firstName} ${req.user.lastName || ''}`.trim() : req.user.email);

    await record.save();
    notifyNewHiringTransition(record, req.user);
    res.status(200).json({ success: true, data: record });
  } catch (error) {
    console.error('Error in Sr Director approval:', error);
    res.status(500).json({ success: false, error: 'Server Error' });
  }
};

exports.rejectBySrDirector = async (req, res) => {
  try {
    const record = await NonEmployeeRecord.findById(req.params.id);
    if (!record) {
      return res.status(404).json({ success: false, error: 'Record not found' });
    }

    if (record.workflowStatus !== 'Pending Sr Director') {
      return res.status(400).json({ success: false, error: `Invalid status: ${record.workflowStatus}` });
    }

    if (!canActAsAssignedOrDevSrDirector(record.assignedSrDirector, req.user)) {
      return res.status(403).json({ success: false, error: 'You are not the assigned Sr Director for this record' });
    }

    markReturnedToInitiator(record, req.body.comments || '', 'Pending Sr Director', {
      observations: req.body.observations,
      userId: req.user.id
    });
    record.srDirectorComments = req.body.comments || '';

    await record.save();
    notifyNewHiringTransition(record, req.user);
    res.status(200).json({ success: true, data: record });
  } catch (error) {
    console.error('Error in Sr Director rejection:', error);
    res.status(500).json({ success: false, error: 'Server Error' });
  }
};

exports.approveByAVP = async (req, res) => {
  try {
    const record = await NonEmployeeRecord.findById(req.params.id);
    if (!record) {
      return res.status(404).json({ success: false, error: 'Record not found' });
    }

    if (record.workflowStatus !== 'Pending AVP') {
      return res.status(400).json({ success: false, error: `Invalid status: ${record.workflowStatus}` });
    }

    if (record.assignedAvp) {
      const assignedId = record.assignedAvp._id ? record.assignedAvp._id.toString() : record.assignedAvp.toString();
      if (assignedId !== req.user.id) {
        return res.status(403).json({ success: false, error: 'You are not the assigned AVP for this record' });
      }
    }

    record.workflowStatus = 'Pending Chairman';
    record.avpApprovedBy = req.user.id;
    record.avpApprovedAt = Date.now();
    record.avpComments = req.body.comments || '';
    record.avpSignature = req.body.signature || (req.user.firstName ? `${req.user.firstName} ${req.user.lastName || ''}`.trim() : req.user.email);

    await record.save();
    notifyNewHiringTransition(record, req.user);
    res.status(200).json({ success: true, data: record });
  } catch (error) {
    console.error('Error in AVP approval:', error);
    res.status(500).json({ success: false, error: 'Server Error' });
  }
};

exports.rejectByAVP = async (req, res) => {
  try {
    const record = await NonEmployeeRecord.findById(req.params.id);
    if (!record) {
      return res.status(404).json({ success: false, error: 'Record not found' });
    }

    if (record.workflowStatus !== 'Pending AVP') {
      return res.status(400).json({ success: false, error: `Invalid status: ${record.workflowStatus}` });
    }

    if (record.assignedAvp) {
      const assignedId = record.assignedAvp._id ? record.assignedAvp._id.toString() : record.assignedAvp.toString();
      if (assignedId !== req.user.id) {
        return res.status(403).json({ success: false, error: 'You are not the assigned AVP for this record' });
      }
    }

    markReturnedToInitiator(record, req.body.comments || '', 'Pending AVP', {
      observations: req.body.observations,
      userId: req.user.id
    });
    record.avpComments = req.body.comments || '';

    await record.save();
    notifyNewHiringTransition(record, req.user);
    res.status(200).json({ success: true, data: record });
  } catch (error) {
    console.error('Error in AVP rejection:', error);
    res.status(500).json({ success: false, error: 'Server Error' });
  }
};

exports.approveByChairman = async (req, res) => {
  try {
    const record = await NonEmployeeRecord.findById(req.params.id);
    if (!record) {
      return res.status(404).json({ success: false, error: 'Record not found' });
    }

    if (record.workflowStatus !== 'Pending Chairman') {
      return res.status(400).json({ success: false, error: `Invalid status: ${record.workflowStatus}` });
    }

    if (record.assignedChairman) {
      const assignedId = record.assignedChairman._id ? record.assignedChairman._id.toString() : record.assignedChairman.toString();
      if (assignedId !== req.user.id) {
        return res.status(403).json({ success: false, error: 'You are not the assigned Chairman for this record' });
      }
    }

    // Sr Director was removed from the chain (Jan 2027): the Chairman's approval goes straight to the CEO
    record.workflowStatus = 'Forwarded to CEO';
    record.chairmanApprovedBy = req.user.id;
    record.chairmanApprovedAt = Date.now();
    record.chairmanComments = req.body.comments || '';
    record.chairmanSignature = req.body.signature || (req.user.firstName ? `${req.user.firstName} ${req.user.lastName || ''}`.trim() : req.user.email);

    await record.save();
    notifyNewHiringTransition(record, req.user);
    res.status(200).json({ success: true, data: record });
  } catch (error) {
    console.error('Error in Chairman approval:', error);
    res.status(500).json({ success: false, error: 'Server Error' });
  }
};

exports.rejectByChairman = async (req, res) => {
  try {
    const record = await NonEmployeeRecord.findById(req.params.id);
    if (!record) {
      return res.status(404).json({ success: false, error: 'Record not found' });
    }

    if (record.workflowStatus !== 'Pending Chairman') {
      return res.status(400).json({ success: false, error: `Invalid status: ${record.workflowStatus}` });
    }

    if (record.assignedChairman) {
      const assignedId = record.assignedChairman._id ? record.assignedChairman._id.toString() : record.assignedChairman.toString();
      if (assignedId !== req.user.id) {
        return res.status(403).json({ success: false, error: 'You are not the assigned Chairman for this record' });
      }
    }

    markReturnedToInitiator(record, req.body.comments || '', 'Pending Chairman', {
      observations: req.body.observations,
      userId: req.user.id
    });
    record.chairmanComments = req.body.comments || '';

    await record.save();
    notifyNewHiringTransition(record, req.user);
    res.status(200).json({ success: true, data: record });
  } catch (error) {
    console.error('Error in Chairman rejection:', error);
    res.status(500).json({ success: false, error: 'Server Error' });
  }
};

// CEO Endpoints
exports.getForCEO = async (req, res) => {
  try {
    const records = await populateApprovalAuthorities(
      NonEmployeeRecord.find({ workflowStatus: 'Forwarded to CEO' })
    ).sort('-createdAt');
    res.status(200).json({
      success: true,
      count: records.length,
      data: await withProfilePhotos(records)
    });
  } catch (error) {
    console.error('Error fetching CEO NonEmployeeRecords:', error);
    res.status(500).json({ success: false, error: 'Server Error' });
  }
};

exports.approveByCEO = async (req, res) => {
  try {
    const record = await NonEmployeeRecord.findById(req.params.id);
    if (!record) {
      return res.status(404).json({ success: false, error: 'Record not found' });
    }

    record.workflowStatus = 'Approved by CEO';
    record.ceoApprovedBy = req.user.id;
    record.ceoApprovedAt = Date.now();
    record.ceoComments = req.body.comments || '';
    record.ceoSignature = req.body.signature || (req.user.firstName ? `${req.user.firstName} ${req.user.lastName || ''}`.trim() : req.user.email);

    await record.save();
    notifyNewHiringTransition(record, req.user);
    res.status(200).json({ success: true, data: record });
  } catch (error) {
    console.error('Error in CEO approval:', error);
    res.status(500).json({ success: false, error: 'Server Error' });
  }
};

exports.rejectByCEO = async (req, res) => {
  try {
    const record = await NonEmployeeRecord.findById(req.params.id);
    if (!record) {
      return res.status(404).json({ success: false, error: 'Record not found' });
    }

    // Reject sends back to initiator; resubmit returns to CEO queue
    record.workflowStatus = 'Rejected by CEO';
    record.returnedFromStatus = 'Forwarded to CEO';
    record.rejectionComments = req.body.comments || '';
    record.returnComments = req.body.comments || '';
    record.ceoComments = req.body.comments || '';
    record.returnedBy = req.user.id || undefined;
    record.returnedAt = new Date();
    const ceoRejectObs = normalizeReturnObservations(req.body.observations, req.user.id);
    if (ceoRejectObs.length) {
      record.returnObservations = ceoRejectObs;
    }

    await record.save();
    notifyNewHiringTransition(record, req.user);
    res.status(200).json({ success: true, data: record });
  } catch (error) {
    console.error('Error in CEO rejection:', error);
    res.status(500).json({ success: false, error: 'Server Error' });
  }
};

exports.returnByCEO = async (req, res) => {
  try {
    const record = await NonEmployeeRecord.findById(req.params.id);
    if (!record) {
      return res.status(404).json({ success: false, error: 'Record not found' });
    }

    // Do not clear HOD/AVP/Chairman/Sr Director — only mark return for initiator resubmit to CEO
    markReturnedToInitiator(record, req.body.comments || req.body.returnComments || '', 'Forwarded to CEO', {
      observations: req.body.observations,
      userId: req.user.id
    });

    await record.save();
    notifyNewHiringTransition(record, req.user);
    const populated = await populateApprovalAuthorities(NonEmployeeRecord.findById(record._id));
    res.status(200).json({ success: true, data: populated });
  } catch (error) {
    console.error('Error in CEO return:', error);
    res.status(500).json({ success: false, error: 'Server Error' });
  }
};

const express = require('express');
const router = express.Router();
const { body, validationResult } = require('express-validator');
const { asyncHandler } = require('../middleware/errorHandler');
const { isDesignatedCeoApprover } = require('../utils/executiveAccess');

const ManualSalary = require('../models/hr/ManualSalary');
const PlacementCompany = require('../models/hr/Company');
const manualSalaryAudit = require('../utils/manualSalaryAudit');
const { samePerson } = require('../utils/manualSalaryPerson');

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Message when this person is already on the same month's sheet (other months are allowed), else null */
const sameMonthDuplicate = async (row, excludeId = null) => {
  const month = Number(row.month);
  const year = Number(row.year);
  const query = { month, year };
  if (excludeId) query._id = { $ne: excludeId };
  const records = await ManualSalary.find(query).select('empId name workflowStatus').lean();
  const found = records.find((r) => samePerson(r, row));
  if (!found) return null;
  return `${found.name} already has a manual salary for ${MONTH_NAMES[month - 1]} ${year} (${found.workflowStatus}). `
    + 'Edit that entry or choose another month. If this is a different person with the same name, enter the Emp ID on both entries.';
};

/** Audit helper errors carry statusCode */
const auditAction = (fn) => asyncHandler(async (req, res) => {
  try {
    const { record, message } = await fn(req);
    res.json({ success: true, message, data: await populateApprovers(ManualSalary.findById(record._id)) });
  } catch (err) {
    if (!err.statusCode) throw err;
    res.status(err.statusCode).json({ success: false, message: err.message });
  }
});

/** Company id from the form → { companyId, companyName }; null when missing / unknown */
const resolveCompany = async (companyId) => {
  if (!companyId || !require('mongoose').Types.ObjectId.isValid(String(companyId))) return null;
  const company = await PlacementCompany.findById(companyId).select('name').lean();
  return company ? { companyId: company._id, companyName: company.name } : null;
};

const optionalUserId = (value) => {
  if (!value) return null;
  if (typeof value === 'object' && value._id) return String(value._id);
  return String(value);
};

const actorSignature = (user, bodySig) =>
  bodySig
  || user?.digitalSignature
  || (user?.firstName ? `${user.firstName} ${user.lastName || ''}`.trim() : user?.email || '');

const assertAssignee = (assigned, userId, label) => {
  if (!assigned) return null;
  const assignedId = assigned._id ? String(assigned._id) : String(assigned);
  if (assignedId !== String(userId)) {
    return `You are not the assigned ${label} for this record`;
  }
  return null;
};

const populateApprovers = (q) => q
  .populate('initiator', 'firstName lastName email digitalSignature')
  .populate('assignedHod', 'firstName lastName email digitalSignature')
  .populate('assignedAvp', 'firstName lastName email digitalSignature')
  .populate('hodApprovedBy', 'firstName lastName email digitalSignature')
  .populate('avpApprovedBy', 'firstName lastName email digitalSignature')
  .populate('ceoApprovedBy', 'firstName lastName email digitalSignature')
  .populate('preAuditInitialApprovedBy', 'firstName lastName email digitalSignature')
  .populate('auditApprovedBy', 'firstName lastName email digitalSignature')
  .populate('paidBy', 'firstName lastName email')
  .populate('workflowHistory.changedBy', 'firstName lastName email');

// @route   GET /api/hr/manual-salary
router.get('/', asyncHandler(async (req, res) => {
  const records = await populateApprovers(
    ManualSalary.find().sort({ year: -1, month: -1, createdAt: -1 })
  );
  res.status(200).json({ success: true, data: records });
}));

// @route   GET /api/hr/manual-salary/:id
router.get('/:id', asyncHandler(async (req, res) => {
  const record = await populateApprovers(ManualSalary.findById(req.params.id));
  if (!record) {
    return res.status(404).json({ success: false, message: 'Record not found' });
  }
  res.status(200).json({ success: true, data: record });
}));

// @route   POST /api/hr/manual-salary
router.post('/', [
  body('name').notEmpty().withMessage('Name is required'),
  body('month').isInt({ min: 1, max: 12 }).withMessage('Valid month is required'),
  body('year').isInt({ min: 2000, max: 2100 }).withMessage('Valid year is required'),
  body('assignedHod').notEmpty().withMessage('GM HR (HOD) is required'),
  body('companyId').notEmpty().withMessage('Company is required')
], asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, errors: errors.array() });
  }
  const company = await resolveCompany(req.body.companyId);
  if (!company) {
    return res.status(400).json({ success: false, message: 'Select a valid company' });
  }

  const duplicate = await sameMonthDuplicate(req.body);
  if (duplicate) {
    return res.status(400).json({ success: false, message: duplicate });
  }

  const payload = {
    ...req.body,
    initiator: req.user.id,
    initiatedAt: new Date(),
    requesterSignature: actorSignature(req.user, req.body.requesterSignature),
    assignedHod: optionalUserId(req.body.assignedHod),
    // AVP Taj removed from the Manual Salary chain (2026-11-23): GM HR → Audit → Finance
    assignedAvp: undefined,
    ...company,
    workflowStatus: 'Pending HOD HR'
  };

  const record = await ManualSalary.create(payload);
  const populated = await populateApprovers(ManualSalary.findById(record._id));

  res.status(201).json({
    success: true,
    data: populated
  });
}));

// Fields copied from a person's row when carrying the sheet to the next month
const BULK_MONEY_FIELDS = [
  'basicSalary', 'houseRentAllowance', 'medicalAllowance', 'conveyanceAllowance',
  'vehicleAllowance', 'fuelAllowance', 'foodAllowance', 'specialAllowance', 'otherAllowance',
  'incomeTax', 'eobi'
];
const toMoney = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
};
// @route   POST /api/hr/manual-salary/bulk
// @desc    Create many entries for one month at once (Copy from last month)
router.post('/bulk', [
  body('month').isInt({ min: 1, max: 12 }).withMessage('Valid month is required'),
  body('year').isInt({ min: 2000, max: 2100 }).withMessage('Valid year is required'),
  body('assignedHod').notEmpty().withMessage('GM HR (HOD) is required'),
  body('rows').isArray({ min: 1 }).withMessage('Select at least one person')
], asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, errors: errors.array() });
  }
  const month = Number(req.body.month);
  const year = Number(req.body.year);
  const rows = req.body.rows;
  if (rows.length > 500) {
    return res.status(400).json({ success: false, message: 'Too many rows at once (max 500)' });
  }

  // Check every row before creating anything, so a bad row never leaves half a sheet
  const companyCache = new Map();
  const problems = [];
  const prepared = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i] || {};
    const name = String(row.name || '').trim();
    if (!name) { problems.push(`Row ${i + 1}: name is required`); continue; }
    const cid = String(row.companyId?._id || row.companyId || '');
    if (!companyCache.has(cid)) companyCache.set(cid, await resolveCompany(cid));
    const company = companyCache.get(cid);
    if (!company) { problems.push(`${name}: select a valid company`); continue; }
    const money = {};
    BULK_MONEY_FIELDS.forEach((k) => { money[k] = toMoney(row[k]); });
    const grossSalary = money.basicSalary + money.houseRentAllowance + money.medicalAllowance
      + money.conveyanceAllowance + money.vehicleAllowance + money.fuelAllowance
      + money.foodAllowance + money.specialAllowance + money.otherAllowance;
    prepared.push({
      empId: String(row.empId || '').trim(),
      name,
      designation: String(row.designation || '').trim(),
      project: String(row.project || '').trim(),
      doj: String(row.doj || '').trim(),
      specialAllowanceReason: money.specialAllowance > 0 ? String(row.specialAllowanceReason || '').trim() : '',
      remarks: String(row.remarks || '').trim(),
      ...money,
      grossSalary,
      netPayable: grossSalary - money.incomeTax - money.eobi,
      ...company
    });
  }
  if (problems.length) {
    return res.status(400).json({ success: false, message: problems.join('; ') });
  }

  // Never pay someone twice for the same month: skip people already on this month's sheet
  const existing = await ManualSalary.find({ month, year }).select('empId name').lean();
  const taken = [...existing];
  const skipped = [];
  const toCreate = [];
  prepared.forEach((p) => {
    if (taken.some((t) => samePerson(t, p))) { skipped.push(p.name); return; }
    taken.push(p); // also stops the same person twice in one batch
    toCreate.push(p);
  });

  const common = {
    month,
    year,
    initiator: req.user.id,
    initiatedAt: new Date(),
    requesterSignature: actorSignature(req.user, req.body.requesterSignature),
    assignedHod: optionalUserId(req.body.assignedHod),
    workflowStatus: 'Pending HOD HR'
  };
  const created = toCreate.length
    ? await ManualSalary.insertMany(toCreate.map((p) => ({ ...p, ...common })))
    : [];

  res.status(201).json({
    success: true,
    data: { created: created.length, skipped }
  });
}));

// @route   PUT /api/hr/manual-salary/:id
router.put('/:id', [
  body('name').notEmpty().withMessage('Name is required'),
  body('month').isInt({ min: 1, max: 12 }).withMessage('Valid month is required'),
  body('year').isInt({ min: 2000, max: 2100 }).withMessage('Valid year is required')
], asyncHandler(async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({ success: false, errors: errors.array() });
  }

  const existing = await ManualSalary.findById(req.params.id);
  if (!existing) {
    return res.status(404).json({ success: false, message: 'Record not found' });
  }

  const locked = [
    'Pending AVP',
    'Forwarded to CEO',
    'Approved by CEO',
    'Pending Audit',
    'Forwarded to Audit Director',
    'Pending Finance',
    'Payment Pending',
    'GM Finance Approved',
    'Paid'
  ].includes(existing.workflowStatus);
  const isAdmin = ['super_admin', 'admin', 'developer'].includes(req.user.role);
  if (locked && !isAdmin) {
    return res.status(400).json({
      success: false,
      message: `Cannot edit while status is ${existing.workflowStatus}`
    });
  }

  // Only when the edit moves the entry to another month or person
  const next = {
    month: req.body.month,
    year: req.body.year,
    name: req.body.name,
    empId: req.body.empId !== undefined ? req.body.empId : existing.empId
  };
  const moved = Number(next.month) !== existing.month || Number(next.year) !== existing.year
    || String(next.name).trim() !== existing.name || String(next.empId || '').trim() !== (existing.empId || '');
  if (moved) {
    const duplicate = await sameMonthDuplicate(next, existing._id);
    if (duplicate) {
      return res.status(400).json({ success: false, message: duplicate });
    }
  }

  const update = { ...req.body };
  delete update.companyName;
  if (req.body.companyId !== undefined || !existing.companyId) {
    const company = await resolveCompany(req.body.companyId);
    if (!company) {
      return res.status(400).json({ success: false, message: 'Select a valid company' });
    }
    Object.assign(update, company);
  }
  if (req.body.assignedHod !== undefined) update.assignedHod = optionalUserId(req.body.assignedHod);
  delete update.assignedAvp; // AVP no longer part of the Manual Salary chain

  // Resubmit returned/draft back into HOD queue
  if (['Returned', 'Draft', 'Rejected by CEO'].includes(existing.workflowStatus)) {
    update.workflowStatus = 'Pending HOD HR';
  }

  const record = await ManualSalary.findByIdAndUpdate(
    req.params.id,
    update,
    { new: true, runValidators: true }
  );

  const populated = await populateApprovers(ManualSalary.findById(record._id));

  res.status(200).json({
    success: true,
    data: populated
  });
}));

// @route   DELETE /api/hr/manual-salary/:id
router.delete('/:id', asyncHandler(async (req, res) => {
  const record = await ManualSalary.findById(req.params.id);
  if (!record) {
    return res.status(404).json({ success: false, message: 'Record not found' });
  }
  if (['Approved by CEO', 'Pending Audit', 'Forwarded to Audit Director', 'Pending Finance', 'Payment Pending', 'GM Finance Approved', 'Paid', 'Forwarded to CEO', 'Pending AVP'].includes(record.workflowStatus)) {
    return res.status(400).json({
      success: false,
      message: `Cannot delete while status is ${record.workflowStatus}`
    });
  }
  await record.deleteOne();
  res.status(200).json({ success: true, data: {} });
}));

// ─── Workflow actions ─────────────────────────────────────────────────────────

router.put('/:id/approve-hod', asyncHandler(async (req, res) => {
  const record = await ManualSalary.findById(req.params.id);
  if (!record) return res.status(404).json({ success: false, message: 'Record not found' });
  if (record.workflowStatus !== 'Pending HOD HR') {
    return res.status(400).json({ success: false, message: `Invalid status: ${record.workflowStatus}` });
  }
  const deny = assertAssignee(record.assignedHod, req.user.id, 'GM HR');
  if (deny && !['super_admin', 'admin', 'developer'].includes(req.user.role)) {
    return res.status(403).json({ success: false, message: deny });
  }

  // GM HR → Finance (AVP Taj and Audit removed 2026-11-23); sendToFinance saves the record and notifies Finance
  record.hodApprovedBy = req.user.id;
  record.hodApprovedAt = new Date();
  record.hodComments = req.body.comments || '';
  record.hodSignature = actorSignature(req.user, req.body.signature);
  await manualSalaryAudit.sendToFinance(record, req.user.id, req.body.comments ? `GM HR: ${req.body.comments}` : 'GM HR approved — sent to Finance');

  res.json({ success: true, message: 'GM HR approved — sent to Finance', data: await populateApprovers(ManualSalary.findById(record._id)) });
}));

router.put('/:id/reject-hod', asyncHandler(async (req, res) => {
  const record = await ManualSalary.findById(req.params.id);
  if (!record) return res.status(404).json({ success: false, message: 'Record not found' });
  if (record.workflowStatus !== 'Pending HOD HR') {
    return res.status(400).json({ success: false, message: `Invalid status: ${record.workflowStatus}` });
  }
  const deny = assertAssignee(record.assignedHod, req.user.id, 'GM HR');
  if (deny && !['super_admin', 'admin', 'developer'].includes(req.user.role)) {
    return res.status(403).json({ success: false, message: deny });
  }

  record.workflowStatus = 'Returned';
  record.hodApprovedBy = req.user.id;
  record.hodApprovedAt = new Date();
  record.hodComments = req.body.comments || '';
  record.rejectionComments = req.body.comments || '';
  record.hodSignature = actorSignature(req.user, req.body.signature);
  await record.save();

  res.json({ success: true, data: await populateApprovers(ManualSalary.findById(record._id)) });
}));

// AVP actions stay only for older records still at 'Pending AVP' (new records skip AVP)
router.put('/:id/approve-avp', asyncHandler(async (req, res) => {
  const record = await ManualSalary.findById(req.params.id);
  if (!record) return res.status(404).json({ success: false, message: 'Record not found' });
  if (record.workflowStatus !== 'Pending AVP') {
    return res.status(400).json({ success: false, message: `Invalid status: ${record.workflowStatus}` });
  }
  const deny = assertAssignee(record.assignedAvp, req.user.id, 'AVP');
  if (deny && !['super_admin', 'admin', 'developer'].includes(req.user.role)) {
    return res.status(403).json({ success: false, message: deny });
  }

  // Older record still at AVP: after AVP it now goes straight to Finance too (no Audit step)
  record.avpApprovedBy = req.user.id;
  record.avpApprovedAt = new Date();
  record.avpComments = req.body.comments || '';
  record.avpSignature = actorSignature(req.user, req.body.signature);
  await manualSalaryAudit.sendToFinance(record, req.user.id, req.body.comments ? `AVP: ${req.body.comments}` : 'AVP approved — sent to Finance');

  res.json({ success: true, message: 'AVP approved — sent to Finance', data: await populateApprovers(ManualSalary.findById(record._id)) });
}));

router.put('/:id/reject-avp', asyncHandler(async (req, res) => {
  const record = await ManualSalary.findById(req.params.id);
  if (!record) return res.status(404).json({ success: false, message: 'Record not found' });
  if (record.workflowStatus !== 'Pending AVP') {
    return res.status(400).json({ success: false, message: `Invalid status: ${record.workflowStatus}` });
  }
  const deny = assertAssignee(record.assignedAvp, req.user.id, 'AVP');
  if (deny && !['super_admin', 'admin', 'developer'].includes(req.user.role)) {
    return res.status(403).json({ success: false, message: deny });
  }

  record.workflowStatus = 'Returned';
  record.avpApprovedBy = req.user.id;
  record.avpApprovedAt = new Date();
  record.avpComments = req.body.comments || '';
  record.rejectionComments = req.body.comments || '';
  record.avpSignature = actorSignature(req.user, req.body.signature);
  await record.save();

  res.json({ success: true, data: await populateApprovers(ManualSalary.findById(record._id)) });
}));

router.put('/:id/approve-ceo', asyncHandler(async (req, res) => {
  const record = await ManualSalary.findById(req.params.id);
  if (!record) return res.status(404).json({ success: false, message: 'Record not found' });
  if (record.workflowStatus !== 'Forwarded to CEO') {
    return res.status(400).json({ success: false, message: `Invalid status: ${record.workflowStatus}` });
  }
  if (!isDesignatedCeoApprover(req.user)) {
    return res.status(403).json({ success: false, message: 'CEO approval access required' });
  }

  // CEO step is no longer part of the flow; records already waiting on the CEO go on to Audit
  record.ceoApprovedBy = req.user.id;
  record.ceoApprovedAt = new Date();
  record.ceoComments = req.body.comments || '';
  record.ceoSignature = actorSignature(req.user, req.body.signature);
  await manualSalaryAudit.sendToAudit(record, req.user.id, 'CEO approved — sent to Audit');

  res.json({
    success: true,
    message: 'CEO approved — sent to Audit.',
    data: await populateApprovers(ManualSalary.findById(record._id))
  });
}));

router.put('/:id/reject-ceo', asyncHandler(async (req, res) => {
  const record = await ManualSalary.findById(req.params.id);
  if (!record) return res.status(404).json({ success: false, message: 'Record not found' });
  if (record.workflowStatus !== 'Forwarded to CEO') {
    return res.status(400).json({ success: false, message: `Invalid status: ${record.workflowStatus}` });
  }
  if (!isDesignatedCeoApprover(req.user)) {
    return res.status(403).json({ success: false, message: 'CEO approval access required' });
  }

  record.workflowStatus = 'Rejected by CEO';
  record.ceoApprovedBy = req.user.id;
  record.ceoApprovedAt = new Date();
  record.rejectionComments = req.body.comments || '';
  record.ceoSignature = actorSignature(req.user, req.body.signature);
  await record.save();

  res.json({ success: true, data: await populateApprovers(ManualSalary.findById(record._id)) });
}));

router.put('/:id/return-ceo', asyncHandler(async (req, res) => {
  const record = await ManualSalary.findById(req.params.id);
  if (!record) return res.status(404).json({ success: false, message: 'Record not found' });
  if (record.workflowStatus !== 'Forwarded to CEO') {
    return res.status(400).json({ success: false, message: `Invalid status: ${record.workflowStatus}` });
  }
  if (!isDesignatedCeoApprover(req.user) && !['super_admin', 'admin', 'developer'].includes(req.user.role)) {
    return res.status(403).json({ success: false, message: 'CEO return access required' });
  }

  record.workflowStatus = 'Returned';
  record.returnComments = req.body.comments || '';
  await record.save();

  res.json({ success: true, data: await populateApprovers(ManualSalary.findById(record._id)) });
}));

// ─── Audit — only for older records already in the Audit queue (new records skip Audit) ────────────────

// @route   PUT /api/hr/manual-salary/:id/audit-approve — initial pre-audit approval, then Audit Director final → Finance
router.put('/:id/audit-approve', auditAction((req) =>
  manualSalaryAudit.auditApprove(req.params.id, req.user, req.body.approvalComments || req.body.comments || '')));

// @route   PUT /api/hr/manual-salary/:id/forward-to-audit-director
router.put('/:id/forward-to-audit-director', auditAction((req) =>
  manualSalaryAudit.forwardToAuditDirector(req.params.id, req.user, req.body.forwardComments || req.body.comments || '')));

// @route   PUT /api/hr/manual-salary/:id/audit-return (and audit-reject — same: back to HR)
const auditReturnHandler = auditAction((req) => manualSalaryAudit.auditReturn(req.params.id, req.user, {
  comments: req.body.returnComments || req.body.rejectionComments || req.body.comments || '',
  observations: req.body.observations
}));
router.put('/:id/audit-return', auditReturnHandler);
router.put('/:id/audit-reject', auditReturnHandler);

module.exports = router;

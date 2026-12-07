/**
 * HR → Death Assistance. Mounted at /api/hr/death-assistance (authMiddleware in index.js).
 * Direct Approval (approved offline on the signed memo): HR records the case and sends it to Finance.
 */
const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const mongoose = require('mongoose');
const DeathAssistance = require('../models/hr/DeathAssistance');
const { sendDeathAssistanceToFinance, syncDeathAssistancePayments, notifyFinanceCaseCreated } = require('../utils/deathAssistanceFinance');

const router = express.Router();

// ─── Who can use it: admins / HR managers, or any role with HR access ───
const ALWAYS = ['super_admin', 'developer', 'admin', 'hr_manager'];
const roleGrants = (roleDoc) => {
  if (!roleDoc || typeof roleDoc !== 'object' || roleDoc.isActive === false) return false;
  return (Array.isArray(roleDoc.permissions) ? roleDoc.permissions : []).some((p) => {
    // Every HR user can use it: any action on the HR module or on any HR submodule
    if (!p || String(p.module || '').toLowerCase() !== 'hr') return false;
    if ((p.actions || []).length > 0) return true;
    return (Array.isArray(p.submodules) ? p.submodules : []).some((sm) => (typeof sm === 'string'
      ? true
      : Array.isArray(sm?.actions) && sm.actions.length > 0));
  });
};
const canUse = (user) => Boolean(user) && (ALWAYS.includes(user.role)
  || roleGrants(user.roleRef)
  || (Array.isArray(user.roles) && user.roles.some(roleGrants))
  || (Array.isArray(user.subRoles) && user.subRoles.some(roleGrants)));
const guard = (req, res, next) => (canUse(req.user)
  ? next()
  : res.status(403).json({ success: false, message: 'You do not have access to Death Assistance' }));
// The GM HR a case is assigned to can always open and act on it, even without HR access
const guardOrApprover = async (req, res, next) => {
  if (canUse(req.user)) return next();
  if (isId(req.params.id)) {
    const hit = await DeathAssistance.exists({ _id: req.params.id, assignedGmHr: uid(req) }).catch(() => null);
    if (hit) return next();
  }
  return res.status(403).json({ success: false, message: 'You do not have access to Death Assistance' });
};
const ADMIN_ROLES = ['super_admin', 'developer', 'admin'];
const sameId = (a, b) => Boolean(a && b) && String(a._id || a) === String(b._id || b);
/** The assigned GM HR (or an admin) can approve / return / reject a case waiting on GM HR */
const canGmHrAct = (doc, user) => doc.status === 'Pending GM HR'
  && (sameId(doc.assignedGmHr, user?._id || user?.id) || ADMIN_ROLES.includes(user?.role));

const TYPE_LABEL = { employee: 'Employee death', relative: 'Relative death' };
const describe = (c) => (c.caseType === 'relative'
  ? `death of ${c.deceasedRelation ? `${String(c.deceasedRelation).toLowerCase()} ` : 'relative '}${c.deceasedName ? `${c.deceasedName} ` : ''}of ${c.employeeName}`
  : `family of late ${c.employeeName}`);

/** In-app notification; never fails the request */
const notify = async (recipientIds, title, message, c, createdBy) => {
  try {
    const ids = [...new Set(recipientIds.filter(Boolean).map(String))].filter((id) => id !== String(createdBy || ''));
    if (!ids.length) return;
    const { createAndEmitNotification } = require('../services/realtimeNotificationService');
    await createAndEmitNotification({
      recipientIds: ids,
      title,
      message,
      type: 'info',
      category: 'approval',
      priority: 'medium',
      actionUrl: `/hr/death-assistance?open=${c._id}`,
      createdBy,
      excludeUserId: createdBy,
      metadata: { module: 'hr', entityId: c._id, entityType: 'DeathAssistance' }
    });
  } catch (err) {
    console.error('Death assistance notification failed:', err.message);
  }
};

// ─── Attachments (signed memo, death certificate, CNIC…) ───
const uploadDir = path.join(__dirname, '../uploads/death-assistance');
const ALLOWED = ['application/pdf', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
      cb(null, uploadDir);
    },
    filename: (req, file, cb) => cb(null, `da-${Date.now()}-${Math.round(Math.random() * 1e9)}${path.extname(file.originalname).toLowerCase()}`)
  }),
  limits: { fileSize: 10 * 1024 * 1024, files: 10 },
  fileFilter: (req, file, cb) => (file.mimetype.startsWith('image/') || ALLOWED.includes(file.mimetype)
    ? cb(null, true)
    : cb(new Error('Attachments must be PDF, image or Word files'), false))
});
const handleUpload = (req, res, next) => upload.array('attachments', 10)(req, res, (err) => {
  if (!err) return next();
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ success: false, message: 'Each attachment must be 10 MB or less' });
  return res.status(400).json({ success: false, message: err.message || 'File upload error' });
});
const removeFiles = (files = []) => files.forEach((f) => fs.unlink(f.path, () => {}));

const uid = (req) => req.user?._id || req.user?.id;
const isId = (id) => mongoose.Types.ObjectId.isValid(String(id || ''));
const handle = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    removeFiles(req.files);
    const code = err.statusCode || (err.name === 'ValidationError' ? 400 : 500);
    if (code >= 500) console.error('Death assistance:', err);
    res.status(code).json({ success: false, message: err.name === 'ValidationError' ? Object.values(err.errors)[0]?.message : err.message });
  }
};

const dateOrNull = (v) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
/** Fields HR fills in (everything typed by hand; picking an employee only links the record) */
const fieldsFrom = async (body) => {
  const t = (v) => String(v ?? '').trim();
  const caseType = body.caseType === 'relative' ? 'relative' : 'employee';
  const out = {
    caseType,
    employee: isId(body.employee) ? body.employee : null,
    employeeName: t(body.employeeName),
    employeeCode: t(body.employeeCode),
    employeeCnic: t(body.employeeCnic),
    designation: t(body.designation),
    department: t(body.department),
    location: t(body.location),
    dateOfDeath: dateOrNull(body.dateOfDeath),
    deceasedName: caseType === 'relative' ? t(body.deceasedName) : '',
    deceasedRelation: caseType === 'relative' ? t(body.deceasedRelation) : '',
    // Relative death is paid to the employee
    recipientName: caseType === 'relative' ? t(body.employeeName) : t(body.recipientName),
    recipientRelation: caseType === 'relative' ? 'Employee' : t(body.recipientRelation),
    // Relative death is paid to the employee, so the payee CNIC is the employee's own
    recipientCnic: caseType === 'relative' ? (t(body.employeeCnic) || t(body.recipientCnic)) : t(body.recipientCnic),
    recipientPhone: t(body.recipientPhone),
    amount: Math.round((Number(body.amount) || 0) * 100) / 100,
    paymentMethod: ['Cash', 'Bank Transfer', 'Cheque'].includes(body.paymentMethod) ? body.paymentMethod : 'Cash',
    bankName: t(body.bankName),
    accountTitle: t(body.accountTitle),
    accountNumber: t(body.accountNumber),
    remarks: t(body.remarks),
    companyId: isId(body.companyId) ? body.companyId : null,
    costCenter: isId(body.costCenter) ? body.costCenter : null
  };
  if (out.companyId) {
    const co = await mongoose.model('PlacementCompany').findById(out.companyId).select('name').lean().catch(() => null);
    out.companyName = co?.name || '';
    if (!co) out.companyId = null;
  } else {
    out.companyName = '';
  }
  return out;
};
const attachFiles = (doc, req) => {
  let names = [];
  try { names = JSON.parse(req.body.names || '[]'); } catch (e) { names = []; }
  (req.files || []).forEach((f, i) => doc.documents.push({
    name: String(names[i] || f.originalname || 'Attachment').trim().slice(0, 200) || 'Attachment',
    filePath: `/uploads/death-assistance/${f.filename}`,
    mimeType: f.mimetype,
    size: f.size,
    uploadedBy: uid(req),
    uploadedAt: new Date()
  }));
};
const POPULATE = [
  { path: 'costCenter', select: 'code name path' },
  { path: 'createdBy', select: 'firstName lastName' },
  { path: 'financePostedBy', select: 'firstName lastName' },
  { path: 'assignedGmHr', select: 'firstName lastName' },
  { path: 'forwardedBy', select: 'firstName lastName' },
  { path: 'gmHrApprovedBy', select: 'firstName lastName digitalSignature' },
  { path: 'history.by', select: 'firstName lastName' }
];
const loadOne = async (id) => {
  if (!isId(id)) throw Object.assign(new Error('Invalid case'), { statusCode: 400 });
  const doc = await DeathAssistance.findById(id);
  if (!doc) throw Object.assign(new Error('Case not found'), { statusCode: 404 });
  return doc;
};
const EDITABLE = ['Draft', 'Returned'];
const draftOnly = (doc) => {
  if (!EDITABLE.includes(doc.status)) throw Object.assign(new Error(`This case is ${doc.status} and can no longer be changed`), { statusCode: 400 });
};
const fail = (msg, code = 400) => { throw Object.assign(new Error(msg), { statusCode: code }); };

/**
 * Cost center (utils/costCenterPolicy): a picked one must be active and belong to the paying company.
 * `required`: none at all is refused for cases started on/after the go-live date (drafts may save without it).
 */
const checkCostCenter = async (doc, required) => {
  const { hrCostCenterProblem } = require('../utils/costCenterPolicy');
  const problem = await hrCostCenterProblem({
    costCenter: doc.costCenter, companyId: doc.companyId, startedAt: doc.createdAt || new Date(), required
  });
  if (problem) fail(problem.startsWith('Select') ? `${problem} that this assistance is charged to` : `Cost center: ${problem}`);
};

/** Everything that must be filled in before GM HR sees the case */
const checkReady = async (doc) => {
  if (!doc.employeeName) fail('Enter the employee name');
  if (doc.caseType === 'relative' && !doc.deceasedName) fail('Enter the name of the relative who passed away');
  if (doc.caseType === 'relative' && !doc.deceasedRelation) fail('Select the relation of the deceased to the employee');
  if (!(doc.amount > 0)) fail('Enter the assistance amount');
  if (!doc.companyId) fail('Select the company that pays this assistance');
  await checkCostCenter(doc, true);
  if (!doc.documents.length) fail('Attach the death certificate / supporting documents before forwarding');
  if (doc.caseType === 'employee' && doc.employee) {
    const dup = await DeathAssistance.findOne({
      _id: { $ne: doc._id }, caseType: 'employee', employee: doc.employee, status: { $nin: ['Cancelled', 'Rejected'] }
    }).select('caseNumber').lean();
    if (dup) fail(`${dup.caseNumber} already exists for the death of this employee`);
  }
};

// GET /api/hr/death-assistance — list (paid status kept in step with Finance)
router.get('/', guard, handle(async (req, res) => {
  const q = {};
  if (req.query.status && req.query.status !== 'all') q.status = req.query.status;
  if (['employee', 'relative'].includes(req.query.caseType)) q.caseType = req.query.caseType;
  const rows = await DeathAssistance.find(q)
    .sort({ createdAt: -1 }).limit(1000)
    .populate('createdBy', 'firstName lastName').populate('assignedGmHr', 'firstName lastName').lean();
  await syncDeathAssistancePayments(rows);
  res.json({ success: true, data: rows });
}));

// GET /api/hr/death-assistance/:id
router.get('/:id', guardOrApprover, handle(async (req, res) => {
  const doc = await loadOne(req.params.id);
  const data = await DeathAssistance.findById(doc._id).populate(POPULATE).lean();
  await syncDeathAssistancePayments([data]);
  data.canGmHrAct = canGmHrAct(data, req.user);
  data.canManage = canUse(req.user);
  res.json({ success: true, data });
}));

// POST /api/hr/death-assistance — new case (Draft), multipart with optional attachments
router.post('/', guard, handleUpload, handle(async (req, res) => {
  const doc = new DeathAssistance({ ...(await fieldsFrom(req.body)), status: 'Draft', createdBy: uid(req), updatedBy: uid(req) });
  await checkCostCenter(doc, false);
  attachFiles(doc, req);
  doc.history.push({ action: `Created (${TYPE_LABEL[doc.caseType]})`, by: uid(req) });
  await doc.save();
  notifyFinanceCaseCreated(doc, uid(req));
  res.status(201).json({ success: true, message: `${doc.caseNumber} saved`, data: doc });
}));

// PUT /api/hr/death-assistance/:id — edit a Draft (new attachments are added)
router.put('/:id', guard, handleUpload, handle(async (req, res) => {
  const doc = await loadOne(req.params.id);
  draftOnly(doc);
  Object.assign(doc, await fieldsFrom(req.body), { updatedBy: uid(req) });
  await checkCostCenter(doc, false);
  attachFiles(doc, req);
  await doc.save();
  res.json({ success: true, message: `${doc.caseNumber} updated`, data: doc });
}));

// DELETE /api/hr/death-assistance/:id/documents/:docId
router.delete('/:id/documents/:docId', guard, handle(async (req, res) => {
  const doc = await loadOne(req.params.id);
  draftOnly(doc);
  doc.documents = doc.documents.filter((d) => String(d._id) !== String(req.params.docId));
  doc.updatedBy = uid(req);
  await doc.save();
  res.json({ success: true, data: doc.documents });
}));

// POST /api/hr/death-assistance/:id/forward — HR → GM HR { assignedGmHr }
router.post('/:id/forward', guard, handle(async (req, res) => {
  const doc = await loadOne(req.params.id);
  draftOnly(doc);
  const gm = req.body?.assignedGmHr;
  if (!isId(gm)) fail('Select the GM HR who will approve this case');
  const gmUser = await mongoose.model('User').findOne({ _id: gm, isActive: { $ne: false } }).select('firstName lastName').lean();
  if (!gmUser) fail('The selected GM HR was not found or is inactive');
  await checkReady(doc);
  Object.assign(doc, {
    status: 'Pending GM HR',
    assignedGmHr: gm,
    forwardedBy: uid(req),
    forwardedAt: new Date(),
    gmHrApprovedBy: undefined,
    gmHrApprovedAt: undefined,
    gmHrComments: undefined,
    financePostError: undefined,
    updatedBy: uid(req)
  });
  doc.history.push({ action: `Forwarded to GM HR (${[gmUser.firstName, gmUser.lastName].filter(Boolean).join(' ')})`, by: uid(req) });
  await doc.save();
  notify([gm], 'Death assistance waiting for your approval',
    `${doc.caseNumber} (${TYPE_LABEL[doc.caseType]}): PKR ${Number(doc.amount || 0).toLocaleString()} — ${describe(doc)}.`, doc, uid(req));
  res.json({ success: true, message: `${doc.caseNumber} forwarded to GM HR`, data: doc });
}));

// POST /api/hr/death-assistance/:id/gm-hr — GM HR { action: approve | return | reject, comments }
// Approve sends it straight to Finance (payable bill).
router.post('/:id/gm-hr', guardOrApprover, handle(async (req, res) => {
  const doc = await loadOne(req.params.id);
  const action = String(req.body?.action || '');
  const comments = String(req.body?.comments || '').trim();
  if (!['approve', 'return', 'reject'].includes(action)) fail('Action must be approve, return or reject');
  if (action !== 'approve' && !comments) fail(`Write comments to ${action} this case`);
  if (!canGmHrAct(doc, req.user)) fail(doc.status === 'Pending GM HR' ? 'This case is waiting on another GM HR' : `This case is ${doc.status}`, 403);
  const by = uid(req);
  const notifyHr = [doc.createdBy, doc.forwardedBy];

  if (action === 'return') {
    Object.assign(doc, { status: 'Returned', returnComments: comments, gmHrComments: comments, updatedBy: by });
    doc.history.push({ action: 'Returned by GM HR', by, comments });
    await doc.save();
    notify(notifyHr, 'Death assistance returned', `${doc.caseNumber} was returned by GM HR: ${comments}`, doc, by);
    return res.json({ success: true, message: `${doc.caseNumber} returned to HR`, data: doc });
  }
  if (action === 'reject') {
    Object.assign(doc, { status: 'Rejected', gmHrComments: comments, updatedBy: by });
    doc.history.push({ action: 'Rejected by GM HR', by, comments });
    await doc.save();
    notify(notifyHr, 'Death assistance rejected', `${doc.caseNumber} was rejected by GM HR: ${comments}`, doc, by);
    return res.json({ success: true, message: `${doc.caseNumber} rejected`, data: doc });
  }

  Object.assign(doc, { status: 'Approved', gmHrApprovedBy: by, gmHrApprovedAt: new Date(), gmHrComments: comments, returnComments: undefined, updatedBy: by });
  doc.history.push({ action: 'Approved by GM HR', by, comments });
  await doc.save();
  let message;
  try {
    const bill = await sendDeathAssistanceToFinance(doc, req.user);
    message = `${doc.caseNumber} approved and sent to Finance (bill ${bill.billNumber})`;
  } catch (err) {
    doc.financePostError = `Approved, but could not reach Finance: ${err.message}. HR can send it again.`;
    await doc.save();
    message = `${doc.caseNumber} approved — Finance hand-off failed: ${err.message}`;
  }
  notify(notifyHr, 'Death assistance approved', `${doc.caseNumber} was approved by GM HR${doc.financeApBillNumber ? ` and sent to Finance (bill ${doc.financeApBillNumber})` : ''}.`, doc, by);
  return res.json({ success: true, message, data: doc });
}));

// POST /api/hr/death-assistance/:id/send-to-finance — retry the Finance hand-off for a GM HR-approved case
router.post('/:id/send-to-finance', guard, handle(async (req, res) => {
  const doc = await loadOne(req.params.id);
  if (doc.status !== 'Approved') fail(doc.status === 'Draft' || doc.status === 'Returned'
    ? 'Forward the case to GM HR first — it goes to Finance after GM HR approval'
    : `This case is ${doc.status}`);
  const bill = await sendDeathAssistanceToFinance(doc, req.user);
  res.json({ success: true, message: `${doc.caseNumber} sent to Finance (bill ${bill.billNumber})`, data: doc });
}));

// POST /api/hr/death-assistance/:id/cancel — Draft / Returned only
router.post('/:id/cancel', guard, handle(async (req, res) => {
  const doc = await loadOne(req.params.id);
  draftOnly(doc);
  doc.status = 'Cancelled';
  doc.history.push({ action: 'Cancelled', by: uid(req), comments: String(req.body?.comments || '').trim() });
  doc.updatedBy = uid(req);
  await doc.save();
  res.json({ success: true, message: `${doc.caseNumber} cancelled`, data: doc });
}));

module.exports = router;

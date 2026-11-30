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

// ─── Who can use it: admins / HR managers, or a role with HR → "death_assistance" ───
const SUBMODULE = 'death_assistance';
const ALWAYS = ['super_admin', 'developer', 'admin', 'hr_manager'];
const roleGrants = (roleDoc) => {
  if (!roleDoc || typeof roleDoc !== 'object' || roleDoc.isActive === false) return false;
  return (Array.isArray(roleDoc.permissions) ? roleDoc.permissions : []).some((p) => {
    if (!p || String(p.module || '').toLowerCase() !== 'hr') return false;
    if (String(p.submodule || '').toLowerCase() === SUBMODULE) return (p.actions || []).length > 0;
    return (Array.isArray(p.submodules) ? p.submodules : []).some((sm) => (typeof sm === 'string'
      ? sm === SUBMODULE
      : sm?.submodule === SUBMODULE && Array.isArray(sm.actions) && sm.actions.length > 0));
  });
};
const canUse = (user) => Boolean(user) && (ALWAYS.includes(user.role)
  || roleGrants(user.roleRef)
  || (Array.isArray(user.roles) && user.roles.some(roleGrants))
  || (Array.isArray(user.subRoles) && user.subRoles.some(roleGrants)));
const guard = (req, res, next) => (canUse(req.user)
  ? next()
  : res.status(403).json({ success: false, message: 'You do not have access to Death Assistance' }));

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
  const out = {
    employee: isId(body.employee) ? body.employee : null,
    employeeName: t(body.employeeName),
    employeeCode: t(body.employeeCode),
    designation: t(body.designation),
    department: t(body.department),
    location: t(body.location),
    dateOfDeath: dateOrNull(body.dateOfDeath),
    recipientName: t(body.recipientName),
    recipientRelation: t(body.recipientRelation),
    recipientCnic: t(body.recipientCnic),
    recipientPhone: t(body.recipientPhone),
    amount: Math.round((Number(body.amount) || 0) * 100) / 100,
    paymentMethod: ['Cash', 'Bank Transfer', 'Cheque'].includes(body.paymentMethod) ? body.paymentMethod : 'Cash',
    bankName: t(body.bankName),
    accountTitle: t(body.accountTitle),
    accountNumber: t(body.accountNumber),
    remarks: t(body.remarks),
    companyId: isId(body.companyId) ? body.companyId : null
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
  { path: 'createdBy', select: 'firstName lastName' },
  { path: 'financePostedBy', select: 'firstName lastName' },
  { path: 'history.by', select: 'firstName lastName' }
];
const loadOne = async (id) => {
  if (!isId(id)) throw Object.assign(new Error('Invalid case'), { statusCode: 400 });
  const doc = await DeathAssistance.findById(id);
  if (!doc) throw Object.assign(new Error('Case not found'), { statusCode: 404 });
  return doc;
};
const draftOnly = (doc) => {
  if (doc.status !== 'Draft') throw Object.assign(new Error(`This case is ${doc.status} and can no longer be changed`), { statusCode: 400 });
};

// GET /api/hr/death-assistance — list (paid status kept in step with Finance)
router.get('/', guard, handle(async (req, res) => {
  const rows = await DeathAssistance.find(req.query.status && req.query.status !== 'all' ? { status: req.query.status } : {})
    .sort({ createdAt: -1 }).limit(1000).populate('createdBy', 'firstName lastName').lean();
  await syncDeathAssistancePayments(rows);
  res.json({ success: true, data: rows });
}));

// GET /api/hr/death-assistance/:id
router.get('/:id', guard, handle(async (req, res) => {
  const doc = await loadOne(req.params.id);
  const data = await DeathAssistance.findById(doc._id).populate(POPULATE).lean();
  await syncDeathAssistancePayments([data]);
  res.json({ success: true, data });
}));

// POST /api/hr/death-assistance — new case (Draft), multipart with optional attachments
router.post('/', guard, handleUpload, handle(async (req, res) => {
  const doc = new DeathAssistance({ ...(await fieldsFrom(req.body)), status: 'Draft', createdBy: uid(req), updatedBy: uid(req) });
  attachFiles(doc, req);
  doc.history.push({ action: 'Created', by: uid(req) });
  await doc.save();
  notifyFinanceCaseCreated(doc, uid(req));
  res.status(201).json({ success: true, message: `${doc.caseNumber} saved`, data: doc });
}));

// PUT /api/hr/death-assistance/:id — edit a Draft (new attachments are added)
router.put('/:id', guard, handleUpload, handle(async (req, res) => {
  const doc = await loadOne(req.params.id);
  draftOnly(doc);
  Object.assign(doc, await fieldsFrom(req.body), { updatedBy: uid(req) });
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

// POST /api/hr/death-assistance/:id/send-to-finance — approved on the memo → payable bill in Finance
router.post('/:id/send-to-finance', guard, handle(async (req, res) => {
  const doc = await loadOne(req.params.id);
  draftOnly(doc);
  if (!doc.documents.length) {
    return res.status(400).json({ success: false, message: 'Attach the signed memo before sending to Finance' });
  }
  const bill = await sendDeathAssistanceToFinance(doc, req.user);
  res.json({ success: true, message: `${doc.caseNumber} sent to Finance (bill ${bill.billNumber})`, data: doc });
}));

// POST /api/hr/death-assistance/:id/cancel — Draft only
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

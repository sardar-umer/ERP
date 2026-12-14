/**
 * Finance → School Receivables (TIGES): review what the school ERP sync brought into Tovus.
 * Phase 1 is read-only apart from "Sync now"; nothing here posts to the books.
 * Mounted at /api/finance/school-receivables (authMiddleware applied in index.js).
 */
const express = require('express');
const { authorize } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const {
  SchoolStudent, SchoolFeeVoucher, SchoolFeePayment, SchoolFeeAdjustment, SchoolOpeningBalance
} = require('../models/finance/SchoolErp');
const { SOURCE, runSchoolErpSync, getSchoolSummary } = require('../utils/schoolErpSync');
const { getMapping, saveMapping, getMappingLookup } = require('../utils/schoolErpMapping');

const router = express.Router();
const FINANCE_ROLES = ['super_admin', 'admin', 'finance_manager', 'developer'];
const financeOnly = authorize(...FINANCE_ROLES);

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const LISTS = {
  vouchers: {
    Model: SchoolFeeVoucher,
    sort: { issueDate: -1, voucherNumber: -1 },
    search: ['voucherNumber', 'studentName', 'studentId'],
    dateField: 'issueDate'
  },
  payments: {
    Model: SchoolFeePayment,
    sort: { receivedDate: -1, paymentId: -1 },
    search: ['paymentId', 'bankReference', 'studentId', 'voucherNumbers.voucherNumber'],
    dateField: 'receivedDate'
  },
  adjustments: {
    Model: SchoolFeeAdjustment,
    sort: { date: -1 },
    search: ['adjustmentId', 'voucherNumber', 'studentId', 'reason'],
    dateField: 'date'
  },
  students: {
    Model: SchoolStudent,
    sort: { name: 1 },
    search: ['name', 'studentId', 'rollNumber', 'enrollmentNumber'],
    dateField: null
  },
  'opening-balances': {
    Model: SchoolOpeningBalance,
    sort: { balance: -1 },
    search: ['studentId'],
    dateField: null
  }
};

router.get('/summary', financeOnly, asyncHandler(async (req, res) => {
  res.json({ success: true, data: await getSchoolSummary() });
}));

router.get('/mapping', financeOnly, asyncHandler(async (req, res) => {
  try {
    res.json({ success: true, data: await getMapping() });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, message: err.message });
    throw err;
  }
}));

router.put('/mapping', financeOnly, asyncHandler(async (req, res) => {
  try {
    res.json({ success: true, data: await saveMapping(req.body || {}, req.user?._id) });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, message: err.message });
    throw err;
  }
}));

router.post('/sync', financeOnly, asyncHandler(async (req, res) => {
  try {
    const result = await runSchoolErpSync({ full: req.body?.full === true, trigger: 'manual', userId: req.user?._id });
    res.json({ success: true, data: result });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, message: err.message });
    throw err;
  }
}));

router.get('/:list', financeOnly, asyncHandler(async (req, res) => {
  const cfg = LISTS[req.params.list];
  if (!cfg) return res.status(404).json({ success: false, message: 'Unknown list' });

  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
  const filter = { source: SOURCE };
  if (req.query.campus === 'none') filter.campusCode = { $in: ['', null] };
  else if (req.query.campus) filter.campusCode = String(req.query.campus);
  if (req.query.status) filter.status = String(req.query.status);
  if (req.query.type && req.params.list === 'adjustments') filter.type = String(req.query.type);
  if (req.params.list === 'opening-balances') filter.asOf = process.env.SCHOOL_ERP_OPENING_AS_OF || '2026-06-30';

  const search = String(req.query.search || '').trim();
  const and = [];
  if (search) {
    const rx = new RegExp(escapeRegex(search), 'i');
    const or = cfg.search.map((f) => ({ [f]: rx }));
    // Payments / adjustments / balances carry only the studentId: also match by student name
    if (!cfg.search.includes('name') && !cfg.search.includes('studentName')) {
      const ids = await SchoolStudent.find({ source: SOURCE, name: rx }).select('studentId').limit(500).lean();
      if (ids.length) or.push({ studentId: { $in: ids.map((s) => s.studentId) } });
    }
    and.push({ $or: or });
  }
  if (cfg.dateField && (req.query.from || req.query.to)) {
    const range = {};
    if (req.query.from) range.$gte = new Date(`${req.query.from}T00:00:00.000Z`);
    if (req.query.to) range.$lte = new Date(`${req.query.to}T23:59:59.999Z`);
    and.push({ [cfg.dateField]: range });
  }
  if (req.params.list === 'payments' && req.query.issue === 'no-bank') {
    and.push({ mode: { $ne: 'cash' }, $or: [{ bankAccountNumber: null }, { bankAccountNumber: '' }] });
  }
  const lookup = ['payments', 'adjustments'].includes(req.params.list) ? await getMappingLookup() : null;
  if (req.params.list === 'payments' && req.query.issue === 'unknown-bank') {
    const mapped = lookup.mappedBankDigits;
    and.push({
      mode: { $ne: 'cash' },
      bankAccountNumber: { $nin: [null, ''] },
      ...(mapped.length ? { $nor: [{ bankAccountNumber: new RegExp(`(${mapped.join('|')})$`) }] } : {})
    });
  }
  if (and.length) filter.$and = and;

  const [rows, total] = await Promise.all([
    cfg.Model.find(filter).select('-raw').sort(cfg.sort).skip((page - 1) * limit).limit(limit).lean(),
    cfg.Model.countDocuments(filter)
  ]);

  // Student names for lists that only carry the id
  if (rows.length && req.params.list !== 'students') {
    const ids = [...new Set(rows.map((r) => r.studentId).filter(Boolean))];
    const students = await SchoolStudent.find({ source: SOURCE, studentId: { $in: ids } }).select('studentId name rollNumber').lean();
    const byId = new Map(students.map((s) => [s.studentId, s]));
    rows.forEach((r) => {
      const s = byId.get(r.studentId);
      if (!r.studentName && s) r.studentName = s.name;
      if (s) r.rollNumber = s.rollNumber;
    });
  }
  if (req.params.list === 'payments' || req.params.list === 'adjustments') {
    rows.forEach((r) => { r.tovusBankAccount = r.mode === 'cash' ? null : lookup.bankAccountFor(r.bankAccountNumber); });
  }

  res.json({ success: true, data: rows, pagination: { page, limit, total, pages: Math.ceil(total / limit) || 1 } });
}));

module.exports = router;

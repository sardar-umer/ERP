/**
 * Finance → School Receivables (TIGES): review what the school ERP sync brought into Tovus.
 * "Sync now" copies the school data, "Post to the books" (Phase 3) books it in the school's company.
 * Mounted at /api/finance/school-receivables (authMiddleware applied in index.js).
 */
const express = require('express');
const { authorize } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const {
  SchoolStudent, SchoolFeeVoucher, SchoolFeePayment, SchoolFeeAdjustment, SchoolOpeningBalance
} = require('../models/finance/SchoolErp');
const { SOURCE, runSchoolErpSync, getSchoolSummary, getUnpostedSchoolReceivable, getSchoolReport, isMonth, monthRange } = require('../utils/schoolErpSync');
const { getMapping, saveMapping, getMappingLookup } = require('../utils/schoolErpMapping');
const { previewPosting, startPosting, linkHandEntry, unlinkHandEntry, getPostingStatus, bookedMap } = require('../utils/schoolErpPosting');
const { voucherFigures, totalFigures } = require('../utils/schoolVoucherFigures');

const { financeScope } = require('../utils/financeRouteScope');

const router = express.Router();
const FINANCE_ROLES = ['super_admin', 'admin', 'finance_manager', 'developer'];
const financeOnly = authorize(...FINANCE_ROLES);

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const LISTS = {
  vouchers: {
    Model: SchoolFeeVoucher,
    sort: { issueDate: -1, voucherNumber: -1 },
    search: ['voucherNumber', 'studentName', 'studentId'],
    dateField: 'issueDate',
    monthField: 'feeMonth' // the month the fee is for, not the issue date
  },
  payments: {
    Model: SchoolFeePayment,
    sort: { receivedDate: -1, paymentId: -1 },
    search: ['paymentId', 'bankReference', 'studentId', 'voucherNumbers.voucherNumber'],
    dateField: 'receivedDate'
  },
  // Received in the bank but not matched to a student by the school yet
  suspense: {
    Model: SchoolFeePayment,
    sort: { receivedDate: -1, paymentId: -1 },
    search: ['paymentId', 'bankReference', 'bankName', 'remarks'],
    dateField: 'receivedDate',
    only: { status: 'suspense' }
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
  res.json({ success: true, data: await getSchoolSummary({ month: isMonth(req.query.month) ? req.query.month : null }) });
}));

// Fees owed but not in the books yet, for the company chosen on the Finance Dashboard (null for other companies)
router.get('/not-in-books', financeOnly, asyncHandler(async (req, res) => {
  const { companyId } = await financeScope(req);
  res.json({ success: true, data: await getUnpostedSchoolReceivable(companyId) });
}));

// The school's own receivable report (arrears, received, balance …) exactly as its API sends it
router.get('/report', financeOnly, asyncHandler(async (req, res) => {
  try {
    res.json({ success: true, data: await getSchoolReport({ month: isMonth(req.query.month) ? req.query.month : null }) });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, message: err.message });
    throw err;
  }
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

const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

router.get('/posting/preview', financeOnly, asyncHandler(async (req, res) => {
  try {
    res.json({ success: true, data: await previewPosting({ upTo: isDay(req.query.upTo) ? req.query.upTo : undefined }) });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, message: err.message });
    throw err;
  }
}));

router.get('/posting/status', financeOnly, asyncHandler(async (req, res) => {
  res.json({ success: true, data: await getPostingStatus() });
}));

// A fee voucher typed by hand ↔ the school receipts it stands for, so posting does not count them twice
const handEntry = (work) => asyncHandler(async (req, res) => {
  try {
    await work(req.params.id, req.user?._id || req.user?.id);
    res.json({ success: true });
  } catch (err) {
    if (err.statusCode) return res.status(err.statusCode).json({ success: false, message: err.message });
    throw err;
  }
});
router.post('/posting/hand-booked/:id', financeOnly, handEntry(linkHandEntry));
router.delete('/posting/hand-booked/:id', financeOnly, handEntry(unlinkHandEntry));

// Answers at once and posts in the background (the first run books months of records); the screen asks /status
router.post('/posting/run', financeOnly, asyncHandler(async (req, res) => {
  try {
    const run = await startPosting({
      upTo: req.body?.upTo || undefined, userId: req.user?._id || req.user?.id, manualEntriesChecked: req.body?.manualEntriesChecked === true
    });
    run().catch((err) => console.error('School posting failed:', err.message));
    res.status(202).json({ success: true, message: 'Posting started' });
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
  if (cfg.only) Object.assign(filter, cfg.only);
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
  if (isMonth(req.query.month)) {
    if (cfg.monthField) filter[cfg.monthField] = req.query.month;
    else if (cfg.dateField) and.push({ [cfg.dateField]: monthRange(req.query.month) });
  }
  if (req.params.list === 'payments' && req.query.issue === 'no-bank') {
    and.push({ mode: { $ne: 'cash' }, $or: [{ bankAccountNumber: null }, { bankAccountNumber: '' }] });
  }
  const lookup = ['payments', 'suspense', 'adjustments'].includes(req.params.list) ? await getMappingLookup() : null;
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
  if (lookup) {
    rows.forEach((r) => { r.tovusBankAccount = r.mode === 'cash' ? null : lookup.bankAccountFor(r.bankAccountNumber); });
  }

  // Paid, arrears and balance like the school's voucher report, with a grand total of the whole filter
  let totals;
  if (req.params.list === 'vouchers') {
    const all = await SchoolFeeVoucher.find(filter).select('voucherId voucherNumber amount arrears status').lean();
    const figures = await voucherFigures(all);
    totals = totalFigures(all, figures);
    rows.forEach((r) => { r.figures = figures.get(r.voucherId) || null; });
  }

  const postedKey = {
    vouchers: [['voucher'], 'voucherId'], payments: [['payment'], 'paymentId'],
    adjustments: [['reversal', 'refund'], 'adjustmentId'], 'opening-balances': [['opening'], 'studentId']
  }[req.params.list];
  if (postedKey && rows.length) {
    const booked = await bookedMap(postedKey[0], rows.map((r) => r[postedKey[1]]));
    rows.forEach((r) => { r.booked = booked.get(r[postedKey[1]]) || null; });
  }

  res.json({ success: true, data: rows, ...(totals ? { totals } : {}), pagination: { page, limit, total, pages: Math.ceil(total / limit) || 1 } });
}));

module.exports = router;

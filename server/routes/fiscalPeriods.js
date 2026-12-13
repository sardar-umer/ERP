const express = require('express');
const { asyncHandler } = require('../middleware/errorHandler');
const { authorize } = require('../middleware/auth');
const FiscalPeriod = require('../models/finance/FiscalPeriod');
const JournalEntry = require('../models/finance/JournalEntry');
const { resolveCompanyForFinanceRoute, companyQuery } = require('../utils/financeCompanyContext');
const { fyRange, fyLabel, fyStartYearOf } = require('../utils/fiscalYear');

const router = express.Router();

// ─── GET all fiscal periods ──────────────────────────────────────────────────
router.get('/', asyncHandler(async (req, res) => {
  const { year, status, fiscalYear } = req.query;
  const company = await resolveCompanyForFinanceRoute(req);
  const query = companyQuery({}, company);
  // fiscalYear (July → June, by start year) is matched on dates, so periods made before the field existed count too
  const fy = parseInt(fiscalYear, 10);
  if (fy) {
    const { from, to } = fyRange(fy);
    query.startDate = { $gte: from, $lte: to };
  } else if (year) query.year = parseInt(year, 10);
  if (status) query.status = status;

  const periods = await FiscalPeriod.find(query)
    .populate('closedBy', 'firstName lastName')
    .populate('lockedBy', 'firstName lastName')
    .sort(fy ? { startDate: 1 } : { year: -1, month: -1 });

  res.json({ success: true, data: periods, ...(fy ? { fiscalYear: fy, fiscalYearLabel: fyLabel(fy) } : {}), currentFiscalYear: fyStartYearOf() });
}));

// ─── GET single period ───────────────────────────────────────────────────────
router.get('/:id', asyncHandler(async (req, res) => {
  const period = await FiscalPeriod.findById(req.params.id)
    .populate('closedBy', 'firstName lastName')
    .populate('lockedBy', 'firstName lastName');
  if (!period) return res.status(404).json({ success: false, message: 'Fiscal period not found' });
  res.json({ success: true, data: period });
}));

// ─── GENERATE periods for a year ────────────────────────────────────────────
router.post('/generate',
  authorize('super_admin', 'admin', 'finance_manager'),
  asyncHandler(async (req, res) => {
    // fiscalYear = start year of a July → June financial year (2026 = FY 2026-27)
    const fy = parseInt(req.body.fiscalYear ?? req.body.year, 10);
    if (!fy || fy < 2000 || fy > 2100) {
      return res.status(400).json({ success: false, message: 'Choose the financial year' });
    }
    const company = await resolveCompanyForFinanceRoute(req);
    if (!company || company.isAll) {
      return res.status(400).json({ success: false, message: 'Select one finance company to generate its periods' });
    }
    const created = await FiscalPeriod.generateFiscalYear(fy, req.user._id, company._id);
    res.status(201).json({
      success: true,
      message: created.length
        ? `Generated ${created.length} monthly period(s) for ${fyLabel(fy)} (July ${fy} – June ${fy + 1})`
        : `All 12 months of ${fyLabel(fy)} already exist`,
      data: created
    });
  })
);

// ─── CLOSE a period ──────────────────────────────────────────────────────────
router.put('/:id/close',
  authorize('super_admin', 'admin', 'finance_manager'),
  asyncHandler(async (req, res) => {
    const period = await FiscalPeriod.findById(req.params.id);
    if (!period) return res.status(404).json({ success: false, message: 'Fiscal period not found' });
    if (period.status !== 'open') {
      return res.status(400).json({ success: false, message: `Period is already ${period.status}` });
    }
    period.status = 'closed';
    period.closedBy = req.user._id;
    period.closedAt = new Date();
    if (req.body.notes) period.notes = req.body.notes;
    await period.save();
    res.json({ success: true, data: period, message: `Period "${period.name}" closed successfully` });
  })
);

// ─── REOPEN a closed period ──────────────────────────────────────────────────
router.put('/:id/reopen',
  authorize('super_admin', 'admin'),
  asyncHandler(async (req, res) => {
    const period = await FiscalPeriod.findById(req.params.id);
    if (!period) return res.status(404).json({ success: false, message: 'Fiscal period not found' });
    if (period.status === 'locked') {
      return res.status(400).json({ success: false, message: 'Locked periods cannot be reopened' });
    }
    period.status = 'open';
    period.closedBy = undefined;
    period.closedAt = undefined;
    await period.save();
    res.json({ success: true, data: period, message: `Period "${period.name}" reopened` });
  })
);

// ─── LOCK a period (irreversible by normal users) ────────────────────────────
router.put('/:id/lock',
  authorize('super_admin'),
  asyncHandler(async (req, res) => {
    const period = await FiscalPeriod.findById(req.params.id);
    if (!period) return res.status(404).json({ success: false, message: 'Fiscal period not found' });
    if (period.status === 'open') {
      return res.status(400).json({ success: false, message: 'Close the period before locking it' });
    }
    period.status = 'locked';
    period.lockedBy = req.user._id;
    period.lockedAt = new Date();
    await period.save();
    res.json({ success: true, data: period, message: `Period "${period.name}" locked permanently` });
  })
);

// ─── Summary: JE count and total amounts for a period ───────────────────────
router.get('/:id/summary', asyncHandler(async (req, res) => {
  const period = await FiscalPeriod.findById(req.params.id);
  if (!period) return res.status(404).json({ success: false, message: 'Fiscal period not found' });

  const jeQuery = {
    date: { $gte: period.startDate, $lte: period.endDate },
    status: 'posted'
  };
  if (period.companyId) jeQuery.companyId = period.companyId;

  const entries = await JournalEntry.find(jeQuery).select('totalDebits totalCredits referenceType');

  const summary = {
    period: period.name,
    status: period.status,
    journalEntryCount: entries.length,
    totalDebits: entries.reduce((s, e) => s + e.totalDebits, 0),
    totalCredits: entries.reduce((s, e) => s + e.totalCredits, 0),
    byReferenceType: {}
  };
  for (const e of entries) {
    const rt = e.referenceType || 'manual';
    summary.byReferenceType[rt] = (summary.byReferenceType[rt] || 0) + 1;
  }

  res.json({ success: true, data: summary });
}));

module.exports = router;

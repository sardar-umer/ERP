/**
 * Land Acquisition → Reports → Land Purchase Detail Report.
 * One row per deal: the purchase, its transfers (intiqal / registry), installments and payments.
 * Mounted under /api/taj-residencia/land-acquisition (authMiddleware in index.js).
 */
const express = require('express');
const mongoose = require('mongoose');
const { asyncHandler } = require('../middleware/errorHandler');
const LandPurchase = require('../models/tajResidencia/LandPurchase');
const LandTransfer = require('../models/tajResidencia/LandTransfer');
require('../models/tajResidencia/LandParty');
require('../models/tajResidencia/LandMoza');
const { normalizeArea, addAreas } = require('../utils/landAreaUnits');

const router = express.Router();
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const ids = (v) => String(v || '').split(',').map((s) => s.trim()).filter((s) => mongoose.Types.ObjectId.isValid(s));
const nums = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean).map(Number).filter((n) => Number.isFinite(n));
const ZERO = { kanal: 0, marla: 0, sarsai: 0 };
const isCommission = (type) => /commission/i.test(String(type || ''));
const hasFile = (v) => Boolean(String(v || '').trim());

/**
 * `docs` filter on transfers. By number entered on the transfer (Inteqal No. / Registry No.):
 *   inteqal | registry | both | missing (either number not entered)
 * By document uploaded on the transfer (Inteqal / Registry file):
 *   inteqalFile | registryFile | missingFile (a number is entered but its document is not uploaded)
 * Empty = all transfers.
 */
const DOC_FILTERS = {
  inteqal: (t) => hasFile(t.intiqalNo),
  registry: (t) => hasFile(t.registryNo),
  both: (t) => hasFile(t.intiqalNo) && hasFile(t.registryNo),
  missing: (t) => !hasFile(t.intiqalNo) || !hasFile(t.registryNo),
  inteqalFile: (t) => hasFile(t.inteqalAttachment),
  registryFile: (t) => hasFile(t.registryAttachment),
  missingFile: (t) => (hasFile(t.intiqalNo) && !hasFile(t.inteqalAttachment)) || (hasFile(t.registryNo) && !hasFile(t.registryAttachment))
};

// GET /reports/purchase-detail/options — lists for the filter popup
router.get('/reports/purchase-detail/options', asyncHandler(async (req, res) => {
  const rows = await LandPurchase.find({ isActive: true })
    .select('dealNo purchaseNo moza dealer seller purchaseDate')
    .populate('moza', 'name').populate('dealer', 'name').populate('seller', 'name')
    .sort({ dealNo: 1 }).lean();
  const mozas = new Map();
  const agents = new Map();
  rows.forEach((r) => {
    if (r.moza?._id) mozas.set(String(r.moza._id), r.moza.name);
    if (r.dealer?._id) agents.set(String(r.dealer._id), r.dealer.name);
  });
  const byName = (a, b) => a.name.localeCompare(b.name);
  res.json({
    success: true,
    data: {
      mozas: [...mozas].map(([_id, name]) => ({ _id, name })).sort(byName),
      agents: [...agents].map(([_id, name]) => ({ _id, name })).sort(byName),
      purchases: rows.map((r) => ({
        _id: r._id,
        dealNo: r.dealNo,
        purchaseNo: r.purchaseNo,
        mozaId: r.moza?._id || null,
        mozaName: r.moza?.name || '',
        agentId: r.dealer?._id || null,
        sellerName: r.seller?.name || ''
      }))
    }
  });
}));

/** Payment rows of a purchase: ERP vouchers (linked journal entry) and imported legacy payments */
const paymentsOf = (p, jeById) => {
  const out = [];
  if ((Number(p.tokenAmount) || 0) > 0 && (p.tokenPaymentDate || p.tokenVoucherEntryId)) {
    const je = p.tokenVoucherEntryId ? jeById.get(String(p.tokenVoucherEntryId)) : null;
    out.push({
      refNo: je?.entryNumber || p.refNo || '',
      description: 'Token',
      amount: round2(p.tokenAmount),
      chequeNo: je ? p.refNo || '' : '',
      chequeDate: p.tokenPaymentDate || null,
      payee: p.narration || je?.description || p.paymentRemarks || '',
      state: je ? je.state : 'approved'
    });
  }
  (p.installments || []).forEach((i) => {
    const paid = Number(i.paidAmount) || 0;
    if (paid <= 0) return;
    const je = i.voucherEntryId ? jeById.get(String(i.voucherEntryId)) : null;
    if (je) {
      // Paid in the ERP: voucher no. from the journal entry; Ref / Cheque # is what Finance typed
      out.push({
        refNo: je.entryNumber, description: i.description, amount: round2(paid), chequeNo: i.refNo || '',
        chequeDate: i.paymentDate || null, payee: i.narration || je.description || '', state: je.state
      });
    } else {
      // Imported payments: voucher no. in refNo, cheque no. in narration, payee text in drawnOn
      out.push({
        refNo: i.refNo || '', description: i.description, amount: round2(paid), chequeNo: i.narration || '',
        chequeDate: i.paymentDate || null, payee: i.drawnOn || i.paymentRemarks || '', state: 'approved'
      });
    }
  });
  return out;
};

// GET /reports/purchase-detail?dealFrom&dealTo&from&to&mozas&agent&deals&purchase&docs
router.get('/reports/purchase-detail', asyncHandler(async (req, res) => {
  const q = { isActive: true };
  const dealNo = {};
  if (req.query.dealFrom !== undefined && req.query.dealFrom !== '') dealNo.$gte = Number(req.query.dealFrom);
  if (req.query.dealTo !== undefined && req.query.dealTo !== '') dealNo.$lte = Number(req.query.dealTo);
  const dealList = nums(req.query.deals);
  if (dealList.length) dealNo.$in = dealList;
  if (Object.keys(dealNo).length) q.dealNo = dealNo;
  if (req.query.from || req.query.to) {
    q.purchaseDate = {};
    if (req.query.from) q.purchaseDate.$gte = new Date(`${req.query.from}T00:00:00`);
    if (req.query.to) q.purchaseDate.$lte = new Date(`${req.query.to}T23:59:59.999`);
  }
  const mozaIds = ids(req.query.mozas);
  if (mozaIds.length) q.moza = { $in: mozaIds };
  if (ids(req.query.agent).length) q.dealer = ids(req.query.agent)[0];
  if (ids(req.query.purchase).length) q._id = ids(req.query.purchase)[0];

  const purchases = await LandPurchase.find(q)
    .populate('seller', 'name').populate('dealer', 'name').populate('moza', 'name')
    .sort({ purchaseDate: 1, dealNo: 1 }).limit(3000).lean();

  const purchaseIds = purchases.map((p) => p._id);
  const transfers = purchaseIds.length
    ? await LandTransfer.find({ landPurchase: { $in: purchaseIds }, isActive: true })
      .populate('seller', 'name cnic').populate('purchaser', 'name cnic')
      .sort({ transferDate: 1 }).lean()
    : [];
  const docFilter = DOC_FILTERS[String(req.query.docs || '')] || null;
  const transfersBy = new Map();
  transfers.forEach((t) => {
    if (docFilter && !docFilter(t)) return;
    const k = String(t.landPurchase);
    if (!transfersBy.has(k)) transfersBy.set(k, []);
    transfersBy.get(k).push(t);
  });

  // Voucher numbers and approval state of ERP payments
  const jeIds = [];
  purchases.forEach((p) => {
    if (p.tokenVoucherEntryId) jeIds.push(p.tokenVoucherEntryId);
    (p.installments || []).forEach((i) => { if (i.voucherEntryId) jeIds.push(i.voucherEntryId); });
  });
  const jeById = new Map();
  if (jeIds.length) {
    const JournalEntry = mongoose.model('JournalEntry');
    const jes = await JournalEntry.find({ _id: { $in: jeIds } }).select('entryNumber status isReversed description').lean();
    jes.forEach((je) => jeById.set(String(je._id), {
      entryNumber: je.entryNumber,
      description: je.description,
      state: je.isReversed || je.status === 'reversed' ? 'reversed' : je.status === 'posted' ? 'approved' : 'unapproved'
    }));
  }

  const totals = {
    area: { ...ZERO }, purchaseAmount: 0, transferArea: { ...ZERO }, transferCharges: 0, commission: 0,
    approved: 0, unapproved: 0, reversed: 0,
    docs: { transfers: 0, inteqalNo: 0, registryNo: 0, inteqalFile: 0, registryFile: 0 }
  };

  // With a documents filter, only deals that have a matching transfer are listed
  const listed = docFilter ? purchases.filter((p) => transfersBy.has(String(p._id))) : purchases;

  const rows = listed.map((p) => {
    const area = normalizeArea(p.totalArea || {});
    const amount = round2(p.agreedAmount || (Number(p.ratePerKanal) || 0) * (area.kanal + area.marla / 20 + area.sarsai / 180));
    totals.area = addAreas(totals.area, area);
    totals.purchaseAmount += amount;

    const tRows = (transfersBy.get(String(p._id)) || []).map((t) => {
      const charges = (t.transferPayments || []).reduce((s, x) => s + (isCommission(x.paymentType) ? 0 : Number(x.amount) || 0), 0);
      const commission = (t.transferPayments || []).reduce((s, x) => s + (isCommission(x.paymentType) ? Number(x.amount) || 0 : 0), 0);
      return {
        intiqalNo: t.intiqalNo || '', registryNo: t.registryNo || '', transferDate: t.transferDate,
        inteqalAttachment: hasFile(t.inteqalAttachment) ? t.inteqalAttachment : '',
        registryAttachment: hasFile(t.registryAttachment) ? t.registryAttachment : '',
        area: normalizeArea(t.transferArea || {}), transferCharges: round2(charges), commission: round2(commission),
        // Who transferred the land (seller on the inteqal) and to whom (purchaser)
        sellerName: t.seller?.name || t.sellerName || '', sellerCnic: t.seller?.cnic || t.sellerCnic || '',
        purchaserName: t.purchaser?.name || t.purchaserName || '', purchaserCnic: t.purchaser?.cnic || t.purchaserCnic || ''
      };
    });
    const tTotal = tRows.reduce((s, t) => ({
      area: addAreas(s.area, t.area), transferCharges: s.transferCharges + t.transferCharges, commission: s.commission + t.commission
    }), { area: { ...ZERO }, transferCharges: 0, commission: 0 });
    totals.transferArea = addAreas(totals.transferArea, tTotal.area);
    totals.docs.transfers += tRows.length;
    totals.docs.inteqalNo += tRows.filter((t) => hasFile(t.intiqalNo)).length;
    totals.docs.registryNo += tRows.filter((t) => hasFile(t.registryNo)).length;
    totals.docs.inteqalFile += tRows.filter((t) => t.inteqalAttachment).length;
    totals.docs.registryFile += tRows.filter((t) => t.registryAttachment).length;
    totals.transferCharges += tTotal.transferCharges;
    totals.commission += tTotal.commission;

    const payments = paymentsOf(p, jeById);
    payments.forEach((x) => { totals[x.state] += x.amount; });

    const khasras = (p.lines || []).flatMap((l) => String(l.khasraNo || '').split(/[,\s]+/)).map((s) => s.trim()).filter(Boolean);
    return {
      _id: p._id,
      date: p.purchaseDate,
      dealNo: p.dealNo,
      purchaseNo: p.purchaseNo,
      sellerName: p.seller?.name || '',
      agentName: p.dealer?.name || '',
      moza: p.moza?.name || '',
      khasra: [...new Set(khasras)].join(' - '),
      area,
      ratePerKanal: round2(p.ratePerKanal),
      amount,
      transfers: tRows,
      transferTotal: { ...tTotal, transferCharges: round2(tTotal.transferCharges), commission: round2(tTotal.commission) },
      installments: (p.installments || []).map((i) => ({
        description: i.description, amount: round2(i.amount), paidAmount: round2(i.paidAmount), dueDate: i.dueDate, status: i.status
      })),
      payments,
      paymentTotal: round2(payments.reduce((s, x) => s + (x.state === 'reversed' ? 0 : x.amount), 0))
    };
  });

  ['purchaseAmount', 'transferCharges', 'commission', 'approved', 'unapproved', 'reversed'].forEach((k) => { totals[k] = round2(totals[k]); });
  totals.netReceived = round2(totals.approved + totals.unapproved);

  const agentNames = [...new Set(rows.map((r) => r.agentName).filter(Boolean))];
  res.json({ success: true, data: { rows, totals, agentName: agentNames.length === 1 ? agentNames[0] : agentNames.length ? 'Multiple' : '' } });
}));

module.exports = router;

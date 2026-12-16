const express = require('express');
const mongoose = require('mongoose');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { asyncHandler } = require('../middleware/errorHandler');
const LandTransfer = require('../models/tajResidencia/LandTransfer');
const LandPurchase = require('../models/tajResidencia/LandPurchase');
const LandParty = require('../models/tajResidencia/LandParty');
const LandMoza = require('../models/tajResidencia/LandMoza');
const LandMozaKhasraEntry = require('../models/tajResidencia/LandMozaKhasraEntry');
const LandPossession = require('../models/tajResidencia/LandPossession');
const LandRegistry = require('../models/tajResidencia/LandRegistry');
const {
  parseAreaInput,
  normalizeArea,
  toSarsais,
  MARLA_PER_KANAL,
  SARSAIS_PER_KANAL
} = require('../utils/landAreaUnits');
const { createLandPayments, discardLandPayments, hasActiveLandPayment, landPaymentsOf } = require('../utils/landPayment');
const { syncTransferPaymentStatus } = require('../utils/landPurchaseBalances');

const router = express.Router();

const transferUploadDir = path.join(__dirname, '../uploads/land-acquisition-transfer');
const transferUploadStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    if (!fs.existsSync(transferUploadDir)) {
      fs.mkdirSync(transferUploadDir, { recursive: true });
    }
    cb(null, transferUploadDir);
  },
  filename: (req, file, cb) => {
    const unique = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    cb(null, `transfer-${file.fieldname}-${unique}${path.extname(file.originalname)}`);
  }
});

const transferUpload = multer({
  storage: transferUploadStorage,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/') || file.mimetype === 'application/pdf') {
      cb(null, true);
    } else {
      cb(new Error('Attachments must be PDF or image files'), false);
    }
  }
});

const handleTransferUpload = (req, res, next) => {
  transferUpload.fields([
    { name: 'inteqalAttachment', maxCount: 1 },
    { name: 'registryAttachment', maxCount: 1 }
  ])(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({ success: false, message: 'Attachment must be 15 MB or less' });
    }
    return res.status(400).json({ success: false, message: err.message || 'File upload error' });
  });
};

const areaToDecimalKanal = (area) => {
  const a = normalizeArea(area);
  return a.kanal + (a.marla / MARLA_PER_KANAL) + (a.sarsai / SARSAIS_PER_KANAL);
};

const roundMoney = (value) => Math.round((Number(value) || 0) * 100) / 100;

const parseJsonField = (val) => {
  if (typeof val === 'string' && (val.startsWith('{') || val.startsWith('['))) {
    try { return JSON.parse(val); } catch { return val; }
  }
  return val;
};

const cleanObjectId = (val) => {
  if (!val || val === 'null' || val === 'undefined') return undefined;
  const str = String(val).trim();
  return mongoose.Types.ObjectId.isValid(str) ? str : undefined;
};

const parseLines = (lines = []) => {
  const arr = parseJsonField(lines);
  if (!Array.isArray(arr)) return [];
  return arr.map((line) => {
    const validKhasraEntry = cleanObjectId(line.khasraEntry);
    return {
      khasraEntry: validKhasraEntry,
      khewatNo: String(line.khewatNo || '').trim(),
      khasraNo: String(line.khasraNo || '').trim(),
      khasraArea: parseAreaInput(line.khasraArea)
    };
  }).filter((line) => line.khasraEntry || line.khasraNo);
};

const parseTransferPayments = (payments = []) => {
  const arr = parseJsonField(payments);
  if (!Array.isArray(arr)) return [];
  return arr
    .map((row) => ({
      ...(cleanObjectId(row._id) ? { _id: cleanObjectId(row._id) } : {}),
      paymentType: String(row.paymentType || '').trim(),
      status: row.status === 'Paid' ? 'Paid' : 'Pending',
      description: String(row.description || '').trim(),
      amount: roundMoney(row.amount),
      amountInWords: String(row.amountInWords || '').trim(),
      paymentDate: row.paymentDate ? new Date(row.paymentDate) : undefined,
      paymentMode: String(row.paymentMode || '').trim(),
      drawnOn: String(row.drawnOn || '').trim(),
      refNo: String(row.refNo || '').trim(),
      payeeName: String(row.payeeName || '').trim(),
      instrument: String(row.instrument || '').trim(),
      instrumentDate: row.instrumentDate ? new Date(row.instrumentDate) : undefined
    }))
    .filter((row) => row.paymentType);
};

const sumTransferPayments = (payments = []) =>
  payments.reduce((sum, row) => sum + roundMoney(row.amount), 0);

/**
 * Rows sent back by the transfer form keep their id and payment details. A row paid through Finance is kept exactly as
 * it is (it can be neither changed nor removed here), so editing a transfer never loses its voucher.
 */
const PAYMENT_FIELDS = ['bankAccountId', 'whtRate', 'narration', 'voucherEntryId'];
const keepPaidRows = (existingRows, incomingRows) => {
  const locked = (row) => row.status === 'Paid' && row.voucherEntryId;
  const byId = new Map(existingRows.map((r) => [String(r._id), r.toObject ? r.toObject() : r]));
  const used = new Set();
  const rows = incomingRows.map((row) => {
    const old = row._id && !used.has(String(row._id)) ? byId.get(String(row._id)) : null;
    if (!old) {
      const { _id, ...fresh } = row;
      return fresh;
    }
    used.add(String(row._id));
    if (locked(old)) return old;
    PAYMENT_FIELDS.forEach((f) => { row[f] = old[f]; });
    return row;
  });
  return [...rows, ...[...byId.values()].filter((r) => locked(r) && !used.has(String(r._id)))];
};

const mapTransfer = (doc) => (doc?.toObject ? doc.toObject() : doc);

async function nextTransferNumbers() {
  const transfers = await LandTransfer.find({})
    .select('referenceNo transferNo')
    .lean();

  let maxUtn = 0;
  let maxLtn = 0;
  for (const row of transfers) {
    const ltnTransferMatch = String(row.transferNo || '').match(/LT-(\d+)/i);
    if (ltnTransferMatch) {
      const n = Number(ltnTransferMatch[1]);
      if (!Number.isNaN(n) && n > maxUtn) maxUtn = n;
    }
    const ltnMatch = String(row.referenceNo || '').match(/LTN-(\d+)/i);
    if (ltnMatch) {
      const n = Number(ltnMatch[1]);
      if (!Number.isNaN(n) && n > maxLtn) maxLtn = n;
    }
  }

  const next = Math.max(maxUtn, maxLtn) + 1;
  return {
    transferNo: `LT-${String(next).padStart(4, '0')}`,
    referenceNo: `LTN-${String(next).padStart(6, '0')}`
  };
};

const buildTransferPayload = (req, purchase) => {
  const body = req.body || {};
  const files = req.files || {};

  const purchaseArea = parseAreaInput(parseJsonField(body.purchaseArea));
  const transferArea = parseAreaInput(parseJsonField(body.transferArea));
  const purchaseSizeInKanal = roundMoney(areaToDecimalKanal(purchaseArea));
  const transferSizeInKanal = roundMoney(areaToDecimalKanal(transferArea));
  const ratePerKanal = roundMoney(purchase?.ratePerKanal || body.ratePerKanal || 0);
  const transferPayments = parseTransferPayments(body.transferPayments);
  const totalTransferPayments = roundMoney(sumTransferPayments(transferPayments));

  let inteqalAttachment = String(body.inteqalAttachment || '').trim();
  if (files.inteqalAttachment?.[0]) {
    inteqalAttachment = `/uploads/land-acquisition-transfer/${files.inteqalAttachment[0].filename}`;
  }

  let registryAttachment = String(body.registryAttachment || '').trim();
  if (files.registryAttachment?.[0]) {
    registryAttachment = `/uploads/land-acquisition-transfer/${files.registryAttachment[0].filename}`;
  }

  return {
    referenceNo: String(body.referenceNo || '').trim(),
    transferDate: body.transferDate ? new Date(body.transferDate) : null,
    intiqalNo: String(body.intiqalNo || '').trim(),
    registryNo: String(body.registryNo || '').trim(),
    inteqalAttachment,
    registryAttachment,
    purchaser: cleanObjectId(body.purchaser),
    purchaserCnic: String(body.purchaserCnic || '').trim(),
    purchaserName: String(body.purchaserName || '').trim(),
    seller: cleanObjectId(body.seller),
    sellerCnic: String(body.sellerCnic || '').trim(),
    sellerName: String(body.sellerName || '').trim(),
    lines: parseLines(body.lines),
    purchaseArea,
    transferArea,
    purchaseSizeInKanal,
    transferSizeInKanal,
    ratePerKanal,
    transferPayments,
    totalTransferPayments,
    totalTransferPaymentsInWords: String(body.totalTransferPaymentsInWords || '').trim(),
    status: body.status === 'Closed' ? 'Closed' : 'Open'
  };
};

const validateTransferPayload = async (payload, purchase, { isCreate = false } = {}) => {
  if (!payload.referenceNo) {
    const err = new Error('Reference number is required');
    err.status = 400;
    throw err;
  }
  if (!payload.transferDate || Number.isNaN(payload.transferDate.getTime())) {
    const err = new Error('Transfer date is required');
    err.status = 400;
    throw err;
  }
  if (!payload.lines.length) {
    const err = new Error('At least one khasra is required');
    err.status = 400;
    throw err;
  }
  if (!toSarsais(payload.transferArea)) {
    const err = new Error('Transfer size is required');
    err.status = 400;
    throw err;
  }
  if (toSarsais(payload.transferArea) > toSarsais(payload.purchaseArea)) {
    const err = new Error('Transfer size cannot exceed selected purchase land size');
    err.status = 400;
    throw err;
  }

  if (isCreate) {
    const duplicateRef = await LandTransfer.findOne({
      referenceNo: payload.referenceNo,
      isActive: true
    });
    if (duplicateRef) {
      const err = new Error('Reference number already exists');
      err.status = 400;
      throw err;
    }
  }

  if (payload.purchaser) {
    const purchaserQuery = isCreate ? { _id: payload.purchaser, partyType: 'buyer', isActive: true } : { _id: payload.purchaser };
    const purchaser = await LandParty.findOne(purchaserQuery);
    if (!purchaser) {
      const err = new Error('Purchaser not found');
      err.status = 404;
      throw err;
    }
  }

  if (!payload.seller) {
    const err = new Error('Seller is required');
    err.status = 400;
    throw err;
  }

  const sellerQuery = isCreate ? { _id: payload.seller, partyType: 'seller', isActive: true } : { _id: payload.seller };
  const seller = await LandParty.findOne(sellerQuery);
  if (!seller) {
    const err = new Error('Seller not found');
    err.status = 404;
    throw err;
  }

  const mozaId = purchase.moza?._id || purchase.moza;
  for (const line of payload.lines) {
    if (!line.khasraEntry) continue;
    const entry = await LandMozaKhasraEntry.findOne({ _id: line.khasraEntry });
    if (!entry) {
      // If khasra entry doesn't exist by ID, clear the ID and retain khasraNo
      line.khasraEntry = undefined;
    }
  }
};

const populateTransfer = (query) => query
  .populate({
    path: 'landPurchase',
    select: 'purchaseNo dealNo ratePerKanal agreedAmount dealer',
    populate: { path: 'dealer', select: 'name' }
  })
  .populate('seller', 'name cnic phoneNumber')
  .populate('purchaser', 'name cnic phoneNumber')
  .populate('moza', 'name slug')
  .populate('lines.khasraEntry');

// GET /transfers/next-numbers
router.get('/transfers/next-numbers', asyncHandler(async (req, res) => {
  const data = await nextTransferNumbers();
  res.json({ success: true, data });
}));

// GET /transfers/deals
router.get('/transfers', asyncHandler(async (req, res) => {
  const search = String(req.query.search || '').trim();
  const purchase = String(req.query.purchase || '').trim();
  const moza = String(req.query.moza || '').trim();
  const dealer = String(req.query.dealer || '').trim();
  const purchaser = String(req.query.purchaser || '').trim();
  const missing = String(req.query.missing || '').trim();
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = req.query.limit === 'all' ? 999999 : Math.min(100, Math.max(1, Number(req.query.limit) || 25));
  const skip = (page - 1) * limit;

  const filter = { isActive: true };
  if (purchase) filter.landPurchase = purchase;
  if (moza) {
    if (mongoose.Types.ObjectId.isValid(moza)) {
      filter.moza = new mongoose.Types.ObjectId(moza);
    } else {
      filter.moza = moza;
    }
  }

  // Dealer lives on the linked land purchase — resolve matching purchase IDs first
  if (dealer && mongoose.Types.ObjectId.isValid(dealer)) {
    const purchaseIds = await LandPurchase.find({
      dealer: new mongoose.Types.ObjectId(dealer)
    }).distinct('_id');
    filter.landPurchase = purchase
      ? (purchaseIds.some((id) => String(id) === String(purchase)) ? purchase : { $in: [] })
      : { $in: purchaseIds };
  }

  let transfers = await populateTransfer(LandTransfer.find(filter))
    .sort({ createdAt: -1 })
    .lean();

  // Safety net if purchase was inactive but transfer still references it
  if (dealer && mongoose.Types.ObjectId.isValid(dealer)) {
    const dealerId = String(dealer);
    transfers = transfers.filter((row) => {
      const d = row.landPurchase?.dealer;
      return String(d?._id || d || '') === dealerId;
    });
  }
  if (search) {
    const q = search.toLowerCase();
    transfers = transfers.filter((row) =>
      String(row.referenceNo || '').toLowerCase().includes(q)
      || String(row.transferNo || '').toLowerCase().includes(q)
      || String(row.purchaseNo || '').toLowerCase().includes(q)
      || String(row.landPurchase?.purchaseNo || '').toLowerCase().includes(q)
      || String(row.dealNo || '').includes(q)
      || String(row.intiqalNo || '').toLowerCase().includes(q)
      || String(row.registryNo || '').toLowerCase().includes(q)
      || String(row.moza?.name || '').toLowerCase().includes(q)
      || String(row.sellerName || '').toLowerCase().includes(q)
      || String(row.purchaserName || '').toLowerCase().includes(q)
      || String(row.seller?.name || '').toLowerCase().includes(q)
      || String(row.purchaser?.name || '').toLowerCase().includes(q)
      || String(row.seller?.cnic || '').toLowerCase().includes(q)
      || String(row.purchaser?.cnic || '').toLowerCase().includes(q)
      || String(row.landPurchase?.dealer?.name || '').toLowerCase().includes(q)
    );
  }

  if (purchaser) {
    const p = purchaser.toLowerCase();
    transfers = transfers.filter((row) => {
      const name = row.purchaser?.name || row.purchaserName || 'In Progress';
      return name.toLowerCase() === p;
    });
  }

  if (missing === 'registry') {
    transfers = transfers.filter(row => row.registryNo && row.registryNo.trim() !== '' && (!row.registryAttachment || row.registryAttachment.trim() === ''));
  } else if (missing === 'intiqal') {
    transfers = transfers.filter(row => {
      const hasIntiqalNo = row.intiqalNo && row.intiqalNo.trim() !== '';
      const hasInteqalDoc = row.inteqalAttachment && row.inteqalAttachment.trim() !== '';
      const hasRegistryDoc = row.registryAttachment && row.registryAttachment.trim() !== '';
      return (hasIntiqalNo && !hasInteqalDoc) || (!hasIntiqalNo && !hasInteqalDoc && hasRegistryDoc);
    });
  }

  const total = transfers.length;
  const pageRows = transfers.slice(skip, skip + limit);

  res.json({
    success: true,
    data: {
      transfers: pageRows,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) || 1 }
    }
  });
}));

// GET /transfers/:id
router.get('/transfers/:id', asyncHandler(async (req, res) => {
  const transfer = await populateTransfer(
    LandTransfer.findOne({ _id: req.params.id, isActive: true })
  );

  if (!transfer) {
    return res.status(404).json({ success: false, message: 'Land transfer not found' });
  }

  res.json({ success: true, data: { ...mapTransfer(transfer), financePayments: await landPaymentsOf(transfer._id) } });
}));

// POST /transfers
router.post('/transfers', handleTransferUpload, asyncHandler(async (req, res) => {
  const purchase = await LandPurchase.findOne({ _id: req.body.landPurchase, isActive: true })
    .populate('seller', 'name cnic')
    .populate('moza', 'name');

  if (!purchase) {
    return res.status(404).json({ success: false, message: 'Land purchase not found' });
  }

  const payload = buildTransferPayload(req, purchase);
  await validateTransferPayload(payload, purchase, { isCreate: true });

  const numbers = await nextTransferNumbers();
  const sellerId = payload.seller || purchase.seller?._id || purchase.seller;
  const sellerParty = await LandParty.findOne({ _id: sellerId, partyType: 'seller', isActive: true }).lean();

  const transfer = await LandTransfer.create({
    ...payload,
    transferNo: numbers.transferNo,
    referenceNo: payload.referenceNo || numbers.referenceNo,
    landPurchase: purchase._id,
    dealNo: purchase.dealNo,
    purchaseNo: purchase.purchaseNo,
    moza: purchase.moza?._id || purchase.moza,
    seller: sellerId,
    sellerCnic: payload.sellerCnic || sellerParty?.cnic || '',
    sellerName: payload.sellerName || sellerParty?.name || '',
    createdBy: req.user?._id || req.user?.id
  });

  const populated = await populateTransfer(LandTransfer.findById(transfer._id));
  res.status(201).json({ success: true, message: 'Land transfer created', data: mapTransfer(populated) });
}));

// PUT /transfers/:id
router.put('/transfers/:id', handleTransferUpload, asyncHandler(async (req, res) => {
  const existing = await LandTransfer.findOne({ _id: req.params.id, isActive: true });
  if (!existing) {
    return res.status(404).json({ success: false, message: 'Land transfer not found' });
  }

  let purchase = await LandPurchase.findOne({ _id: existing.landPurchase, isActive: true });
  if (!purchase) {
    purchase = await LandPurchase.findById(existing.landPurchase);
  }
  if (!purchase) {
    return res.status(404).json({ success: false, message: 'Linked land purchase not found' });
  }

  const payload = buildTransferPayload(req, purchase);
  if (payload.referenceNo !== existing.referenceNo) {
    const duplicateRef = await LandTransfer.findOne({
      referenceNo: payload.referenceNo,
      isActive: true,
      _id: { $ne: existing._id }
    });
    if (duplicateRef) {
      return res.status(400).json({ success: false, message: 'Reference number already exists' });
    }
  }

  await validateTransferPayload(payload, purchase);

  payload.transferPayments = keepPaidRows(existing.transferPayments, payload.transferPayments);
  payload.totalTransferPayments = roundMoney(sumTransferPayments(payload.transferPayments));
  Object.assign(existing, payload);
  existing.moza = purchase.moza?._id || purchase.moza;
  existing.updatedBy = req.user?._id || req.user?.id;
  await existing.save();

  const populated = await populateTransfer(LandTransfer.findById(existing._id));
  res.json({ success: true, message: 'Land transfer updated', data: mapTransfer(populated) });
}));

// PATCH /transfers/:id/close
router.patch('/transfers/:id/close', asyncHandler(async (req, res) => {
  const existing = await LandTransfer.findOne({ _id: req.params.id, isActive: true });
  if (!existing) {
    return res.status(404).json({ success: false, message: 'Land transfer not found' });
  }

  existing.status = 'Closed';
  existing.updatedBy = req.user?._id || req.user?.id;
  await existing.save();

  const populated = await populateTransfer(LandTransfer.findById(existing._id));
  res.json({ success: true, message: 'Land transfer closed', data: mapTransfer(populated) });
}));

// DELETE /transfers/:id
router.delete('/transfers/:id', asyncHandler(async (req, res) => {
  const existing = await LandTransfer.findOne({ _id: req.params.id, isActive: true });
  if (!existing) {
    return res.status(404).json({ success: false, message: 'Land transfer not found' });
  }

  if (await hasActiveLandPayment(existing._id)) {
    return res.status(400).json({ success: false, message: 'This land transfer has Finance vouchers, so it cannot be deleted.' });
  }

  existing.isActive = false;
  existing.updatedBy = req.user?._id || req.user?.id;
  await existing.save();

  res.json({ success: true, message: 'Land transfer deleted' });
}));

// GET /reports/land-summary — Land Summary Report by Moza
router.get('/reports/land-summary', asyncHandler(async (req, res) => {
  const SARSAIS_PER_MARLA = 9;
  const MARLA_PER_KANAL_CONST = 20;
  const TOTAL_SARSAIS_PER_KANAL = SARSAIS_PER_MARLA * MARLA_PER_KANAL_CONST;

  // Helper to convert {kanal, marla, sarsai} to total sarsais
  const toSarsaisLocal = (area) => {
    const a = area || {};
    return ((Number(a.kanal) || 0) * TOTAL_SARSAIS_PER_KANAL)
      + ((Number(a.marla) || 0) * SARSAIS_PER_MARLA)
      + (Number(a.sarsai) || 0);
  };

  // Helper to convert sarsais back to {kanal, marla, sarsai}
  const fromSarsais = (total) => {
    const kanal = Math.floor(total / TOTAL_SARSAIS_PER_KANAL);
    const rem1 = total % TOTAL_SARSAIS_PER_KANAL;
    const marla = Math.floor(rem1 / SARSAIS_PER_MARLA);
    const sarsai = Math.round((rem1 % SARSAIS_PER_MARLA) * 1000) / 1000;
    return { kanal, marla, sarsai };
  };

  // 1. Fetch all active purchases with moza info
  const purchases = await LandPurchase.find({ isActive: true })
    .populate('moza', 'name')
    .lean();

  // 2. Fetch all active transfers for transfer charges aggregation
  const transfers = await LandTransfer.find({ isActive: true })
    .populate('moza', 'name')
    .populate('purchaser', 'name')
    .lean();

  // Build a map: purchaseId -> totalTransferPayments (transfer charges)
  const transferChargesByPurchase = {};
  for (const t of transfers) {
    const pid = String(t.landPurchase);
    transferChargesByPurchase[pid] = (transferChargesByPurchase[pid] || 0)
      + (Number(t.totalTransferPayments) || 0);
  }

  // 3. Group purchases by moza
  const mozaMap = {};
  for (const p of purchases) {
    const mozaId = String(p.moza?._id || p.moza);
    const mozaName = p.moza?.name || 'Unknown';
    if (!mozaMap[mozaId]) {
      mozaMap[mozaId] = {
        mozaId,
        mozaName,
        totalSarsais: 0,
        landValue: 0,
        transferCharges: 0,
        commission: 0
      };
    }
    mozaMap[mozaId].totalSarsais += toSarsaisLocal(p.totalArea);
    mozaMap[mozaId].landValue += Number(p.agreedAmount) || 0;
    mozaMap[mozaId].transferCharges += transferChargesByPurchase[String(p._id)] || 0;
    // Commission: govtLandValue is used as a proxy for commission/allied expense
    mozaMap[mozaId].commission += Number(p.govtLandValue) || 0;
  }

  // 4. Build result rows
  const rows = Object.values(mozaMap).map((m) => {
    const area = fromSarsais(m.totalSarsais);
    const totalAllied = m.landValue + m.transferCharges + m.commission;
    return {
      mozaName: m.mozaName,
      kanal: area.kanal,
      marla: area.marla,
      sarsai: area.sarsai,
      landValue: Math.round(m.landValue * 100) / 100,
      transferCharges: Math.round(m.transferCharges * 100) / 100,
      commission: Math.round(m.commission * 100) / 100,
      totalAllied: Math.round(totalAllied * 100) / 100
    };
  }).sort((a, b) => b.kanal - a.kanal || b.marla - a.marla);

  // 5. Grand totals
  const grandTotalSarsais = rows.reduce((s, r) => s + toSarsaisLocal({ kanal: r.kanal, marla: r.marla, sarsai: r.sarsai }), 0);
  const grandArea = fromSarsais(grandTotalSarsais);
  const totals = {
    kanal: grandArea.kanal,
    marla: grandArea.marla,
    sarsai: grandArea.sarsai,
    landValue: Math.round(rows.reduce((s, r) => s + r.landValue, 0) * 100) / 100,
    transferCharges: Math.round(rows.reduce((s, r) => s + r.transferCharges, 0) * 100) / 100,
    commission: Math.round(rows.reduce((s, r) => s + r.commission, 0) * 100) / 100,
    totalAllied: Math.round(rows.reduce((s, r) => s + r.totalAllied, 0) * 100) / 100
  };

  // 6. Owner (purchaser) summary by land transfer & Deals in Progress
  const purchaserMap = {};
  let noRegistrySarsais = 0;
  let noInteqalSarsais = 0;

  for (const t of transfers) {
    const name = t.purchaser?.name || t.purchaserName || 'In Progress';
    const sarsais = toSarsaisLocal(t.transferArea);
    
    // Always add to Owner Summary
    if (!purchaserMap[name]) purchaserMap[name] = { ownerName: name, totalSarsais: 0 };
    purchaserMap[name].totalSarsais += sarsais;

    // Deals in Progress
    // Un-Available Registries: Registry No exists but Registry Doc/Attachment does not
    if (t.registryNo && t.registryNo.trim() !== '' && (!t.registryAttachment || t.registryAttachment.trim() === '')) {
      noRegistrySarsais += sarsais;
    }
    
    // Un-Available Inteqal:
    // 1) Inteqal No exists but Inteqal Doc is missing
    // 2) Inteqal No is missing, Inteqal Doc is missing, but Registry Doc is present
    const hasIntiqalNo = t.intiqalNo && t.intiqalNo.trim() !== '';
    const hasInteqalDoc = t.inteqalAttachment && t.inteqalAttachment.trim() !== '';
    const hasRegistryDoc = t.registryAttachment && t.registryAttachment.trim() !== '';
    if ((hasIntiqalNo && !hasInteqalDoc) || (!hasIntiqalNo && !hasInteqalDoc && hasRegistryDoc)) {
      noInteqalSarsais += sarsais;
    }
  }

  const ownerRows = Object.values(purchaserMap).map((o) => {
    const area = fromSarsais(o.totalSarsais);
    return { ownerName: o.ownerName, kanal: area.kanal, marla: area.marla, sarsai: area.sarsai };
  }).sort((a, b) => b.kanal - a.kanal || b.marla - a.marla);

  const ownerTotalSarsais = ownerRows.reduce((s, r) => s + toSarsaisLocal({ kanal: r.kanal, marla: r.marla, sarsai: r.sarsai }), 0);
  const ownerTotalArea = fromSarsais(ownerTotalSarsais);
  const ownerTotals = { kanal: ownerTotalArea.kanal, marla: ownerTotalArea.marla, sarsai: ownerTotalArea.sarsai };

  // Generate Deals in Progress Rows
  const dealsInProgressRows = [];
  const noRegArea = fromSarsais(noRegistrySarsais);
  dealsInProgressRows.push({ ownerName: 'Un-Available Registries', type: 'registry', kanal: noRegArea.kanal, marla: noRegArea.marla, sarsai: noRegArea.sarsai });
  const noIntArea = fromSarsais(noInteqalSarsais);
  dealsInProgressRows.push({ ownerName: 'Un-Available Inteqal', type: 'inteqal', kanal: noIntArea.kanal, marla: noIntArea.marla, sarsai: noIntArea.sarsai });
  
  const dealsTotalSarsais = noRegistrySarsais + noInteqalSarsais;
  const dealsTotalArea = fromSarsais(dealsTotalSarsais);
  const dealsInProgressTotals = { kanal: dealsTotalArea.kanal, marla: dealsTotalArea.marla, sarsai: dealsTotalArea.sarsai };

  // 6a. Registry summary by moza
  const registries = await LandRegistry.find({ isActive: true }).populate('moza', 'name').lean();
  const registryMozaMap = {};
  for (const r of registries) {
    const mozaId = String(r.moza?._id || r.moza);
    const mozaName = r.moza?.name || 'Unknown';
    if (!registryMozaMap[mozaId]) registryMozaMap[mozaId] = { mozaName, totalSarsais: 0 };
    
    let registrySarsais = 0;
    if (r.lines && r.lines.length > 0) {
      for (const line of r.lines) {
        registrySarsais += toSarsaisLocal(line.acquiredArea);
      }
    } else {
      registrySarsais = toSarsaisLocal(r.totalArea);
    }
    registryMozaMap[mozaId].totalSarsais += registrySarsais;
  }

  const registryMozaRows = Object.values(registryMozaMap).map((m) => {
    const area = fromSarsais(m.totalSarsais);
    return { mozaName: m.mozaName, kanal: area.kanal, marla: area.marla, sarsai: area.sarsai };
  }).sort((a, b) => b.kanal - a.kanal || b.marla - a.marla);

  const registryTotalSarsais = registryMozaRows.reduce((s, r) => s + toSarsaisLocal({ kanal: r.kanal, marla: r.marla, sarsai: r.sarsai }), 0);
  const registryTotalArea = fromSarsais(registryTotalSarsais);
  const registryMozaTotals = { kanal: registryTotalArea.kanal, marla: registryTotalArea.marla, sarsai: registryTotalArea.sarsai };

  // 7. Overall Dashboard Totals & Possession by moza
  const possessions = await LandPossession.find({ isActive: true })
    .populate('moza', 'name')
    .lean();

  const possessionMozaMap = {};
  const unregisteredPossessionMozaMap = {};
  let totalPossessedSarsais = 0;
  let totalUnregisteredPossessedSarsais = 0;
  for (const pos of possessions) {
    const mozaId = String(pos.moza?._id || pos.moza);
    const mozaName = pos.moza?.name || 'Unknown';
    const isDocRegistered = !!(pos.registry || (pos.lines && pos.lines.some(l => l.registry)));

    if (pos.lines && pos.lines.length > 0) {
      for (const line of pos.lines) {
        const lineSars = toSarsaisLocal(line.possessedArea);
        const isRegistered = !!(pos.registry || line.registry);
        if (isRegistered) {
          if (!possessionMozaMap[mozaId]) possessionMozaMap[mozaId] = { mozaName, totalSarsais: 0 };
          possessionMozaMap[mozaId].totalSarsais += lineSars;
          totalPossessedSarsais += lineSars;
        } else {
          if (!unregisteredPossessionMozaMap[mozaId]) unregisteredPossessionMozaMap[mozaId] = { mozaName, totalSarsais: 0 };
          unregisteredPossessionMozaMap[mozaId].totalSarsais += lineSars;
          totalUnregisteredPossessedSarsais += lineSars;
        }
      }
    } else {
      const fallbackSars = toSarsaisLocal(pos.totalArea);
      if (isDocRegistered) {
        if (!possessionMozaMap[mozaId]) possessionMozaMap[mozaId] = { mozaName, totalSarsais: 0 };
        possessionMozaMap[mozaId].totalSarsais += fallbackSars;
        totalPossessedSarsais += fallbackSars;
      } else {
        if (!unregisteredPossessionMozaMap[mozaId]) unregisteredPossessionMozaMap[mozaId] = { mozaName, totalSarsais: 0 };
        unregisteredPossessionMozaMap[mozaId].totalSarsais += fallbackSars;
        totalUnregisteredPossessedSarsais += fallbackSars;
      }
    }
  }

  const possessionMozaRows = Object.values(possessionMozaMap).map((m) => {
    const area = fromSarsais(m.totalSarsais);
    return { mozaName: m.mozaName, kanal: area.kanal, marla: area.marla, sarsai: area.sarsai };
  }).sort((a, b) => b.kanal - a.kanal || b.marla - a.marla);

  const possessionTotalArea = fromSarsais(totalPossessedSarsais);
  const possessionMozaTotals = { kanal: possessionTotalArea.kanal, marla: possessionTotalArea.marla, sarsai: possessionTotalArea.sarsai };

  const unregisteredPossessionMozaRows = Object.values(unregisteredPossessionMozaMap).map((m) => {
    const area = fromSarsais(m.totalSarsais);
    return { mozaName: m.mozaName, kanal: area.kanal, marla: area.marla, sarsai: area.sarsai };
  }).sort((a, b) => b.kanal - a.kanal || b.marla - a.marla);

  const unregisteredPossessionTotalArea = fromSarsais(totalUnregisteredPossessedSarsais);
  const unregisteredPossessionMozaTotals = { kanal: unregisteredPossessionTotalArea.kanal, marla: unregisteredPossessionTotalArea.marla, sarsai: unregisteredPossessionTotalArea.sarsai };

  // 7a. Pending Possession summary by moza
  const pendingPossessionMozaMap = {};
  let totalPendingSarsais = 0;
  for (const mozaId in registryMozaMap) {
    const regSarsais = registryMozaMap[mozaId].totalSarsais;
    const posSarsais = possessionMozaMap[mozaId] ? possessionMozaMap[mozaId].totalSarsais : 0;
    const pendingSarsais = Math.max(0, regSarsais - posSarsais);
    if (pendingSarsais > 0) {
      pendingPossessionMozaMap[mozaId] = { mozaName: registryMozaMap[mozaId].mozaName, totalSarsais: pendingSarsais };
      totalPendingSarsais += pendingSarsais;
    }
  }

  const pendingPossessionMozaRows = Object.values(pendingPossessionMozaMap).map((m) => {
    const area = fromSarsais(m.totalSarsais);
    return { mozaName: m.mozaName, kanal: area.kanal, marla: area.marla, sarsai: area.sarsai };
  }).sort((a, b) => b.kanal - a.kanal || b.marla - a.marla);

  const pendingTotalArea = fromSarsais(totalPendingSarsais);
  const pendingPossessionMozaTotals = { kanal: pendingTotalArea.kanal, marla: pendingTotalArea.marla, sarsai: pendingTotalArea.sarsai };

  const totalPurchaseSarsais = grandTotalSarsais;
  const remainingSarsais = Math.max(0, totalPurchaseSarsais - totalPossessedSarsais);

  const dashboardTotals = {
    purchased: fromSarsais(totalPurchaseSarsais),
    possessed: fromSarsais(totalPossessedSarsais),
    remaining: fromSarsais(remainingSarsais)
  };

  res.json({
    success: true,
    data: {
      landSummary: { rows, totals },
      ownerSummary: { rows: ownerRows, totals: ownerTotals },
      dealsInProgressSummary: { rows: dealsInProgressRows, totals: dealsInProgressTotals },
      dashboardTotals,
      registryMozaSummary: { rows: registryMozaRows, totals: registryMozaTotals },
      possessionMozaSummary: { rows: possessionMozaRows, totals: possessionMozaTotals },
      pendingPossessionMozaSummary: { rows: pendingPossessionMozaRows, totals: pendingPossessionMozaTotals },
      unregisteredPossessionMozaSummary: { rows: unregisteredPossessionMozaRows, totals: unregisteredPossessionMozaTotals }
    }
  });
}));
// POST /transfers/:id/payments
router.post('/transfers/:id/payments', asyncHandler(async (req, res) => {
  const existing = await LandTransfer.findOne({ _id: req.params.id, isActive: true });
  if (!existing) {
    return res.status(404).json({ success: false, message: 'Land transfer not found' });
  }

  const payEntries = [];
  const rowAlreadyQueued = (r) =>
    payEntries.some((e) => String(e.row._id) === String(r._id));

  if (Array.isArray(req.body.paymentRowsWithAmounts) && req.body.paymentRowsWithAmounts.length) {
    for (const entry of req.body.paymentRowsWithAmounts) {
      const rowId = entry.rowId || entry._id;
      if (!rowId) continue;
      const row = existing.transferPayments.id(rowId);
      if (!row || row.status === 'Paid') continue;
      payEntries.push({ row, amount: roundMoney(entry.amount) });
    }
  } else if (Array.isArray(req.body.paymentTypesWithAmounts) && req.body.paymentTypesWithAmounts.length) {
    // One array entry = one unpaid row (supports duplicate paymentType labels)
    for (const entry of req.body.paymentTypesWithAmounts) {
      const pt = String(entry.paymentType || '').trim();
      if (!pt) continue;
      const row = existing.transferPayments.find(
        (r) => r.paymentType === pt && r.status !== 'Paid' && !rowAlreadyQueued(r)
      );
      if (!row) continue;
      payEntries.push({ row, amount: roundMoney(entry.amount) });
    }
  } else if (Array.isArray(req.body.paymentTypes) && req.body.paymentTypes.length) {
    const pts = req.body.paymentTypes.map((t) => String(t).trim()).filter(Boolean);
    const total = roundMoney(req.body.amount);
    const perType = roundMoney(total / pts.length);
    pts.forEach((pt, i) => {
      const amount = i === pts.length - 1
        ? roundMoney(total - perType * (pts.length - 1))
        : perType;
      const row = existing.transferPayments.find(
        (r) => r.paymentType === pt && r.status !== 'Paid' && !rowAlreadyQueued(r)
      );
      if (row) payEntries.push({ row, amount });
    });
  } else if (req.body.paymentType) {
    const pt = String(req.body.paymentType).trim();
    const row = existing.transferPayments.find((r) => r.paymentType === pt && r.status !== 'Paid');
    if (row) payEntries.push({ row, amount: roundMoney(req.body.amount) });
  }

  if (!payEntries.length) {
    return res.status(400).json({ success: false, message: 'At least one payment row is required' });
  }

  const bankAccountId = req.body.bankAccountId || undefined;
  const paymentDate = req.body.paymentDate ? new Date(req.body.paymentDate) : new Date();
  const paymentMode = String(req.body.paymentMode || '').trim();
  const refNo = String(req.body.refNo || '').trim();
  const payeeName = String(req.body.payeeName || '').trim();
  const narration = String(req.body.narration || '').trim();
  const whtRate = Number(req.body.whtRate) || 0;
  const createdBy = req.user?._id || req.user?.id;

  const paidRows = payEntries.map(({ row, amount }) => ({ row, amount: amount > 0 ? amount : roundMoney(row.amount) }));

  // The voucher first: if Finance's accounts are not ready the payment is refused and nothing is marked paid
  let applications = [];
  if (bankAccountId && paidRows.some((p) => p.amount > 0)) {
    try {
      applications = await createLandPayments([{
        sourceType: 'transfer',
        source: existing,
        items: paidRows.filter((p) => p.amount > 0).map(({ row, amount }) => ({
          kind: 'transfer', rowId: row._id, label: row.paymentType, amount, bankAccountId, whtRate
        })),
        landAccountId: req.body.landAccountId,
        paymentDate,
        paymentMode,
        reference: refNo,
        payeeName,
        narration,
        user: req.user
      }]);
    } catch (err) {
      if (!err.statusCode) throw err;
      return res.status(err.statusCode).json({ success: false, message: err.message });
    }
  }

  for (const { row: existingRow, amount: ptAmount } of paidRows) {
    existingRow.status = 'Paid';
    if (ptAmount > 0) existingRow.amount = ptAmount;
    existingRow.paymentDate = paymentDate;
    existingRow.paymentMode = paymentMode;
    existingRow.bankAccountId = bankAccountId;
    existingRow.whtRate = whtRate;
    existingRow.refNo = refNo;
    existingRow.payeeName = payeeName;
    existingRow.narration = narration;
    if (applications.length && ptAmount > 0) existingRow.voucherEntryId = applications[0].journalEntryId;
  }

  // Recompute totals
  existing.totalTransferPayments = roundMoney(sumTransferPayments(existing.transferPayments));
  existing.totalTransferPaymentsInWords = String(req.body.totalTransferPaymentsInWords || existing.totalTransferPaymentsInWords || '').trim();

  syncTransferPaymentStatus(existing);
  existing.updatedBy = createdBy;
  try {
    await existing.save();
  } catch (err) {
    await discardLandPayments(applications);
    throw err;
  }

  const populated = await LandTransfer.findById(existing._id)
    .populate('landPurchase', 'purchaseNo dealNo ratePerKanal agreedAmount')
    .populate('seller', 'name cnic phoneNumber')
    .populate('purchaser', 'name cnic phoneNumber')
    .populate('moza', 'name slug');

  res.status(201).json({ success: true, message: applications.length ? 'Transfer payment sent to Finance. The voucher is waiting for Sr Manager Accounts and GM Finance.' : 'Transfer payment recorded without a Finance voucher (no Pay From Account was chosen)', data: mapTransfer(populated) });
}));



module.exports = router;

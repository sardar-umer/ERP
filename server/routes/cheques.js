/**
 * Cheque register and post-dated cheques (mounted at /api/finance/cheques).
 *
 * Issued cheques / cheque books
 *   GET    /register?accountId&asOf            cheques written (from vouchers), cheque books with their leaves, duplicates
 *   POST   /books                               add a cheque book { accountId, fromNo, toNo, receivedOn, notes }
 *   PUT    /books/:id                           { notes, status: active | closed }
 *   POST   /books/:id/cancel-leaf               spoiled / cancelled leaf { no, reason }
 *   DELETE /books/:id                           only while no leaf is used or cancelled
 *
 * Post-dated cheques (received from customers / parties, or issued to vendors) — utils/chequeRegister.js header
 *   GET    /pdc?direction&status                list + maturity summary
 *   POST   /pdc                                 add one
 *   POST   /pdc/import                          Excel (template: /templates/Post_Dated_Cheques_Template.xlsx)
 *   PUT    /pdc/:id                             edit while held
 *   POST   /pdc/:id/present                     { date, bankAccountId?, counterAccountId? } → draft BRV / BPV
 *   POST   /pdc/:id/bounce                      { date, reason } → draft voucher cancelled, or draft reversal JV
 *   POST   /pdc/:id/cancel                      { reason } — returned to the party / replaced (held only)
 */
const express = require('express');
const multer = require('multer');
const XLSX = require('xlsx');
const { authorize } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { financeScope } = require('../utils/financeRouteScope');
const { chequeRegister, chequeNum, STALE_MONTHS } = require('../utils/chequeRegister');
const Account = require('../models/finance/Account');
const JournalEntry = require('../models/finance/JournalEntry');
const ChequeBook = require('../models/finance/ChequeBook');
const PostDatedCheque = require('../models/finance/PostDatedCheque');

const router = express.Router();
const FINANCE_ROLES = ['super_admin', 'admin', 'finance_manager'];
const OBJECT_ID_RE = /^[0-9a-fA-F]{24}$/;
const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const pk = (n) => Number(n || 0).toLocaleString('en-PK');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => (/\.(xlsx|xls|csv)$/i.test(file.originalname || '')
    ? cb(null, true) : cb(new Error('Upload an Excel (.xlsx / .xls) or CSV file')))
});

/** YYYY-MM-DD → local midnight (refuses impossible dates) */
const parseYmd = (v) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '').trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]) ? d : null;
};
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };

const scopeCompany = async (req, { required = true } = {}) => {
  const { companyId } = await financeScope(req);
  if (required && !companyId) throw httpError(400, 'Select one finance company first');
  return companyId || null;
};

/** An account of this company */
const { assertOwnedBy, costCenterOfCompany } = require('../utils/financeCompanyOwnership');

const loadAccount = async (companyId, id, label) => {
  if (!OBJECT_ID_RE.test(String(id || ''))) throw httpError(400, `Select the ${label}`);
  const acc = await Account.findById(id).select('name accountNumber companyId isActive').lean();
  if (!acc) throw httpError(404, `${label} not found`);
  await assertOwnedBy(acc, companyId, label);
  return acc;
};

const sameCompany = (companyId, doc, label = 'record') => assertOwnedBy(doc, companyId, label);

/* ─── Issued cheques & cheque books ─────────────────────────────────────────── */

router.get('/register', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const companyId = await scopeCompany(req);
  const asOf = req.query.asOf ? parseYmd(req.query.asOf) : new Date();
  if (!asOf) throw httpError(400, 'Date must be YYYY-MM-DD');
  if (req.query.asOf) asOf.setHours(23, 59, 59, 999);
  const accountId = OBJECT_ID_RE.test(String(req.query.accountId || '')) ? req.query.accountId : null;
  const data = await chequeRegister({ companyId, accountId, asOf });
  const sum = (s) => data.cheques.filter((c) => s.includes(c.status));
  const total = (list) => r2(list.reduce((t, c) => t + c.amount, 0));
  res.json({
    success: true,
    data: {
      ...data,
      staleMonths: STALE_MONTHS,
      summary: {
        outstanding: { count: sum(['issued', 'stale']).length, amount: total(sum(['issued', 'stale'])) },
        stale: { count: sum(['stale']).length, amount: total(sum(['stale'])) },
        inApproval: { count: sum(['in_approval']).length, amount: total(sum(['in_approval'])) },
        cleared: { count: sum(['cleared']).length, amount: total(sum(['cleared'])) },
        missingLeaves: data.books.reduce((t, b) => t + b.counts.missing, 0),
        duplicates: data.duplicates.length
      }
    }
  });
}));

router.post('/books', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const companyId = await scopeCompany(req);
  const acc = await loadAccount(companyId, req.body.accountId, 'bank account');
  const fromNo = String(req.body.fromNo || '').trim();
  const toNo = String(req.body.toNo || '').trim();
  if (!/^\d{4,12}$/.test(fromNo) || !/^\d{4,12}$/.test(toNo)) throw httpError(400, 'Leaf numbers are 4 to 12 digits, as printed on the cheques');
  const from = chequeNum(fromNo);
  const to = chequeNum(toNo);
  if (to < from) throw httpError(400, 'The last leaf number is lower than the first');
  if (to - from + 1 > 1000) throw httpError(400, 'A cheque book can have at most 1,000 leaves');
  const others = await ChequeBook.find({ account: acc._id }).select('fromNo toNo').lean();
  const overlap = others.find((b) => from <= chequeNum(b.toNo) && to >= chequeNum(b.fromNo));
  if (overlap) throw httpError(400, `Overlaps the cheque book ${overlap.fromNo}–${overlap.toNo} of this account`);
  const book = await ChequeBook.create({
    companyId, account: acc._id, fromNo, toNo,
    receivedOn: parseYmd(req.body.receivedOn) || undefined,
    notes: String(req.body.notes || '').trim(),
    createdBy: req.user._id,
    history: [{ action: 'added', by: req.user._id }]
  });
  res.status(201).json({ success: true, message: `Cheque book ${fromNo}–${toNo} (${to - from + 1} leaves) added to ${acc.accountNumber} ${acc.name}`, data: book });
}));

const loadBook = async (req) => {
  if (!OBJECT_ID_RE.test(String(req.params.id || ''))) throw httpError(400, 'Invalid cheque book');
  const book = await ChequeBook.findById(req.params.id);
  if (!book) throw httpError(404, 'Cheque book not found');
  await sameCompany(await scopeCompany(req, { required: false }), book, 'cheque book');
  return book;
};

const usedInBook = async (req, book) => {
  const companyId = book.companyId || await scopeCompany(req, { required: false });
  const { books } = await chequeRegister({ companyId, accountId: book.account });
  return books.find((b) => String(b._id) === String(book._id));
};

router.put('/books/:id', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const book = await loadBook(req);
  if (req.body.notes !== undefined) book.notes = String(req.body.notes || '').trim();
  if (['active', 'closed'].includes(req.body.status) && req.body.status !== book.status) {
    book.status = req.body.status;
    book.history.push({ action: req.body.status === 'closed' ? 'closed' : 'reopened', by: req.user._id });
  }
  await book.save();
  res.json({ success: true, message: 'Cheque book saved', data: book });
}));

router.post('/books/:id/cancel-leaf', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const book = await loadBook(req);
  const no = String(req.body.no || '').trim();
  const reason = String(req.body.reason || '').trim();
  if (reason.length < 5) throw httpError(400, 'Write why the leaf is cancelled (at least 5 characters)');
  const n = chequeNum(no);
  if (!/^\d+$/.test(no) || n < chequeNum(book.fromNo) || n > chequeNum(book.toNo)) throw httpError(400, `Leaf ${no} is not in this book (${book.fromNo}–${book.toNo})`);
  if (book.cancelledLeaves.some((l) => chequeNum(l.no) === n)) throw httpError(400, `Leaf ${no} is already cancelled`);
  const reg = await usedInBook(req, book);
  const leaf = reg?.leaves.find((l) => l.num === n);
  if (leaf && leaf.cheques.some((c) => c.status !== 'reversed')) {
    throw httpError(400, `Leaf ${no} is used on ${leaf.cheques.map((c) => c.entryNumber).join(', ')}. To stop that cheque, reverse or cancel its voucher.`);
  }
  const shown = String(n).padStart(String(book.fromNo).length, '0');
  book.cancelledLeaves.push({ no: shown, reason, by: req.user._id });
  book.history.push({ action: `cancelled leaf ${shown}`, by: req.user._id, note: reason });
  await book.save();
  res.json({ success: true, message: `Leaf ${shown} recorded as cancelled`, data: book });
}));

router.delete('/books/:id', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const book = await loadBook(req);
  const reg = await usedInBook(req, book);
  if ((reg && reg.counts.used + reg.counts.duplicate > 0) || book.cancelledLeaves.length) {
    throw httpError(400, 'Leaves of this book are used or cancelled — close the book instead of deleting it');
  }
  await book.deleteOne();
  res.json({ success: true, message: `Cheque book ${book.fromNo}–${book.toNo} removed` });
}));

/* ─── Post-dated cheques ────────────────────────────────────────────────────── */

const PDC_POPULATE = [
  { path: 'bankAccount', select: 'name accountNumber' },
  { path: 'counterAccount', select: 'name accountNumber' },
  { path: 'voucher', select: 'entryNumber status voucherSeries date' },
  { path: 'reversalVoucher', select: 'entryNumber status voucherSeries date' }
];

const loadPdc = async (req) => {
  if (!OBJECT_ID_RE.test(String(req.params.id || ''))) throw httpError(400, 'Invalid cheque');
  const pdc = await PostDatedCheque.findById(req.params.id);
  if (!pdc) throw httpError(404, 'Cheque not found');
  await sameCompany(await scopeCompany(req, { required: false }), pdc, 'post-dated cheque');
  return pdc;
};

/** Validated fields of one cheque (shared by add, edit and import) */
const pdcFields = async (companyId, body, { partial = false } = {}) => {
  const out = {};
  const need = (k) => !partial || body[k] !== undefined;
  if (need('direction')) {
    if (!['received', 'issued'].includes(body.direction)) throw httpError(400, 'Received or issued?');
    out.direction = body.direction;
  }
  if (need('partyName')) {
    out.partyName = String(body.partyName || '').trim();
    if (out.partyName.length < 2) throw httpError(400, 'Party name is required');
  }
  if (body.partyType !== undefined) out.partyType = ['customer', 'vendor', 'employee', 'other'].includes(body.partyType) ? body.partyType : 'other';
  if (body.drawerBank !== undefined) out.drawerBank = String(body.drawerBank || '').trim();
  if (need('chequeNo')) {
    out.chequeNo = String(body.chequeNo || '').trim();
    if (!/^\d{4,12}$/.test(out.chequeNo)) throw httpError(400, 'Cheque number: 4 to 12 digits');
  }
  if (need('chequeDate')) {
    out.chequeDate = body.chequeDate instanceof Date ? body.chequeDate : parseYmd(body.chequeDate);
    if (!out.chequeDate) throw httpError(400, 'Cheque date is missing or is not a date');
  }
  if (need('amount')) {
    out.amount = r2(body.amount);
    if (!(out.amount > 0)) throw httpError(400, 'Amount must be more than zero');
  }
  if (body.bankAccountId !== undefined) out.bankAccount = body.bankAccountId ? (await loadAccount(companyId, body.bankAccountId, 'bank account'))._id : null;
  if (body.counterAccountId !== undefined) out.counterAccount = body.counterAccountId ? (await loadAccount(companyId, body.counterAccountId, 'other account'))._id : null;
  if (body.costCenter !== undefined) out.costCenter = await costCenterOfCompany(body.costCenter, companyId);
  if (body.notes !== undefined) out.notes = String(body.notes || '').trim();
  return out;
};

const assertNotDuplicate = async (companyId, f, exceptId = null) => {
  const dup = await PostDatedCheque.findOne({
    companyId, direction: f.direction, chequeNo: f.chequeNo, status: { $ne: 'cancelled' },
    ...(exceptId ? { _id: { $ne: exceptId } } : {})
  }).select('partyName amount chequeDate').lean();
  if (dup && (dup.partyName.toLowerCase() === f.partyName.toLowerCase() || Math.abs(dup.amount - f.amount) < 0.01)) {
    throw httpError(400, `Cheque ${f.chequeNo} is already recorded (${dup.partyName}, ${pk(dup.amount)}, ${ymd(new Date(dup.chequeDate))})`);
  }
};

router.get('/pdc', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const companyId = await scopeCompany(req);
  const q = { companyId };
  if (['received', 'issued'].includes(req.query.direction)) q.direction = req.query.direction;
  if (['held', 'presented', 'bounced', 'cancelled'].includes(req.query.status)) q.status = req.query.status;
  const list = await PostDatedCheque.find(q).populate(PDC_POPULATE).sort({ status: 1, chequeDate: 1 }).limit(3000).lean();

  // Maturity of cheques still held
  const today = startOfToday();
  const in7 = new Date(today); in7.setDate(in7.getDate() + 7);
  const in30 = new Date(today); in30.setDate(in30.getDate() + 30);
  const held = list.filter((p) => p.status === 'held');
  const bucket = (fn) => { const l = held.filter(fn); return { count: l.length, amount: r2(l.reduce((t, p) => t + p.amount, 0)) }; };
  const byMonth = {};
  held.forEach((p) => {
    const d = new Date(p.chequeDate);
    const k = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
    byMonth[k] = byMonth[k] || { month: k, received: 0, issued: 0, count: 0 };
    byMonth[k][p.direction] = r2(byMonth[k][p.direction] + p.amount);
    byMonth[k].count += 1;
  });
  res.json({
    success: true,
    data: {
      list,
      summary: {
        due: bucket((p) => new Date(p.chequeDate) <= today), // due or past due, not yet presented
        next7: bucket((p) => new Date(p.chequeDate) > today && new Date(p.chequeDate) <= in7),
        next30: bucket((p) => new Date(p.chequeDate) > in7 && new Date(p.chequeDate) <= in30),
        later: bucket((p) => new Date(p.chequeDate) > in30),
        byMonth: Object.values(byMonth).sort((a, b) => a.month.localeCompare(b.month))
      }
    }
  });
}));

router.post('/pdc', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const companyId = await scopeCompany(req);
  const f = await pdcFields(companyId, req.body);
  await assertNotDuplicate(companyId, f);
  const pdc = await PostDatedCheque.create({ ...f, companyId, createdBy: req.user._id, history: [{ action: 'recorded', by: req.user._id }] });
  res.status(201).json({ success: true, message: `Cheque ${pdc.chequeNo} of ${pdc.partyName} recorded`, data: pdc });
}));

router.put('/pdc/:id', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const pdc = await loadPdc(req);
  if (pdc.status !== 'held') throw httpError(400, `This cheque is ${pdc.status}; it can no longer be edited`);
  const f = await pdcFields(pdc.companyId, req.body, { partial: true });
  Object.assign(pdc, f);
  await assertNotDuplicate(pdc.companyId, pdc, pdc._id);
  pdc.history.push({ action: 'edited', by: req.user._id });
  await pdc.save();
  res.json({ success: true, message: 'Saved', data: await PostDatedCheque.findById(pdc._id).populate(PDC_POPULATE).lean() });
}));

router.post('/pdc/:id/present', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const pdc = await loadPdc(req);
  if (pdc.status !== 'held') throw httpError(400, `This cheque is already ${pdc.status}`);
  const date = parseYmd(req.body.date) || startOfToday();
  const chequeDay = new Date(pdc.chequeDate); chequeDay.setHours(0, 0, 0, 0);
  if (date < chequeDay) throw httpError(400, `A post-dated cheque cannot be presented before its date (${ymd(chequeDay)})`);
  if (date > startOfToday()) throw httpError(400, 'The presentation date cannot be in the future');
  if (req.body.bankAccountId) pdc.bankAccount = (await loadAccount(pdc.companyId, req.body.bankAccountId, 'bank account'))._id;
  if (req.body.counterAccountId) pdc.counterAccount = (await loadAccount(pdc.companyId, req.body.counterAccountId, 'other account'))._id;
  if (!pdc.bankAccount) throw httpError(400, pdc.direction === 'received' ? 'Choose the bank account it is deposited into' : 'Choose the bank account it is drawn on');
  if (!pdc.counterAccount) throw httpError(400, pdc.direction === 'received' ? 'Choose the account to credit (e.g. the customer receivable)' : 'Choose the account to debit (e.g. Accounts Payable)');
  if (String(pdc.bankAccount) === String(pdc.counterAccount)) throw httpError(400, 'The bank and the other account must differ');

  const received = pdc.direction === 'received';
  const description = `${received ? 'Cheque received from' : 'Cheque issued to'} ${pdc.partyName} — cheque ${pdc.chequeNo}${pdc.drawerBank ? ` (${pdc.drawerBank})` : ''} dated ${ymd(new Date(pdc.chequeDate))}${pdc.notes ? ` — ${pdc.notes}` : ''}`.slice(0, 480);
  const base = { description, reference: pdc.chequeNo, costCenter: pdc.costCenter || null, department: 'finance' };
  const bankLine = { ...base, account: pdc.bankAccount, debit: received ? pdc.amount : 0, credit: received ? 0 : pdc.amount };
  const otherLine = { ...base, account: pdc.counterAccount, debit: received ? 0 : pdc.amount, credit: received ? pdc.amount : 0 };
  const entry = new JournalEntry({
    companyId: pdc.companyId || null,
    date,
    description,
    reference: pdc.chequeNo,
    voucherSeries: received ? 'BRV' : 'BPV',
    referenceType: received ? 'receipt' : 'payment',
    referenceId: pdc._id,
    department: 'finance',
    module: 'finance',
    costCenter: pdc.costCenter || null,
    status: 'draft',
    lines: received ? [bankLine, otherLine] : [otherLine, bankLine],
    createdBy: req.user._id
  });
  await entry.save();
  pdc.status = 'presented';
  pdc.presentedOn = date;
  pdc.voucher = entry._id;
  pdc.history.push({ action: `presented on ${ymd(date)} — draft ${entry.entryNumber}`, by: req.user._id });
  await pdc.save();
  res.json({
    success: true,
    message: `Draft ${entry.entryNumber} made. Get it signed and posted from Vouchers; the bank reconciliation then matches it by cheque number.`,
    data: await PostDatedCheque.findById(pdc._id).populate(PDC_POPULATE).lean()
  });
}));

router.post('/pdc/:id/bounce', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const pdc = await loadPdc(req);
  if (pdc.status !== 'presented') throw httpError(400, 'Only a presented cheque can bounce');
  const reason = String(req.body.reason || '').trim();
  if (reason.length < 5) throw httpError(400, 'Write the bank\'s reason (at least 5 characters)');
  const date = parseYmd(req.body.date) || startOfToday();
  if (date > startOfToday()) throw httpError(400, 'The date cannot be in the future');
  const voucher = pdc.voucher ? await JournalEntry.findById(pdc.voucher) : null;
  let message;
  if (voucher && voucher.status === 'draft') {
    await JournalEntry.updateOne({ _id: voucher._id }, { $set: { status: 'cancelled', notes: `${voucher.notes ? `${voucher.notes}\n` : ''}Cheque bounced: ${reason}` } });
    message = `Cheque ${pdc.chequeNo} marked bounced; its draft ${voucher.entryNumber} is cancelled.`;
  } else if (voucher && voucher.status === 'posted' && !voucher.isReversed) {
    if (date < new Date(new Date(voucher.date).setHours(0, 0, 0, 0))) throw httpError(400, `The bounce date cannot be before the voucher date (${ymd(new Date(voucher.date))})`);
    const description = `Cheque ${pdc.chequeNo} ${pdc.direction === 'received' ? `from ${pdc.partyName}` : `to ${pdc.partyName}`} bounced — ${reason} (reverses ${voucher.entryNumber})`.slice(0, 480);
    const reversal = new JournalEntry({
      companyId: voucher.companyId || null,
      date,
      description,
      reference: pdc.chequeNo,
      voucherSeries: 'JV',
      referenceType: 'adjustment',
      referenceId: pdc._id,
      department: 'finance',
      module: 'finance',
      costCenter: voucher.costCenter || null,
      status: 'draft',
      lines: voucher.lines.map((l) => ({
        account: l.account, description, reference: pdc.chequeNo, costCenter: l.costCenter || null, department: l.department || 'finance',
        debit: l.credit || 0, credit: l.debit || 0
      })),
      createdBy: req.user._id
    });
    await reversal.save();
    pdc.reversalVoucher = reversal._id;
    message = `Cheque ${pdc.chequeNo} marked bounced. ${voucher.entryNumber} was already posted, so draft ${reversal.entryNumber} reverses it — get it signed and posted.`;
  } else {
    message = `Cheque ${pdc.chequeNo} marked bounced.`;
  }
  pdc.status = 'bounced';
  pdc.bouncedOn = date;
  pdc.bounceReason = reason;
  pdc.history.push({ action: 'bounced', by: req.user._id, note: reason });
  await pdc.save();
  res.json({ success: true, message, data: await PostDatedCheque.findById(pdc._id).populate(PDC_POPULATE).lean() });
}));

router.post('/pdc/:id/cancel', authorize(...FINANCE_ROLES), asyncHandler(async (req, res) => {
  const pdc = await loadPdc(req);
  if (pdc.status !== 'held') throw httpError(400, `This cheque is ${pdc.status}; only a cheque not yet presented can be cancelled`);
  const reason = String(req.body.reason || '').trim();
  if (reason.length < 5) throw httpError(400, 'Write why (e.g. returned to the party, replaced by cheque …) — at least 5 characters');
  pdc.status = 'cancelled';
  pdc.cancelReason = reason;
  pdc.history.push({ action: 'cancelled', by: req.user._id, note: reason });
  await pdc.save();
  res.json({ success: true, message: `Cheque ${pdc.chequeNo} cancelled`, data: pdc });
}));

/* Excel import: columns Party, Party Type, Drawer Bank, Cheque No, Cheque Date, Amount, Notes */
const HEADER_ALIASES = {
  partyName: ['party', 'party name', 'customer', 'vendor', 'name', 'received from', 'paid to', 'payee'],
  partyType: ['party type', 'type'],
  drawerBank: ['drawer bank', 'bank', 'bank name'],
  chequeNo: ['cheque no', 'cheque number', 'chq no', 'cheque', 'check no'],
  chequeDate: ['cheque date', 'date', 'due date', 'chq date'],
  amount: ['amount', 'amount (pkr)', 'cheque amount'],
  notes: ['notes', 'remarks', 'narration', 'description']
};
const normHeader = (h) => String(h || '').toLowerCase().replace(/[^a-z0-9() ]/g, ' ').replace(/\s+/g, ' ').trim();

router.post('/pdc/import', authorize(...FINANCE_ROLES), upload.single('file'), asyncHandler(async (req, res) => {
  const companyId = await scopeCompany(req);
  if (!req.file) throw httpError(400, 'Choose the Excel file');
  if (!['received', 'issued'].includes(req.body.direction)) throw httpError(400, 'Received or issued?');
  const common = await pdcFields(companyId, {
    bankAccountId: req.body.bankAccountId || undefined,
    counterAccountId: req.body.counterAccountId || undefined
  }, { partial: true });
  const { parseStatementDate, parseAmount } = require('./bankStatements')._test;
  const wb = XLSX.read(req.file.buffer, { type: 'buffer', raw: true });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' });
  const headerIdx = rows.findIndex((r) => r.some((c) => HEADER_ALIASES.chequeNo.includes(normHeader(c))));
  if (headerIdx < 0) throw httpError(400, 'No "Cheque No" column found — use the template');
  const header = rows[headerIdx].map(normHeader);
  const col = {};
  Object.entries(HEADER_ALIASES).forEach(([k, aliases]) => { const i = header.findIndex((h) => aliases.includes(h)); if (i >= 0) col[k] = i; });
  ['partyName', 'chequeNo', 'chequeDate', 'amount'].forEach((k) => { if (col[k] === undefined) throw httpError(400, `Column missing: ${k === 'partyName' ? 'Party' : k === 'chequeNo' ? 'Cheque No' : k === 'chequeDate' ? 'Cheque Date' : 'Amount'}`); });

  const batch = `import-${Date.now()}`;
  const added = [];
  const problems = [];
  for (let i = headerIdx + 1; i < rows.length; i += 1) {
    const r = rows[i];
    if (!r.some((c) => String(c).trim())) continue;
    const rowNo = i + 1;
    try {
      const utc = parseStatementDate(r[col.chequeDate]);
      const date = utc ? new Date(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate()) : null; // local day
      const f = await pdcFields(companyId, {
        direction: req.body.direction,
        partyName: r[col.partyName],
        partyType: col.partyType !== undefined ? String(r[col.partyType] || '').toLowerCase().trim() : undefined,
        drawerBank: col.drawerBank !== undefined ? r[col.drawerBank] : '',
        chequeNo: String(r[col.chequeNo] ?? '').replace(/\.0+$/, '').trim(),
        chequeDate: date || 'x',
        amount: parseAmount(r[col.amount]),
        notes: col.notes !== undefined ? r[col.notes] : ''
      });
      await assertNotDuplicate(companyId, f);
      if (added.some((a) => a.chequeNo === f.chequeNo && (a.partyName.toLowerCase() === f.partyName.toLowerCase() || a.amount === f.amount))) {
        throw httpError(400, `Cheque ${f.chequeNo} appears twice in the file`);
      }
      added.push({ ...f, ...common, companyId, importBatch: batch, createdBy: req.user._id, history: [{ action: `imported from ${req.file.originalname}`, by: req.user._id }] });
    } catch (e) {
      problems.push({ row: rowNo, message: e.message });
    }
  }
  if (!added.length) {
    return res.status(400).json({ success: false, message: problems.length ? 'Nothing imported — every row has a problem' : 'The file has no cheques', data: { problems } });
  }
  await PostDatedCheque.insertMany(added);
  res.status(201).json({
    success: true,
    message: `${added.length} cheque(s) imported${problems.length ? `; ${problems.length} row(s) skipped` : ''}`,
    data: { imported: added.length, problems }
  });
}));

router.use((err, req, res, next) => {
  if (err instanceof multer.MulterError || /Upload an Excel/.test(err?.message || '')) return res.status(400).json({ success: false, message: err.message });
  if (err?.statusCode && err.statusCode < 500) return res.status(err.statusCode).json({ success: false, message: err.message });
  return next(err);
});

module.exports = router;

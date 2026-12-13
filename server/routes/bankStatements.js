/**
 * Bank statement matching for Bank Reconciliation (mounted at /api/finance/bank-statements).
 *
 * Finance imports the bank's statement (Excel/CSV) for a bank GL account. Each statement row is matched with the
 * uncleared ledger line(s) of that account; matching clears those ledger lines with the bank row's date, through the
 * same clearance code as the Bank Reconciliation screen (financeAdvanced bankReconciliationHandlers). Rows the bank has
 * but the books do not (charges, profit, tax on profit) can become a draft BPV/BRV that goes through normal approvals.
 *
 * Bank view on statement rows: debit = money OUT, credit = money IN. Our bank ledger is the opposite:
 * bank credit (money in) ↔ ledger Dr, bank debit (money out) ↔ ledger Cr.
 */
const express = require('express');
const crypto = require('crypto');
const multer = require('multer');
const XLSX = require('xlsx');
const { authorize } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const { financeScope } = require('../utils/financeRouteScope');
const Account = require('../models/finance/Account');
const JournalEntry = require('../models/finance/JournalEntry');
const BankStatementLine = require('../models/finance/BankStatementLine');
const BankStatementImport = require('../models/finance/BankStatementImport');
const { lockedThroughFor } = require('../utils/bankRecLock');

const router = express.Router();
const FINANCE_ROLES = ['super_admin', 'admin', 'finance_manager'];
const OBJECT_ID_RE = /^[0-9a-fA-F]{24}$/;
const DAY = 24 * 60 * 60 * 1000;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (/\.(xlsx|xls|csv)$/i.test(file.originalname || '')) return cb(null, true);
    return cb(new Error('Upload an Excel (.xlsx / .xls) or CSV file'));
  }
});

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const moneyEq = (a, b) => Math.abs(Number(a || 0) - Number(b || 0)) < 0.01;
const ymd = (d) => new Date(d).toISOString().slice(0, 10);
const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });

// ── Reuse Bank Reconciliation handlers (same ledger and clearance logic as the main screen) ─────────────────────
const recHandlers = () => require('./financeAdvanced').bankReconciliationHandlers;

/** Call an Express handler in-process with a request that inherits user, headers and company from the real one. */
const runHandler = async (handler, req, { query, body }) => {
  const fakeReq = Object.create(req);
  Object.defineProperty(fakeReq, 'query', { value: { ...(query || {}) }, writable: true, enumerable: true });
  Object.defineProperty(fakeReq, 'body', { value: { ...(body || {}) }, writable: true, enumerable: true });
  let statusCode = 200;
  let payload = null;
  const fakeRes = {
    status(code) { statusCode = code; return this; },
    json(p) { payload = p; return this; }
  };
  await handler(fakeReq, fakeRes);
  return { statusCode, payload };
};

/** Bank Reconciliation report data for an account as of a date (no period rows). */
const loadRecReport = async (req, accountId, asOfYmd) => {
  const { statusCode, payload } = await runHandler(recHandlers().report, req, {
    query: {
      accountId: String(accountId),
      asOfDate: asOfYmd,
      ledgerFromDate: '2000-01-01',
      includePeriodRows: '0',
      ...(req.query?.companyId ? { companyId: req.query.companyId } : {})
    }
  });
  if (statusCode >= 400 || !payload?.success) {
    throw httpError(statusCode >= 400 ? statusCode : 500, payload?.message || 'Could not load the bank ledger');
  }
  return payload.data;
};

const clearancePayload = (txn, clearanceStatus, clearedAt) => ({
  transactionIds: [String(txn._id || txn.glId)],
  clearanceStatus,
  clearedAt,
  debit: Number(txn.debit) || 0,
  credit: Number(txn.credit) || 0,
  amount: Number(txn.amount) || Number(txn.debit) || Number(txn.credit) || 0,
  type: txn.type,
  journalEntryId: txn.journalEntryId || undefined,
  accountId: txn.accountId ? String(txn.accountId) : undefined,
  ...(Array.isArray(txn.linkedGlIds) && txn.linkedGlIds.length ? { linkedGlIds: txn.linkedGlIds.map(String) } : {})
});

const setClearance = async (req, txn, cleared, clearedAtYmd) => {
  const { statusCode, payload } = await runHandler(recHandlers().reconcile, req, {
    body: clearancePayload(txn, cleared ? 'cleared' : 'pending', cleared ? clearedAtYmd : null)
  });
  if (statusCode >= 400 || !payload?.success) {
    throw httpError(400, payload?.message || 'Could not update the ledger line');
  }
  return payload.data?.updatedGlIds || [];
};

// ── Scope helpers ───────────────────────────────────────────────────────────────────────────────────────────────
const { assertOwnedBy, ownerCompanyId, companyForNewRecord, costCenterOfCompany } = require('../utils/financeCompanyOwnership');

const loadBankAccount = async (req, accountId) => {
  if (!OBJECT_ID_RE.test(String(accountId || ''))) throw httpError(400, 'Select the bank account');
  const { companyId } = await financeScope(req);
  const account = await Account.findById(accountId).select('name accountNumber companyId').lean();
  if (!account) throw httpError(404, 'Bank account not found');
  await assertOwnedBy(account, companyId, 'bank account');
  return { account, companyId: await companyForNewRecord(companyId, account) };
};

const loadLine = async (req, id) => {
  if (!OBJECT_ID_RE.test(String(id || ''))) throw httpError(400, 'Invalid statement row');
  const line = await BankStatementLine.findById(id);
  if (!line) throw httpError(404, 'Statement row not found');
  const { companyId } = await financeScope(req);
  await assertOwnedBy(line, companyId, 'statement row');
  return line;
};

/** Rows on or before a signed bank reconciliation date are part of that signed statement. */
const assertLineNotLocked = async (line) => {
  const locked = await lockedThroughFor(line.account);
  if (locked && new Date(line.date) <= locked) {
    throw httpError(400, `The bank reconciliation of this account is signed up to ${ymd(locked)}. Rows on or before it cannot be changed unless that statement is reopened.`);
  }
};

const parseAsOf = (raw) => {
  const s = String(raw || '').trim();
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T00:00:00.000Z`) : new Date();
  return ymd(d);
};

// ── Statement file parsing ──────────────────────────────────────────────────────────────────────────────────────
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const utcDate = (y, m, d) => {
  const year = y < 100 ? 2000 + y : y;
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && year >= 2000 && year <= 2100)) return null;
  const dt = new Date(Date.UTC(year, m - 1, d));
  return dt.getUTCDate() === d ? dt : null;
};

/** Pakistani statements write day first: 05/12/2026 is 5 December. */
const parseStatementDate = (v) => {
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date && !Number.isNaN(v.getTime())) return utcDate(v.getFullYear(), v.getMonth() + 1, v.getDate());
  if (typeof v === 'number') {
    if (v < 20000 || v > 80000) return null;
    const p = XLSX.SSF.parse_date_code(v);
    return p ? utcDate(p.y, p.m, p.d) : null;
  }
  const s = String(v).trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return utcDate(+m[1], +m[2], +m[3]);
  const mon = (name) => MONTHS[String(name).slice(0, 3).toLowerCase()];
  m = s.match(/^(\d{1,2})[-/. ]([A-Za-z]{3,9})[-/. ,]+(\d{2,4})/);
  if (m && mon(m[2])) return utcDate(+m[3], mon(m[2]), +m[1]);
  m = s.match(/^([A-Za-z]{3,9})[-/. ](\d{1,2}),?[-/. ]+(\d{4})/);
  if (m && mon(m[1])) return utcDate(+m[3], mon(m[1]), +m[2]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m) return utcDate(+m[3], +m[2], +m[1]);
  return null;
};

/** "1,250.00", "(1,250.00)", "1250 Dr", "PKR 1,250" → number (sign kept; Dr suffix or brackets = negative). */
const parseAmount = (v) => {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v).trim();
  if (!s || s === '-' || s === '—') return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  if (/\bdr\.?$/i.test(s)) { neg = true; s = s.replace(/\bdr\.?$/i, ''); }
  s = s.replace(/\bcr\.?$/i, '').replace(/pkr|rs\.?/ig, '').replace(/[,\s]/g, '');
  if (s.startsWith('-')) { neg = !neg; s = s.slice(1); }
  if (!/^\d*\.?\d+$/.test(s)) return null;
  const n = Number(s);
  return neg ? -n : n;
};

const normHeader = (h) => String(h || '').toLowerCase().replace(/[^a-z0-9#]+/g, ' ').trim();
const COLS = {
  date: ['date', 'transaction date', 'txn date', 'tran date', 'posting date', 'post date', 'booking date', 'value date'],
  description: ['description', 'narration', 'particulars', 'details', 'transaction details', 'remarks', 'transaction description'],
  cheque: ['cheque no', 'cheque number', 'cheque', 'cheque #', 'chq no', 'chq #', 'chq', 'instrument no', 'instrument number', 'check no'],
  reference: ['reference', 'ref', 'ref no', 'reference no', 'reference number', 'transaction id', 'txn id', 'trans id'],
  debit: ['debit', 'withdrawal', 'withdrawals', 'debit amount', 'dr', 'paid out', 'money out'],
  credit: ['credit', 'deposit', 'deposits', 'credit amount', 'cr', 'paid in', 'money in'],
  balance: ['balance', 'running balance', 'closing balance', 'available balance', 'ledger balance'],
  amount: ['amount', 'transaction amount'],
  drcr: ['dr cr', 'type', 'debit credit', 'cr dr', 'txn type']
};

/**
 * overrides: { date: 'Txn Dt', debit: 'Withdrawn', … } — headings the user typed for a file whose headings are not
 * recognised; each is tried before the usual names.
 */
const findColumns = (headerRow, overrides = {}) => {
  const names = headerRow.map(normHeader);
  const out = {};
  Object.entries(COLS).forEach(([key, defaults]) => {
    const custom = normHeader(overrides[key]);
    const aliases = custom ? [custom, ...defaults] : defaults;
    // First alias wins (so "transaction date" is preferred over "value date")
    for (const alias of aliases) {
      const idx = names.findIndex((n, i) => n === alias && !Object.values(out).includes(i));
      if (idx >= 0) { out[key] = idx; break; }
    }
  });
  return out;
};

/** Header row = the first row (within 40) that has a date column and debit/credit (or amount) columns. */
const locateHeader = (grid, overrides = {}) => {
  for (let r = 0; r < Math.min(grid.length, 40); r += 1) {
    const cols = findColumns(grid[r] || [], overrides);
    if (cols.date !== undefined && ((cols.debit !== undefined && cols.credit !== undefined) || cols.amount !== undefined)) {
      return { headerIndex: r, cols };
    }
  }
  return null;
};

const parseStatement = (buffer, overrides = {}) => {
  // raw: CSV cells stay text, so 05/12/2026 is not read as US month-first (parseStatementDate reads day first)
  const wb = XLSX.read(buffer, { type: 'buffer', raw: true });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const grid = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '' });
  const found = locateHeader(grid, overrides);
  if (!found) {
    const typed = Object.values(overrides).filter(Boolean);
    throw httpError(400, `Could not find the header row. The first sheet needs columns named Date, Debit and Credit (or Date and Amount)${typed.length ? `; the column names you gave (${typed.join(', ')}) were not found either` : ''}. Use the sample template if unsure.`);
  }
  const { headerIndex, cols } = found;
  const cell = (row, key) => (cols[key] === undefined ? '' : row[cols[key]]);
  const rows = [];
  const invalid = [];
  let openingBalance = null;

  for (let r = headerIndex + 1; r < grid.length; r += 1) {
    const row = grid[r] || [];
    if (!row.some((c) => String(c ?? '').trim() !== '')) continue;
    const description = String(cell(row, 'description') ?? '').trim();
    let debit = 0;
    let credit = 0;
    if (cols.debit !== undefined) {
      debit = Math.abs(parseAmount(cell(row, 'debit')) || 0);
      credit = Math.abs(parseAmount(cell(row, 'credit')) || 0);
    } else {
      const amt = parseAmount(cell(row, 'amount')) || 0;
      const t = normHeader(cell(row, 'drcr'));
      const out = t ? /^(d|dr|debit|withdrawal|w)/.test(t) : amt < 0;
      if (out) debit = Math.abs(amt); else credit = Math.abs(amt);
    }
    const balRaw = parseAmount(cell(row, 'balance'));
    const balance = balRaw === null ? null : r2(balRaw);
    const date = parseStatementDate(cell(row, 'date'));

    if (!debit && !credit) {
      if (balance !== null && openingBalance === null && rows.length === 0) openingBalance = balance;
      continue;
    }
    if (/^(total|sub ?total|grand total)\b/i.test(description) || /^(total|sub ?total|grand total)\b/i.test(String(cell(row, 'date') ?? '').trim())) continue;
    if (!date) {
      invalid.push({ rowNo: r + 1, reason: `Date not readable: "${String(cell(row, 'date') ?? '')}"` });
      continue;
    }
    if (debit && credit) {
      invalid.push({ rowNo: r + 1, reason: 'Both Debit and Credit filled on one row' });
      continue;
    }
    rows.push({
      rowNo: r + 1,
      date,
      description,
      chequeNo: String(cell(row, 'cheque') ?? '').trim(),
      reference: String(cell(row, 'reference') ?? '').trim(),
      debit: r2(debit),
      credit: r2(credit),
      balance
    });
  }

  // Running balance check: previous balance − debit + credit must equal this row's balance
  const balanceBreaks = [];
  let prev = openingBalance;
  rows.forEach((row) => {
    if (row.balance === null) { prev = null; return; }
    if (prev !== null && !moneyEq(prev - row.debit + row.credit, row.balance)) {
      balanceBreaks.push({ rowNo: row.rowNo, expected: r2(prev - row.debit + row.credit), balance: row.balance });
    }
    prev = row.balance;
  });

  return { rows, invalid, openingBalance, balanceBreaks };
};

const normText = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const dupKeyFor = (row, occurrence) => crypto.createHash('sha1').update([
  ymd(row.date), row.debit.toFixed(2), row.credit.toFixed(2), normText(row.chequeNo), normText(row.reference),
  normText(row.description).slice(0, 80), row.balance === null ? '' : row.balance.toFixed(2), occurrence
].join('|')).digest('hex');

// ── Matching ────────────────────────────────────────────────────────────────────────────────────────────────────
const digitRuns = (s, min) => (String(s || '').match(/\d+/g) || [])
  .map((d) => d.replace(/^0+/, ''))
  .filter((d) => d.length >= min);

/** Identifying tokens on a bank row: cheque number, reference, and long numbers inside the narration. */
const lineTokens = (line) => {
  const cheque = digitRuns(line.chequeNo, 4);
  const numbers = [...new Set([...cheque, ...digitRuns(line.reference, 5), ...digitRuns(line.description, 6)])];
  const ref = normText(line.reference);
  return { numbers, texts: ref.length >= 6 ? [ref] : [] };
};

const txnHay = (t) => {
  const raw = `${t.reference || ''} ${t.narration || ''} ${t.vrNo || ''}`;
  return { numbers: new Set(digitRuns(raw, 4)), text: normText(raw) };
};

const isStrong = (line, t) => {
  if (line.voucher && t.journalEntryId && String(line.voucher) === String(t.journalEntryId)) return true;
  const tok = lineTokens(line);
  const hay = txnHay(t);
  return tok.numbers.some((n) => hay.numbers.has(n)) || tok.texts.some((x) => hay.text.includes(x));
};

const lineDir = (line) => (line.credit > 0 ? 'Dr' : 'Cr');
const lineAmt = (line) => (line.credit > 0 ? line.credit : line.debit);

/**
 * Suggest one ledger line per bank row (one-to-one).
 *  strong: same amount and direction plus same cheque / reference / voucher (ledger dated up to 1 year before
 *          and 31 days after the bank date).
 *  amount: same amount and direction only, ledger dated 45 days before to 10 days after, and the only such pair
 *          both ways. Finance accepts these one by one.
 */
const suggestMatches = (lines, txns) => {
  const used = new Set();
  const done = new Set();
  const out = [];
  const pool = (line, before, after) => {
    const t0 = new Date(line.date).getTime();
    return txns.filter((t) => !used.has(t._id)
      && t.type === lineDir(line)
      && moneyEq(t.amount, lineAmt(line))
      && new Date(t.date).getTime() >= t0 - before * DAY
      && new Date(t.date).getTime() <= t0 + after * DAY);
  };

  lines.forEach((line) => {
    const strong = pool(line, 366, 31).filter((t) => isStrong(line, t));
    if (strong.length === 1) {
      used.add(strong[0]._id);
      done.add(String(line._id));
      out.push({ lineId: String(line._id), strength: 'strong', txn: strong[0] });
    }
  });

  const rest = lines.filter((l) => !done.has(String(l._id)));
  const candidates = new Map(rest.map((l) => [String(l._id), pool(l, 45, 10)]));
  const claims = new Map();
  candidates.forEach((list) => list.forEach((t) => claims.set(t._id, (claims.get(t._id) || 0) + 1)));
  rest.forEach((line) => {
    const list = candidates.get(String(line._id));
    if (list.length === 1 && claims.get(list[0]._id) === 1 && !used.has(list[0]._id)) {
      used.add(list[0]._id);
      out.push({ lineId: String(line._id), strength: 'amount', txn: list[0] });
    }
  });
  return out;
};

const txnSnapshot = (t) => ({
  glId: String(t._id),
  linkedGlIds: (t.linkedGlIds || []).map(String),
  journalEntryId: t.journalEntryId ? String(t.journalEntryId) : null,
  vrNo: t.vrNo || '',
  date: t.date,
  reference: t.reference || '',
  narration: t.narration || '',
  debit: Number(t.debit) || 0,
  credit: Number(t.credit) || 0,
  type: t.type,
  amount: Number(t.amount) || 0
});

/** Clear the chosen ledger lines with the bank row's date and mark the row matched (rolls back on failure). */
const matchLine = async (req, line, txns, matchType) => {
  if (line.status !== 'unmatched') throw httpError(400, 'This statement row is already matched or excluded');
  if (!txns.length) throw httpError(400, 'Select the ledger line(s) to match');
  const dir = lineDir(line);
  if (txns.some((t) => t.type !== dir)) {
    throw httpError(400, dir === 'Dr'
      ? 'Money in on the bank statement matches ledger debits (receipts) only'
      : 'Money out on the bank statement matches ledger credits (payments) only');
  }
  const total = r2(txns.reduce((s, t) => s + (Number(t.amount) || 0), 0));
  if (!moneyEq(total, lineAmt(line))) {
    throw httpError(400, `Selected ledger lines total ${total.toLocaleString('en-PK')}; the bank row is ${lineAmt(line).toLocaleString('en-PK')}`);
  }
  const glIds = txns.flatMap((t) => [String(t._id), ...(t.linkedGlIds || []).map(String)]);
  const taken = await BankStatementLine.findOne({
    _id: { $ne: line._id }, status: 'matched', account: line.account,
    $or: [{ 'matches.glId': { $in: glIds } }, { 'matches.linkedGlIds': { $in: glIds } }]
  }).select('date description').lean();
  if (taken) throw httpError(400, `A selected ledger line is already matched to the bank row of ${ymd(taken.date)} (${taken.description || 'no narration'})`);

  const clearedAt = ymd(line.date);
  const done = [];
  try {
    for (const t of txns) {
      await setClearance(req, { ...t, accountId: t.accountId || line.account }, true, clearedAt);
      done.push(t);
    }
  } catch (err) {
    for (const t of done) {
      try { await setClearance(req, { ...t, accountId: t.accountId || line.account }, false); } catch (_) { /* best effort */ }
    }
    throw err;
  }
  line.status = 'matched';
  line.matchType = matchType;
  line.matches = txns.map(txnSnapshot);
  line.matchedBy = req.user._id;
  line.matchedAt = new Date();
  await line.save();
  return line;
};

// ── Routes ──────────────────────────────────────────────────────────────────────────────────────────────────────

// POST /import — upload a statement file for one bank GL account
router.post('/import',
  authorize(...FINANCE_ROLES),
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw httpError(400, 'Choose the statement file');
    const { account, companyId } = await loadBankAccount(req, req.body.accountId);
    // Optional column names for files whose headings are not recognised
    const pick = (k) => String(req.body[k] || '').trim();
    const overrides = {
      date: pick('dateColumn'), description: pick('descColumn'), cheque: pick('chequeColumn'), reference: pick('referenceColumn'),
      debit: pick('debitColumn'), credit: pick('creditColumn'), balance: pick('balanceColumn')
    };
    const { rows, invalid, openingBalance, balanceBreaks } = parseStatement(req.file.buffer, overrides);
    if (!rows.length) {
      return res.status(400).json({
        success: false,
        message: invalid.length ? `No usable rows: ${invalid.slice(0, 3).map((x) => `row ${x.rowNo}: ${x.reason}`).join('; ')}` : 'The file has no transactions under the header row',
        data: { invalid }
      });
    }

    const seen = new Map();
    const keyed = rows.map((row) => {
      const base = dupKeyFor(row, 0);
      const n = seen.get(base) || 0;
      seen.set(base, n + 1);
      return { ...row, dupKey: n ? dupKeyFor(row, n) : base };
    });
    const existing = new Set((await BankStatementLine.find({ account: account._id, dupKey: { $in: keyed.map((k) => k.dupKey) } })
      .select('dupKey').lean()).map((d) => d.dupKey));
    const fresh = keyed.filter((k) => !existing.has(k.dupKey));
    const dates = rows.map((x) => x.date.getTime());
    const withBal = rows.filter((x) => x.balance !== null);

    if (!fresh.length) {
      return res.json({
        success: true,
        message: `All ${rows.length} rows were already imported — nothing new`,
        data: { rowsImported: 0, duplicatesSkipped: rows.length, invalid, balanceBreaks }
      });
    }

    const batch = await BankStatementImport.create({
      companyId,
      account: account._id,
      fileName: req.file.originalname,
      fromDate: new Date(Math.min(...dates)),
      toDate: new Date(Math.max(...dates)),
      openingBalance,
      closingBalance: withBal.length ? withBal[withBal.length - 1].balance : null,
      rowsImported: fresh.length,
      duplicatesSkipped: rows.length - fresh.length,
      invalidRows: invalid.length,
      balanceBreaks: balanceBreaks.length,
      importedBy: req.user._id
    });
    try {
      await BankStatementLine.insertMany(fresh.map((row) => ({
        ...row, companyId, account: account._id, importBatch: batch._id
      })), { ordered: false });
    } catch (err) {
      if (err?.code !== 11000 && !err?.writeErrors) {
        await BankStatementLine.deleteMany({ importBatch: batch._id });
        await BankStatementImport.deleteOne({ _id: batch._id });
        throw err;
      }
    }
    const inserted = await BankStatementLine.countDocuments({ importBatch: batch._id });
    if (inserted !== batch.rowsImported) {
      batch.rowsImported = inserted;
      batch.duplicatesSkipped = rows.length - inserted;
      await batch.save();
    }

    res.status(201).json({
      success: true,
      message: `${inserted} row(s) imported${rows.length - inserted ? `, ${rows.length - inserted} already imported` : ''}${invalid.length ? `, ${invalid.length} unreadable` : ''}${balanceBreaks.length ? `, ${balanceBreaks.length} balance break(s) — check the file` : ''}`,
      data: { import: batch, rowsImported: inserted, duplicatesSkipped: rows.length - inserted, invalid, balanceBreaks }
    });
  })
);

/**
 * Reconciliation figures for a bank GL account as of a date (also used for the signed statement):
 * book balance − ledger receipts not in bank + ledger payments not in bank + bank-only money in − bank-only money out
 * = what the bank statement should show; compared with the last imported statement balance on or before the date.
 */
const computeReconciliation = async (req, accountId, asOfYmd) => {
  const asOfEnd = new Date(`${asOfYmd}T23:59:59.999Z`);
  const report = await loadRecReport(req, accountId, asOfYmd);
  const bookOnly = report.unpresentedTransactions || [];

  // A matched row whose ledger line was un-cleared on the main screen goes back to unmatched
  const unclearedIds = new Set(bookOnly.flatMap((t) => [String(t._id), ...(t.linkedGlIds || []).map(String)]));
  const stale = await BankStatementLine.find({
    account: accountId, status: 'matched', date: { $lte: asOfEnd },
    $or: [{ 'matches.glId': { $in: [...unclearedIds] } }, { 'matches.linkedGlIds': { $in: [...unclearedIds] } }]
  }).select('_id').lean();
  if (stale.length) {
    await BankStatementLine.updateMany({ _id: { $in: stale.map((x) => x._id) } }, {
      $set: { status: 'unmatched', matchType: null, matches: [], matchedBy: null, matchedAt: null }
    });
  }

  const bankOnly = await BankStatementLine.find({ account: accountId, status: 'unmatched', date: { $lte: asOfEnd } })
    .sort({ date: 1, importBatch: 1, rowNo: 1 }).lean();
  const excluded = await BankStatementLine.find({ account: accountId, status: 'excluded', date: { $lte: asOfEnd } })
    .sort({ date: 1, importBatch: 1, rowNo: 1 }).lean();
  const lastWithBalance = await BankStatementLine.findOne({ account: accountId, date: { $lte: asOfEnd }, balance: { $ne: null } })
    .sort({ date: -1, importBatch: -1, rowNo: -1 }).select('date balance').lean();

  const bankOnlyIn = r2(bankOnly.reduce((sum, l) => sum + l.credit, 0));
  const bankOnlyOut = r2(bankOnly.reduce((sum, l) => sum + l.debit, 0));
  const bookOnlyDr = r2(bookOnly.filter((t) => t.type === 'Dr').reduce((sum, t) => sum + t.amount, 0));
  const bookOnlyCr = r2(bookOnly.filter((t) => t.type === 'Cr').reduce((sum, t) => sum + t.amount, 0));
  const bookBalance = r2(report.glBalance);
  const expectedStatement = r2(bookBalance - bookOnlyDr + bookOnlyCr + bankOnlyIn - bankOnlyOut);
  const statementBalance = lastWithBalance ? r2(lastWithBalance.balance) : null;

  return {
    asOfEnd,
    bookOnly,
    bankOnly,
    excluded,
    staleRematched: stale.length,
    totals: {
      statementBalance,
      statementBalanceDate: lastWithBalance?.date || null,
      bookBalance,
      bookOnlyDr,
      bookOnlyCr,
      bookOnlyCount: bookOnly.length,
      bankOnlyIn,
      bankOnlyOut,
      bankOnlyCount: bankOnly.length,
      expectedStatement,
      unexplained: statementBalance === null ? null : r2(statementBalance - expectedStatement)
    }
  };
};

// GET /workspace?accountId&asOfDate&fromDate — statement rows, ledger-only items, suggestions and the proof
router.get('/workspace',
  authorize(...FINANCE_ROLES),
  asyncHandler(async (req, res) => {
    const { account } = await loadBankAccount(req, req.query.accountId);
    const asOfYmd = parseAsOf(req.query.asOfDate);
    const fromYmd = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.fromDate || '')) ? req.query.fromDate : null;

    const rec = await computeReconciliation(req, account._id, asOfYmd);
    const { asOfEnd, bookOnly, bankOnly } = rec;

    const lineQuery = { account: account._id, date: { $lte: asOfEnd } };
    if (fromYmd) lineQuery.date.$gte = new Date(`${fromYmd}T00:00:00.000Z`);
    const lines = await BankStatementLine.find(lineQuery)
      .sort({ date: 1, importBatch: 1, rowNo: 1 })
      .populate('voucher', 'entryNumber status')
      .lean();

    // Suggestions may use ledger lines dated a little after the As of Date (deposit booked a few days late)
    let candidates = bookOnly;
    if (bankOnly.length) {
      const ahead = ymd(new Date(asOfEnd.getTime() + 31 * DAY));
      candidates = (await loadRecReport(req, account._id, ahead)).unpresentedTransactions || [];
    }
    const suggestions = suggestMatches(bankOnly, candidates);

    const imports = await BankStatementImport.find({ account: account._id })
      .sort({ createdAt: -1 }).limit(24).populate('importedBy', 'firstName lastName').lean();
    const lockedThrough = await lockedThroughFor(account._id);

    res.json({
      success: true,
      data: {
        account: { _id: account._id, name: account.name, accountNumber: account.accountNumber },
        asOfDate: asOfYmd,
        lockedThrough,
        lines,
        bookOnly,
        suggestions,
        imports,
        summary: {
          ...rec.totals,
          matchedCount: lines.filter((l) => l.status === 'matched').length,
          excludedCount: lines.filter((l) => l.status === 'excluded').length,
          strongSuggestions: suggestions.filter((x) => x.strength === 'strong').length,
          amountSuggestions: suggestions.filter((x) => x.strength === 'amount').length,
          staleRematched: rec.staleRematched
        }
      }
    });
  })
);

// POST /auto-match { accountId, asOfDate } — match every row that has exactly one same-amount ledger line with the
// same cheque number / reference / voucher
router.post('/auto-match',
  authorize(...FINANCE_ROLES),
  asyncHandler(async (req, res) => {
    const { account } = await loadBankAccount(req, req.body.accountId);
    const asOfYmd = parseAsOf(req.body.asOfDate);
    const asOfEnd = new Date(`${asOfYmd}T23:59:59.999Z`);
    const unmatched = await BankStatementLine.find({ account: account._id, status: 'unmatched', date: { $lte: asOfEnd } })
      .sort({ date: 1, importBatch: 1, rowNo: 1 });
    if (!unmatched.length) return res.json({ success: true, message: 'No unmatched rows', data: { matched: 0, failed: [] } });

    const ahead = ymd(new Date(asOfEnd.getTime() + 31 * DAY));
    const candidates = (await loadRecReport(req, account._id, ahead)).unpresentedTransactions || [];
    const strong = suggestMatches(unmatched, candidates).filter((s) => s.strength === 'strong');
    const byId = new Map(unmatched.map((l) => [String(l._id), l]));
    let matched = 0;
    const failed = [];
    for (const s of strong) {
      try {
        await matchLine(req, byId.get(s.lineId), [s.txn], 'auto');
        matched += 1;
      } catch (err) {
        failed.push({ lineId: s.lineId, message: err.message });
      }
    }
    res.json({
      success: true,
      message: matched
        ? `${matched} row(s) matched by cheque number / reference${failed.length ? `, ${failed.length} could not be cleared` : ''}`
        : 'No row has a same-amount ledger line with the same cheque number or reference. Check the suggestions or match by hand.',
      data: { matched, failed }
    });
  })
);

// POST /lines/:id/match { txns: [ledger rows from workspace.bookOnly / suggestions] }
router.post('/lines/:id/match',
  authorize(...FINANCE_ROLES),
  asyncHandler(async (req, res) => {
    const line = await loadLine(req, req.params.id);
    const picked = Array.isArray(req.body.txns) ? req.body.txns : [];
    if (!picked.length) throw httpError(400, 'Select the ledger line(s) to match');

    // Re-read the ledger: only lines of this bank account that are still uncleared can be matched
    const ahead = ymd(new Date(new Date(line.date).getTime() + 31 * DAY));
    const open = (await loadRecReport(req, line.account, ahead)).unpresentedTransactions || [];
    const openById = new Map(open.map((t) => [String(t._id), t]));
    const txns = picked.map((p) => openById.get(String(p._id || p.glId)));
    if (txns.some((t) => !t)) throw httpError(400, 'A selected ledger line is no longer uncleared. Refresh and try again.');

    await matchLine(req, line, txns, req.body.matchType === 'auto' ? 'auto' : 'manual');
    res.json({ success: true, message: 'Matched — the ledger line(s) are cleared with the bank date', data: line });
  })
);

// POST /lines/:id/unmatch — un-clear the ledger line(s) and put the row back to unmatched
router.post('/lines/:id/unmatch',
  authorize(...FINANCE_ROLES),
  asyncHandler(async (req, res) => {
    const line = await loadLine(req, req.params.id);
    if (line.status !== 'matched') throw httpError(400, 'This row is not matched');
    for (const m of line.matches) {
      await setClearance(req, { ...m.toObject(), _id: m.glId, accountId: line.account }, false);
    }
    line.status = 'unmatched';
    line.matchType = null;
    line.matches = [];
    line.matchedBy = null;
    line.matchedAt = null;
    await line.save();
    res.json({ success: true, message: 'Unmatched — the ledger line(s) are uncleared again', data: line });
  })
);

// POST /lines/:id/exclude { reason } — bank row that needs no ledger entry (e.g. the bank's own error and reversal)
router.post('/lines/:id/exclude',
  authorize(...FINANCE_ROLES),
  asyncHandler(async (req, res) => {
    const line = await loadLine(req, req.params.id);
    await assertLineNotLocked(line);
    if (line.status !== 'unmatched') throw httpError(400, 'Only an unmatched row can be excluded');
    const reason = String(req.body.reason || '').trim();
    if (reason.length < 3) throw httpError(400, 'Write why this bank row needs no ledger entry');
    line.status = 'excluded';
    line.excludedReason = reason;
    line.excludedBy = req.user._id;
    line.excludedAt = new Date();
    await line.save();
    res.json({ success: true, message: 'Row excluded', data: line });
  })
);

router.post('/lines/:id/include',
  authorize(...FINANCE_ROLES),
  asyncHandler(async (req, res) => {
    const line = await loadLine(req, req.params.id);
    await assertLineNotLocked(line);
    if (line.status !== 'excluded') throw httpError(400, 'This row is not excluded');
    line.status = 'unmatched';
    line.excludedReason = '';
    line.excludedBy = null;
    line.excludedAt = null;
    await line.save();
    res.json({ success: true, message: 'Row is back in the unmatched list', data: line });
  })
);

// POST /lines/:id/voucher { accountId, costCenter, description } — draft BPV (money out) / BRV (money in)
// for a row only the bank has: bank charges, profit, tax on profit. It posts through the normal voucher approvals.
router.post('/lines/:id/voucher',
  authorize(...FINANCE_ROLES),
  asyncHandler(async (req, res) => {
    const line = await loadLine(req, req.params.id);
    if (line.status !== 'unmatched') throw httpError(400, 'Only an unmatched row can get a voucher');
    if (line.voucher) {
      const existing = await JournalEntry.findById(line.voucher).select('entryNumber status').lean();
      if (existing && !['cancelled', 'reversed'].includes(existing.status)) {
        throw httpError(400, `Voucher ${existing.entryNumber} was already made for this row`);
      }
    }
    const other = await loadBankAccount(req, req.body.accountId).catch((e) => { if (e.statusCode === 403) throw e; return null; });
    if (!other) throw httpError(400, 'Choose the expense / income account');
    if (String(other.account._id) === String(line.account)) throw httpError(400, 'Choose an account other than the bank itself');
    // The voucher is the statement row's company's: its account and cost center must be that company's too
    const lineCompanyId = await ownerCompanyId(line);
    await assertOwnedBy(other.account, lineCompanyId, 'account');
    const costCenter = await costCenterOfCompany(req.body.costCenter, lineCompanyId);

    const moneyIn = line.credit > 0;
    const amount = moneyIn ? line.credit : line.debit;
    const description = String(req.body.description || '').trim() || line.description || (moneyIn ? 'Bank receipt' : 'Bank charges');
    const reference = line.chequeNo || line.reference || '';
    const bankLine = { account: line.account, description, debit: moneyIn ? amount : 0, credit: moneyIn ? 0 : amount, reference, costCenter };
    const otherLine = { account: other.account._id, description, debit: moneyIn ? 0 : amount, credit: moneyIn ? amount : 0, reference, costCenter };

    const entry = new JournalEntry({
      companyId: lineCompanyId,
      date: line.date,
      description,
      reference,
      voucherSeries: moneyIn ? 'BRV' : 'BPV',
      referenceType: moneyIn ? 'receipt' : 'payment',
      department: 'finance',
      module: 'finance',
      costCenter,
      status: 'draft',
      lines: moneyIn ? [bankLine, otherLine] : [otherLine, bankLine],
      createdBy: req.user._id
    });
    await entry.save();
    line.voucher = entry._id;
    line.voucherCreatedBy = req.user._id;
    line.voucherCreatedAt = new Date();
    await line.save();
    res.status(201).json({
      success: true,
      message: `Draft ${entry.entryNumber} created. Get it approved and posted from Vouchers; Auto-match then matches it to this bank row.`,
      data: { voucher: { _id: entry._id, entryNumber: entry.entryNumber, status: entry.status }, line }
    });
  })
);

// DELETE /imports/:id — remove a wrongly imported file (only while none of its rows is matched or has a voucher)
router.delete('/imports/:id',
  authorize(...FINANCE_ROLES),
  asyncHandler(async (req, res) => {
    if (!OBJECT_ID_RE.test(String(req.params.id))) throw httpError(400, 'Invalid import');
    const batch = await BankStatementImport.findById(req.params.id);
    if (!batch) throw httpError(404, 'Import not found');
    await loadBankAccount(req, batch.account);
    const used = await BankStatementLine.countDocuments({
      importBatch: batch._id, $or: [{ status: 'matched' }, { voucher: { $ne: null } }]
    });
    if (used) throw httpError(400, `${used} row(s) of this file are matched or have a voucher. Unmatch them first.`);
    await BankStatementLine.deleteMany({ importBatch: batch._id });
    await batch.deleteOne();
    res.json({ success: true, message: `Import ${batch.fileName || ''} removed` });
  })
);

router.use((err, req, res, next) => {
  if (err instanceof multer.MulterError || /Upload an Excel/.test(err?.message || '')) {
    return res.status(400).json({ success: false, message: err.message });
  }
  if (err?.statusCode && err.statusCode < 500) {
    return res.status(err.statusCode).json({ success: false, message: err.message });
  }
  return next(err);
});

module.exports = router;
module.exports.computeReconciliation = computeReconciliation;
module.exports.loadBankAccount = loadBankAccount;
module.exports._test = { parseStatement, parseStatementDate, parseAmount, suggestMatches, dupKeyFor };

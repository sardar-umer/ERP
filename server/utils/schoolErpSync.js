/**
 * School ERP (TIGES) → Tovus sync, Phase 1: copy students, fee vouchers, payments, adjustments and
 * opening balances into Tovus. Nothing is posted to the books here.
 *
 * API: SCHOOL_ERP_BASE_URL (…/api/v1/erp) with header x-api-key = SCHOOL_ERP_API_KEY.
 * Each list is pulled with updatedSince = last newest updatedAt seen (minus a small overlap), paged,
 * and upserted by the school's own id, so running it again never duplicates.
 */
const axios = require('axios');
const {
  SchoolStudent, SchoolFeeVoucher, SchoolFeePayment, SchoolFeeAdjustment, SchoolOpeningBalance, SchoolErpSyncState
} = require('../models/finance/SchoolErp');

const SOURCE = 'TIGES';
const PAGE_SIZE = 1000; // the school API caps a page at 1000
const OVERLAP_MS = 10 * 60 * 1000; // re-read the last 10 minutes so a record saved mid-sync is not missed
const STALE_LOCK_MS = 30 * 60 * 1000;
const OPENING_AS_OF = () => process.env.SCHOOL_ERP_OPENING_AS_OF || '2026-06-30';

const isConfigured = () => Boolean(process.env.SCHOOL_ERP_BASE_URL && process.env.SCHOOL_ERP_API_KEY);

const client = () => axios.create({
  baseURL: String(process.env.SCHOOL_ERP_BASE_URL || '').replace(/\/+$/, ''),
  timeout: 120000,
  headers: { 'x-api-key': process.env.SCHOOL_ERP_API_KEY }
});

const toDate = (v) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const str = (v) => (v === null || v === undefined ? null : String(v));

async function getWithRetry(http, path, params, tries = 3) {
  let lastErr;
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await http.get(path, { params });
      if (res.data && res.data.success === false) {
        throw new Error(`${path}: ${res.data.message || 'school API returned success=false'}`);
      }
      return res.data;
    } catch (err) {
      lastErr = err;
      const status = err.response?.status;
      if (status && status < 500 && status !== 429) break; // auth / bad request: retrying won't help
      await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
    }
  }
  const status = lastErr.response?.status;
  const msg = lastErr.response?.data?.message || lastErr.message;
  throw new Error(`${path}${status ? ` (HTTP ${status})` : ''}: ${msg}`);
}

async function fetchAllPages(http, path, params = {}) {
  const rows = [];
  let page = 1;
  let totalPages = 1;
  do {
    const data = await getWithRetry(http, path, { ...params, page, limit: PAGE_SIZE });
    rows.push(...(Array.isArray(data.data) ? data.data : []));
    totalPages = Number(data.totalPages) || 1;
    page += 1;
  } while (page <= totalPages);
  return rows;
}

const mapStudent = (s) => ({
  studentId: str(s.studentId),
  name: s.name || '',
  rollNumber: str(s.rollNumber),
  enrollmentNumber: str(s.enrollmentNumber),
  campusCode: str(s.campusCode),
  status: s.status || null,
  rawStatus: s.rawStatus || null,
  sourceCreatedAt: toDate(s.createdAt),
  sourceUpdatedAt: toDate(s.updatedAt)
});

const mapVoucher = (v) => ({
  voucherId: str(v.voucherId),
  voucherNumber: str(v.voucherNumber),
  studentId: str(v.studentId),
  studentName: v.studentName || '',
  campusCode: str(v.campusCode),
  issueDate: toDate(v.issueDate),
  dueDate: toDate(v.dueDate),
  feeMonth: str(v.feeMonth),
  feeHeads: (Array.isArray(v.feeHeads) ? v.feeHeads : []).map((h) => ({
    feeHeadId: str(h.feeHeadId), code: str(h.code), head: h.head || h.name || '', amount: num(h.amount)
  })),
  discount: num(v.discount),
  amount: num(v.amount),
  arrears: num(v.arrears),
  status: v.status || null,
  cancelledAt: toDate(v.cancelledAt),
  cancelReason: v.cancelReason || null,
  sourceCreatedAt: toDate(v.createdAt),
  sourceUpdatedAt: toDate(v.updatedAt)
});

const mapPayment = (p) => ({
  paymentId: str(p.paymentId),
  internalId: str(p.internalId),
  voucherNumbers: (Array.isArray(p.voucherNumbers) ? p.voucherNumbers : []).map((x) => ({
    voucherId: str(x.voucherId), voucherNumber: str(x.voucherNumber), amount: num(x.amount)
  })),
  studentId: str(p.studentId),
  campusCode: str(p.campusCode),
  amount: num(p.amount),
  unallocatedAmount: num(p.unallocatedAmount),
  receivedDate: toDate(p.receivedDate),
  mode: p.mode || null,
  bankName: p.bankName || null,
  bankAccountNumber: p.bankAccountNumber || null,
  bankReference: str(p.bankReference),
  lateFine: num(p.lateFine),
  status: p.isSuspense === true ? 'suspense' : (p.status || null),
  remarks: p.remarks || null,
  reversedAt: toDate(p.reversedAt),
  reversedReason: p.reversedReason || null,
  sourceCreatedAt: toDate(p.createdAt),
  sourceUpdatedAt: toDate(p.updatedAt)
});

const mapAdjustment = (a) => ({
  adjustmentId: str(a.adjustmentId),
  type: a.type || null,
  paymentId: str(a.paymentId),
  voucherNumber: str(a.voucherNumber),
  studentId: str(a.studentId),
  campusCode: str(a.campusCode),
  amount: num(a.amount),
  date: toDate(a.date),
  mode: a.mode || null,
  bankName: a.bankName || null,
  bankAccountNumber: a.bankAccountNumber || null,
  bankReference: str(a.bankReference),
  reason: a.reason || null,
  approvedBy: str(a.approvedBy),
  status: a.status || null,
  sourceCreatedAt: toDate(a.createdAt),
  sourceUpdatedAt: toDate(a.updatedAt)
});

const LISTS = [
  { key: 'students', path: '/students', Model: SchoolStudent, idField: 'studentId', map: mapStudent },
  { key: 'feeVouchers', path: '/fee-vouchers', Model: SchoolFeeVoucher, idField: 'voucherId', map: mapVoucher },
  { key: 'feePayments', path: '/fee-payments', Model: SchoolFeePayment, idField: 'paymentId', map: mapPayment },
  { key: 'feeAdjustments', path: '/fee-adjustments', Model: SchoolFeeAdjustment, idField: 'adjustmentId', map: mapAdjustment }
];

async function upsertRows(Model, idField, rows) {
  let inserted = 0;
  let updated = 0;
  let skipped = 0;
  const now = new Date();
  for (let i = 0; i < rows.length; i += 500) {
    const ops = [];
    for (const row of rows.slice(i, i + 500)) {
      if (!row.doc[idField]) { skipped += 1; continue; }
      ops.push({
        updateOne: {
          filter: { source: SOURCE, [idField]: row.doc[idField] },
          update: { $set: { ...row.doc, source: SOURCE, raw: row.raw, syncedAt: now } },
          upsert: true
        }
      });
    }
    if (ops.length) {
      const res = await Model.bulkWrite(ops, { ordered: false });
      inserted += res.upsertedCount || 0;
      updated += res.modifiedCount || 0;
    }
  }
  return { inserted, updated, skipped };
}

/**
 * The school's voucherId is student + month, so a deleted voucher and its replacement can share one id.
 * Keep one row per id: an active one before a cancelled one, then the latest updated.
 */
function oneRowPerId(rows, idField) {
  const best = new Map();
  const rank = ({ doc }) => [doc.status === 'cancelled' ? 0 : 1, doc.sourceUpdatedAt?.getTime() || 0];
  rows.forEach((row) => {
    const id = row.doc[idField];
    const kept = best.get(id);
    if (!kept) { best.set(id, row); return; }
    const [live, at] = rank(row);
    const [keptLive, keptAt] = rank(kept);
    if (live > keptLive || (live === keptLive && at >= keptAt)) best.set(id, row);
  });
  return rows.filter((row) => !row.doc[idField] || best.get(row.doc[idField]) === row);
}

async function syncList(http, state, list, { full }) {
  const cursor = full ? null : state.cursors?.get(list.key);
  const params = cursor ? { updatedSince: new Date(cursor.getTime() - OVERLAP_MS).toISOString() } : {};
  const raw = await fetchAllPages(http, list.path, params);
  const rows = oneRowPerId(raw.map((r) => ({ raw: r, doc: list.map(r) })), list.idField);
  const counts = await upsertRows(list.Model, list.idField, rows);
  const newest = rows.reduce((max, r) => {
    const d = r.doc.sourceUpdatedAt;
    return d && (!max || d > max) ? d : max;
  }, cursor || null);
  if (newest) state.cursors.set(list.key, newest);
  const suspense = list.key === 'feePayments' ? await syncSuspense(http, full ? raw : null) : null;
  return { fetched: raw.length, ...counts, since: params.updatedSince || null, ...(suspense ? { suspense } : {}) };
}

/**
 * Suspense receipts (SUSP-…) as the school holds them now. When the school matches one to a student it
 * drops out of the API and a normal receipt comes instead, which updatedSince never tells us. So the whole
 * payment list is read, and a stored suspense receipt no longer in it is removed (else it counts twice).
 * The API has no working suspense filter; every page repeats all suspense rows.
 */
async function syncSuspense(http, allRows) {
  const raw = allRows || await fetchAllPages(http, '/fee-payments');
  if (!raw.length) return null; // no payments at all is a bad answer, not "suspense cleared"
  const stored = new Set(await SchoolFeePayment.distinct('paymentId', { source: SOURCE, status: 'suspense' }));
  const rows = oneRowPerId(raw.map((r) => ({ raw: r, doc: mapPayment(r) })), 'paymentId');
  const suspense = rows.filter((r) => r.doc.status === 'suspense');
  await upsertRows(SchoolFeePayment, 'paymentId', rows.filter((r) => r.doc.status === 'suspense' || stored.has(r.doc.paymentId)));
  const present = new Set(rows.map((r) => r.doc.paymentId));
  const gone = [...stored].filter((id) => !present.has(id));
  if (gone.length) await SchoolFeePayment.deleteMany({ source: SOURCE, status: 'suspense', paymentId: { $in: gone } });
  return { count: suspense.length, cleared: gone.length };
}

/** Opening balances are a snapshot at one date: replace that date's rows with what the school sends now. */
async function syncOpeningBalances(http) {
  const asOf = OPENING_AS_OF();
  const raw = await fetchAllPages(http, '/opening-balances', { asOf });
  const now = new Date();
  const ids = [];
  const ops = raw.filter((r) => r.studentId).map((r) => {
    ids.push(String(r.studentId));
    return {
      updateOne: {
        filter: { source: SOURCE, asOf, studentId: String(r.studentId) },
        update: {
          $set: {
            source: SOURCE, asOf, studentId: String(r.studentId), campusCode: str(r.campusCode),
            balance: num(r.balance), voucherNumbers: Array.isArray(r.voucherNumbers) ? r.voucherNumbers.map(String) : [],
            raw: r, syncedAt: now
          }
        },
        upsert: true
      }
    };
  });
  if (ops.length) await SchoolOpeningBalance.bulkWrite(ops, { ordered: false });
  const removed = await SchoolOpeningBalance.deleteMany({ source: SOURCE, asOf, studentId: { $nin: ids } });
  return { asOf, fetched: raw.length, removed: removed.deletedCount || 0 };
}

async function syncMasters(http, state) {
  const [campuses, feeHeads, banks] = await Promise.all([
    getWithRetry(http, '/campuses'), getWithRetry(http, '/fee-heads'), getWithRetry(http, '/banks')
  ]);
  state.campuses = campuses.data || [];
  state.feeHeads = feeHeads.data || [];
  state.banks = banks.data || [];
  return { campuses: state.campuses.length, feeHeads: state.feeHeads.length, banks: state.banks.length };
}

/**
 * Run one sync. full=true ignores the cursors and re-reads everything (safe: upserts by id).
 * Only one run at a time; a lock older than 30 minutes is treated as a crashed run.
 */
async function runSchoolErpSync({ full = false, trigger = 'manual', userId = null } = {}) {
  if (!isConfigured()) {
    const e = new Error('School ERP API is not configured (SCHOOL_ERP_BASE_URL / SCHOOL_ERP_API_KEY)');
    e.statusCode = 400;
    throw e;
  }
  await SchoolErpSyncState.updateOne({ source: SOURCE }, { $setOnInsert: { source: SOURCE } }, { upsert: true });
  const staleBefore = new Date(Date.now() - STALE_LOCK_MS);
  const state = await SchoolErpSyncState.findOneAndUpdate(
    { source: SOURCE, $or: [{ running: { $ne: true } }, { runningSince: { $lt: staleBefore } }] },
    { $set: { running: true, runningSince: new Date() } },
    { new: true }
  );
  if (!state) {
    const e = new Error('A school sync is already running. Try again in a few minutes.');
    e.statusCode = 409;
    throw e;
  }

  const http = client();
  const started = new Date();
  const result = { trigger, full, startedAt: started, userId: userId ? String(userId) : null, lists: {}, errors: [] };
  if (!state.cursors) state.cursors = new Map();

  try {
    result.masters = await syncMasters(http, state);
  } catch (err) {
    result.errors.push(err.message);
  }
  for (const list of LISTS) {
    try {
      result.lists[list.key] = await syncList(http, state, list, { full });
    } catch (err) {
      result.errors.push(err.message);
    }
  }
  try {
    result.openingBalances = await syncOpeningBalances(http);
  } catch (err) {
    result.errors.push(err.message);
  }

  result.finishedAt = new Date();
  result.seconds = Math.round((result.finishedAt - started) / 1000);
  state.running = false;
  state.runningSince = null;
  state.lastRunAt = started;
  state.lastRun = result;
  state.lastError = result.errors.length ? result.errors.join(' | ') : null;
  if (!result.errors.length) state.lastSuccessAt = started;
  state.markModified('cursors');
  await state.save();
  return result;
}

const TZ = '+05:00'; // months are Pakistan months
const isMonth = (v) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(v || ''));
const monthRange = (month) => {
  const [y, m] = month.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return { $gte: new Date(`${month}-01T00:00:00${TZ}`), $lt: new Date(`${next}-01T00:00:00${TZ}`) };
};

/** Months with vouchers (fee month), payments or adjustments, newest first. */
async function recordMonths() {
  const byDate = (Model, field) => Model.aggregate([
    { $match: { source: SOURCE, [field]: { $type: 'date' } } },
    { $group: { _id: { $dateToString: { format: '%Y-%m', date: `$${field}`, timezone: TZ } } } }
  ]);
  const [fee, paid, adjusted] = await Promise.all([
    SchoolFeeVoucher.distinct('feeMonth', { source: SOURCE }), byDate(SchoolFeePayment, 'receivedDate'), byDate(SchoolFeeAdjustment, 'date')
  ]);
  return [...new Set([...fee, ...paid.map((r) => r._id), ...adjusted.map((r) => r._id)])].filter(isMonth).sort().reverse();
}

const currentMonth = () => new Date(Date.now() + 5 * 60 * 60 * 1000).toISOString().slice(0, 7);

/**
 * What each student owes. Not the arrears printed on the vouchers: those repeat the same unpaid
 * month on every later voucher, so adding them up counts it many times.
 *   arrears  unpaid fees of the months before `month`, with the payments received before it started
 *            (no month: months before the current one, with every payment received until now)
 *   owed     everything unpaid today
 */
async function owedByStudent(month, reversedIds, refunds) {
  const before = month || currentMonth();
  const cutoff = month ? monthRange(month).$gte : null;
  const [students, vouchers, payments] = await Promise.all([
    SchoolStudent.find({ source: SOURCE }).select('studentId campusCode').lean(),
    SchoolFeeVoucher.find({ source: SOURCE, status: { $ne: 'cancelled' } }).select('studentId campusCode feeMonth amount').lean(),
    SchoolFeePayment.find({ source: SOURCE, status: { $ne: 'reversed' }, paymentId: { $nin: reversedIds } }).select('studentId receivedDate amount').lean()
  ]);
  const campusOf = new Map(students.map((s) => [s.studentId, s.campusCode || '']));
  const byStudent = new Map();
  const add = (studentId, amount, isArrears) => {
    if (!studentId) return;
    const b = byStudent.get(studentId) || { arrears: 0, owed: 0 };
    b.owed += amount;
    if (isArrears) b.arrears += amount;
    byStudent.set(studentId, b);
  };
  vouchers.forEach((v) => {
    if (!campusOf.get(v.studentId)) campusOf.set(v.studentId, v.campusCode || '');
    add(v.studentId, v.amount || 0, v.feeMonth < before);
  });
  const inTime = (date) => !cutoff || date < cutoff;
  payments.forEach((p) => add(p.studentId, -(p.amount || 0), inTime(p.receivedDate)));
  refunds.forEach((r) => add(r.studentId, r.amount || 0, inTime(r.date)));
  return { byStudent, campusOf };
}

/** The same per campus; a student who paid ahead does not lower what others owe */
async function owedByCampus(month, reversedIds, refunds) {
  const { byStudent, campusOf } = await owedByStudent(month, reversedIds, refunds);
  const result = new Map();
  byStudent.forEach((b, studentId) => {
    const code = campusOf.get(studentId) || '';
    const c = result.get(code) || { arrears: { count: 0, amount: 0 }, owed: { count: 0, amount: 0 } };
    ['arrears', 'owed'].forEach((key) => {
      if (b[key] >= 1) { c[key].count += 1; c[key].amount += b[key]; }
    });
    result.set(code, c);
  });
  return result;
}

/**
 * Review data: per-campus totals and the rows Tovus can't map yet.
 * With a month: vouchers of that fee month, payments and adjustments dated in it.
 */
async function getSchoolSummary({ month = null } = {}) {
  const { getMappingLookup } = require('./schoolErpMapping');
  const lookup = await getMappingLookup();
  const state = await SchoolErpSyncState.findOne({ source: SOURCE }).lean();
  const match = { source: SOURCE };
  const dated = (field) => (month ? { [field]: monthRange(month) } : {});
  // The school leaves a reversed payment "active" and sends a reversal that points to it
  const { isReversal } = require('./schoolErpPosting');
  const allAdjustments = await SchoolFeeAdjustment.find(match).select('paymentId studentId campusCode type reason status amount date').lean();
  const activeAdjustments = allAdjustments.filter((a) => a.status !== 'reversed' && a.status !== 'cancelled');
  const reversedIds = activeAdjustments.filter((a) => a.paymentId && isReversal(a)).map((a) => a.paymentId);
  const owed = await owedByCampus(month, reversedIds, activeAdjustments.filter((a) => !isReversal(a)));
  const range = month ? monthRange(month) : null;
  const adjustments = (range ? activeAdjustments.filter((a) => a.date >= range.$gte && a.date < range.$lt) : activeAdjustments);
  const [students, vouchers, payments, opening] = await Promise.all([
    SchoolStudent.aggregate([{ $match: match }, { $group: { _id: { campus: '$campusCode', status: '$status' }, count: { $sum: 1 } } }]),
    SchoolFeeVoucher.aggregate([{ $match: { ...match, ...(month ? { feeMonth: month } : {}) } }, { $group: { _id: { campus: '$campusCode', status: '$status' }, count: { $sum: 1 }, amount: { $sum: '$amount' } } }]),
    SchoolFeePayment.aggregate([
      { $match: { ...match, ...dated('receivedDate') } },
      { $group: {
        _id: { campus: '$campusCode', reversed: { $or: [{ $eq: ['$status', 'reversed'] }, { $in: ['$paymentId', reversedIds] }] } },
        count: { $sum: 1 }, amount: { $sum: '$amount' },
        suspenseCount: { $sum: { $cond: [{ $eq: ['$status', 'suspense'] }, 1, 0] } },
        suspenseAmount: { $sum: { $cond: [{ $eq: ['$status', 'suspense'] }, '$amount', 0] } }
      } }
    ]),
    SchoolOpeningBalance.aggregate([{ $match: { ...match, asOf: OPENING_AS_OF() } }, { $group: { _id: '$campusCode', count: { $sum: 1 }, balance: { $sum: '$balance' } } }])
  ]);

  // Records the school sends with no campus are kept under '' and shown as "No campus"
  const cc = (v) => (v === null || v === undefined ? '' : String(v));
  const campusCodes = new Set([
    ...(state?.campuses || []).map((c) => cc(c.code)),
    ...[students, vouchers, payments].flatMap((rows) => rows.map((r) => cc(r._id.campus))),
    ...adjustments.map((a) => cc(a.campusCode)),
    ...owed.keys(),
    ...opening.map((r) => cc(r._id))
  ]);

  const campuses = [...campusCodes].sort((a, b) => (a === '') - (b === '') || a.localeCompare(b)).map((code) => {
    const info = (state?.campuses || []).find((c) => cc(c.code) === code);
    const pick = (rows) => rows.filter((r) => cc(r._id.campus) === code);
    const sum = (rows, f) => rows.reduce((s, r) => s + (r[f] || 0), 0);
    const v = pick(vouchers);
    const p = pick(payments);
    const a = adjustments.filter((x) => cc(x.campusCode) === code);
    const refunds = a.filter((x) => !isReversal(x));
    const good = p.filter((r) => !r._id.reversed);
    const billed = v.filter((r) => r._id.status !== 'cancelled');
    const ob = opening.find((r) => cc(r._id) === code);
    return {
      code,
      name: info?.name || (code ? code : 'No campus'),
      costCenter: lookup.campusCostCenter(code),
      students: sum(pick(students), 'count'),
      activeStudents: sum(pick(students).filter((r) => r._id.status === 'active'), 'count'),
      vouchers: { count: sum(billed, 'count'), amount: sum(billed, 'amount') },
      payments: { count: sum(good, 'count'), amount: sum(good, 'amount') },
      // Part of payments: received, but not matched to a student yet
      suspense: { count: sum(good, 'suspenseCount'), amount: sum(good, 'suspenseAmount') },
      refunds: { count: refunds.length, amount: sum(refunds, 'amount') },
      ...(owed.get(code) || { arrears: { count: 0, amount: 0 }, owed: { count: 0, amount: 0 } }),
      records: { vouchers: sum(v, 'count'), payments: sum(p, 'count') },
      openingBalance: ob ? { count: ob.count, balance: ob.balance } : { count: 0, balance: 0 }
    };
  });

  // Rows Tovus can't map: campus with no cost center, bank payment with no / unknown bank account,
  // voucher with a fee head that has no account
  const knownCampuses = lookup.campusCodes;
  const bankDigitsRegex = lookup.mappedBankDigits.length ? new RegExp(`(${lookup.mappedBankDigits.join('|')})$`) : /^$a/;
  const [unknownCampusPayments, bankPaymentsNoAccount, bankPaymentsUnknownAccount, unknownCampusVouchers, unmappedFeeHeadVouchers] = await Promise.all([
    SchoolFeePayment.countDocuments({ ...match, campusCode: { $nin: knownCampuses } }),
    SchoolFeePayment.countDocuments({ ...match, mode: { $ne: 'cash' }, $or: [{ bankAccountNumber: null }, { bankAccountNumber: '' }] }),
    SchoolFeePayment.countDocuments({
      ...match, mode: { $ne: 'cash' }, bankAccountNumber: { $nin: [null, ''] }, $nor: [{ bankAccountNumber: bankDigitsRegex }]
    }),
    SchoolFeeVoucher.countDocuments({ ...match, campusCode: { $nin: knownCampuses } }),
    SchoolFeeVoucher.countDocuments({ ...match, feeHeads: { $elemMatch: { code: { $nin: lookup.mappedFeeHeadCodes } } } })
  ]);

  const counts = Object.fromEntries(await Promise.all(LISTS.map(async (l) => [l.key, await l.Model.countDocuments(match)])));

  return {
    source: SOURCE,
    configured: isConfigured(),
    openingAsOf: OPENING_AS_OF(),
    month,
    arrearsBefore: month || currentMonth(),
    months: await recordMonths(),
    sync: state ? {
      running: Boolean(state.running),
      lastRunAt: state.lastRunAt || null,
      lastSuccessAt: state.lastSuccessAt || null,
      lastError: state.lastError || null,
      lastRun: state.lastRun || null
    } : null,
    masters: { campuses: state?.campuses || [], feeHeads: state?.feeHeads || [], banks: (state?.banks || []).map((b) => ({ ...b, tovusAccount: lookup.bankAccountFor(b.accountNumber) })) },
    mapping: { saved: lookup.mapping.saved, problems: require('./schoolErpMapping').mappingProblems(lookup.mapping) },
    counts,
    campuses,
    issues: {
      vouchersMissing: counts.feeVouchers === 0,
      unknownCampusVouchers,
      unknownCampusPayments,
      bankPaymentsNoAccount,
      bankPaymentsUnknownAccount,
      unmappedFeeHeadVouchers
    }
  };
}

/**
 * The school's own receivable report for a month, passed on unchanged (no figure is worked out here).
 * When the school does not answer, the last report read for that month is returned with stale = true.
 */
async function getSchoolReport({ month = null } = {}) {
  const m = month || currentMonth();
  if (!isConfigured()) {
    throw Object.assign(new Error('The school API is not configured on this server'), { statusCode: 400 });
  }
  try {
    const res = await client().get('/receivable-report', { params: { filterType: 'month', month: m }, timeout: 30000 });
    const data = res.data?.data;
    if (res.data?.success === false || !Array.isArray(data?.campuses)) throw new Error(res.data?.message || 'unexpected answer');
    if (res.data.filters?.month && res.data.filters.month !== m) throw new Error(`answered for ${res.data.filters.month}`);
    const fetchedAt = new Date();
    const report = { campuses: data.campuses, totals: data.totals || {} };
    await SchoolErpSyncState.updateOne({ source: SOURCE }, { $set: { [`reports.${m}`]: { ...report, fetchedAt } } }, { upsert: true });
    return { month: m, ...report, fetchedAt, stale: false };
  } catch (err) {
    console.error(`School receivable report ${m} failed:`, err.message);
    const state = await SchoolErpSyncState.findOne({ source: SOURCE }).select('reports').lean();
    const last = state?.reports?.[m];
    if (last) return { month: m, ...last, stale: true };
    throw Object.assign(new Error('The school system did not answer with its report. Try again in a minute.'), { statusCode: 502 });
  }
}

/**
 * School fees owed today that the company's books do not hold yet (synced, not posted), for the Finance Dashboard.
 * What is already posted sits in the receivable account and is taken off per student, so it never counts twice.
 * companyId: the finance company, or null for all. Returns null when the school does not belong to it.
 */
async function getUnpostedSchoolReceivable(companyId = null) {
  const { SchoolErpMapping, SchoolPosting } = require('../models/finance/SchoolErp');
  const mapping = await SchoolErpMapping.findOne({ source: SOURCE }).select('companyId').lean();
  if (!mapping?.companyId || (companyId && String(mapping.companyId) !== String(companyId))) return null;

  const { isReversal } = require('./schoolErpPosting');
  const [adjustments, posted] = await Promise.all([
    SchoolFeeAdjustment.find({ source: SOURCE, status: { $nin: ['reversed', 'cancelled'] } })
      .select('paymentId studentId type reason amount date').lean(),
    SchoolPosting.aggregate([
      { $match: { source: SOURCE, posted: { $ne: null } } },
      { $group: { _id: '$studentId', amount: { $sum: '$posted.amount' } } }
    ])
  ]);
  const reversedIds = adjustments.filter((a) => a.paymentId && isReversal(a)).map((a) => a.paymentId);
  const { byStudent } = await owedByStudent(null, reversedIds, adjustments.filter((a) => !isReversal(a)));
  const inBooks = new Map(posted.map((p) => [p._id, p.amount || 0]));

  let total = 0;
  let students = 0;
  byStudent.forEach((b, studentId) => {
    const left = b.owed - (inBooks.get(studentId) || 0);
    if (left >= 1) { total += left; students += 1; }
  });
  return { total: Math.round(total * 100) / 100, students };
}

module.exports = {
  SOURCE,
  getUnpostedSchoolReceivable,
  getSchoolReport,
  isConfigured,
  runSchoolErpSync,
  getSchoolSummary,
  isMonth,
  monthRange
};

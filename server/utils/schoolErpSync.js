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
    voucherNumber: str(x.voucherNumber), amount: num(x.amount)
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
  status: p.status || null,
  reversedAt: toDate(p.reversedAt),
  reversedReason: p.reversedReason || null,
  sourceCreatedAt: toDate(p.createdAt),
  sourceUpdatedAt: toDate(p.updatedAt)
});

const mapAdjustment = (a) => ({
  adjustmentId: str(a.adjustmentId),
  type: a.type || null,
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

async function syncList(http, state, list, { full }) {
  const cursor = full ? null : state.cursors?.get(list.key);
  const params = cursor ? { updatedSince: new Date(cursor.getTime() - OVERLAP_MS).toISOString() } : {};
  const raw = await fetchAllPages(http, list.path, params);
  const rows = raw.map((r) => ({ raw: r, doc: list.map(r) }));
  const counts = await upsertRows(list.Model, list.idField, rows);
  const newest = rows.reduce((max, r) => {
    const d = r.doc.sourceUpdatedAt;
    return d && (!max || d > max) ? d : max;
  }, cursor || null);
  if (newest) state.cursors.set(list.key, newest);
  return { fetched: raw.length, ...counts, since: params.updatedSince || null };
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

/** Review data: per-campus totals and the rows Tovus can't map yet. */
async function getSchoolSummary() {
  const { getMappingLookup } = require('./schoolErpMapping');
  const lookup = await getMappingLookup();
  const state = await SchoolErpSyncState.findOne({ source: SOURCE }).lean();
  const match = { source: SOURCE };
  const [students, vouchers, payments, adjustments, opening] = await Promise.all([
    SchoolStudent.aggregate([{ $match: match }, { $group: { _id: { campus: '$campusCode', status: '$status' }, count: { $sum: 1 } } }]),
    SchoolFeeVoucher.aggregate([{ $match: match }, { $group: { _id: { campus: '$campusCode', status: '$status' }, count: { $sum: 1 }, amount: { $sum: '$amount' } } }]),
    SchoolFeePayment.aggregate([{ $match: match }, { $group: { _id: { campus: '$campusCode', status: '$status' }, count: { $sum: 1 }, amount: { $sum: '$amount' } } }]),
    SchoolFeeAdjustment.aggregate([{ $match: match }, { $group: { _id: { campus: '$campusCode', type: '$type' }, count: { $sum: 1 }, amount: { $sum: '$amount' } } }]),
    SchoolOpeningBalance.aggregate([{ $match: { ...match, asOf: OPENING_AS_OF() } }, { $group: { _id: '$campusCode', count: { $sum: 1 }, balance: { $sum: '$balance' } } }])
  ]);

  // Records the school sends with no campus are kept under '' and shown as "No campus"
  const cc = (v) => (v === null || v === undefined ? '' : String(v));
  const campusCodes = new Set([
    ...(state?.campuses || []).map((c) => cc(c.code)),
    ...[students, vouchers, payments, adjustments].flatMap((rows) => rows.map((r) => cc(r._id.campus))),
    ...opening.map((r) => cc(r._id))
  ]);

  const campuses = [...campusCodes].sort((a, b) => (a === '') - (b === '') || a.localeCompare(b)).map((code) => {
    const info = (state?.campuses || []).find((c) => cc(c.code) === code);
    const pick = (rows) => rows.filter((r) => cc(r._id.campus) === code);
    const sum = (rows, f) => rows.reduce((s, r) => s + (r[f] || 0), 0);
    const v = pick(vouchers);
    const p = pick(payments);
    const a = pick(adjustments);
    const ob = opening.find((r) => cc(r._id) === code);
    return {
      code,
      name: info?.name || (code ? code : 'No campus'),
      costCenter: lookup.campusCostCenter(code),
      students: sum(pick(students), 'count'),
      activeStudents: sum(pick(students).filter((r) => r._id.status === 'active'), 'count'),
      vouchers: { count: sum(v, 'count'), amount: sum(v.filter((r) => r._id.status !== 'cancelled'), 'amount') },
      payments: { count: sum(p, 'count'), amount: sum(p.filter((r) => r._id.status !== 'reversed'), 'amount') },
      adjustments: a.map((r) => ({ type: r._id.type, count: r.count, amount: r.amount })),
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

module.exports = {
  SOURCE,
  isConfigured,
  runSchoolErpSync,
  getSchoolSummary
};

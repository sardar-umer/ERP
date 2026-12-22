/**
 * Society Management customers: Taj ERP → Tovus (read only on the Taj ERP side).
 * The Taj ERP has no "changed since" filter, so:
 *  - a quick run reads the newest customers (new registrations)
 *  - a full run reads everyone (edits to older customers, removals)
 */
const crypto = require('crypto');
const TajSocietyCustomer = require('../models/tajResidencia/TajSocietyCustomer');
const TajErpSyncState = require('../models/tajResidencia/TajErpSyncState');
const { callTajProcedure } = require('./tajErpApi');
const { refuseTajCopy } = require('./tajSocietyMaster');

const LIST = 'society_customers';
const PROCEDURE = 'SP_CRM_GetCustomerListing';
const QUICK_ROWS = 500;
const FULL_ROWS = 1000000;
const STALE_LOCK_MS = 10 * 60 * 1000;
const WRITE_BATCH = 1000;
// A full answer smaller than this share of what Tovus holds is treated as broken, not as removals
const MIN_FULL_SHARE = 0.9;

const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const text = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const digits = (v) => String(v ?? '').replace(/\D/g, '');
// The Taj ERP writes "Not Found" for a missing login or email
const found = (v) => (/^not found$/i.test(text(v)) ? '' : text(v));

/** Taj ERP row → Tovus customer (null when it has no ID). The password is read only as yes/no. */
const mapCustomer = (r) => {
  const tajId = Number(r?.ID);
  if (!Number.isInteger(tajId) || tajId <= 0) return null;
  const doc = {
    tajId,
    code: text(r.CustomerCode),
    codeNumber: Number(digits(r.CustomerCode)) || 0,
    firstName: text(r.FirstName),
    lastName: text(r.LastName),
    name: text(`${text(r.FirstName)} ${text(r.LastName)}`),
    relationName: text(r.RelationName),
    cnic: text(r.CNIC),
    cnicDigits: digits(r.CNIC),
    mobile: text(r.MobileNumber),
    landline: text(r.Landline),
    phoneDigits: [digits(r.MobileNumber), digits(r.Landline)].filter(Boolean).join(' '),
    email: found(r.Email),
    isFiler: r.IsFiler === true,
    notes: text(r.Notes),
    referralName: text(r.RefferalName),
    referralCnic: text(r.RefferalCNIC),
    userName: found(r.CustomerUserName),
    hasLogin: Boolean(found(r.CustomerPassword))
  };
  doc.sourceHash = crypto.createHash('sha1').update(JSON.stringify(doc)).digest('hex');
  return doc;
};

const fetchCustomers = async (rowsToFetch) => {
  const { rows } = await callTajProcedure(PROCEDURE, {
    CustomerCode: '',
    CustomerName: '',
    CustomerCNIC: '',
    CustomerMobileNumber: '',
    RowsToFetch: rowsToFetch,
    CustomerEmail: '',
    LoginFilter: '0', // '0' = everyone; an empty value returns nothing
    TagToFetch: '1'
  }, { timeout: 240000 });
  const byId = new Map();
  rows.forEach((r) => {
    const doc = mapCustomer(r);
    if (doc) byId.set(doc.tajId, doc);
  });
  return [...byId.values()];
};

const saveCustomers = async (docs, { full }) => {
  if (!docs.length) throw httpError(502, 'The Taj ERP returned no customers; nothing was changed');

  const existing = await TajSocietyCustomer
    .find(full ? {} : { tajId: { $in: docs.map((d) => d.tajId) } })
    .select('tajId sourceHash removedFromTajAt')
    .lean();
  const known = new Map(existing.map((e) => [e.tajId, e]));
  const activeCount = existing.filter((e) => !e.removedFromTajAt).length;
  if (full && docs.length < activeCount * MIN_FULL_SHARE) {
    throw httpError(502, `The Taj ERP returned only ${docs.length} of about ${activeCount} customers; nothing was changed`);
  }

  let added = 0;
  let updated = 0;
  const ops = [];
  docs.forEach((doc) => {
    const old = known.get(doc.tajId);
    if (old && old.sourceHash === doc.sourceHash && !old.removedFromTajAt) return;
    if (old) updated += 1; else added += 1;
    ops.push({
      updateOne: { filter: { tajId: doc.tajId }, update: { $set: { ...doc, removedFromTajAt: null } }, upsert: true }
    });
  });
  for (let i = 0; i < ops.length; i += WRITE_BATCH) {
    await TajSocietyCustomer.bulkWrite(ops.slice(i, i + WRITE_BATCH), { ordered: false });
  }

  let removed = 0;
  if (full) {
    const seen = new Set(docs.map((d) => d.tajId));
    const gone = existing.filter((e) => !e.removedFromTajAt && !seen.has(e.tajId)).map((e) => e.tajId);
    if (gone.length) {
      await TajSocietyCustomer.updateMany({ tajId: { $in: gone } }, { $set: { removedFromTajAt: new Date() } });
      removed = gone.length;
    }
  }
  return { read: docs.length, added, updated, removed };
};

/**
 * Take the lock and return the function that does the work.
 * One run at a time; a lock older than 10 minutes is a crashed run.
 */
async function beginCustomerSync({ full = false, trigger = 'manual' } = {}) {
  refuseTajCopy(); // a full read would mark the customers added in Tovus as removed
  await TajErpSyncState.updateOne({ list: LIST }, { $setOnInsert: { list: LIST } }, { upsert: true });
  const runId = crypto.randomUUID();
  const startedAt = new Date();
  const state = await TajErpSyncState.findOneAndUpdate(
    { list: LIST, $or: [{ running: { $ne: true } }, { runningSince: { $lt: new Date(Date.now() - STALE_LOCK_MS) } }] },
    { $set: { running: true, runningSince: startedAt, runId } },
    { new: true }
  );
  if (!state) throw httpError(409, 'A customer sync is already running. Try again in a minute.');

  return () => executeSync({ runId, startedAt, trigger, isFull: full || !state.lastFullAt }); // the first run reads everyone
}

const runCustomerSync = async (options) => (await beginCustomerSync(options))();

async function executeSync({ runId, startedAt, trigger, isFull }) {
  const finish = (fields) => TajErpSyncState.updateOne(
    { list: LIST, runId },
    { $set: { running: false, runningSince: null, runId: null, ...fields } }
  );
  try {
    const docs = await fetchCustomers(isFull ? FULL_ROWS : QUICK_ROWS);
    const counts = await saveCustomers(docs, { full: isFull });
    const finishedAt = new Date();
    const lastRun = { trigger, full: isFull, startedAt, finishedAt, seconds: Math.round((finishedAt - startedAt) / 1000), ...counts };
    await finish({ lastSuccessAt: finishedAt, lastError: null, lastRun, ...(isFull ? { lastFullAt: finishedAt } : {}) });
    return lastRun;
  } catch (err) {
    await finish({ lastError: err.message }).catch(() => {});
    throw err;
  }
}

async function getCustomerSyncStatus() {
  const s = await TajErpSyncState.findOne({ list: LIST }).lean();
  return {
    running: Boolean(s?.running && s.runningSince > new Date(Date.now() - STALE_LOCK_MS)),
    lastSuccessAt: s?.lastSuccessAt || null,
    lastFullAt: s?.lastFullAt || null,
    lastRun: s?.lastRun || null,
    lastError: s?.lastError || null
  };
}

module.exports = { beginCustomerSync, runCustomerSync, getCustomerSyncStatus, mapCustomer, saveCustomers };

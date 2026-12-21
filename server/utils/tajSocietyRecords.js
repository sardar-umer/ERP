/**
 * Society Management → Taj Records: what the Taj ERP's databases held on the day of the backup (view only).
 * Two parts: the records staff look for, readable (TajSocietyHistory), and every table as it was (TajSocietyArchive).
 */
const TajSocietyHistory = require('../models/tajResidencia/TajSocietyHistory');
const { TajSocietyArchiveTable, TajSocietyArchiveRow } = require('../models/tajResidencia/TajSocietyArchive');
const { csvCell } = require('./tajSocietySurcharge');

const KINDS = [
  { key: 'transfer', name: 'Transfers' },
  { key: 'merger', name: 'Order mergers' },
  { key: 'buyback', name: 'Buybacks' },
  { key: 'cancellation', name: 'Cancellations' },
  { key: 'receipt', name: 'Customer receipts' },
  { key: 'letter', name: 'Letters issued' },
  { key: 'order_owner', name: 'Order owners (first and joint)' },
  { key: 'contact', name: 'Next of kin and contacts' },
  { key: 'address', name: 'Customer addresses' },
  { key: 'credit_note', name: 'Credit notes' },
  { key: 'credit_note_old', name: 'Credit notes (old system)' },
  { key: 'form', name: 'Form series' },
  { key: 'balloting', name: 'Balloted orders' },
  { key: 'restriction', name: 'Plot restrictions' },
  { key: 'agent', name: 'Sales agents' },
  { key: 'order_change', name: 'Changes made to orders' },
  { key: 'audit_remark', name: 'Audit remarks' },
  { key: 'attachment', name: 'Order attachments (list of files)' },
  { key: 'document', name: 'Document manager (list of files)' },
  { key: 'branding_payment', name: 'Branding payments' },
  { key: 'other_customer', name: 'Customers of other projects' }
];
const HIDDEN = '-__v -run -cnics';
const MAX_MS = 20000;

const badRequest = (message) => Object.assign(new Error(message), { statusCode: 400 });
const escapeRegex = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const word = (v, max = 100) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(word(v)) ? new Date(`${word(v)}T00:00:00.000Z`) : null);
/** A number, or a CNIC with or without dashes; null for anything with letters */
const asNumber = (v) => (/^[\d\s-]+$/.test(v) && /\d/.test(v) ? v.replace(/\D/g, '') : null);

const recordFilter = (q) => {
  const kind = word(q.kind);
  if (kind && !KINDS.some((k) => k.key === kind)) throw badRequest('This kind of record does not exist');
  const and = [];
  if (kind) and.push({ kind });
  const search = word(q.search);
  const digits = asNumber(search);
  if (digits) {
    // Whole numbers only: 104 must not bring every order that contains it
    and.push({ $or: [{ orders: digits }, { customers: digits }, { cnics: digits }, ...(kind ? [{ number: search }] : [])] });
  } else if (search) {
    if (!kind) throw badRequest('Choose a kind of record to search by name, or search an order number, customer code or CNIC');
    search.split(/\s+/).forEach((w) => {
      const match = { $regex: escapeRegex(w), $options: 'i' };
      and.push({ $or: [{ 'people.name': match }, { number: match }, { text: match }, { type: match }, { recordedBy: match }] });
    });
  }
  if (word(q.status)) and.push({ status: word(q.status) });
  if (word(q.type)) and.push({ type: word(q.type) });
  const from = day(q.from); const to = day(q.to);
  // The days are Pakistan's, five hours ahead of the stored times
  const pakistan = (d, days = 0) => new Date(d.getTime() + days * 864e5 - 5 * 36e5);
  if (from || to) and.push({ date: { ...(from ? { $gte: pakistan(from) } : {}), ...(to ? { $lt: pakistan(to, 1) } : {}) } });
  return and.length ? { $and: and } : {};
};

const listKinds = async () => {
  const counts = new Map((await TajSocietyHistory.aggregate([{ $group: { _id: '$kind', n: { $sum: 1 }, asOf: { $max: '$asOf' } } }])).map((k) => [k._id, k]));
  return {
    kinds: KINDS.map((k) => ({ ...k, count: counts.get(k.key)?.n || 0 })),
    asOf: [...counts.values()].reduce((d, k) => (k.asOf > d ? k.asOf : d), null)
  };
};

const listRecords = async (q, { page, limit }) => {
  const filter = recordFilter(q);
  const kind = word(q.kind);
  const [rows, total, statuses, types] = await Promise.all([
    TajSocietyHistory.find(filter).select(HIDDEN).sort({ date: -1, tajId: -1 }).skip((page - 1) * limit).limit(limit).maxTimeMS(MAX_MS).lean(),
    TajSocietyHistory.countDocuments(filter).maxTimeMS(MAX_MS),
    kind ? TajSocietyHistory.distinct('status', { kind }) : [],
    kind ? TajSocietyHistory.distinct('type', { kind }) : []
  ]);
  const names = (list) => list.filter(Boolean).sort((a, b) => a.localeCompare(b));
  // Order change titles are free text: a filter with hundreds of choices helps nobody
  return { rows, total, page, limit, statuses: names(statuses), types: types.length <= 40 ? names(types) : [] };
};

const pakistanDay = (d) => (d ? new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' }) : '');

/** The same search as CSV, written row by row: the receipts alone are over 160,000 */
const writeRecordsCsv = async (q, res) => {
  const filter = recordFilter(q);
  const kind = KINDS.find((k) => k.key === word(q.kind));
  if (!kind && !word(q.search)) throw badRequest('Choose a kind of record to export');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="Taj-${(kind?.key || 'records').replace(/_/g, '-')}.csv"`);
  const line = (cells) => `${cells.map(csvCell).join(',')}\r\n`;
  const write = (s) => (res.write(s) ? null : new Promise((ok) => { res.once('drain', ok); res.once('close', ok); }));
  await write(`\uFEFF${line(['Kind', 'Taj ID', 'Number', 'Date', 'Status', 'Type', 'Amount', 'Orders', 'People', 'Text', 'Approvals', 'Lines', 'More', 'Entered by', 'Deleted in Taj'])}`);
  const names = new Map(KINDS.map((k) => [k.key, k.name]));
  for await (const r of TajSocietyHistory.find(filter).sort({ kind: 1, date: -1, tajId: -1 }).allowDiskUse(true).lean().cursor({ batchSize: 1000 })) {
    if (res.destroyed) return;
    const pairs = (o) => Object.entries(o || {}).map(([k, v]) => `${k}: ${v}`).join('; ');
    await write(line([
      names.get(r.kind), r.tajId, r.number, pakistanDay(r.date), r.status, r.type, r.amount ?? '', (r.orders || []).join(' '),
      (r.people || []).map((p) => [p.role, p.name, p.code, p.cnic, p.mobile].filter(Boolean).join(' / ')).join('; '), r.text,
      (r.steps || []).map((s) => [s.name, s.by, pakistanDay(s.at), s.note].filter(Boolean).join(' / ')).join('; '),
      (r.lines || []).map(pairs).join(' | '), pairs(r.more), r.recordedBy, r.deletedInTaj ? 'Yes' : ''
    ]));
  }
  res.end();
};

const listTables = async () => (await TajSocietyArchiveTable.find().select('-_id -__v -run').sort({ rows: -1, name: 1 }).lean());

const listTableRows = async (q, { page, limit }) => {
  const table = await TajSocietyArchiveTable.findOne({ name: word(q.table, 200) }).lean();
  if (!table) throw Object.assign(new Error('This table does not exist'), { statusCode: 404 });
  const base = { t: table.name, run: table.run };
  const search = word(q.search);
  const start = (page - 1) * limit;
  const wanted = 'n data -_id';
  const about = { name: table.name, columns: table.columns, withheld: table.withheld, blankRows: table.blankRows, asOf: table.asOf, page, limit };
  if (!search) {
    // Rows are numbered without gaps, so the last page of 400,000 opens as fast as the first
    const rows = await TajSocietyArchiveRow.find({ ...base, n: { $gt: start, $lte: start + limit } }).select(wanted).sort({ n: 1 }).lean();
    return { ...about, rows, total: table.rows };
  }
  const digits = asNumber(search);
  const any = [];
  if (digits) {
    any.push({ refs: { $in: ['o', 'c', 'n'].map((p) => `${p}:${digits}`) } });
    if (Number.isSafeInteger(Number(digits))) any.push(...table.columns.map((c) => ({ [`data.${c}`]: Number(digits) })));
    any.push(...table.columns.map((c) => ({ [`data.${c}`]: search })));
  } else {
    any.push(...table.columns.map((c) => ({ [`data.${c}`]: { $regex: escapeRegex(search), $options: 'i' } })));
  }
  const filter = { ...base, $or: any };
  try {
    const [rows, total] = await Promise.all([
      TajSocietyArchiveRow.find(filter).select(wanted).sort({ n: 1 }).skip(start).limit(limit).maxTimeMS(MAX_MS).lean(),
      TajSocietyArchiveRow.countDocuments(filter).maxTimeMS(MAX_MS)
    ]);
    return { ...about, rows, total };
  } catch (err) {
    if (err.code === 50) throw badRequest('This table is too big for that search. Search an order number, customer code or CNIC instead.');
    throw err;
  }
};

module.exports = { KINDS, recordFilter, listKinds, listRecords, writeRecordsCsv, listTables, listTableRows };

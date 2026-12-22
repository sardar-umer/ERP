/** Small things every Society Management page that saves in Tovus needs */
const { paymentsInTovus } = require('./tajSocietyMaster');
const { nameOf } = require('./tajSocietyReceipts');

const MAX_AMOUNT = 9999999999;

const refuse = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const money = (v) => Math.round((Number(v) || 0) * 100) / 100;
const rs = (v) => `Rs ${money(v).toLocaleString('en-PK')}`;
const words = (v, max = 100) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
/** May have several lines */
const longText = (v, max = 1000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isId = (v) => /^[a-f\d]{24}$/i.test(String(v));
const isoDay = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const line = (user, note) => ({ at: new Date(), byName: nameOf(user), note: String(note).slice(0, 2000) });
const escapeRegex = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const mustBeOn = (what) => {
  if (!paymentsInTovus()) throw refuse(409, `${what} still kept in the Taj ERP. Changing them in Tovus starts on the day of the switch-over.`);
};
/** A calendar day, kept as UTC midnight */
const readDay = (v, label) => {
  const d = new Date(`${words(v)}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(words(v)) || Number.isNaN(d.getTime()) || isoDay(d) !== words(v) || d.getUTCFullYear() < 1990 || d.getUTCFullYear() > 2100) throw refuse(400, `Enter a correct ${label}`);
  return d;
};
const readNumber = (v, label, { min = 0, max = MAX_AMOUNT, places = 2 } = {}) => {
  const n = v === '' || v === null || v === undefined ? 0 : Number(v);
  if (!Number.isFinite(n) || n < min || n > max || Number(n.toFixed(places)) !== n) throw refuse(400, `Enter a correct ${label}`);
  return n;
};
const readReason = (v) => {
  const reason = words(v, 500);
  if (reason.length < 3) throw refuse(400, 'Write the reason');
  return reason;
};
/** "Price: 5 → 6; Name: a → b" of what differs; labels = { field: label }, show = how a value is written */
const changesOf = (labels, before, after, show = (v) => (v === '' || v === null || v === undefined ? 'empty' : String(v))) => Object.entries(labels)
  .filter(([k]) => k in after && show(before[k], k) !== show(after[k], k)).map(([k, label]) => `${label}: ${show(before[k], k)} → ${show(after[k], k)}`).join('; ');

/** Page and size of a list request */
const pageOf = (q) => ({
  limit: [25, 50, 100, 200].includes(Number(q.limit)) ? Number(q.limit) : 25, page: Math.max(1, Math.floor(Number(q.page)) || 1)
});

module.exports = { refuse, money, rs, words, longText, isId, isoDay, line, escapeRegex, mustBeOn, readDay, readNumber, readReason, changesOf, pageOf, nameOf };

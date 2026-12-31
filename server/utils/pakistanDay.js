/**
 * Calendar days in Pakistan time (UTC+5, no daylight saving), whatever time zone the server runs in.
 * A voucher dated 1 December is stored as 1 Dec 00:00 Pakistan time = 30 Nov 19:00 UTC: cutting days in UTC would
 * put it in November. Every finance report and dashboard cuts its days here, so they always agree.
 */
const { FY_START_MONTH } = require('./fiscalYear');

const PK_TZ = 'Asia/Karachi';
const PK_OFFSET_MS = 5 * 3600 * 1000;

const pkParts = (date = new Date()) => {
  const pk = new Date(new Date(date).getTime() + PK_OFFSET_MS);
  return { y: pk.getUTCFullYear(), m: pk.getUTCMonth(), d: pk.getUTCDate() };
};
/** UTC instant of 00:00 Pakistan time on the given Pakistan calendar day (month 0–11, may overflow) */
const pkDate = (y, m, d = 1) => new Date(Date.UTC(y, m, d) - PK_OFFSET_MS);

/** First / last moment of the Pakistan day of a date or a 'YYYY-MM-DD' string */
const pkDayStart = (date = new Date()) => {
  const { y, m, d } = pkParts(date);
  return pkDate(y, m, d);
};
const pkDayEnd = (date = new Date()) => {
  const { y, m, d } = pkParts(date);
  return new Date(pkDate(y, m, d + 1).getTime() - 1);
};

/** First moment of the financial year (1 July) a date falls in */
const pkFyStart = (date = new Date()) => {
  const { y, m } = pkParts(date);
  return pkDate(m + 1 >= FY_START_MONTH ? y : y - 1, FY_START_MONTH - 1, 1);
};

/**
 * The Pakistan day as 'YYYY-MM-DD' ('' for no or a wrong date).
 * Never use toLocaleDateString('en-CA') for this: some Node versions (live runs one) write 12/31/2026.
 */
const pakistanDay = (date = new Date()) => {
  const time = date ? new Date(date).getTime() : NaN;
  return Number.isNaN(time) ? '' : new Date(time + PK_OFFSET_MS).toISOString().slice(0, 10);
};
/** Today in Pakistan, kept as UTC midnight like the calendar days of Society Management */
const todayInPakistan = () => new Date(`${pakistanDay()}T00:00:00.000Z`);

module.exports = { PK_TZ, pkParts, pkDate, pkDayStart, pkDayEnd, pkFyStart, pakistanDay, todayInPakistan };

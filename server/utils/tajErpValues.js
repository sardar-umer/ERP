/** Reading values the way the Taj ERP writes them */
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Tidy text; "Not Found" is how the Taj ERP writes an empty value */
const text = (v) => {
  const t = String(v ?? '').replace(/\s+/g, ' ').trim();
  return /^not found$/i.test(t) ? '' : t;
};

/** "Nov 18, 2026" → that calendar day (UTC midnight), whatever the server's time zone */
const parseDay = (v) => {
  const m = /^([a-z]{3})[a-z]*\.? (\d{1,2}), ?(\d{4})$/i.exec(text(v));
  const month = m ? MONTHS.indexOf(m[1].toLowerCase()) : -1;
  return month < 0 ? null : new Date(Date.UTC(Number(m[3]), month, Number(m[2])));
};

/** "/Date(1656788400000)/" (midnight in Pakistan, UTC+5) → that calendar day as UTC midnight */
const parseTimestampDay = (v) => {
  const m = /^\/Date\((-?\d+)/.exec(text(v));
  if (!m) return parseDay(v);
  const dayMs = 24 * 60 * 60 * 1000;
  return new Date(Math.floor((Number(m[1]) + 5 * 60 * 60 * 1000) / dayMs) * dayMs);
};

module.exports = { text, parseDay, parseTimestampDay };

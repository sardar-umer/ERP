/**
 * Financial year: July → June (Finance confirmed 2026-12-12). FY 2026-27 = 1 July 2026 → 30 June 2027.
 * A financial year is identified by the calendar year it starts in (2026 for FY 2026-27).
 * FINANCE_FY_START_MONTH (1–12) overrides the start month if ever needed.
 *
 * Dates use the server's local time, the same as fiscal periods (FiscalPeriod.validatePostingDate).
 */
const FY_START_MONTH = (() => {
  const m = parseInt(process.env.FINANCE_FY_START_MONTH, 10);
  return m >= 1 && m <= 12 ? m : 7;
})();

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

/** Start year of the financial year a date falls in. */
const fyStartYearOf = (date = new Date()) => {
  const d = new Date(date);
  return d.getMonth() + 1 >= FY_START_MONTH ? d.getFullYear() : d.getFullYear() - 1;
};

/** "FY 2026-27" (or "FY 2026" when the year starts in January). */
const fyLabel = (startYear) => (FY_START_MONTH === 1
  ? `FY ${startYear}`
  : `FY ${startYear}-${String(startYear + 1).slice(-2)}`);

/** First and last moment of a financial year (local time). */
const fyRange = (startYear) => ({
  from: new Date(startYear, FY_START_MONTH - 1, 1, 0, 0, 0, 0),
  to: new Date(startYear + (FY_START_MONTH === 1 ? 0 : 1), FY_START_MONTH - 1 + (FY_START_MONTH === 1 ? 12 : 0), 0, 23, 59, 59, 999)
});

/** The 12 months of a financial year, in order: [{ year, month (1–12), name }]. */
const fyMonths = (startYear) => Array.from({ length: 12 }, (_, i) => {
  const d = new Date(startYear, FY_START_MONTH - 1 + i, 1);
  return { year: d.getFullYear(), month: d.getMonth() + 1, name: `${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}` };
});

/** Start of the current financial year (default "from" date of reports). */
const currentFyStart = (asOf = new Date()) => fyRange(fyStartYearOf(asOf)).from;

/**
 * Revenue and expense accounts are counted per financial year: they open at zero on 1 July, and the
 * earlier years' profit or loss belongs to Retained Earnings, whether or not the year was closed.
 * The lowercase names are kept for any legacy accounts.
 */
const PROFIT_LOSS_TYPES = new Set(['Revenue', 'revenue', 'income', 'other_income',
  'Expense', 'expense', 'cost_of_goods_sold', 'operating_expense', 'other_expense', 'depreciation']);
const isProfitLossType = (type) => PROFIT_LOSS_TYPES.has(type);

module.exports = { isProfitLossType, FY_START_MONTH, MONTH_NAMES, fyStartYearOf, fyLabel, fyRange, fyMonths, currentFyStart };

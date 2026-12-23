/**
 * Financial year: July → June (same rule as server/utils/fiscalYear.js).
 * FY 2026-27 = 1 July 2026 → 30 June 2027, identified by its start year (2026).
 */
export const FY_START_MONTH = 7;

const pad = (n) => String(n).padStart(2, '0');
const ymdLocal = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Today as 'YYYY-MM-DD' in the user's own calendar (toISOString gives yesterday until 5 am in Pakistan). */
export const todayYmd = () => ymdLocal(new Date());

export const fyStartYearOf = (date = new Date()) => {
  const d = new Date(date);
  return d.getMonth() + 1 >= FY_START_MONTH ? d.getFullYear() : d.getFullYear() - 1;
};

export const fyLabel = (startYear) => `FY ${startYear}-${String(startYear + 1).slice(-2)}`;

/** 'YYYY-MM-DD' first and last day of a financial year. */
export const fyStartYmd = (startYear) => ymdLocal(new Date(startYear, FY_START_MONTH - 1, 1));
export const fyEndYmd = (startYear) => ymdLocal(new Date(startYear + 1, FY_START_MONTH - 1, 0));

/** 'YYYY-MM-DD' start of the current financial year — default "From" date of reports. */
export const currentFyStartYmd = (asOf = new Date()) => fyStartYmd(fyStartYearOf(asOf));

/** Recent financial years for pickers, newest first: [{ value: 2026, label: 'FY 2026-27' }]. */
export const fyOptions = (back = 6, ahead = 1) => {
  const cur = fyStartYearOf();
  return Array.from({ length: back + ahead + 1 }, (_, i) => cur + ahead - i).map((y) => ({ value: y, label: fyLabel(y) }));
};

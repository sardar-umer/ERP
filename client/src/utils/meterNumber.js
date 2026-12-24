/** Types of bill row that belong to a meter (compared month to month in the Comparison tab) */
const METERED_TYPES = ['Electricity', 'Gas', 'Water'];

export const isMeteredLine = (line) => METERED_TYPES.includes(line?.utilityType);

/** A real meter number has at least 4 digits; "1", "5", "41" on store items are only row numbers */
export const isFullMeterNumber = (value) => /\d{4,}/.test(String(value || '').replace(/(\d)\s+(?=\d)/g, '$1')) && !/^\s*INV/i.test(String(value));

/** The row's meter number, or '' when it only holds a store item's row number */
export const getLineMeterNumber = (line) => (isFullMeterNumber(line?.meterNumber) ? String(line.meterNumber).trim() : '');

/** Adds "Meter No. …" to a row's text unless the number is already written in it */
export const withMeterNumber = (text, line) => {
  const number = getLineMeterNumber(line);
  if (!number) return text;
  const digits = number.replace(/(\d)\s+(?=\d)/g, '$1').match(/\d{4,}/)[0].replace(/^0+/, '');
  return String(text || '').includes(digits) ? text : [text, `Meter No. ${number}`].filter(Boolean).join(' — ');
};

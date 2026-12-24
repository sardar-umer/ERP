/**
 * Who a Manual Salary row belongs to. One person may be on a month's sheet only once; other months are separate.
 * Keep in step with client/src/components/HR/ManualSalaryMonthPrefill.js (samePerson).
 */

/** "N/A", "-", "nil"… mean no Emp ID; 6537 and 06537 are the same employee */
const cleanEmpId = (value) => {
  const id = String(value ?? '').trim().toLowerCase();
  if (/^(n\s*[/.\\-]?\s*a\.?|nil|none|null|[-.0]+)?$/.test(id)) return '';
  return id.replace(/^0+(?=\d)/, '');
};

const cleanName = (value) => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/** By Emp ID when both rows have one, otherwise by name */
const samePerson = (a, b) => {
  const idA = cleanEmpId(a?.empId);
  const idB = cleanEmpId(b?.empId);
  if (idA && idB) return idA === idB;
  const name = cleanName(a?.name);
  return !!name && name === cleanName(b?.name);
};

module.exports = { cleanEmpId, cleanName, samePerson };

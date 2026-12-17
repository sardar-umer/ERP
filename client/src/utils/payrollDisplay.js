/**
 * Display only: payroll and payslip screens show Basic + House Rent + Medical
 * as one "Basic Salary" line.
 *
 * The stored figures (basicSalary, houseRentAllowance, medicalAllowance) and every
 * calculation that uses them (tax, provident fund, overtime, cuts, finance) are
 * unchanged. Never use this value in a calculation or send it back to the server.
 */
const num = (v) => Number(v) || 0;

/** Payroll record: basicSalary + houseRentAllowance + medicalAllowance */
export const displayBasicSalary = (payroll) => {
  // Current-month overview rows carry the combined figure from the server
  if (payroll?.shownBasicSalary != null) return num(payroll.shownBasicSalary);
  return num(payroll?.basicSalary) + num(payroll?.houseRentAllowance) + num(payroll?.medicalAllowance);
};

/** Payslip earnings: basicSalary + houseRent + medicalAllowance */
export const displayPayslipBasic = (earnings) =>
  num(earnings?.basicSalary) + num(earnings?.houseRent) + num(earnings?.medicalAllowance);

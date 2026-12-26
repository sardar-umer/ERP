import { brandPrintHtml } from './tovusPrintBrand';
import { advanceAllowancesOf, advanceSplitOf } from './advanceSalarySplit';

/** Row of the company summary: allowances inside the columns that advance salaries already cover */
export const ADVANCE_INCLUDED_LABEL = 'Of which already in advance salary';

const esc = (value) => String(value ?? '—')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const fmtMoney = (amount) =>
  Math.round(Number(amount) || 0).toLocaleString('en-PK');

export const getNetPayableColumnLabel = (periodLabel = '') => {
  const compact = String(periodLabel || '').replace(/\s+/g, '');
  return compact ? `Net Payable ${compact}` : 'Net Payable';
};

export const PROJECT_SUMMARY_AMOUNT_COLUMNS = [
  { key: 'standardGrossSalary', label: 'Standard Gross Salary' },
  { key: 'basic', label: 'Basic' },
  { key: 'arrears', label: 'Arears' },
  { key: 'conveyanceAllowance', label: 'Covance Allowance' },
  { key: 'houseAllowance', label: 'House Allowance' },
  { key: 'foodAllowance', label: 'Food Allowance' },
  { key: 'mobileAllowance', label: 'Mobile Allowance' },
  { key: 'vehicleAllowance', label: 'Vehicle Allowance' },
  { key: 'medicalAllowance', label: 'Medical Allowance' },
  { key: 'fuelAllowance', label: 'Fuel Allowance' },
  // One-time special allowance (tax free, this month only, e.g. Christmas) — inside Gross Salary
  { key: 'oneTimeAllowance', label: 'Festival Allowance' },
  { key: 'grossSalary', label: 'Gross Salary' },
  { key: 'incomeTax', label: 'Income Tax' },
  { key: 'companyLoan', label: 'Employee Loan' },
  { key: 'advanceDeduction', label: 'Staff Advance' },
  { key: 'eobiEmployee', label: 'EOBI (Employee)' },
  { key: 'eobiEmployer', label: 'EOBI (Employer)' },
  { key: 'empSecurityDed', label: 'Provident Fund' },
  { key: 'healthInsurance', label: 'Health Insurance' },
  { key: 'attendanceDeduction', label: 'Attendance Ded.' },
  { key: 'leaveDeduction', label: 'Leave Ded.' },
  { key: 'otherDeductions', label: 'Other Deductions' }
];

/** Earnings / allowance lines shown above gross on payroll BPV summary. */
export const PAYROLL_ALLOWANCE_SUMMARY_ROWS = [
  { key: 'basic', label: 'Basic Salary' },
  { key: 'arrears', label: 'Arrears' },
  { key: 'conveyanceAllowance', label: 'Conveyance Allowance' },
  { key: 'houseAllowance', label: 'House Allowance' },
  { key: 'foodAllowance', label: 'Food Allowance' },
  { key: 'mobileAllowance', label: 'Mobile Allowance' },
  { key: 'vehicleAllowance', label: 'Vehicle Allowance' },
  { key: 'medicalAllowance', label: 'Medical Allowance' },
  { key: 'fuelAllowance', label: 'Fuel Allowance' },
  { key: 'oneTimeAllowance', label: 'Festival Allowance' }
];

/** Itemized deductions for payroll BPV summary (gross → deductions → net). */
export const PAYROLL_DEDUCTION_SUMMARY_ROWS = [
  { key: 'incomeTax', label: 'Income Tax (WHT)' },
  { key: 'companyLoan', label: 'Employee Loan Recovery' },
  { key: 'advanceDeduction', label: 'Advance Salary Recovery' },
  { key: 'empSecurityDed', label: 'Provident Fund (Employee)' },
  { key: 'eobiEmployee', label: 'EOBI Payable — Employee Contribution' },
  { key: 'eobiEmployer', label: 'EOBI Payable — Employer Contribution' },
  { key: 'healthInsurance', label: 'Health Insurance' },
  { key: 'attendanceDeduction', label: 'Attendance Deduction' },
  { key: 'leaveDeduction', label: 'Leave Deduction' },
  { key: 'otherDeductions', label: 'Other Payroll Deductions' }
];

export const buildPayrollDeductionSummary = (breakdown = {}) => {
  const allowances = PAYROLL_ALLOWANCE_SUMMARY_ROWS
    .map((row) => ({
      ...row,
      amount: roundAmount(breakdown[row.key] || 0)
    }))
    .filter((row) => row.amount > 0);
  const grossSalary = roundAmount(breakdown.grossSalary || 0);
  const deductions = PAYROLL_DEDUCTION_SUMMARY_ROWS
    .map((row) => ({
      ...row,
      amount: roundAmount(breakdown[row.key] || 0)
    }))
    .filter((row) => row.amount > 0);
  const totalDeductions = roundAmount(deductions.reduce((sum, row) => sum + row.amount, 0));
  const netPayable = roundAmount(breakdown.netPayable || 0);
  const eobiEmployerExpense = roundAmount(breakdown.eobiEmployerExpense || breakdown.eobiEmployer || 0);

  return {
    allowances,
    hasAllowances: allowances.length > 0,
    grossSalary,
    deductions,
    totalDeductions,
    netPayable,
    eobiEmployerExpense,
    hasDeductions: deductions.length > 0
  };
};

const roundAmount = (value) => Math.round(Number(value) || 0);

export const aggregatePayrollBreakdownFromRows = (payrollRows = []) => {
  const totals = PROJECT_SUMMARY_AMOUNT_COLUMNS.reduce((acc, col) => {
    acc[col.key] = 0;
    return acc;
  }, { netPayable: 0, eobiEmployerExpense: 0 });

  payrollRows.forEach((row) => {
    PROJECT_SUMMARY_AMOUNT_COLUMNS.forEach((col) => {
      let val = 0;
      if (col.key === 'eobiEmployee') {
        val = row.eobiEmployee ?? row.eobiDeduction ?? row.eobi ?? 0;
      } else if (col.key === 'advanceDeduction') {
        val = row.advanceSalary ?? row.advanceDeduction ?? row.leaveDeductions?.advanceDeduction ?? 0;
      } else if (col.key === 'oneTimeAllowance') {
        val = row.oneTimeAllowance?.amount ?? row.oneTimeAllowance ?? 0;
      } else {
        val = row[col.key] ?? 0;
      }
      totals[col.key] += roundAmount(val);
    });
    totals.netPayable += roundAmount(row.netPayable ?? row.netSalary);
    // One-time special allowance (tax free) — inside grossSalary, shown as its own voucher line
    const oneTime = roundAmount(row.oneTimeAllowance?.amount ?? row.oneTimeAllowance);
    if (oneTime > 0) {
      totals.oneTimeAllowanceCount = (totals.oneTimeAllowanceCount || 0) + 1;
      const reason = String(row.oneTimeAllowanceReason ?? row.oneTimeAllowance?.reason ?? '').trim();
      if (reason) totals.oneTimeAllowanceReasons = [...new Set([...(totals.oneTimeAllowanceReasons || []), reason])];
    }
  });

  PROJECT_SUMMARY_AMOUNT_COLUMNS.forEach((col) => {
    totals[col.key] = roundAmount(totals[col.key]);
  });
  totals.netPayable = roundAmount(totals.netPayable);
  totals.eobiEmployer = roundAmount(totals.eobiEmployer || (totals.eobiEmployee / 0.2) || 0);
  totals.eobiEmployerExpense = totals.eobiEmployer;
  return totals;
};

export const buildPayrollBpvPreviewLines = (payrollRows = [], { periodLabel = '', companyName = '' } = {}) => {
  const totals = aggregatePayrollBreakdownFromRows(payrollRows);
  const lines = [];

  const oneTime = roundAmount(totals.oneTimeAllowance);
  [
    { key: 'grossSalary', label: 'Salaries Expense' },
    { key: 'eobiEmployerExpense', label: 'EOBI Expense' }
  ].forEach((slot) => {
    let amount = roundAmount(totals[slot.key]);
    if (slot.key === 'grossSalary' && oneTime > 0) {
      amount -= oneTime;
      if (amount > 0) lines.push({ side: 'Debit', label: slot.label, amount });
      const reasons = (totals.oneTimeAllowanceReasons || []).join(', ');
      lines.push({
        side: 'Debit',
        label: `Festival Allowance${reasons ? ` (${reasons})` : ''} — ${totals.oneTimeAllowanceCount} employee(s)`,
        amount: oneTime
      });
      return;
    }
    if (amount > 0) lines.push({ side: 'Debit', label: slot.label, amount });
  });

  PAYROLL_DEDUCTION_SUMMARY_ROWS.forEach((slot) => {
    const amount = roundAmount(totals[slot.key]);
    if (amount > 0) lines.push({ side: 'Credit', label: slot.label, amount });
  });

  const netAmount = roundAmount(totals.netPayable);
  if (netAmount > 0) {
    lines.push({ side: 'Credit', label: 'Bank Payment (Net Salary)', amount: netAmount });
  }

  const totalDebit = lines
    .filter((row) => row.side === 'Debit')
    .reduce((sum, row) => sum + row.amount, 0);
  const totalCredit = lines
    .filter((row) => row.side === 'Credit')
    .reduce((sum, row) => sum + row.amount, 0);

  return {
    lines,
    totals,
    totalDebit,
    totalCredit,
    periodLabel,
    companyName,
    balanced: Math.abs(totalDebit - totalCredit) <= 1
  };
};

const emptyAmountTotals = () =>
  PROJECT_SUMMARY_AMOUNT_COLUMNS.reduce((acc, col) => {
    acc[col.key] = 0;
    return acc;
  }, {});

const createCompanySummaryRow = (company) => ({
  company,
  employeeCount: 0,
  ...emptyAmountTotals(),
  netPayable: 0,
  heldCount: 0,
  heldAmount: 0,
  netToPay: 0,
  advanceCount: 0,
  advanceAmount: 0,
  advancePaid: 0,
  advanceHeld: 0,
  advanceByColumn: {}, // allowances already in the advance, by column
  oneTimeCount: 0
});

const addPayrollToCompanySummary = (entry, payroll) => {
  entry.employeeCount += 1;
  // One-time special allowance (tax free, this month only) — already inside the earnings / net columns
  const oneTime = roundAmount(payroll.oneTimeAllowance?.amount ?? payroll.oneTimeAllowance);
  if (oneTime > 0) {
    entry.oneTimeCount += 1;
  }
  PROJECT_SUMMARY_AMOUNT_COLUMNS.forEach((col) => {
    entry[col.key] += roundAmount(col.key === 'oneTimeAllowance'
      ? (payroll.oneTimeAllowance?.amount ?? payroll.oneTimeAllowance)
      : payroll[col.key]);
  });
  const net = roundAmount(payroll.netPayable ?? payroll.netSalary);
  entry.netPayable += net;
  // A salary on hold is still earned (stays in every column above) but is not paid until released
  if (payroll.salaryHold?.isHeld) {
    entry.heldCount += 1;
    entry.heldAmount += net;
  } else {
    entry.netToPay += net;
  }
  // Advance salary: this month's salary paid early to selected employees (included in the columns above)
  if (payroll.isAdvancePayroll) {
    entry.advanceCount += 1;
    entry.advanceAmount += net;
    // Paid in two parts: 95% of (net − fuel) early, fuel + 5% with the monthly payroll
    const split = advanceSplitOf(payroll);
    entry.advancePaid += split.advanceAmount;
    entry.advanceHeld += split.heldAmount;
    advanceAllowancesOf(payroll).items.forEach((item) => {
      entry.advanceByColumn[item.key] = (entry.advanceByColumn[item.key] || 0) + item.amount;
    });
  }
};

const roundCompanySummaryRow = (row) => {
  const rounded = { ...row };
  PROJECT_SUMMARY_AMOUNT_COLUMNS.forEach((col) => {
    rounded[col.key] = Math.round(rounded[col.key] || 0);
  });
  rounded.netPayable = Math.round(rounded.netPayable || 0);
  rounded.heldAmount = Math.round(rounded.heldAmount || 0);
  rounded.netToPay = Math.round(rounded.netToPay || 0);
  rounded.advanceAmount = Math.round(rounded.advanceAmount || 0);
  rounded.advancePaid = Math.round(rounded.advancePaid || 0);
  rounded.advanceHeld = Math.round(rounded.advanceHeld || 0);
  return rounded;
};

export const buildPayrollCompanySummary = (payrollRows = []) => {
  const byCompany = new Map();

  payrollRows.forEach((row) => {
    const company = (row.employee?.company || '').trim() || 'Unassigned';
    if (!byCompany.has(company)) {
      byCompany.set(company, createCompanySummaryRow(company));
    }
    addPayrollToCompanySummary(byCompany.get(company), row);
  });

  const rows = [...byCompany.values()]
    .map(roundCompanySummaryRow)
    .sort((a, b) => a.company.localeCompare(b.company));

  const totals = createCompanySummaryRow('Grand Total (All Companies)');
  totals.company = 'Grand Total (All Companies)';
  payrollRows.forEach((row) => addPayrollToCompanySummary(totals, row));
  const roundedTotals = roundCompanySummaryRow(totals);

  return { rows, totals: roundedTotals, hasHeld: roundedTotals.heldCount > 0, hasAdvance: roundedTotals.advanceCount > 0, hasOneTime: roundedTotals.oneTimeCount > 0 };
};

/** @deprecated Use buildPayrollCompanySummary */
export const buildPayrollProjectSummary = buildPayrollCompanySummary;

const buildSummaryHtml = ({ periodLabel, company = {}, summary }) => {
  const netPayableLabel = getNetPayableColumnLabel(periodLabel);
  // Print only: columns that are zero for every company are left out so the page fits (Excel keeps them all)
  const columns = PROJECT_SUMMARY_AMOUNT_COLUMNS.filter((col) => summary.totals[col.key]);
  const headerCells = `
    <th>Sr No</th>
    <th>Company Name</th>
    <th class="num">No of Employees</th>
    ${columns.map((col) => `<th class="num">${esc(col.label)}</th>`).join('')}
    <th class="num">${esc(netPayableLabel)}</th>
    ${summary.hasHeld ? '<th class="num">On Hold (not paid)</th><th class="num">Net to Pay</th>' : ''}
    ${summary.hasAdvance ? '<th class="num">Advance Salary (net)</th><th class="num">Advance Paid (95% + arrears/festival in full)</th><th class="num">Balance Held (fuel + 5%)</th>' : ''}
  `;

  const rowsHtml = summary.rows.map((row, index) => {
    const amountCells = columns
      .map((col) => `<td class="num">${fmtMoney(row[col.key])}</td>`)
      .join('');
    return `
      <tr>
        <td class="num">${index + 1}</td>
        <td>${esc(row.company)}</td>
        <td class="num">${row.employeeCount}</td>
        ${amountCells}
        <td class="num">${fmtMoney(row.netPayable)}</td>
        ${summary.hasHeld ? `<td class="num">${row.heldCount ? `${fmtMoney(row.heldAmount)} (${row.heldCount})` : '—'}</td><td class="num">${fmtMoney(row.netToPay)}</td>` : ''}
        ${summary.hasAdvance ? (row.advanceCount
          ? `<td class="num">${fmtMoney(row.advanceAmount)} (${row.advanceCount})</td><td class="num">${fmtMoney(row.advancePaid)}</td><td class="num">${fmtMoney(row.advanceHeld)}</td>`
          : '<td class="num">—</td><td class="num">—</td><td class="num">—</td>') : ''}
      </tr>
    `;
  }).join('');

  const totalAmountCells = columns
    .map((col) => `<td class="num"><strong>${fmtMoney(summary.totals[col.key])}</strong></td>`)
    .join('');

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Payroll Summary — ${esc(periodLabel)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      font-family: Arial, Helvetica, sans-serif;
      color: #111;
      margin: 0;
      padding: 20px 24px;
      background: #fff;
    }
    .org-title {
      text-align: center;
      font-size: 18px;
      font-weight: 700;
      margin: 0 0 6px;
      text-transform: uppercase;
    }
    .report-subtitle {
      text-align: center;
      font-size: 13px;
      margin: 0 0 18px;
      font-weight: 600;
    }
    table { width: 100%; border-collapse: collapse; font-size: 9px; }
    th, td { border: 1px solid #999; padding: 5px 6px; text-align: left; vertical-align: middle; }
    th { background: #d9d9d9; font-weight: 700; text-align: center; }
    td.num, th.num { text-align: right; white-space: nowrap; }
    /* Up to ~28 columns on one landscape page: headings wrap and text is small, then the auto-fit shrinks as
       needed, so the last columns are never cut (.tv-fit twice: must win over the shared print style) */
    .tv-fit.tv-fit table th { font-size: 9px !important; white-space: normal; padding: 3px 2px !important; text-align: center; }
    .tv-fit.tv-fit table td { font-size: 9px !important; padding: 3px 2px !important; }
    tfoot td {
      font-weight: 800;
      background: #e5e7eb;
      font-size: 10px;
      color: #111;
    }
    tfoot tr.in-advance td { font-weight: 400; background: #fff; }
    tfoot strong { font-weight: 800; }
  </style>
</head>
<body>
  <div class="org-title">${esc(company.name || 'SARDAR GROUP OF COMPANIES')}</div>
  <div class="report-subtitle">Company-Wise Summary of Salary for the month of ${esc(periodLabel)}</div>

  <table>
    <thead>
      <tr>${headerCells}</tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
    <tfoot>
      ${summary.hasAdvance ? `<tr class="in-advance">
        <td colspan="2" align="right">${esc(ADVANCE_INCLUDED_LABEL)}</td>
        <td class="num">${summary.totals.advanceCount}</td>
        ${columns.map((col) => `<td class="num">${summary.totals.advanceByColumn[col.key] ? fmtMoney(summary.totals.advanceByColumn[col.key]) : ''}</td>`).join('')}
        <td colspan="${summary.hasHeld ? 6 : 4}"></td>
      </tr>` : ''}
      <tr>
        <td colspan="2" align="right"><strong>Grand Total (All Companies)</strong></td>
        <td class="num"><strong>${summary.totals.employeeCount}</strong></td>
        ${totalAmountCells}
        <td class="num"><strong>${fmtMoney(summary.totals.netPayable)}</strong></td>
        ${summary.hasHeld ? `<td class="num"><strong>${fmtMoney(summary.totals.heldAmount)} (${summary.totals.heldCount})</strong></td><td class="num"><strong>${fmtMoney(summary.totals.netToPay)}</strong></td>` : ''}
        ${summary.hasAdvance ? `<td class="num"><strong>${fmtMoney(summary.totals.advanceAmount)} (${summary.totals.advanceCount})</strong></td><td class="num"><strong>${fmtMoney(summary.totals.advancePaid)}</strong></td><td class="num"><strong>${fmtMoney(summary.totals.advanceHeld)}</strong></td>` : ''}
      </tr>
    </tfoot>
  </table>
  ${summary.hasAdvance ? `<p style="font-size:10px;margin-top:8px">Advance Salary: this month's salary of selected employees (special occasion), already included in the columns above. Paid in two parts: 95% of (net − fuel allowance) early in its own payment; the balance (fuel allowance + 5%) is paid with the month's regular payroll.</p>` : ''}
  ${summary.hasOneTime ? `<p style="font-size:10px;margin-top:8px">Festival Allowance: a tax-free amount for this month only (e.g. an occasion), already included in the columns above; in an advance salary it is paid in full with the advance.</p>` : ''}
  ${summary.hasHeld ? `<p style="font-size:10px;margin-top:8px">On Hold: salaries stopped by management — earned and included in the columns above, but not paid until released. Net to Pay is what goes to the bank / cash this month.</p>` : ''}
</body>
</html>`;
};

const printHtmlInHiddenFrame = (html, frameId = 'payroll-summary-print-frame') => {
  const existing = document.getElementById(frameId);
  if (existing) existing.remove();

  const iframe = document.createElement('iframe');
  iframe.id = frameId;
  iframe.setAttribute('aria-hidden', 'true');
  iframe.title = 'Payroll summary print';
  iframe.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden;pointer-events:none';
  document.body.appendChild(iframe);

  const win = iframe.contentWindow;
  const doc = iframe.contentDocument || win?.document;
  if (!doc || !win) {
    iframe.remove();
    return { ok: false, message: 'Unable to prepare print preview.' };
  }

  doc.open();
  doc.write(html);
  doc.close();

  const cleanup = () => {
    setTimeout(() => iframe.remove(), 500);
  };

  const triggerPrint = () => {
    try {
      win.focus();
      try { if (typeof win.tovusFit === 'function') win.tovusFit(); } catch { /* ignore */ }
      win.print();
      win.addEventListener('afterprint', cleanup, { once: true });
      setTimeout(cleanup, 60000);
    } catch {
      iframe.remove();
      return { ok: false, message: 'Unable to open print dialog.' };
    }
    return { ok: true };
  };

  if (iframe.contentDocument?.readyState === 'complete') {
    setTimeout(triggerPrint, 100);
  } else {
    iframe.onload = () => setTimeout(triggerPrint, 100);
  }

  return { ok: true };
};

export const openPayrollCompanySummaryPrint = ({ periodLabel, company = {}, summary }) => {
  if (!summary?.rows?.length) {
    return { ok: false, message: 'No payroll summary data available.' };
  }
  // Tovus ERP branding (kept landscape: this is a wide multi-column report, as it was before)
  const html = brandPrintHtml(buildSummaryHtml({ periodLabel, company, summary }), {
    title: 'Payroll Summary',
    docRef: periodLabel,
    pageSize: 'A4 landscape',
    minScale: 0.55 // wide table: shrink rather than cut the last columns
  });
  return printHtmlInHiddenFrame(html);
};

/** @deprecated Use openPayrollCompanySummaryPrint */
export const openPayrollProjectSummaryPrint = openPayrollCompanySummaryPrint;

const EXCEL_THIN_BORDER = {
  top: { style: 'thin' },
  left: { style: 'thin' },
  bottom: { style: 'thin' },
  right: { style: 'thin' }
};

const EXCEL_HEADER_FILL = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFD9D9D9' }
};

const styleTitleRow = (worksheet, rowIndex, colCount, text) => {
  worksheet.mergeCells(rowIndex, 1, rowIndex, colCount);
  const cell = worksheet.getCell(rowIndex, 1);
  cell.value = text;
  cell.font = { bold: true, size: 13 };
  cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  worksheet.getRow(rowIndex).height = 24;
};

const styleDataRow = (row, colCount, { bold = false, fill = null } = {}) => {
  for (let col = 1; col <= colCount; col += 1) {
    const cell = row.getCell(col);
    cell.font = { bold };
    if (fill) cell.fill = fill;
    cell.border = EXCEL_THIN_BORDER;

    if (col === 1) {
      cell.alignment = { horizontal: 'center', vertical: 'middle' };
    } else if (col === 2) {
      cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
    } else {
      cell.alignment = { horizontal: 'right', vertical: 'middle' };
      if (col >= 3) cell.numFmt = '#,##0';
    }
  }
};

export const downloadPayrollCompanySummaryExcel = async ({ periodLabel, summary }) => {
  if (!summary?.rows?.length) {
    return { ok: false, message: 'No payroll summary data available.' };
  }

  const { Workbook } = await import('exceljs');
  const netPayableLabel = getNetPayableColumnLabel(periodLabel);
  const headers = [
    'Sr No',
    'Company Name',
    'No of Employees',
    ...PROJECT_SUMMARY_AMOUNT_COLUMNS.map((col) => col.label),
    netPayableLabel,
    ...(summary.hasHeld ? ['On Hold (not paid)', 'Held Employees', 'Net to Pay'] : []),
    ...(summary.hasAdvance ? ['Advance Salary (net)', 'Advance Employees', 'Advance Paid (95% + arrears/festival in full)', 'Balance Held (fuel + 5%)'] : []),
    ...(summary.hasOneTime ? ['Festival Allowance Employees'] : [])
  ];
  const colCount = headers.length;

  const workbook = new Workbook();
  const worksheet = workbook.addWorksheet('Company Wise Summary', {
    views: [{ state: 'frozen', ySplit: 4 }]
  });

  worksheet.columns = [
    { width: 8 },
    { width: 28 },
    { width: 16 },
    ...PROJECT_SUMMARY_AMOUNT_COLUMNS.map(() => ({ width: 18 })),
    { width: 20 },
    ...(summary.hasHeld ? [{ width: 18 }, { width: 12 }, { width: 18 }] : []),
    ...(summary.hasAdvance ? [{ width: 20 }, { width: 12 }, { width: 18 }, { width: 20 }] : []),
    ...(summary.hasOneTime ? [{ width: 14 }] : [])
  ];

  styleTitleRow(worksheet, 1, colCount, 'SARDAR GROUP OF COMPANIES');
  styleTitleRow(
    worksheet,
    2,
    colCount,
    `Company-Wise Summary of Salary for the month of ${periodLabel}`
  );
  worksheet.addRow(Array(colCount).fill(''));

  const headerRow = worksheet.addRow(headers);
  headerRow.height = 30;
  headerRow.eachCell((cell) => {
    cell.font = { bold: true, size: 10 };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.fill = EXCEL_HEADER_FILL;
    cell.border = EXCEL_THIN_BORDER;
  });

  summary.rows.forEach((row, index) => {
    const dataRow = worksheet.addRow([
      index + 1,
      row.company,
      row.employeeCount,
      ...PROJECT_SUMMARY_AMOUNT_COLUMNS.map((col) => row[col.key] ?? 0),
      row.netPayable ?? 0,
      ...(summary.hasHeld ? [row.heldAmount ?? 0, row.heldCount ?? 0, row.netToPay ?? 0] : []),
      ...(summary.hasAdvance ? [row.advanceAmount ?? 0, row.advanceCount ?? 0, row.advancePaid ?? 0, row.advanceHeld ?? 0] : []),
      ...(summary.hasOneTime ? [row.oneTimeCount ?? 0] : [])
    ]);
    dataRow.height = 20;
    styleDataRow(dataRow, colCount);
  });

  if (summary.hasAdvance) {
    const advanceRow = worksheet.addRow([
      '',
      ADVANCE_INCLUDED_LABEL,
      summary.totals.advanceCount,
      ...PROJECT_SUMMARY_AMOUNT_COLUMNS.map((col) => summary.totals.advanceByColumn[col.key] || '')
    ]);
    advanceRow.height = 28;
    styleDataRow(advanceRow, colCount);
  }

  const footerRow = worksheet.addRow([
    '',
    'Grand Total (All Companies)',
    summary.totals.employeeCount,
    ...PROJECT_SUMMARY_AMOUNT_COLUMNS.map((col) => summary.totals[col.key] ?? 0),
    summary.totals.netPayable ?? 0,
    ...(summary.hasHeld ? [summary.totals.heldAmount ?? 0, summary.totals.heldCount ?? 0, summary.totals.netToPay ?? 0] : []),
    ...(summary.hasAdvance ? [summary.totals.advanceAmount ?? 0, summary.totals.advanceCount ?? 0, summary.totals.advancePaid ?? 0, summary.totals.advanceHeld ?? 0] : []),
    ...(summary.hasOneTime ? [summary.totals.oneTimeCount ?? 0] : [])
  ]);
  footerRow.height = 22;
  styleDataRow(footerRow, colCount, {
    bold: true,
    fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFEFEF' } }
  });

  const safePeriod = String(periodLabel || 'payroll').replace(/\s+/g, '-').toLowerCase();
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob(
    [buffer],
    { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
  );
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `payroll-company-summary-${safePeriod}.xlsx`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  return { ok: true };
};

/** @deprecated Use downloadPayrollCompanySummaryExcel */
export const downloadPayrollProjectSummaryExcel = downloadPayrollCompanySummaryExcel;

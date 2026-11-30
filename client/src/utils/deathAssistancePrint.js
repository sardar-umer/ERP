import { openPrintHtml } from './employeeFormPrint';
import { tovusPrintCss, tovusPrintHeaderHtml, tovusPrintFooterHtml, tovusFitScript } from './tovusPrintBrand';

const esc = (v) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const show = (v) => (v === null || v === undefined || String(v).trim() === '' ? '—' : esc(v));
const date = (d) => {
  if (!d) return '—';
  const x = new Date(d);
  return Number.isNaN(x.getTime()) ? '—' : x.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};
const pkr = (n) => `Rs ${(Number(n) || 0).toLocaleString('en-PK')}/-`;

/** A4 Death Assistance document (Tovus branding) */
export const buildDeathAssistancePrintHtml = (c) => {
  const row = (label, value) => `<tr><th>${esc(label)}</th><td>${value}</td></tr>`;
  const bank = c.paymentMethod !== 'Cash' && (c.bankName || c.accountNumber)
    ? row('Bank', show([c.bankName, c.accountTitle, c.accountNumber].filter(Boolean).join(' / ')))
    : '';
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Death Assistance - ${esc(c.caseNumber || '')}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 12.5px; }
    ${tovusPrintCss({ pageSize: 'A4', footerSpaceMm: 36 })}
    .meta { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px 24px; margin-bottom: 10px; line-height: 1.7; }
    .meta b { margin-right: 6px; }
    h2 { font-size: 13px; margin: 16px 0 6px; text-transform: uppercase; letter-spacing: 0.04em; color: #444; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #333; padding: 6px 8px; text-align: left; vertical-align: top; }
    th { width: 32%; background: #f0f0f0; font-weight: 700; }
    .amount { font-size: 15px; font-weight: 700; }
    .note { margin-top: 10px; white-space: pre-wrap; }
    .approval { margin-top: 14px; padding: 10px 12px; border: 1px solid #ccc; border-radius: 4px; background: #fafafa; }
  </style>
</head>
<body class="tovus-doc">
  <div class="tv-fit">
  ${tovusPrintHeaderHtml({ title: 'Death Assistance' })}
  <div class="meta">
    <div><b>Case No.:</b>${show(c.caseNumber)}</div>
    <div><b>Approval:</b>Direct Approval</div>
    <div><b>Date:</b>${date(c.createdAt)}</div>
    <div><b>Status:</b>${show(c.status)}</div>
    <div><b>Company:</b>${show(c.companyName)}</div>
    <div><b>Finance Bill:</b>${show(c.financeApBillNumber)}</div>
  </div>

  <h2>Late employee</h2>
  <table>
    ${row('Name', show(c.employeeName))}
    ${row('Employee #', show(c.employeeCode))}
    ${row('Designation', show(c.designation))}
    ${row('Department', show(c.department))}
    ${row('Location', show(c.location))}
    ${row('Date of death', date(c.dateOfDeath))}
  </table>

  <h2>Assistance paid to</h2>
  <table>
    ${row('Family member', show(c.recipientName || 'Family'))}
    ${row('Relation', show(c.recipientRelation))}
    ${row('CNIC', show(c.recipientCnic))}
    ${row('Phone', show(c.recipientPhone))}
    ${row('Amount', `<span class="amount">${esc(pkr(c.amount))}</span>`)}
    ${row('Payment method', show(c.paymentMethod))}
    ${bank}
  </table>
  ${c.remarks ? `<div class="note"><b>Remarks:</b> ${esc(c.remarks)}</div>` : ''}

  <div class="approval">
    <b>Direct Approval</b> — approved on the signed memo (HR → GM HR → President). Signed memo attached in the ERP.
  </div>
  </div>
  ${tovusPrintFooterHtml({ docRef: c.caseNumber })}
  ${tovusFitScript({ pageWidthMm: 210, pageHeightMm: 297, bottomMm: 36 })}
</body>
</html>`;
};

export const printDeathAssistance = (c) => openPrintHtml(buildDeathAssistancePrintHtml(c));

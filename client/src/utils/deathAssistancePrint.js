import { openPrintHtml } from './employeeFormPrint';
import { tovusPrintCss, tovusPrintHeaderHtml, tovusPrintFooterHtml, tovusFitScript, TOVUS_NAVY, TOVUS_ORANGE } from './tovusPrintBrand';
import { getImageUrl } from './imageService';

const esc = (v) => String(v ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const show = (v) => (v === null || v === undefined || String(v).trim() === '' ? '—' : esc(v));
const date = (d) => {
  if (!d) return '—';
  const x = new Date(d);
  return Number.isNaN(x.getTime()) ? '—' : x.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};
const pkr = (n) => `Rs ${(Number(n) || 0).toLocaleString('en-PK')}/-`;
const person = (u) => (u && typeof u === 'object' ? [u.firstName, u.lastName].filter(Boolean).join(' ') : '');

/** A4 Death Assistance document (Tovus branding) — employee death or relative death */
export const buildDeathAssistancePrintHtml = (c) => {
  const row = (label, value) => `<tr><th>${esc(label)}</th><td>${value}</td></tr>`;
  const relative = c.caseType === 'relative';
  const legacyDirect = !c.forwardedAt && !c.assignedGmHr;
  const approvalLabel = legacyDirect ? 'Direct Approval' : (c.gmHrApprovedAt ? 'Approved by GM HR' : 'Pending GM HR approval');
  const approvalNote = legacyDirect
    ? '<b>Direct Approval</b> — approved on the signed memo (HR → GM HR → President). Signed memo attached in the ERP.'
    : c.gmHrApprovedAt
      ? `<b>Approved by GM HR</b>${person(c.gmHrApprovedBy) ? ` — ${esc(person(c.gmHrApprovedBy))}` : ''} on ${date(c.gmHrApprovedAt)}.${c.gmHrComments ? ` Comments: ${esc(c.gmHrComments)}` : ''}`
      : `<b>${esc(c.status === 'Pending GM HR' ? 'Waiting for GM HR approval' : `Status: ${c.status}`)}</b>${person(c.assignedGmHr) ? ` — GM HR: ${esc(person(c.assignedGmHr))}` : ''}`;

  // Signature blocks: Prepared by (HR) and Approved by (GM HR, with the uploaded digital signature once approved)
  const sigBox = (label, user, at, showSig) => {
    const path = showSig && user && typeof user === 'object' ? user.digitalSignature : '';
    return `<div class="sig">
      <div class="sig-img">${path ? `<img src="${esc(getImageUrl(path))}" alt="Signature" />` : ''}</div>
      <div class="sig-line">
        <div class="sig-lbl">${esc(label)}</div>
        <div class="sig-who">${esc(person(user)) || '&nbsp;'}</div>
        <div class="sig-when">${at ? date(at) : '&nbsp;'}</div>
      </div>
    </div>`;
  };
  const signatures = legacyDirect ? '' : `<div class="sigs">
    ${sigBox('Prepared by (HR)', c.forwardedBy || c.createdBy, c.forwardedAt, false)}
    ${sigBox('Approved by (GM HR)', c.gmHrApprovedAt ? c.gmHrApprovedBy : c.assignedGmHr, c.gmHrApprovedAt, Boolean(c.gmHrApprovedAt))}
  </div>`;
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
    /* Case type band: its own line under the header, clear of the logo */
    .type-band {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      margin: -6px 0 14px; padding: 9px 14px;
      background: ${TOVUS_NAVY}; color: #fff; border-left: 6px solid ${TOVUS_ORANGE};
      -webkit-print-color-adjust: exact; print-color-adjust: exact;
    }
    .type-band .tb-main { font-size: 17px; font-weight: 800; letter-spacing: 2px; text-transform: uppercase; }
    .type-band .tb-sub { font-size: 11.5px; font-weight: 600; opacity: 0.9; text-align: right; }
    .approval { margin-top: 14px; padding: 10px 12px; border: 1px solid #ccc; border-radius: 4px; background: #fafafa; }
    .sigs { display: grid; grid-template-columns: 1fr 1fr; gap: 48px; margin-top: 28px; page-break-inside: avoid; }
    .sig-img { height: 60px; display: flex; align-items: flex-end; }
    .sig-img img { max-height: 58px; max-width: 220px; object-fit: contain; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .sig-line { border-top: 1px solid #111; margin-top: 4px; padding-top: 5px; }
    .sig-lbl { font-size: 11px; color: #555; text-transform: uppercase; letter-spacing: 0.04em; }
    .sig-who { font-weight: 700; min-height: 16px; }
    .sig-when { font-size: 11px; color: #555; min-height: 14px; }
  </style>
</head>
<body class="tovus-doc">
  <div class="tv-fit">
  ${tovusPrintHeaderHtml({ title: 'Death Assistance' })}
  <div class="type-band">
    <div class="tb-main">${relative ? 'Relative of Employee' : 'Death of Employee'}</div>
    <div class="tb-sub">${relative
    ? esc(`${c.deceasedRelation || 'Relative'}${c.deceasedName ? ` — ${c.deceasedName}` : ''}`)
    : esc(`Late ${c.employeeName || ''}`)}</div>
  </div>
  <div class="meta">
    <div><b>Case No.:</b>${show(c.caseNumber)}</div>
    <div><b>Approval:</b>${esc(approvalLabel)}</div>
    <div><b>Date:</b>${date(c.createdAt)}</div>
    <div><b>Status:</b>${show(c.status)}</div>
    <div><b>Company:</b>${show(c.companyName)}</div>
    <div><b>Finance Bill:</b>${show(c.financeApBillNumber)}</div>
  </div>

  <h2>${relative ? 'Employee' : 'Late employee'}</h2>
  <table>
    ${row('Name', show(c.employeeName))}
    ${row('Employee #', show(c.employeeCode))}
    ${row('CNIC', show(c.employeeCnic || (relative ? c.recipientCnic : '')))}
    ${row('Designation', show(c.designation))}
    ${row('Department', show(c.department))}
    ${row('Location', show(c.location))}
    ${relative ? '' : row('Date of death', date(c.dateOfDeath))}
  </table>
${relative ? `
  <h2>Relative who passed away</h2>
  <table>
    ${row('Name', show(c.deceasedName))}
    ${row('Relation to employee', show(c.deceasedRelation))}
    ${row('Date of death', date(c.dateOfDeath))}
  </table>
` : ''}
  <h2>Assistance paid to</h2>
  <table>
    ${relative
    ? row('Employee', show(c.employeeName))
    : `${row('Family member', show(c.recipientName || 'Family'))}${row('Relation', show(c.recipientRelation))}`}
    ${relative ? '' : row('CNIC', show(c.recipientCnic))}
    ${row('Phone', show(c.recipientPhone))}
    ${row('Amount', `<span class="amount">${esc(pkr(c.amount))}</span>`)}
    ${row('Payment method', show(c.paymentMethod))}
    ${bank}
  </table>
  ${c.remarks ? `<div class="note"><b>Remarks:</b> ${esc(c.remarks)}</div>` : ''}

  <div class="approval">${approvalNote}</div>
  ${signatures}
  </div>
  ${tovusPrintFooterHtml({ docRef: c.caseNumber })}
  ${tovusFitScript({ pageWidthMm: 210, pageHeightMm: 297, bottomMm: 36 })}
</body>
</html>`;
};

export const printDeathAssistance = (c) => openPrintHtml(buildDeathAssistancePrintHtml(c));

import { openPrintHtml } from './employeeFormPrint';
import { tovusPrintCss, tovusPrintHeaderHtml, tovusPrintFooterHtml, tovusFitScript } from './tovusPrintBrand';
import { toProminentSignatureSrc } from './newHiringApprovalPrint';
import {
  formatSheetDate,
  formatLongDate,
  formatRs,
  formatLastIncrement,
  formatIncrease,
  incrementTotals,
  getIncrementAuthorityCards,
  isSignatureImage
} from './incrementApproval';

const esc = (v) => {
  if (v == null || v === '') return '';
  return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
};
const show = (v) => (v == null || String(v).trim() === '' ? '—' : esc(v));

const formatDateTime = (v) => {
  if (!v) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return '';
  return esc(d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }));
};

const signatureBlock = (src, alt, typedName) => {
  if (src) return `<div class="sig-line"><img src="${esc(src)}" alt="${esc(alt)}" /></div>`;
  if (typedName) return `<div class="sig-line"><span class="sig-typed">${esc(typedName)}</span></div>`;
  return '<div class="sig-line"><span class="muted">No Signature</span></div>';
};

/** A4 landscape sheet in HR's increment layout, with approval signatures */
export const buildIncrementApprovalPrintHtml = async (record) => {
  if (!record) return '';
  const rows = (record.employees || []).map((e, i) => `<tr>
      <td class="center">${i + 1}</td>
      <td class="center">${show(e.employeeCode)}</td>
      <td>${show(e.name)}</td>
      <td>${show(e.designation)}</td>
      <td>${show(e.department)}</td>
      <td>${show(e.project)}</td>
      <td class="nowrap">${esc(formatSheetDate(e.dateOfJoining))}</td>
      <td>${esc(formatLastIncrement(e))}</td>
      <td class="right">${esc(formatRs(e.currentGross))}<div class="muted">gross per month</div></td>
      <td class="right"><b>${esc(formatRs(e.proposedGross))}</b><div class="muted">${esc(formatIncrease(e))}</div></td>
      <td>${show(e.remarks)}</td>
    </tr>`).join('');

  const t = incrementTotals(record);
  const authorities = getIncrementAuthorityCards(record);
  const sigs = await Promise.all(authorities.map((a) => (isSignatureImage(a.sig) ? toProminentSignatureSrc(a.sig) : null)));
  const cards = authorities.map((a, i) => `<div class="auth-card">
      <div class="auth-label">${esc(a.label)}</div>
      <div class="auth-name">${esc(a.statusLabel)}</div>
      ${a.at ? `<div class="muted">${formatDateTime(a.at)}</div>` : ''}
      ${a.comments ? `<div class="auth-remarks"><b>Remarks:</b> ${esc(a.comments)}</div>` : ''}
      ${signatureBlock(sigs[i], `${a.label} Signature`, !isSignatureImage(a.sig) && a.statusKind === 'approved' ? a.sig : '')}
    </div>`).join('');

  const initiator = record.initiator && typeof record.initiator === 'object'
    ? `${record.initiator.firstName || ''} ${record.initiator.lastName || ''}`.trim()
    : '';

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Increment Approval - ${esc(record.recordNumber || '')}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 12px; }
    ${tovusPrintCss({ pageSize: 'A4 landscape' })}
    .details { display: grid; grid-template-columns: repeat(4, 1fr); column-gap: 18px; font-size: 12.5px; line-height: 1.8; margin-bottom: 4px; }
    .details b { margin-right: 6px; }
    .note { margin: 4px 0 8px; white-space: pre-wrap; }
    h2 { font-size: 12.5px; margin: 14px 0 6px; text-transform: uppercase; letter-spacing: .04em; color: #444; }
    table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    th, td { border: 1px solid #333; padding: 5px 5px; vertical-align: middle; text-align: left; overflow-wrap: break-word; }
    th { background: #c8c8c8; font-weight: 700; font-size: 10.5px; text-align: center; }
    td { font-size: 11px; }
    td.center { text-align: center; } td.right { text-align: right; } td.nowrap { white-space: nowrap; }
    tr.total-row td { background: #f0f0f0; font-weight: 700; }
    .muted { color: #666; font-size: 9.5px; font-weight: 400; }
    .auth-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-top: 6px; }
    .auth-card { border: 1px solid #ccc; border-radius: 4px; padding: 8px 10px; min-height: 100px; page-break-inside: avoid; }
    .auth-label { font-size: 10.5px; color: #666; font-weight: 700; margin-bottom: 3px; }
    .auth-name { font-weight: 700; margin-bottom: 2px; }
    .auth-remarks { margin-top: 5px; font-size: 10.5px; white-space: pre-wrap; background: #f7f7f7; border: 1px solid #e2e2e2; border-radius: 3px; padding: 3px 5px; }
    .sig-line { margin-top: 6px; border-top: 1px solid #ddd; padding-top: 5px; min-height: 36px; }
    .sig-typed { font-family: 'Brush Script MT', 'Segoe Script', cursive; font-size: 20px; }
    .sig-line img { max-height: 70px; max-width: 180px; object-fit: contain; display: block; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  </style>
</head>
<body class="tovus-doc">
  <div class="tv-fit">
  ${tovusPrintHeaderHtml({ title: 'Increment Approval', docRef: record.recordNumber })}
  <div class="details">
    <div><b>Ref No.:</b>${show(record.recordNumber)}</div>
    <div><b>Effective Date:</b>${esc(formatLongDate(record.effectiveDate))}</div>
    <div><b>Status:</b>${show(record.workflowStatus)}</div>
    <div><b>Raised by:</b>${show(initiator)}${record.createdAt ? ` · ${esc(formatLongDate(record.createdAt))}` : ''}</div>
  </div>
  ${record.description ? `<div class="note">${esc(record.description)}</div>` : ''}

  <table>
    <colgroup>
      <col style="width:4%" /><col style="width:6%" /><col style="width:11%" /><col style="width:12%" />
      <col style="width:9%" /><col style="width:7%" /><col style="width:7%" /><col style="width:10%" />
      <col style="width:11%" /><col style="width:11%" /><col style="width:12%" />
    </colgroup>
    <thead><tr>
      <th>Sr #</th><th>Emp.ID</th><th>Name</th><th>Current Designation</th><th>Department</th><th>Project</th>
      <th>DOJ</th><th>Last Increment Date</th><th>Current Monthly Package</th><th>After Increment Monthly Package</th><th>Remarks</th>
    </tr></thead>
    <tbody>
      ${rows || '<tr><td colspan="11" class="center">No employees</td></tr>'}
      ${t.count ? `<tr class="total-row">
        <td colspan="8" class="right">Total (${t.count} ${t.count === 1 ? 'employee' : 'employees'}) — monthly increase ${esc(formatRs(t.increase))}</td>
        <td class="right">${esc(formatRs(t.current))}</td>
        <td class="right">${esc(formatRs(t.after))}</td>
        <td></td>
      </tr>` : ''}
    </tbody>
  </table>

  <h2>Approval Authorities</h2>
  <div class="auth-grid">${cards}</div>
  </div>
  ${tovusPrintFooterHtml()}
  ${tovusFitScript({ pageWidthMm: 297, pageHeightMm: 210 })}
</body>
</html>`;
};

export const printIncrementApproval = async (record) => {
  try {
    return openPrintHtml(await buildIncrementApprovalPrintHtml(record));
  } catch (err) {
    return { ok: false, message: err?.message || 'Unable to prepare print.' };
  }
};

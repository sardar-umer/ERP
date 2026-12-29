import dayjs from 'dayjs';
import { getImageUrl } from '../../utils/imageService';
import { TOVUS_NAVY, TOVUS_ORANGE, tovusPrintFooterHtml, tovusPrintHeaderHtml } from '../../utils/tovusPrintBrand';

/**
 * Standard document look (same as the Indent, Purchase Order and GRN) for the Project Management documents
 * built as HTML: the IPC / advance certificate and the project budget approval.
 * On screen the page carries the Tovus header and footer itself; in print brandPrintHtml adds them to every page.
 */

export const escHtml = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const CSS = `
  *{box-sizing:border-box}
  html,body{margin:0}
  body{font-family:Arial,Helvetica,sans-serif;color:#1f2937;font-size:13px;line-height:1.5;
    -webkit-print-color-adjust:exact;print-color-adjust:exact}
  .screen{background:#eceef1;padding:28px 16px}
  .screen .sheet{background:#fff;max-width:210mm;margin:0 auto;padding:32px;border:1px solid #e0e0e0}
  .org-name{font-size:17px;font-weight:700}
  .org-meta{color:#555;font-size:12px}
  .facts{display:grid;grid-template-columns:1fr 1fr;gap:3px 28px;margin:14px 0 4px}
  .facts .full{grid-column:1 / -1}
  .facts b{font-weight:700;margin-right:6px}
  h2{font-size:14px;font-weight:700;margin:20px 0 8px;color:#1f2937}
  p{margin:0}
  table{width:100%;border-collapse:collapse}
  .sheet th,.sheet td{border:1px solid #d5d8dd;padding:6px 9px;vertical-align:top;text-align:left;font-size:12.5px}
  .sheet th{background:#f3f4f6;font-weight:700}
  .sheet th.r,.sheet td.r{text-align:right;white-space:nowrap}
  .sheet th.c,.sheet td.c{text-align:center}
  .muted{color:#6b7280}
  .cols{display:grid;grid-template-columns:1fr 1fr;gap:0 20px}
  tr.strong td{font-weight:700}
  tr.total td{font-weight:700;background:#f3f4f6}
  .words{margin-top:12px;padding:8px 10px;border:1px solid #d5d8dd}
  .appr td{vertical-align:middle}
  .appr img{max-height:46px;max-width:140px;object-fit:contain;display:inline-block;vertical-align:middle}
  .appr .rem{font-size:11.5px;margin-top:2px}
  .chip{display:inline-block;padding:1px 9px;border-radius:10px;font-size:11px;font-weight:700;white-space:nowrap}
  .ok{background:#dcfce7;color:#166534}.wait{background:#fef3c7;color:#92400e}.no{background:#fee2e2;color:#991b1b}.idle{background:#f4f4f5;color:#52525b}
  .returned{margin:10px 0;padding:8px 12px;border:1px solid #fca5a5;background:#fef2f2}
  .returned.rev{border-color:#fcd34d;background:#fffbeb}
  ol{margin:0;padding-left:20px}ol li{padding:2px 0}
  @media print{.chip{border:1px solid #000;background:none}}
`;

// Header and footer on screen: same as printed, but in the page instead of pinned to the paper
const SCREEN_BRAND_CSS = `
  .tv-headbar{margin-bottom:18px}
  .tv-head{display:flex;align-items:flex-end;justify-content:space-between;gap:12px;padding-bottom:6px}
  .tv-head img{height:30px;width:auto;display:block}
  .tv-hr{text-align:right}
  .tv-t{color:${TOVUS_NAVY};font-weight:700;font-size:17px;line-height:1.2}
  .tv-ref{color:#555;font-size:12px;margin-top:2px}
  .tv-hrule{display:flex;height:1.5px}
  .tv-hrule .tv-navy{flex:1 1 auto;background:${TOVUS_NAVY}}.tv-hrule .tv-orange{flex:0 0 18%;background:${TOVUS_ORANGE}}
  .tv-footer{margin-top:28px}
  .tv-frule{height:1px;background:#d0d5dd;margin-bottom:5px}
  .tv-row{display:flex;justify-content:space-between;gap:12px}
  .tv-line,.tv-web{font-size:10.5px;color:#6b7280}
  .tv-brand{font-weight:800}.tv-brand .tv-navy{color:${TOVUS_NAVY}}.tv-brand .tv-orange{color:${TOVUS_ORANGE}}
  .tv-web{font-weight:700;color:${TOVUS_NAVY};white-space:nowrap}
`;

/** Whole page around a document body */
export const projectDocumentHtml = ({ title, docRef, company, body, print = false }) => `<!doctype html><html><head><meta charset="utf-8"><title>${escHtml(docRef || title)}</title>
  <style>${CSS}${print ? '' : SCREEN_BRAND_CSS}</style></head>
  <body class="${print ? '' : 'screen'}"><div class="sheet">
    ${print ? '' : tovusPrintHeaderHtml({ title, docRef })}
    ${body}
    ${print ? '' : tovusPrintFooterHtml({ company })}
  </div>${print ? '<script>window.onload=function(){setTimeout(function(){window.print()},300)}</script>' : ''}</body></html>`;

/** Company name and contact line */
export const companyHtml = (co) => {
  const contact = [co?.contactInfo?.address, co?.contactInfo?.phone, co?.contactInfo?.email].filter(Boolean).join('  ·  ');
  return co?.name ? `<div class="org-name">${escHtml(co.name)}</div>${contact ? `<div class="org-meta">${escHtml(contact)}</div>` : ''}` : '';
};

/** "Label: value" grid; rows = [label, value, fullWidth?], empty rows are skipped */
export const factsHtml = (rows) => `<div class="facts">${rows.filter(Boolean)
  .map(([k, v, full]) => `<div${full ? ' class="full"' : ''}><b>${escHtml(k)}:</b>${escHtml(v || '—')}</div>`).join('')}</div>`;

const CHIP = { Approved: 'ok', Submitted: 'ok', Rejected: 'no', Returned: 'no', 'Pending approval': 'wait' };

/** Approval authorities table; rows = [{ role, name, sub, status, at, signature, noteHtml }] */
export const approvalTableHtml = (rows) => `<table class="appr"><thead><tr><th>Authority</th><th>Name</th><th>Status</th><th>Date &amp; Time</th><th class="c">Digital Signature</th></tr></thead><tbody>
  ${rows.map((r) => {
    const signed = r.status === 'Approved' || r.status === 'Submitted';
    return `<tr><td><b>${escHtml(r.role)}</b></td>
      <td>${escHtml(r.name || '—')}${r.sub ? `<div class="muted rem">${escHtml(r.sub)}</div>` : ''}${r.noteHtml || ''}</td>
      <td><span class="chip ${CHIP[r.status] || 'idle'}">${escHtml(r.status)}</span></td>
      <td style="white-space:nowrap">${r.at ? dayjs(r.at).format('DD-MMM-YYYY hh:mm A') : '—'}</td>
      <td class="c">${signed ? (r.signature ? `<img src="${escHtml(getImageUrl(r.signature))}" alt="Signature" onerror="this.outerHTML='<span class=&quot;muted&quot;>Signature file not found</span>'">` : '<span class="muted">No signature on file</span>') : '—'}</td></tr>`;
  }).join('')}</tbody></table>`;

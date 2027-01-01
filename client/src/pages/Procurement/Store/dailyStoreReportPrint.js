import { getImageUrl } from '../../../utils/imageService';

/** The daily store report as an A4 landscape page, laid out from the store's own sample. The screen shows this same page. */
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const number = (v) => Number(v || 0).toLocaleString('en-US', { maximumFractionDigits: 3 });
const PK = { timeZone: 'Asia/Karachi' };
const longDay = (day) => {
  const d = new Date(`${day}T00:00:00Z`);
  const part = (options) => d.toLocaleDateString('en-GB', { timeZone: 'UTC', ...options });
  return `${part({ weekday: 'long' })}, ${part({ day: 'numeric' })} ${part({ month: 'long' })} ${part({ year: 'numeric' })}`;
};
const signedDay = (at) => {
  const part = (options) => new Date(at).toLocaleDateString('en-GB', { ...PK, ...options });
  return `${part({ day: '2-digit' })}-${part({ month: 'short' }).slice(0, 3)}-${part({ year: '2-digit' })}`;
};
const two = (n) => String(n || 0).padStart(2, '0');

const CSS = `
  @page { size: A4 landscape; margin: 9mm 10mm 7mm; }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: #fff; color: #111; font: 12.5px Inter, Arial, Helvetica, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  table { border-collapse: collapse; width: 100%; }
  .page > tbody > tr > td, .page > tfoot > tr > td { padding: 0; }
  .head { text-align: center; border-bottom: 2.5px solid #1e3a5f; padding-bottom: 10px; margin-bottom: 12px; }
  h1 { margin: 0; font-size: 27px; letter-spacing: 2px; color: #14213d; }
  h2 { margin: 6px 0 4px; font-size: 17px; color: #33608f; }
  .head p { margin: 0; color: #555; }
  .info { margin-bottom: 12px; }
  .info td, .info th { border: 1px solid #1e3a5f; padding: 7px 8px; text-align: left; }
  .info th { background: #e3eaf6; }
  .data th { background: #1e3a5f; color: #fff; border: 1px solid #1e3a5f; padding: 8px 6px; }
  .data td { border: 1px solid #9a9a9a; padding: 7px 8px; overflow-wrap: anywhere; }
  .data tbody tr:nth-child(even) td { background: #f1f4fb; }
  .data tr, .block { break-inside: avoid; page-break-inside: avoid; }
  .data thead { display: table-header-group; }
  .c { text-align: center; } .r { text-align: right; white-space: nowrap; } .n { white-space: nowrap; }
  h3 { margin: 16px 0 10px; font-size: 13px; color: #1e3a5f; }
  .summary { width: 46%; }
  .signs { display: flex; justify-content: space-between; padding: 6px 7% 0; }
  .sign { width: 40%; text-align: center; line-height: 1.5; }
  .sign .ink { height: 62px; display: flex; align-items: flex-end; justify-content: center; border-bottom: 1.5px solid #222; margin-bottom: 6px; }
  .sign img { max-height: 58px; max-width: 200px; object-fit: contain; mix-blend-mode: multiply; }
  .sign small { font-size: 12px; color: #444; }
  .space { height: 9mm; }
  .foot { display: flex; justify-content: space-between; border-top: 1px solid #aaa; padding-top: 5px; font-size: 10.5px; color: #555; background: #fff; }
  @media print { .foot { position: fixed; left: 0; right: 0; bottom: 0; } }
  @media screen { body { padding: 26px 34px; } .space { height: 18px; } }
`;

const signBlock = (label, signer) => `
  <div class="sign">
    <div class="ink">${signer?.signature ? `<img alt="" src="${esc(getImageUrl(signer.signature))}">` : ''}</div>
    <b>${label}</b><br>${esc(signer?.name) || '&nbsp;'}<br><small>${signer?.at ? signedDay(signer.at) : '&nbsp;'}</small>
  </div>`;

export const dailyStoreReportHtml = (r, { printedBy = '' } = {}) => {
  const storeName = r.store?.name || 'All Stores';
  const count = (type) => r.rows.filter((x) => x.type === type).length;
  const printed = new Date().toLocaleString('en-GB', { ...PK, hour12: false });
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(r.documentNo)}</title><style>${CSS}</style></head><body>
  <table class="page"><tbody><tr><td>
    <div class="head"><h1>SGC / ${esc(storeName.toUpperCase())}</h1><h2>Material Received and Issued</h2><p>Daily Store Report</p></div>
    <table class="info">
      <colgroup><col style="width:14%"><col style="width:30%"><col style="width:14%"><col style="width:17%"><col style="width:14%"><col></colgroup>
      <tr><th>Document No.</th><td>${esc(r.documentNo)}</td><th>Report Date (ISO 8601)</th><td>${esc(r.day)}</td><th>Revision</th><td>${two(r.revision)}</td></tr>
      <tr><th>Report Date</th><td>${esc(longDay(r.day))}</td><th>Total Entries</th><td>${r.rows.length} (IN: ${count('IN')} / OUT: ${count('OUT')})</td><th>Status</th><td>${esc(r.status)}</td></tr>
    </table>
    <table class="data">
      <thead><tr><th>Sr No.</th><th style="width:24%">Material Description</th><th>Unit</th><th>Quantity</th><th>Transaction Type (IN/OUT)</th><th>Department</th><th>Received By</th><th style="width:17%">Remarks</th></tr></thead>
      <tbody>${r.rows.map((x, i) => `<tr><td class="c">${i + 1}</td><td>${esc(x.item)}</td><td class="n">${esc(x.unit)}</td><td class="r">${number(x.quantity)}</td><td class="c">${x.type}</td><td>${esc(x.department)}</td><td>${esc(x.receivedBy)}</td><td>${esc(x.remarks)}</td></tr>`).join('')
        || '<tr><td colspan="8" class="c">No material was received or issued on this day.</td></tr>'}</tbody>
    </table>
    <div class="block">
      ${r.summary.length ? `<h3>Summary by Unit of Measure</h3>
      <table class="data summary">
        <thead><tr><th>Unit of Measure</th><th>Total Received (IN)</th><th>Total Issued (OUT)</th></tr></thead>
        <tbody>${r.summary.map((u) => `<tr><td class="c">${esc(u.unit)}</td><td class="r">${number(u.in)}</td><td class="r">${number(u.out)}</td></tr>`).join('')}</tbody>
      </table>` : ''}
      <div class="signs">${signBlock('Prepared By (Store Keeper)', r.preparedBy)}${signBlock('Approved By', r.approvedBy)}</div>
    </div>
  </td></tr></tbody><tfoot><tr><td><div class="space"></div></td></tr></tfoot></table>
  <div class="foot"><span>SGC / ${esc(storeName)} · Daily Material Report · ${esc(r.documentNo)} · Rev ${two(r.revision)}</span><span>Printed ${esc(printed)}${printedBy ? ` by ${esc(printedBy)}` : ''}</span></div>
  </body></html>`;
};

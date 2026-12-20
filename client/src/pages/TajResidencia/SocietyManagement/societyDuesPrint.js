import { openPrintHtml } from '../../../utils/employeeFormPrint';
import { tovusPrintCss, tovusPrintHeaderHtml, tovusPrintFooterHtml, tovusFitScript } from '../../../utils/tovusPrintBrand';
import { ERP_SUMMARY, NOTES, SIGNERS, TAX_STATUSES, calculate, liabilityRows, typeLabel } from './societyDuesCalc';
import { fmtDay, fmtRupees } from './societyFormat';

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const show = (v) => esc(v) || '—';
const rs = (n) => (Math.round(Number(n)) ? fmtRupees(n) : '-');
const statusText = (v) => TAX_STATUSES.find((s) => s.value === v)?.label || '';

/** The plot transfer sheet on one upright A4 page, laid out as in the Taj ERP */
export const duesPrintHtml = ({ sheet, erp, settings }) => {
  const sums = calculate(sheet, erp, settings);
  const rows = liabilityRows(sheet, sums);
  const order = erp?.order;
  const taxRow = (title, party) => `<tr><td><b>${title}</b></td><td>${show(sheet[party].name)}</td><td>${show(sheet[party].cnic)}</td><td>${sheet.family ? 'Exempt' : statusText(sheet[party].status)}</td><td class="num">${sums[party].rate.toFixed(2)}%</td><td class="num">${rs(sums[party].base)}</td><td class="num"><b>${rs(sums[party].amount)}</b></td></tr>`;
  const side = (title, list, totalTitle, total) => `<table class="side"><colgroup><col style="width:31%"><col style="width:44%"><col style="width:25%"></colgroup>
    <tr><th class="bar" colspan="3">${title}</th></tr>
    <tr><th>Account Head</th><th>Sub Head</th><th>PKR</th></tr>
    ${list.map(([head, lines]) => lines.map((l, i) => `<tr>${i ? '' : `<td rowspan="${lines.length}"><b>${head}</b></td>`}<td>${l.label}${l.labelKey ? ` ${esc(sheet[l.labelKey])}` : ''}</td><td class="num">${rs(l.key ? sheet[l.key] : l.value)}</td></tr>`).join('')).join('')}
    <tr class="sum"><td colspan="2">${totalTitle}</td><td class="num">${rs(total)}</td></tr></table>`;
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Statement of Dues${order ? ` - Order ${esc(order.orderCode)}` : ''}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; font-size: 11.5px; }
    ${tovusPrintCss({ pageSize: 'A4' })}
    .main table { width: 100%; border-collapse: collapse; table-layout: fixed; margin-bottom: 8px; }
    .main th, .main td { border: 1px solid #333; padding: 3.5px 6px; text-align: left; vertical-align: middle; overflow-wrap: break-word; }
    .main th { background: #eee; text-align: center; }
    .main th.bar { background: #d5dbe3; text-align: left; }
    .num { text-align: right !important; }
    .sum td { font-weight: 700; background: #eee; }
    .top { text-align: center; font-size: 16px; font-weight: 700; }
    .title { display: flex; justify-content: space-between; font-weight: 700; margin: 4px 0 6px; }
    .two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; align-items: start; }
    .info { display: flex; justify-content: space-between; font-style: italic; }
    .notes { margin: 4px 0 0; line-height: 1.4; }
    .signs { display: grid; grid-template-columns: repeat(4, 1fr); gap: 28px; margin-top: 44px; page-break-inside: avoid; }
    .signs div { border-top: 1px solid #333; padding-top: 4px; text-align: center; font-weight: 700; }
  </style>
</head>
<body class="tovus-doc">
  <div class="tv-fit">
  ${tovusPrintHeaderHtml({ title: 'Statement of Dues', docRef: order ? `Order ${esc(order.orderCode)}` : '' })}
  <div class="main">
  <div class="top">TAJ RESIDENCIA</div>
  <div class="title"><span>STATEMENT OF DUES &amp; TAXES PAYABLE – PLOT TRANSFER</span><span>${esc(sheet.copy)}</span></div>
  <table>
    <tr><td><b>Transfer No.</b></td><td>${show(sheet.transferNo)}</td><td><b>Issue Date</b></td><td>${fmtDay(sheet.issueDate)}</td></tr>
    <tr><td><b>Order No.</b></td><td>${show(order?.orderCode)}</td><td><b>Expiry Date</b></td><td>${fmtDay(sums.expiryDate)}</td></tr>
    <tr><td><b>Plot No. / Sector</b></td><td>${show([order?.plotNumber, order?.block].filter(Boolean).join(' / '))}</td><td><b>Plot Area (sq ft)</b></td><td>${sheet.area ? sheet.area.toLocaleString('en-PK') : '—'}</td></tr>
    <tr><td><b>Transfer Type</b></td><td>${show(typeLabel(sheet.transferType))}</td><td><b>Family Transfer?</b></td><td>${sheet.family ? 'Yes' : 'No'}</td></tr>
  </table>
  <table>
    <tr><th class="bar" colspan="7">SUMMARY (AS PER ERP)</th></tr>
    <tr>${ERP_SUMMARY.map(([l]) => `<th>${l}</th>`).join('')}</tr>
    <tr>${ERP_SUMMARY.map(([, k]) => `<td class="num">${rs(sums.erp[k])}</td>`).join('')}</tr>
  </table>
  <table style="margin-bottom:-1px"><colgroup><col style="width:32%"><col style="width:18%"><col style="width:32%"><col style="width:18%"></colgroup>
    <tr><th class="bar" colspan="4">A. TAX STATUS, CONSTRUCTION VALUE &amp; TAX CALCULATION</th></tr>
    <tr><td>Construction / Consideration Value (agreed price)</td><td class="num">${rs(sheet.agreed)}</td><td>Value for Taxes based on</td><td class="num">${esc(sheet.basis)}</td></tr>
    <tr><td>DC Value (Plot Area × DC Rate)</td><td class="num">${rs(sums.dcValue)}</td><td>FBR Value (if notified)</td><td class="num">${rs(sheet.fbr)}</td></tr>
    <tr><td>Seller's Ownership Date</td><td class="num">${fmtDay(sheet.ownershipDate)}</td><td>DC Rate per sq ft${sheet.dcName ? ` (${esc(sheet.dcName)})` : ''}</td><td class="num">${sheet.dcRate.toLocaleString('en-PK', { maximumFractionDigits: 2 })}</td></tr>
    <tr><td colspan="2"></td><td><b>Value for Taxes (as per basis above)</b></td><td class="num"><b>${rs(sums.taxValue)}</b></td></tr>
  </table>
  <table><colgroup><col style="width:17%"><col style="width:22%"><col style="width:16%"><col style="width:10%"><col style="width:9%"><col style="width:13%"><col style="width:13%"></colgroup>
    <tr><th>Party / Section</th><th>Name</th><th>CNIC / NTN</th><th>Tax Status</th><th>Rate</th><th>Tax Base (PKR)</th><th>Tax Amount (PKR)</th></tr>
    ${taxRow('Seller – u/s 236C', 'seller')}
    ${taxRow('Purchaser – u/s 236K', 'purchaser')}
    <tr><td colspan="7"><i>Remark: ${sums.remark}</i></td></tr>
  </table>
  <div class="two">
    <div>${side("B. SELLER'S LIABILITY", rows.seller, 'TOTAL PAYABLE BY SELLER', sums.sellerTotal)}</div>
    <div>${side("C. PURCHASER'S LIABILITY", rows.purchaser, 'TOTAL PAYABLE BY PURCHASER', sums.purchaserTotal)}
      <div class="info"><span>Not Yet Due – for information, not in the totals</span><span>${rs(sums.notDue)}</span></div></div>
  </div>
  <table style="margin-top:8px">
    <tr><th class="bar" colspan="4">D. SUMMARY</th></tr>
    <tr><td><b>Seller's Liability</b></td><td class="num"><b>${rs(sums.sellerTotal)}</b></td><td><b>Purchaser's Liability</b></td><td class="num"><b>${rs(sums.purchaserTotal)}</b></td></tr>
  </table>
  <div class="notes"><b>Notes:</b>${NOTES.map((n, i) => `<div>${i + 1}. ${n}</div>`).join('')}</div>
  <div class="signs">${SIGNERS.map((s) => `<div>${s}</div>`).join('')}</div>
  </div>
  </div>
  ${tovusPrintFooterHtml()}
  ${tovusFitScript({ pageWidthMm: 210, pageHeightMm: 297 })}
</body>
</html>`;
};

export const printDuesSheet = (data) => openPrintHtml(duesPrintHtml(data));

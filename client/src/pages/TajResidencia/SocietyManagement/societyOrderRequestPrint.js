import { openPrintHtml } from '../../../utils/employeeFormPrint';
import { tovusPrintCss, tovusPrintHeaderHtml, tovusPrintFooterHtml, tovusFitScript } from '../../../utils/tovusPrintBrand';
import { premiumText } from './SocietyOrderRequestWindows';
import { changeLines } from './societyUpgradeText';
import { moneyLines } from './SocietyClosingParts';
import { fmtDateTime, fmtMoney } from './societyFormat';

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const show = (v) => esc(v) || '—';
const rs = (n) => `Rs ${fmtMoney(n)}`;
const IN_TAJ = 'Kept in the Taj ERP';

/** One completed request on an upright A4 sheet */
const requestPrintHtml = ({ kind, request: b, steps, order, detail }) => {
  const own = b.source === 'tovus';
  const given = b.approval?.history || b.approvals || []; // approved in the Approval Master, or on the request itself
  const price = (n) => (detail?.hasDetails ? rs(n) : '');
  const section = (title, rows) => `<h2>${title}</h2><table>${rows.map((pair) => `<tr>${pair.map(([label, value]) => `<th>${label}</th><td>${show(value)}</td>`).join('')}</tr>`).join('')}</table>`;
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${kind.title} - Order ${esc(b.orderCode)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 12px; }
    ${tovusPrintCss({ pageSize: 'A4' })}
    h2 { font-size: 13px; margin: 16px 0 6px; }
    table { width: 100%; border-collapse: collapse; table-layout: fixed; }
    th, td { border: 1px solid #333; padding: 6px 7px; text-align: left; vertical-align: top; overflow-wrap: break-word; }
    th { background: #eee; font-weight: 700; }
    .text { border: 1px solid #333; padding: 8px 9px; min-height: 60px; white-space: pre-wrap; overflow-wrap: break-word; }
    .signs { display: grid; grid-template-columns: repeat(${steps.length}, 1fr); gap: 24px; margin-top: 64px; page-break-inside: avoid; }
    .signs div { border-top: 1px solid #333; padding-top: 5px; text-align: center; }
  </style>
</head>
<body class="tovus-doc">
  <div class="tv-fit">
  ${tovusPrintHeaderHtml({ title: kind.title, docRef: `Order ${esc(b.orderCode)}` })}
  ${section('Customer', [
    [['Customer', order.customerName], ['CNIC', order.cnic]],
    [['Customer code', order.customerCode], ['Mobile', detail?.mobile]]
  ])}
  ${section('Order', [
    [['Order code', order.orderCode], ['Plot type', order.orderType]],
    [['Sector', order.block], ['Plot size', order.plotSize]],
    [['Plot number', b.plot?.plotNumber || order.plotNumber], ['Street', detail?.plotStreet]]
  ])}
  ${section('Price', [
    [['Price', price(detail?.listPrice)], ['Price after discount', price(detail?.salePrice)]],
    [['Received from the customer', detail ? rs(detail.totals.received) : ''], kind.hasAmount ? ['Buyback premium/discount', own ? premiumText(b.premiumAmount) : IN_TAJ] : ['Order status', order.status]]
  ])}
  ${b.change ? section('Change', changeLines(b.change).map((line) => [line])) : ''}
  ${b.approval ? section('Settlement', moneyLines(b).map((line) => [line])) : ''}
  <h2>Narration</h2>
  <div class="text">${own ? show(b.narration) : IN_TAJ}</div>
  <h2>Approvals</h2>
  <table>
    <tr><th>Step</th><th>Approved by</th><th>Date</th><th>Note</th></tr>
    ${steps.map((s, i) => {
      const a = own ? given[i] : null;
      return `<tr><td>${esc(s)}</td><td>${own ? show(a?.byName) : kind.completedMeansApproved ? 'Approved in the Taj ERP' : IN_TAJ}</td><td>${a ? esc(fmtDateTime(a.at)) : '—'}</td><td>${show(a?.note)}</td></tr>`;
    }).join('')}
  </table>
  <div class="signs">${steps.map((s) => `<div>${esc(s)}</div>`).join('')}</div>
  </div>
  ${tovusPrintFooterHtml()}
  ${tovusFitScript({ pageWidthMm: 210, pageHeightMm: 297 })}
</body>
</html>`;
};

export const printOrderRequest = (data) => openPrintHtml(requestPrintHtml(data));

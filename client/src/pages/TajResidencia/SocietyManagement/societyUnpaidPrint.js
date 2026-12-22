import { openPrintHtml } from '../../../utils/employeeFormPrint';
import { tovusPrintCss, tovusPrintHeaderHtml, tovusPrintFooterHtml, tovusFitScript } from '../../../utils/tovusPrintBrand';
import { fmtDateTime, fmtDay, fmtRupees } from './societyFormat';

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const show = (v) => esc(v) || '—';
const dash = (n) => (Number(n) ? fmtRupees(n) : '—');

/** One order's unpaid installments on upright A4 (more pages when it has many installments) */
export const unpaidPrintHtml = ({ order, detail, payable, rows }) => {
  const { dues, totals } = detail;
  const pairs = (list) => `<table class="info">${list.map((pair) => `<tr>${pair.map(([label, value]) => `<th>${label}</th><td>${show(value)}</td>`).join('')}</tr>`).join('')}</table>`;
  const total = (key) => fmtRupees(rows.reduce((s, r) => s + r[key], 0));
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Unpaid Installments - Order ${esc(order.orderCode)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 12px; }
    ${tovusPrintCss({ pageSize: 'A4' })}
    h2 { font-size: 13px; margin: 14px 0 6px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { border: 1px solid #333; padding: 5px 6px; text-align: left; vertical-align: top; overflow-wrap: break-word; }
    th { background: #eee; font-weight: 700; }
    .info { table-layout: fixed; }
    .list tr { page-break-inside: avoid; }
    .num { text-align: right; white-space: nowrap; }
    .day { white-space: nowrap; }
    .sum td { font-weight: 700; }
    .note { margin: 10px 0 0; }
  </style>
</head>
<body class="tovus-doc">
  <div class="tv-fit">
  ${tovusPrintHeaderHtml({ title: 'Unpaid Installments', docRef: `Order ${esc(order.orderCode)}` })}
  <h2>Customer and plot</h2>
  ${pairs([
    [['Customer', order.customerName], ['Order code', order.orderCode]],
    [['CNIC', order.cnic], ['Booking date', fmtDay(order.orderDate)]],
    [['Customer code', order.customerCode], ['Sector', order.block]],
    [['Mobile', detail.mobile], ['Plot', [order.plotSize, order.plotNumber].filter(Boolean).join(', ')]],
    [['Payment plan', order.paymentPlan], ['Plot type', order.orderType]]
  ])}
  <h2>Summary (Rs)</h2>
  ${pairs([
    [['Sale price', detail.hasDetails ? fmtRupees(detail.salePrice) : ''], ['Overdue', fmtRupees(dues.overdue)]],
    [['Received', fmtRupees(totals.received)], ['Surcharge', fmtRupees(dues.surcharge)]],
    ...(dues.paidAhead ? [[['', ''], ['Paid ahead', `-${fmtRupees(dues.paidAhead)}`]]] : []),
    [['Not due yet', fmtRupees(dues.notDue)], ['Payable now', fmtRupees(payable)]]
  ])}
  <h2>Unpaid installments due until today</h2>
  <table class="list">
    <thead><tr><th>Due date</th><th>Type</th><th>Voucher</th><th class="num">Amount</th><th class="num">Paid</th><th class="num">Discount</th><th class="num">Surcharge</th><th class="num">Payable</th></tr></thead>
    <tbody>
    ${rows.map((r) => `<tr><td class="day">${fmtDay(r.dueDate)}</td><td>${show(r.type)}</td><td>${show(r.voucherCode)}</td><td class="num">${fmtRupees(r.amount)}</td><td class="num">${dash(r.paid)}</td><td class="num">${dash(r.discount)}</td><td class="num">${dash(r.netSurcharge)}</td><td class="num">${fmtRupees(r.payable)}</td></tr>`).join('')
      || '<tr><td colspan="8">Nothing is overdue.</td></tr>'}
    ${rows.length ? `<tr class="sum"><td colspan="3">Total</td><td class="num">${total('amount')}</td><td class="num">${total('paid')}</td><td class="num">${total('discount')}</td><td class="num">${total('netSurcharge')}</td><td class="num">${total('payable')}</td></tr>` : ''}
    </tbody>
  </table>
  <p class="note">Amounts as recorded in the Taj ERP on ${esc(fmtDateTime(detail.fetchedAt))}. Payments made after that are not included.</p>
  </div>
  ${tovusPrintFooterHtml()}
  ${tovusFitScript({ pageWidthMm: 210, pageHeightMm: 297 })}
</body>
</html>`;
};

export const printUnpaid = (data) => openPrintHtml(unpaidPrintHtml(data));

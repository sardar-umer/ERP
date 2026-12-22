import { openPrintHtml } from '../../../utils/employeeFormPrint';
import { tovusPrintCss, tovusPrintHeaderHtml, tovusPrintFooterHtml, tovusFitScript } from '../../../utils/tovusPrintBrand';
import { numberToWords } from '../../../utils/numberToWords';
import { fmtDateTime, fmtDay, fmtRupees } from './societyFormat';

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const show = (v) => esc(v) || '—';
const dash = (n) => (Number(n) ? fmtRupees(n) : '—');

export const statementPage = ({ title, docRef, css, body, noFit }) => `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${esc(title)} - ${esc(docRef)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 12px; }
    ${tovusPrintCss({ pageSize: 'A4' })}
    h2 { font-size: 13px; margin: 14px 0 6px; }
    table { width: 100%; border-collapse: collapse; }
    .tv-fit th, .tv-fit td { border: 1px solid #333; padding: 5px 6px; text-align: left; vertical-align: top; overflow-wrap: break-word; }
    .tv-fit th { background: #eee; font-weight: 700; }
    .num { text-align: right !important; white-space: nowrap; }
    .day { white-space: nowrap; }
    ${css}
  </style>
</head>
<body class="tovus-doc">
  <div class="tv-fit">
  ${tovusPrintHeaderHtml({ title, docRef })}
  ${body}
  </div>
  ${tovusPrintFooterHtml()}
  ${tovusFitScript({ pageWidthMm: 210, pageHeightMm: 297, noFit })}
</body>
</html>`;

const pairs = (list) => `<table class="info">${list.map((pair) => `<tr>${pair.map(([label, value]) => `<th>${label}</th><td>${show(value)}</td>`).join('')}</tr>`).join('')}</table>`;

/** Customer account statement on upright A4, more pages when there are many installments */
export const statementHtml = (s) => {
  const { order, customer, rows, dues } = s;
  const price = (n) => (s.hasDetails ? fmtRupees(n) : '');
  const total = (key) => fmtRupees(rows.reduce((sum, r) => sum + r[key], 0));
  // An installment paid in several parts: its own figures once, then one line for each payment
  const lines = rows.map((r) => {
    const paid = r.payments.length ? r.payments : [null];
    const span = paid.length > 1 ? ` rowspan="${paid.length}"` : '';
    const cell = (value, kind = 'num') => `<td class="${kind}"${span}>${value}</td>`;
    return paid.map((p, k) => `<tr>${k ? '' : `${cell(fmtDay(r.dueDate), 'day')}${cell(show(r.type), '')}${cell(show(r.voucherCode), '')}${cell(fmtRupees(r.amount))}`}
      <td class="num">${p ? fmtRupees(p.amount) : dash(r.paid)}</td><td>${p ? show(p.instrument) : '—'}</td><td class="day">${p ? fmtDay(p.paidOn) : '—'}</td>
      ${k ? '' : `${cell(dash(r.discount))}${cell(dash(r.surcharge))}${cell(dash(r.surchargeDiscount))}${cell(fmtRupees(r.balance))}`}</tr>`).join('');
  }).join('');
  return statementPage({
    title: 'Customer Account Statement',
    docRef: `Order ${order.orderCode}`,
    noFit: rows.length > 24,
    css: '.info { table-layout: fixed; } .list td, .list th { font-size: 10px !important; padding: 3px 4px !important; } .sum td { font-weight: 700; } .note { margin: 8px 0 0; }',
    body: `
  <h2>Customer and plot</h2>
  ${pairs([
    [['Customer', order.customerName], ['Order code', order.orderCode]],
    [['CNIC', order.cnic], ['Order status', order.status]],
    [['Mobile', customer.mobile], ['Order date', fmtDay(order.orderDate)]],
    [['Email', customer.email], ['Sector', order.block]],
    [['Address', customer.address], ['Plot size', order.plotSize]],
    [['Payment plan', order.paymentPlan], ['Plot number', order.plotNumber || 'TBD']],
    [['Customer code', order.customerCode], ['Category', s.plotCategory || 'TBD']]
  ])}
  <h2>Summary (Rs)</h2>
  ${pairs([
    [['Plot price', price(s.listPrice)], ['Total received', fmtRupees(s.received)]],
    [['Discount on price', price(s.discount)], ['Balance of sale price', price(s.masterBalance)]],
    [['Sale price', price(s.salePrice)], ['Discount on installments', total('discount')]],
    [['Payable now', fmtRupees(s.payable)], ['Balance of all installments', total('balance')]]
  ])}
  <h2>Installments and payments (Rs)</h2>
  <table class="list">
    <thead><tr><th>Due date</th><th>Type</th><th>Voucher</th><th class="num">Amount</th><th class="num">Paid</th><th>Paid through</th><th>Paid on</th><th class="num">Discount</th><th class="num">Surcharge</th><th class="num">Waived</th><th class="num">Balance</th></tr></thead>
    <tbody>
    ${lines || '<tr><td colspan="11">No installments.</td></tr>'}
    ${rows.length ? `<tr class="sum"><td colspan="3">Total</td><td class="num">${total('amount')}</td><td class="num">${total('paid')}</td><td colspan="2"></td><td class="num">${total('discount')}</td><td class="num">${total('surcharge')}</td><td class="num">${total('surchargeDiscount')}</td><td class="num">${total('balance')}</td></tr>` : ''}
    </tbody>
  </table>
  <p class="note">Payable now is what is due up to today with surcharge.${dues.paidAhead ? ` Rs ${fmtRupees(dues.paidAhead)} already paid on later installments is taken off it.` : ''}${dues.fees > 1 ? ` Transfer and file opening fees of Rs ${fmtRupees(dues.fees)} are still unpaid and are not part of this statement.` : ''} Printed ${esc(fmtDateTime(s.printedOn))}.</p>`
  });
};
export const printStatement = (s) => openPrintHtml(statementHtml(s));

// Code 39: nine bars and spaces per letter, w = wide
const CODE39 = {
  0: 'nnnwwnwnn', 1: 'wnnwnnnnw', 2: 'nnwwnnnnw', 3: 'wnwwnnnnn', 4: 'nnnwwnnnw', 5: 'wnnwwnnnn', 6: 'nnwwwnnnn', 7: 'nnnwnnwnw', 8: 'wnnwnnwnn', 9: 'nnwwnnwnn',
  V: 'nwwnnnnnw', R: 'wnnnnnwwn', '*': 'nwnnwnwnn'
};
/** The Taj ERP's challans carry the voucher number as a Code 39 barcode too */
export const code39Svg = (text) => {
  let x = 0;
  const bars = [];
  [...`*${text}*`].forEach((c) => {
    [...CODE39[c]].forEach((w, k) => {
      const width = w === 'w' ? 2.5 : 1;
      if (k % 2 === 0) bars.push(`<rect x="${x}" y="0" width="${width}" height="26"/>`);
      x += width;
    });
    x += 1;
  });
  return `<svg class="bar" viewBox="0 0 ${x} 26" preserveAspectRatio="none" aria-label="${esc(text)}">${bars.join('')}</svg>`;
};

/** Three copies of a bank challan on one upright A4 sheet */
export const challanHtml = (c) => {
  const copy = (name) => `
  <section class="copy">
    <div class="top">
      <div><div class="name">${name}</div><b>Challan ${esc(c.number)}</b></div>
      <div class="code">${code39Svg(c.number)}</div>
    </div>
    <table class="info">
      <tr><th>Account title</th><td>${esc(c.account.title)}</td><th>Account no.</th><td>${esc(c.account.number)}</td></tr>
      <tr><th>Bank</th><td colspan="3">${esc(c.account.bank)}</td></tr>
      <tr><th>Customer</th><td>${show(c.payer.name)}</td><th>CNIC</th><td>${show(c.payer.cnic)}</td></tr>
      <tr><th>Mobile</th><td>${show(c.payer.mobile)}</td><th>Order code</th><td>${show(c.order.orderCode)}</td></tr>
      <tr><th>Plot</th><td>${show([c.order.plotSize, c.order.orderType, c.order.plotNumber].filter(Boolean).join(', '))}</td><th>Sector</th><td>${show(c.order.block)}</td></tr>
      <tr><th>Payment for</th><td>${show(c.type)}</td><th>Status</th><td>${esc(c.status)}</td></tr>
      <tr><th>Amount</th><td class="amount">Rs ${fmtRupees(c.amount)}</td><th>Surcharge in it</th><td>${dash(c.surcharge)}</td></tr>
      <tr><th>In words</th><td colspan="3">${esc(numberToWords(Math.round(c.amount)))}</td></tr>
    </table>
    <div class="signs"><span>Depositor's signature</span><span>Bank stamp and signature</span><span>Printed ${esc(fmtDateTime(c.printedOn))}</span></div>
  </section>`;
  return statementPage({
    title: 'Payment Challan',
    docRef: `${c.number} · Order ${c.order.orderCode}`,
    css: `.info { table-layout: fixed; } .info th { width: 17%; } .info th, .info td { padding: 3px 6px !important; }
    .copy { padding: 0 0 5mm; margin-bottom: 4mm; border-bottom: 1px dashed #333; break-inside: avoid; } .copy:last-child { border-bottom: 0; margin-bottom: 0; }
    .top { display: flex; justify-content: space-between; align-items: center; margin-bottom: 5px; } .name { font-size: 13px; font-weight: 700; }
    .bar { width: 62mm; height: 9mm; display: block; } .amount { font-weight: 700; }
    .signs { display: flex; justify-content: space-between; gap: 10mm; margin-top: 11mm; } .signs span { border-top: 1px solid #333; padding-top: 3px; font-size: 10px; flex: 1; text-align: center; }`,
    body: ['Bank copy', 'Customer copy', 'Accounts copy'].map(copy).join('')
  });
};
export const printChallan = (c) => openPrintHtml(challanHtml(c));

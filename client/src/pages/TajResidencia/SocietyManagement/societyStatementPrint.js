import { openPrintHtml } from '../../../utils/employeeFormPrint';
import { tovusPrintCss, tovusPrintHeaderHtml, tovusPrintFooterHtml, tovusFitScript } from '../../../utils/tovusPrintBrand';
import { esc, millionWords, paper, paperDay, paperNow, residenciaLogo, show, tajLogo, whole } from './societyTajPaper';

/** A Tovus document on upright A4 */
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

// ─── Customer account statement ───

const NOTES = [
  'Please make your deposits through cash, crossed cheque or bank drafts on our specified deposit slip at any Bank Islami branch in Pakistan to Title: TAJ Projects Pvt Limited, Bank Islami, F-8 Markaz, Islamabad (3100) Bank Account No : PK03BKIP0310000221100206.',
  'Online payments, ATM or any other electronic transfers within Pakistan through other banks will not be entertained.',
  'All foreign transations made will be converted to base Rupees at the bank exchange rate applied by bank.',
  'Remember to carefully read your Statement and retain all the deposit slips evidencing your deposits, which will help us in rectifying your statement.',
  'The management reserves the right to levy the applicable charges by the Provincial or Federal Government or any other statutory authority from time to time and the same will be notified to you in writing.',
  'The statement is for members information only and shall not be use for the purpose of transfer or any change of title.',
  'Please pay your installments/ charges within 15 days the installment date to avoid late payment fee. Late payments will be charged 0.05% per day.',
  'In case of change of mailing address, please update your latest mailing address. Please quote your customer sales order number in all communication.'
];
const STATEMENT_CSS = `
  .st-head { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 5mm; }
  .st-head i { font-size: 8px; font-weight: 700; } .st-head b { display: block; font-size: 16px; line-height: 1.35; } .st-head b + b { font-size: 14px; }
  .st-head .logo { height: 17mm; margin-right: 4mm; }
  .st-top { display: flex; justify-content: space-between; gap: 6mm; align-items: flex-start; margin-bottom: 1mm; }
  .member { width: 51%; min-height: 33mm; border: 1px solid #000; box-shadow: 1.2mm 1.2mm 0 #000; padding: 1.5mm 2mm; font-size: 12px; font-weight: 700; line-height: 1.45; }
  .member .name { margin-top: 1.5mm; } .member .at { font-weight: 400; font-size: 11px; overflow-wrap: anywhere; }
  .st-right { width: 46.5%; } .facts td { border: 1px solid #000; padding: 1mm 1mm; font-size: 10.5px; } .facts td:first-child { background: #e4e4e4; width: 35%; }
  .ask { font-size: 9.5px; line-height: 1.4; margin-top: 1mm; } .ask i { font-size: 8px; }
  .figures { text-align: right; font-size: 8.5px; font-style: italic; margin: 1mm 0 0.5mm; }
  .list th { border: 1px solid #000; background: #bfbfbf; font-size: 10px; padding: 1.6mm 0.6mm; }
  .list td { border-left: 1px solid #000; border-right: 1px solid #000; padding: 0.6mm 0.6mm; font-size: 10.5px; vertical-align: top; }
  .list td.type { font-size: 9.5px; } .list th { white-space: nowrap; } .list td.ref { font-size: 9.5px; overflow-wrap: anywhere; } .list td.day { white-space: nowrap; text-align: center; }
  .list tr.first td, .list tr.total td { border-top: 1px solid #000; } .list tr.total td { border-bottom: 1px solid #000; padding: 1mm 0.6mm; }
  .sum { margin: 1mm 0 1.5mm; } .sum th { border: 1px solid #000; background: #d9d9d9; font-weight: 400; font-size: 11px; padding: 1mm 0.5mm; } .sum td { border: 1px solid #000; text-align: center; font-size: 11px; padding: 1.2mm 0.5mm; }
  .short { margin: 0 0 1.5mm; font-size: 9.5px; } .foot { padding-top: 6mm; } .notes { font-size: 9.3px; line-height: 1.38; } .notes p { margin: 0; text-align: justify; }`;

/** One customer account statement, laid out as the Taj ERP prints it (AccountStatementV1) */
const statementBody = (s) => {
  const { order, customer, rows, summary } = s;
  const total = (key) => whole(rows.reduce((sum, r) => sum + r[key], 0));
  const at = paperNow(s.printedOn);
  // An installment paid in several parts: its own figures on the first line, then one line for each payment
  const lines = rows.map((r) => (r.payments.length ? r.payments : [null]).map((p, k) => `<tr${k ? '' : ' class="first"'}>
      <td class="type">${k ? '' : esc(r.type)}</td><td class="day">${k ? '' : paperDay(r.dueDate)}</td><td class="num">${k ? 0 : whole(r.amount)}</td>
      <td class="num">${k ? '' : whole(r.surcharge)}</td><td class="num">${k ? '' : whole(r.surchargeDiscount)}</td><td class="num">${k ? '' : whole(r.discount)}</td><td class="num">${k ? 0 : whole(r.due)}</td>
      <td class="ref">${p ? esc(p.instrument) : ''}</td><td class="day">${p ? paperDay(p.paidOn) : ''}</td><td class="num">${whole(p ? p.amount : r.paid)}</td><td class="num">${k ? '' : whole(r.balance)}</td></tr>`).join('')).join('');
  return `
  <div class="st-head"><div><i>CONFIDENTIAL</i><b>TAJ RESIDENCIA</b><b>CUSTOMER ACCOUNT STATEMENT</b></div>${residenciaLogo()}</div>
  <div class="st-top">
    <div class="member">Membership Information<br>Sales Order : ${esc(order.orderCode)}<div class="name">${esc(order.customerName)}</div><div class="at">${esc(customer.address)}</div></div>
    <div class="st-right">
      <table class="facts">
        <tr><td>Property</td><td>Taj Residencia</td></tr>
        <tr><td>Plot No. / Size</td><td>${esc(order.plotNumber || 'TBD')} / ${esc(order.plotSize)}</td></tr>
        <tr><td>Sector</td><td>${show(order.block)}</td></tr>
        <tr><td>Category</td><td>${esc(s.plotCategory || 'TBD')}</td></tr>
        <tr><td>Booking Date</td><td>${paperDay(order.orderDate) || '&nbsp;'}</td></tr>
      </table>
      <div class="ask"><b>Statement Related Queries:</b><br>Taj Residencia Marketing Office, Adjacent Sector I-14, Islamabad.<br>Tel: 051-2707910-11-12 &nbsp;| Whatsapp No.0345-7788442<br><i>Print Date : ${at.weekday}, ${at.day} ${at.month}, ${at.year} ${at.time}</i></div>
    </div>
  </div>
  <div class="figures">Figures In Rupees</div>
  <table class="list">
    <thead><tr><th style="width:11.5%">Installments</th><th style="width:9%">Due Date</th><th style="width:8.5%">Installment</th><th colspan="2" style="width:10%">Surcharge</th><th style="width:5.5%">ADJ</th><th style="width:9%">Due Amount</th><th style="width:19.5%">Doc. Reference</th><th style="width:9%">Paid Date</th><th style="width:9%">Payments</th><th style="width:9%">Balance</th></tr></thead>
    <tbody>
    ${lines || '<tr class="first"><td colspan="11">No installments.</td></tr>'}
    <tr class="total"><td></td><td class="num"><b>Total</b></td><td class="num">${total('amount')}</td><td class="num">${total('surcharge')}</td><td class="num">${total('surchargeDiscount')}</td><td class="num">${total('discount')}</td><td class="num">${total('due')}</td><td></td><td></td><td class="num">${total('paid')}</td><td class="num">${total('balance')}</td></tr>
    </tbody>
  </table>
  <div class="foot">
    <b style="font-size:12px">Plot Financial Summary:</b>
    <table class="sum">
      <tr>${['List Price', 'Charges', 'Surcharge', 'Adjustment', 'Total Due', 'Payments', 'Net Payable', 'Current Overdue'].map((h) => `<th>${h}</th>`).join('')}</tr>
      <tr>${[s.hasDetails ? whole(summary.listPrice) : '—', ...[summary.charges, summary.surcharge, summary.adjustment, summary.totalDue, summary.payments, summary.netPayable, summary.overdue].map(whole)].map((v) => `<td>${v}</td>`).join('')}</tr>
    </table>
    ${summary.notScheduled > 0 ? `<p class="short">Rs ${whole(summary.notScheduled)} of the list price has no installments yet and is not in the total due.</p>` : ''}
    <div class="notes"><b>Important Note for Members :</b>${NOTES.map((n, k) => `<p>${k + 1}. ${esc(n)}</p>`).join('')}<b><i>This is system generated document and does not require any signatures.</i></b></div>
  </div>`;
};
export const statementHtml = (s) => paper({ title: `Account Statement ${s.order.orderCode}`, css: STATEMENT_CSS, body: statementBody(s) });
export const printStatement = (s) => openPrintHtml(statementHtml(s));

// ─── Bank deposit slip (challan) ───

const CHALLAN_CSS = `
  .paper, .paper.one { display: flex; flex-direction: row; } .copy { width: 33.333%; padding: 0 2.2mm; border-left: 1.5px dotted #000; display: flex; flex-direction: column; font-size: 9.5px; }
  .copy:first-child { border-left: 0; padding-left: 0; } .copy:last-child { padding-right: 0; }
  .c-head { position: relative; min-height: 21mm; padding-top: 1mm; line-height: 1.4; font-size: 9.2px; } .c-head b { font-size: 9px; } .c-head strong { display: block; font-size: 14px; line-height: 1.4; }
  .crown { position: absolute; right: 0; top: 0; width: 23mm; height: 17mm; }
  .c-head .where { position: relative; background: transparent; max-width: 62mm; }
  .bar { background: #bfbfbf; border-top: 1px solid #000; border-bottom: 1px solid #000; text-align: center; font-weight: 700; padding: 0.7mm; }
  .bank { text-align: center; line-height: 1.55; font-weight: 700; margin: 0.5mm 0 1.5mm; } .bank strong { font-size: 11px; }
  .copy td, .copy th { border: 1px solid #000; padding: 0.55mm 0.7mm; text-align: left; vertical-align: top; font-size: 9.8px; }
  .copy .grey { background: #bfbfbf; font-weight: 700; } .slip .grey { width: 27%; white-space: nowrap; } .head { margin-top: 0.6mm; } .head .grey { width: 43%; }
  .copy .num { text-align: right; padding-right: 2mm; } .words { height: 8.5mm; }
  .mode { display: flex; align-items: center; gap: 3mm; margin: 1.2mm 0; font-size: 9.8px; } .mode b { text-decoration: underline; margin-right: 9mm; }
  .mode i { display: inline-block; width: 4.4mm; height: 3.4mm; border: 1px solid #000; box-shadow: -0.8mm 0.8mm 0 #000; background: #fff; }
  .cheque th { background: #e4e4e4; text-align: center; padding: 1mm; } .cheque td { height: 11mm; } .giver { margin-top: 0.8mm; } .giver td { height: 14mm; font-weight: 700; }
  .rules { border: 1px solid #000; margin-top: 0.8mm; padding: 0.8mm; line-height: 1.45; text-align: justify; } .rules p { margin: 0; }
  .sign { border: 1px solid #000; border-top: 0; flex: 1; min-height: 20mm; padding: 1.2mm 0.8mm; font-weight: 700; } .printed { font-style: italic; font-size: 8px; padding-top: 1mm; }`;

/** Three copies of a bank deposit slip side by side, laid out as the Taj ERP prints it (RPT_CRM_InstallmentChalan) */
export const challanHtml = (c) => {
  const at = paperNow(c.printedOn);
  const bill = `${c.order.orderCode}${c.number.replace(/\D/g, '')}`;
  const row = (label, value, small) => `<tr><td class="grey"${small ? ' style="font-size:6.8px;vertical-align:middle"' : ''}>${label}</td><td>${show(value)}</td></tr>`;
  const copy = (name) => `
  <section class="copy">
    <div class="c-head">${tajLogo()}<div class="where"><b>${name}</b><strong>Taj Residencia</strong>Taj, Villa No. 2, Sector Tulip, Main Boulevard, Islamabad.<br>email : info@tajresidencia.com,Web :www.tajpk.com</div></div>
    <div class="bar">BANK DEPOSIT SLIP</div>
    <div class="bank"><strong>Bank Islami Pakistan Limited</strong><br><i>(Any Branch Through Link Islami Online Portal)</i><br>Bank Islami. Account No: ${esc(c.account.number)}</div>
    <table class="slip">
      ${row('Slip No', c.number)}${row('LinkIslami (Bank Payment)', bill, true)}${row('KuickPay', `16340${bill}`)}${row('1 Bill Invoice', `10047116340${bill}`)}
      ${row('Date', '')}${row('Order No', c.order.orderCode)}${row('Customer Name', c.payer.name)}${row('Customer CNIC', c.payer.cnic)}${row('Contact No.', c.payer.mobile)}${row('Plot Type', c.order.orderType)}${row('Plot Size', c.order.plotSize)}
    </table>
    <table class="head">
      <tr><td class="grey">Account Head</td><td></td></tr>
      <tr><td class="grey">${show(c.type)}</td><td class="num">${whole(c.amount)}</td></tr>
      <tr><td class="grey">Total Amount</td><td class="num">${whole(c.amount)}</td></tr>
      <tr><td class="grey words">In Words</td><td>${millionWords(c.amount)}</td></tr>
    </table>
    <div class="mode"><b>Payment Mode:</b><i></i><span>Cash</span><i></i><span>PO/DD/Cheque</span></div>
    <table class="cheque"><tr><th style="width:28%">PO/DD/Cheque</th><th>AC Title/Drawee Bank and Branch Address</th></tr><tr><td></td><td></td></tr></table>
    <table class="giver"><tr><td style="width:28%">Depositor Name</td><td style="width:37%">Contact No</td><td>Signature</td></tr></table>
    <div class="rules"><p>1.Cash/Cheque should always be deposited at the respective counter.</p><p>2.Electronic Computer generated receipt print through Bank's flatbed printer on this slip should be obtained before leaving the counter.</p><p>3.Please check the deposit slip particulars and satisfy that complete details including account number and amount deposited are correctly printed.</p></div>
    <div class="sign">Bank's Authorized Signature</div>
    <div class="printed">${at.weekday}, ${at.month} ${at.day}, ${at.year} - ${at.time}</div>
  </section>`;
  return paper({ title: `Bank Deposit Slip ${c.number}`, css: CHALLAN_CSS, body: ['Bank Copy', 'Office Copy', 'Customer Copy'].map(copy).join(''), width: 297, height: 210, margin: 5, landscape: true, pageNo: false });
};
export const printChallan = (c) => openPrintHtml(challanHtml(c));

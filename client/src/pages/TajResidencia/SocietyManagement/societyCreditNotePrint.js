import { openPrintHtml } from '../../../utils/employeeFormPrint';
import { numberToWords } from '../../../utils/numberToWords';
import { statementPage } from './societyStatementPrint';
import { fmtDay } from './societyFormat';
import { percentText } from './societyWork';

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Whole rupees, or both digits of the paisa */
const fmtMoney = (v) => {
  const n = Math.round((Number(v) || 0) * 100) / 100;
  return n.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(n) ? 0 : 2 });
};
const SIGNS = ['Sr. Manager Accounts', 'Finance Director', 'Assistant Vice President', 'GM Finance', 'Director Audit'];
const sum = (rows, key) => rows.reduce((s, r) => s + (Number(r[key]) || 0), 0);

/** The orders of the note, with the columns the Taj ERP's print has for its type */
const table = (n) => {
  const buyback = n.type === 'Buyback';
  const premium = n.lines.some((l) => l.deduction);
  const teams = n.teams || [];
  const share = (l, t) => (l.amount * t.share) / 100;
  const columns = [
    ['Booking Person', (l) => esc(l.customerName) || '—'], ['Sales Order', (l) => esc(l.orderCode)], ['Sector', (l) => esc(l.sector) || '—'],
    ...(buyback ? [
      ['Paid Amount', 'paid'], ...(premium ? [['Merging / Premium', 'deduction']] : []), ['Payable', 'amount']
    ] : [
      ['Plot Price', 'salePrice'], ...(premium ? [['Merging / Premium', 'deduction']] : []), ['Down Payment Received', 'downPayment'],
      ...(premium ? [['After Merging Sale Invoice Amount', (l) => Math.max(0, l.salePrice + l.deduction), true]] : []),
      ...(teams.length ? teams.map((t) => [`${esc(t.name)} (${percentText(t.share)})`, (l) => share(l, t), true]) : [['Commission', 'amount']])
    ])
  ];
  const cell = ([, value, isMoney], l) => {
    if (typeof value === 'string') return `<td class="num">${fmtMoney(l[value])}</td>`;
    return isMoney ? `<td class="num">${fmtMoney(value(l))}</td>` : `<td>${value(l)}</td>`;
  };
  const extra = buyback ? '' : (l) => ` <small>(${percentText(l.percent)})</small>`;
  const body = n.lines.map((l) => `<tr>${columns.map((c) => (extra && c[1] === 'amount' ? cell(c, l).replace('</td>', `${extra(l)}</td>`) : cell(c, l))).join('')}</tr>`).join('');
  const totals = columns.map(([, value, isMoney]) => {
    if (typeof value === 'string') return `<td class="num">${fmtMoney(sum(n.lines, value))}</td>`;
    return isMoney ? `<td class="num">${fmtMoney(n.lines.reduce((s, l) => s + value(l), 0))}</td>` : '<td></td>';
  });
  totals.splice(0, 3, '<td colspan="3">Total</td>');
  const last = columns.length - 1;
  return `<table class="orders"><thead><tr>${columns.map(([label]) => `<th>${label}</th>`).join('')}</tr></thead><tbody>${body}<tr class="sum">${totals.join('')}</tr>
    ${n.dealerCommission ? `<tr><td colspan="${last}">Dealer Commission</td><td class="num">${fmtMoney(n.dealerCommission)}</td></tr>` : ''}
    <tr class="sum"><td colspan="${last}">${buyback ? 'Buyback Value' : 'Grand Total'}</td><td class="num">${fmtMoney(n.amount)}</td></tr></tbody></table>`;
};

export const creditNoteHtml = (n) => statementPage({
  title: 'Credit Note',
  docRef: n.number,
  noFit: n.lines.length > 14,
  css: `p { margin: 9px 0; line-height: 1.55; } .top { display: flex; justify-content: space-between; gap: 24px; margin-top: 10px; } .top div:last-child { text-align: right; white-space: nowrap; }
    .orders td, .orders th { font-size: 10.5px !important; } .sum td { font-weight: 700; } ol { margin: 6px 0 0; padding-left: 20px; line-height: 1.5; }
    .signs { display: grid; grid-template-columns: repeat(5, 1fr); gap: 14px; margin-top: 70px; page-break-inside: avoid; } .signs div { border-top: 1px solid #333; padding-top: 5px; text-align: center; font-size: 10.5px; }`,
  body: `
  <div class="top"><div><b>Issued to:</b><br>${esc(n.issuedTo) || 'Sale Team &amp; Management Pool'}<br>TAJ Sales and Marketing,<br>ISLAMABAD.</div>
    <div><b>Date:</b> ${fmtDay(n.date)}<br><b>Credit Note No:</b> ${esc(n.number)}</div></div>
  <p><b>VALUE: Rs. ${fmtMoney(n.amount)}/-</b><br>(Rupees ${esc(numberToWords(n.amount).replace(' Rupees', '').replace(/ Only$/, ''))} Only)</p>
  <p>The Management hereby issue you the Credit Note for Value of Rs. ${fmtMoney(n.amount)}/- on behalf of TAJ Residencia for <b>${n.type === 'Buyback' ? 'Buy Back' : esc(n.type === 'General' ? 'General' : 'Sales Commission')}</b>.</p>
  ${table(n)}
  <h2>Terms and conditions</h2>
  <ol>
    <li>The person named above is the absolute owner of this Credit Note.</li>
    <li>It can be adjusted only in TAJ RESIDENCIA, adjacent Sector I-14, Islamabad.</li>
    <li>It is non-encashable and non-transferable.</li>
    <li>It can be used only against outstanding installments.</li>
    <li>No duplicate will be issued if it is lost.</li>
  </ol>
  <p>This Credit Note is valid for 6 months from its date and must be tendered with a CNIC copy at the Sales and Marketing office.</p>
  <div class="signs">${SIGNS.map((s) => `<div>${s}</div>`).join('')}</div>`
});

export const printCreditNote = (note) => openPrintHtml(creditNoteHtml(note));

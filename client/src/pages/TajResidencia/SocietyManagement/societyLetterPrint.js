import { esc, paper, paperDay, printPaper, residenciaLogo, show, whole } from './societyTajPaper';

/** Letters and papers of an order, laid out like the Taj ERP's. `p` = the server's answer (work/letters/paper) */
const today = (p) => new Date(p.printedOn).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric', timeZone: 'Asia/Karachi' });
const madeOn = (d) => (d ? new Date(d).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric', timeZone: 'Asia/Karachi' }) : '');
const rs = (n) => `Rs. ${whole(n)}/-`;
const tbd = (v) => esc(v || 'TBD');
const rows = (list) => list.filter(Boolean).map(([label, value]) => `<tr><th>${label}</th><td>${value === '' || value === null || value === undefined ? '&nbsp;' : value}</td></tr>`).join('');
const facts = (title, list) => `<table class="facts">${title ? `<tr><th colspan="2" class="title">${title}</th></tr>` : ''}${rows(list)}</table>`;
const planText = (p) => esc(p.order.paymentPlan) || (p.plan.count ? `${p.plan.count} installments` : '');

const CSS = `
  body { font-size: 12px; line-height: 1.45; }
  .top { height: 34mm; } .top .logo { height: 26mm; margin: 0 auto; }
  .line { display: flex; justify-content: space-between; margin-bottom: 4mm; }
  .to { margin-bottom: 4mm; } .to div { display: flex; } .to span { width: 34mm; font-weight: 700; flex: none; }
  p { margin: 0 0 3.5mm; text-align: justify; }
  .facts { margin: 3mm 0 5mm; } .facts th, .facts td { border: 1px solid #000; padding: 1.4mm 2mm; text-align: left; vertical-align: top; overflow-wrap: anywhere; } .facts th { width: 33%; font-weight: 700; }
  .facts .title { text-align: center; width: auto; font-size: 13px; background: #eee; }
  .notes { margin: 0; padding: 0; list-style: none; } .notes li { margin-bottom: 1.2mm; text-align: justify; padding-left: 5mm; text-indent: -5mm; }
  .sign { margin-top: 20mm; display: flex; justify-content: space-between; } .sign div { border-top: 1px solid #000; min-width: 55mm; padding-top: 1.5mm; text-align: center; }
  h1 { font-size: 17px; text-align: center; margin: 0 0 5mm; } h2 { font-size: 13px; margin: 4mm 0 1.5mm; }
  .two { display: flex; gap: 6mm; align-items: flex-start; } .two > * { flex: 1; }
  .list th, .list td { border: 1px solid #000; padding: 1mm 1.5mm; text-align: left; vertical-align: top; } .list th { background: #eee; } .list .num { text-align: right; } .list .total td { font-weight: 700; }
  .plain { display: flex; justify-content: space-between; align-items: center; margin-bottom: 4mm; } .plain h1 { text-align: left; margin: 0; } .plain .logo { height: 17mm; }
  .draft { position: fixed; top: 42%; left: 0; right: 0; text-align: center; transform: rotate(-28deg); font-size: 96px; font-weight: 700; color: rgba(200, 0, 0, 0.13); z-index: 5; }`;
const doc = (title, body, css = '') => paper({ title, css: CSS + css, body });

/** The Taj ERP leaves the top free: letters are printed on paper that has the letterhead already */
const top = ({ logo }) => `<div class="top">${logo ? residenciaLogo() : ''}</div>`;
const draft = (p) => (p.letter ? '' : '<div class="draft">DRAFT</div>');
const numbered = (list) => (list.length ? `<ul class="notes">${list.map((n, k) => `<li>${k + 1}- &nbsp;${esc(n)}</li>`).join('')}</ul>` : '');
const signature = (text) => (text ? `<div class="sign"><div>${esc(text).replace(/\n/g, '<br>')}</div></div>` : '');
const customerLines = (c, orderCode) => `<div class="to">${[orderCode && ['Booking No.', orderCode], ['Name', c.name], ['CNIC No.', c.cnic], ['Contact No.', c.mobile], ['Address', c.address]].filter(Boolean)
  .map(([label, value]) => `<div><span>${label}:</span><div>${show(value)}</div></div>`).join('')}</div>`;

const booking = (p, o) => {
  const { order, money } = p;
  return doc(`Booking Confirmation ${order.orderCode}`, `${draft(p)}${top(o)}
  <div class="line"><div><b>Date:</b> ${today(p)}</div><div><b>Ref No.</b> ${esc(p.letter?.number)}</div></div>
  ${customerLines(p.customer, order.orderCode)}
  ${p.text.subject ? `<p><b>${esc(p.text.subject)}</b></p>` : ''}
  <p>${esc(p.text.opening)}</p>
  ${facts('BOOKING DETAILS', [['Sector', show(order.block)], ['Plot Size', show(order.plotSize)], ['Plot No.', tbd(order.plotNumber)], ['Street No.', tbd(order.street)], ['Category', tbd(order.category)], ['Type', show(order.orderType)]])}
  ${facts('PAYMENT DETAILS', [
    ['Booking Price', rs(money.price)], money.landCost > 0 && ['Additional Land Cost', rs(money.landCost)], ['Category Charges', rs(money.category)], ['Processing Fee', rs(money.processing)], money.less > 0 && ['Installment Discount', rs(money.less)], ['Total Cost', rs(money.total)],
    ['Received Amount', rs(money.received)], ['Outstanding Amount', rs(money.outstanding)], ['Payment Plan', planText(p)]
  ])}
  ${numbered(p.text.notes)}
  ${p.text.closing ? `<p style="margin-top:3mm">${esc(p.text.closing)}</p>` : ''}${signature(p.text.signatory)}`);
};

/** Bars of Code 39 for a number: * and the digits, 9 parts each (bar, gap, bar…), 1 = wide */
const CODE39 = { '*': '010010100', 0: '000110100', 1: '100100001', 2: '001100001', 3: '101100000', 4: '000110001', 5: '100110000', 6: '001110000', 7: '000100101', 8: '100100100', 9: '001100100' };
const barcode = (v) => {
  if (!/^\d+$/.test(String(v))) return '';
  let x = 0;
  const bars = [...`*${v}*`].map((c) => {
    const part = [...CODE39[c]].map((w, k) => { const wide = w === '1' ? 3 : 1; const bar = k % 2 ? '' : `<rect x="${x}" y="0" width="${wide}" height="30"/>`; x += wide; return bar; }).join('');
    x += 1;
    return part;
  }).join('');
  return `<svg class="bars" viewBox="0 0 ${x - 1} 30" preserveAspectRatio="none" style="width:${((x - 1) * 0.254).toFixed(2)}mm" shape-rendering="crispEdges" aria-label="${esc(v)}">${bars}</svg>`;
};
/** The society's own QR code, the same on every transfer intimation of the Taj ERP: https://qrco.de/bd2XEq */
const QR = '<svg class="qr" viewBox="0 0 25 25" shape-rendering="crispEdges" aria-label="QR code"><path d="M0 0h7v1h-7zM8 0h2v1h-2zM12 0h3v1h-3zM18 0h7v1h-7zM0 1h1v1h-1zM6 1h1v1h-1zM8 1h2v1h-2zM11 1h1v1h-1zM13 1h1v1h-1zM18 1h1v1h-1zM24 1h1v1h-1zM0 2h1v1h-1zM2 2h3v1h-3zM6 2h1v1h-1zM8 2h3v1h-3zM13 2h1v1h-1zM16 2h1v1h-1zM18 2h1v1h-1zM20 2h3v1h-3zM24 2h1v1h-1zM0 3h1v1h-1zM2 3h3v1h-3zM6 3h1v1h-1zM10 3h1v1h-1zM12 3h3v1h-3zM16 3h1v1h-1zM18 3h1v1h-1zM20 3h3v1h-3zM24 3h1v1h-1zM0 4h1v1h-1zM2 4h3v1h-3zM6 4h1v1h-1zM8 4h3v1h-3zM12 4h1v1h-1zM16 4h1v1h-1zM18 4h1v1h-1zM20 4h3v1h-3zM24 4h1v1h-1zM0 5h1v1h-1zM6 5h1v1h-1zM11 5h3v1h-3zM18 5h1v1h-1zM24 5h1v1h-1zM0 6h7v1h-7zM8 6h1v1h-1zM10 6h1v1h-1zM12 6h1v1h-1zM14 6h1v1h-1zM16 6h1v1h-1zM18 6h7v1h-7zM13 7h4v1h-4zM0 8h1v1h-1zM3 8h6v1h-6zM11 8h4v1h-4zM16 8h2v1h-2zM20 8h1v1h-1zM22 8h3v1h-3zM1 9h1v1h-1zM3 9h1v1h-1zM7 9h1v1h-1zM9 9h5v1h-5zM15 9h3v1h-3zM19 9h5v1h-5zM0 10h4v1h-4zM5 10h3v1h-3zM11 10h2v1h-2zM14 10h8v1h-8zM24 10h1v1h-1zM0 11h2v1h-2zM4 11h1v1h-1zM7 11h1v1h-1zM9 11h2v1h-2zM17 11h1v1h-1zM21 11h4v1h-4zM0 12h1v1h-1zM2 12h6v1h-6zM9 12h2v1h-2zM13 12h1v1h-1zM15 12h2v1h-2zM18 12h1v1h-1zM24 12h1v1h-1zM0 13h3v1h-3zM5 13h1v1h-1zM9 13h2v1h-2zM12 13h5v1h-5zM20 13h1v1h-1zM23 13h1v1h-1zM0 14h5v1h-5zM6 14h1v1h-1zM13 14h4v1h-4zM18 14h1v1h-1zM20 14h5v1h-5zM0 15h1v1h-1zM3 15h3v1h-3zM8 15h1v1h-1zM10 15h1v1h-1zM12 15h1v1h-1zM17 15h1v1h-1zM19 15h1v1h-1zM21 15h2v1h-2zM24 15h1v1h-1zM0 16h1v1h-1zM5 16h4v1h-4zM11 16h3v1h-3zM15 16h6v1h-6zM22 16h2v1h-2zM8 17h1v1h-1zM11 17h1v1h-1zM14 17h1v1h-1zM16 17h1v1h-1zM20 17h1v1h-1zM22 17h2v1h-2zM0 18h7v1h-7zM8 18h3v1h-3zM12 18h3v1h-3zM16 18h1v1h-1zM18 18h1v1h-1zM20 18h1v1h-1zM24 18h1v1h-1zM0 19h1v1h-1zM6 19h1v1h-1zM8 19h4v1h-4zM13 19h1v1h-1zM15 19h2v1h-2zM20 19h1v1h-1zM0 20h1v1h-1zM2 20h3v1h-3zM6 20h1v1h-1zM8 20h2v1h-2zM11 20h1v1h-1zM13 20h1v1h-1zM15 20h6v1h-6zM23 20h2v1h-2zM0 21h1v1h-1zM2 21h3v1h-3zM6 21h1v1h-1zM8 21h1v1h-1zM12 21h3v1h-3zM17 21h2v1h-2zM23 21h2v1h-2zM0 22h1v1h-1zM2 22h3v1h-3zM6 22h1v1h-1zM9 22h1v1h-1zM11 22h1v1h-1zM13 22h1v1h-1zM16 22h2v1h-2zM20 22h5v1h-5zM0 23h1v1h-1zM6 23h1v1h-1zM10 23h4v1h-4zM19 23h2v1h-2zM22 23h3v1h-3zM0 24h7v1h-7zM8 24h6v1h-6zM15 24h2v1h-2zM21 24h1v1h-1zM24 24h1v1h-1z"/></svg>';

const LETTER_CSS = `
  .mm { padding: 0 3mm; } .mm p { text-align: left; margin-bottom: 4mm; }
  .bars { height: 5.5mm; display: block; } .qr { width: 21mm; height: 21mm; margin-top: 6mm; display: block; }
  .box { border: 1px solid #000; box-shadow: 1.6mm 1.6mm 0 #000; }
  .whobox { border-collapse: separate; border-spacing: 0; margin: 2mm 1.6mm 8mm 0; width: calc(100% - 1.6mm); } .whobox th, .whobox td { padding: 1.4mm 3mm; text-align: left; vertical-align: top; border: solid #000; border-width: 0 1px 1px; overflow-wrap: anywhere; } .whobox th { width: 31%; font-size: 11px; }
  .whobox tr:first-child > * { border-top-width: 1px; } .whobox th, .whobox td:last-child { box-shadow: 1.6mm 1.6mm 0 #000; position: relative; background: #fff; } .whobox td.gap { width: 3mm; padding: 0; border: 0; } .whobox tr:last-child > * { height: 12mm; } .whobox tr:last-child td.gap { height: auto; }
  .say { margin: 0 1.6mm 8mm 0; padding: 4mm 3mm; } .say div + div { margin-top: 0.5mm; }
  .say.double { border: 4px double #000; box-shadow: none; text-align: center; margin-right: 0; }
  .details { margin: 0 1.6mm 8mm 0; width: calc(100% - 1.6mm); box-shadow: 1.6mm 1.6mm 0 #000; } .details th, .details td { border: 1px solid #000; padding: 1.4mm 3mm; text-align: left; overflow-wrap: anywhere; } .details th { width: 31.7%; font-size: 11px; }
  .details .title { width: auto; text-align: center; font-size: 17px; padding: 2.2mm; } .auto { text-align: center; font-style: italic; font-size: 11px; }
  .tight { line-height: 1.3; } .tight p { margin-bottom: 3mm; } .tight .whobox { margin-bottom: 5.5mm; } .tight .whobox th, .tight .whobox td:last-child, .tight .details th, .tight .details td { padding-top: 0.95mm; padding-bottom: 0.95mm; }
  .tight .whobox tr:last-child > * { height: 9.5mm; } .tight .say { margin-bottom: 4.5mm; padding: 2.5mm 3mm; } .tight .details { margin-bottom: 6mm; } .tight .details .title { padding: 1.6mm; }`;
/** Two boxes side by side, with their rows level */
const who = (list) => `<table class="whobox">${list.map(([label, value]) => `<tr><th>${label}</th><td class="gap"></td><td>${show(value)}</td></tr>`).join('')}</table>`;
/** The day in bold, a remark in brackets in italics, capitals at the start of a sentence in bold */
const styled = (text, due) => {
  let html = esc(text);
  if (due) html = html.replace(esc(due), `<b>${esc(due)}</b>`);
  html = html.replace(/^([A-Z][A-Z ]{9,}\.)(?=\s|$)/, '<b>$1</b>');
  return /^\s*\(.*\)\s*$/.test(text) ? `<i>${html}</i>` : html;
};
const say = (p, css) => (p.text.opening ? `<div class="box say ${css}">${p.text.opening.split('\n').filter(Boolean).map((l) => `<div>${styled(l, p.text.due)}</div>`).join('')}</div>` : '');
const paragraphs = (p) => [...p.text.notes, p.text.closing].filter(Boolean).map((n) => `<p>${styled(n, p.text.due)}</p>`).join('');
const details = (title, list) => `<table class="details"><tr><th colspan="2" class="title">${title}</th></tr>${rows(list)}</table>`;
const longDay = (p) => new Date(p.printedOn).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'Asia/Karachi' });

const acceptance = (p, o) => {
  const { order, customer: c, money } = p;
  return doc(`Acceptance Letter ${order.orderCode}`, `${draft(p)}${top(o)}
  <div class="mm tight"><div style="display:flex;justify-content:flex-end;margin-top:5mm">${barcode(order.orderCode)}</div>
  <p>${longDay(p)}</p><p style="margin-bottom:5mm"><b>Ref :</b> ${esc(p.letter?.number)}</p>
  ${p.text.subject ? `<p style="margin-bottom:5mm"><b><u>${esc(p.text.subject)}</u></b></p>` : ''}
  <p style="margin-bottom:0"><b>DEAR VALUED MEMBER,</b></p>
  ${who([['NAME:', c.name], ['CNIC NO.:', c.cnic], ['CONTACT NO.:', c.mobile], ['ADDRESS:', c.address]])}
  ${say(p, 'double')}
  ${details('BOOKING DETAILS', [
    ['FORM NO.', show(order.formNumber)], ['REG NO.', show(order.reference)], ['ORDER NO.', esc(order.orderCode)], ['SECTOR', show(order.block)], ['PLOT TYPE', show(order.orderType)], ['PLOT SIZE', show(order.plotSize)],
    ['BOOKING PRICE', Number(money.price || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })], ['INSTALLMENT PLAN', show(order.paymentPlan)]
  ])}
  ${paragraphs(p)}</div>
  ${p.text.signatory ? signature(p.text.signatory) : '<div class="foot auto">This document is computer generated and does not require any signature or Company’s stamp.</div>'}`, LETTER_CSS);
};

const intimation = (p, o) => {
  const { order, transfer } = p;
  const b = transfer.purchaser;
  const names = [b, ...transfer.joint];
  return doc(`Transfer Intimation ${order.orderCode}`, `${draft(p)}${top(o)}
  <div class="mm"><div style="display:flex;justify-content:space-between;margin-top:22mm"><div><p>${longDay(p)}</p><p><b>Ref :</b> ${esc(p.letter?.number)}</p></div>${QR}</div>
  ${p.text.subject ? `<p><b><u>${esc(p.text.subject)}</u></b></p>` : ''}
  <p style="margin-bottom:0"><b>DEAR VALUED MEMBER,</b></p>
  ${who([['NAME:', names.map((x) => x.name).join(', ')], ['CNIC NO.:', names.map((x) => x.cnic).filter(Boolean).join(', ')], ['CONTACT NO.:', b.mobile], ['ADDRESS:', b.address]])}
  ${say(p, '')}
  ${details('BOOKING/PLOT DETAILS', [
    ['BOOKING NO.', esc(order.orderCode)], order.plotNumber || !order.formNumber ? ['PLOT NO.', tbd(order.plotNumber)] : ['FORM NO.', esc(order.formNumber)], ['PLOT SIZE', show(order.plotSize)],
    ['PLOT TYPE', show(order.orderType)], ['SECTOR', show(order.block)], ['CATEGORY', esc(order.category || 'General')]
  ])}
  ${paragraphs(p)}
  ${signature(p.text.signatory)}
  <p style="margin-top:10mm"><b>CC:</b> ${esc(transfer.seller.name)}</p><p>CNIC No. ${esc(transfer.seller.cnic)}</p></div>`, LETTER_CSS);
};

const heading = (title) => `<div class="plain"><h1>${title}</h1>${residenciaLogo()}</div>`;
const DEPARTMENTS = ['Booking Officer', 'Sales', 'Accounts (payment received and verified)', 'Finance', 'Sales Operations', 'Site Office (plot number)', 'Record Section'];
const CHECKS = ['Booking form', 'CNIC copy', 'Photographs', 'CNIC of next of kin', 'Payment receipt', 'Payment plan', 'Email address', 'Postal address', 'Contact number', 'Agent form', 'Booking confirmation', 'Order approved'];

const processSheet = (p) => {
  const { order, money } = p;
  return doc(`Process Sheet ${order.orderCode}`, `${heading('BOOKING PROCESS APPROVAL')}
  <div class="two"><div><b>Print date:</b> ${today(p)}<br><b>Booking No:</b> ${esc(order.orderCode)}<br><b>Applicant:</b> ${[p.customer.name, ...p.owners.map((w) => w.name)].map(esc).join(', ')}</div>
  <div><b>Booking date:</b> ${paperDay(order.orderDate)}<br><b>Agent:</b> ${show(order.agentName)}<br><b>Form No:</b> ${show(order.formNumber)}</div></div>
  <div class="two">${facts('PAYMENT DETAILS', [
    ['Base Price', whole(money.price + money.discount)], ['Discount', whole(money.discount)], ['Price after discount', whole(money.price)], money.landCost > 0 && ['Additional Land Cost', whole(money.landCost)], ['Category Charges', whole(money.category)], ['Processing Fee', whole(money.processing)], ['Payment Plan', planText(p)],
    ['Installments', p.plan.count || ''], ['Amount received', whole(money.received)]
  ])}
  ${facts('PLOT DETAILS', [['Sector', show(order.block)], ['Plot Size', show(order.plotSize)], ['Street No.', tbd(order.street)], ['Plot No.', tbd(order.plotNumber)], ['Type', show(order.orderType)], ['Category', tbd(order.category)]])}</div>
  ${DEPARTMENTS.map((d) => `<div class="dep"><b>${d}</b><span>Date:</span></div>`).join('')}
  <h2>CHECKLIST</h2><div class="checks">${CHECKS.map((c) => `<div><i></i>${c}</div>`).join('')}</div>
  <div class="dep"><b>Remarks</b></div>`, `
  .dep { border-bottom: 1.4px solid #000; padding-top: 7.5mm; display: flex; justify-content: space-between; } .dep span { width: 55mm; }
  .checks { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 2.2mm; } .checks i { display: inline-block; width: 4mm; height: 4mm; border: 1.3px solid #000; margin-right: 2.5mm; vertical-align: -0.8mm; }`);
};

const application = (p) => {
  const { order, customer: c, money } = p;
  const kin = c.nextOfKin || {};
  return doc(`Booking Form ${order.orderCode}`, `${heading('BOOKING APPLICATION FORM')}
  <div class="line"><div><b>Form No:</b> ${show(order.formNumber)}<br><b>Booking No:</b> ${esc(order.orderCode)}<br><b>Booking date:</b> ${paperDay(order.orderDate)}</div><div class="photo">Photograph</div></div>
  ${facts('APPLICANT', [['Name', show(c.name)], ['Father / husband name', show(c.relationName)], ['CNIC No.', show(c.cnic)], ['Mobile', show(c.mobile)], ['Phone', show(c.landline)], ['Email', show(c.email)], ['Address', show(c.address)], p.owners.length > 0 && ['Joint owners', p.owners.map((w) => `${esc(w.name)} (${esc(w.cnic)})`).join('<br>')]])}
  ${facts('NEXT OF KIN', [['Name', show(kin.name)], ['Relation', show(kin.relation)], ['CNIC No.', show(kin.cnic)], ['Mobile', show(kin.mobile)]])}
  ${facts('PLOT AND PAYMENT', [['Sector', show(order.block)], ['Plot size and type', [order.plotSize, order.orderType].filter(Boolean).map(esc).join(', ')], ['Plot No.', tbd(order.plotNumber)], ['Price', rs(money.price)], ['Down payment', rs(money.downPayment)], ['Payment plan', planText(p)], ['Agent', show(order.agentName)]])}
  <p>I confirm that the information given above is correct.</p>
  <div class="sign"><div>Applicant's signature</div><div>For Taj Residencia</div></div>`, '.photo { width: 30mm; height: 34mm; border: 1px solid #000; display: flex; align-items: center; justify-content: center; color: #666; } .facts { margin: 2mm 0 3mm; } .facts th, .facts td { padding: 1mm 2mm; }');
};

const paymentPlan = (p) => {
  const { order, money } = p;
  const total = (key) => whole(p.schedule.reduce((s, i) => s + i[key], 0));
  let n = 0;
  return doc(`Payment Plan ${order.orderCode}`, `${heading('PAYMENT PLAN')}
  <div class="two">${facts('', [['Booking No.', esc(order.orderCode)], ['Customer', show(p.customer.name)], ['Booking date', paperDay(order.orderDate)], ['Payment plan', planText(p)]])}
  ${facts('', [['Sector', show(order.block)], ['Plot', `${tbd(order.plotNumber)} / ${esc(order.plotSize)}`], ['Price', rs(money.price)], ['Category charges', rs(money.category)]])}</div>
  <table class="list"><thead><tr><th>Payment</th><th>Due date</th><th class="num">Amount</th><th class="num">Discount</th><th class="num">Paid</th><th class="num">Balance</th></tr></thead><tbody>
  ${p.schedule.map((i) => { if (i.type === 'Principal') n += 1; return `<tr><td>${i.type === 'Principal' ? `Installment No. ${n}` : esc(i.type === 'Feature Price' ? 'Category Charges' : i.type)}</td><td>${paperDay(i.dueDate)}</td><td class="num">${whole(i.amount)}</td><td class="num">${whole(i.discount)}</td><td class="num">${whole(i.paid)}</td><td class="num">${whole(i.balance)}</td></tr>`; }).join('') || '<tr><td colspan="6">No installments.</td></tr>'}
  <tr class="total"><td colspan="2">Total</td><td class="num">${total('amount')}</td><td class="num">${total('discount')}</td><td class="num">${total('paid')}</td><td class="num">${total('balance')}</td></tr></tbody></table>`);
};

const plotHistory = (p) => {
  const { order } = p;
  return doc(`Plot History ${order.orderCode}`, `${heading('PLOT HISTORY')}
  ${facts('', [['Booking No.', esc(order.orderCode)], ['Customer', show(p.customer.name)], ['Booking date', paperDay(order.orderDate)], ['Plot now', [tbd(order.plotNumber), esc(order.block), esc(order.plotSize), esc(order.category)].filter(Boolean).join(', ')]])}
  <table class="list"><thead><tr><th>Date</th><th>Old plot</th><th>Old sector</th><th>Old category</th><th>New plot</th><th>New sector</th><th>New category</th><th>Changed by</th></tr></thead><tbody>
  ${p.plots.map((c) => `<tr><td>${madeOn(c.at)}</td>${[c.before.plot, c.before.sector, c.before.category, c.after.plot, c.after.sector, c.after.category, c.byName].map((v) => `<td>${esc(v) || '—'}</td>`).join('')}</tr>`).join('') || '<tr><td colspan="8">The plot of this order was never changed.</td></tr>'}</tbody></table>`);
};

const transferForm = (p) => {
  const { order, transfer: t } = p;
  const person = (title, x, joint = []) => facts(title, [['Name', show(x.name)], ['CNIC No.', show(x.cnic)], ['Mobile', show(x.mobile)], ['Address', show(x.address)], joint.length > 0 && ['Joint with', joint.map((j) => `${esc(j.name)} (${esc(j.cnic)})`).join('<br>')]]);
  const picture = (kind, label) => `<div class="photo">${p.pictures?.[kind] ? `<img src="${p.pictures[kind]}" alt="">` : label}</div>`;
  return doc(`Transfer Form ${order.orderCode}`, `${heading('TRANSFER FORM')}
  <div class="two">${facts('', [['Transfer ID', t.id], ['Type', esc(t.type)], ['Date', t.date ? madeOn(t.date) : ''], ['Fee', rs(t.fee)], ['Tax', show(t.taxNote)]])}
  ${facts('', [['Booking No.', esc(order.orderCode)], ['Plot', `${tbd(order.plotNumber)} / ${esc(order.plotSize)}`], ['Sector', show(order.block)], ['Plot type', show(order.orderType)], ['Received on the order', rs(p.money.received)]])}</div>
  <div class="two">${person('SELLER', t.seller)}${person('PURCHASER', t.purchaser, t.joint)}</div>
  <div class="photos">${picture('seller', 'Seller')}${picture('purchaser', 'Purchaser')}${picture('combined', 'Seller and purchaser')}</div>
  ${t.notes ? `<p>${esc(t.notes)}</p>` : ''}
  <div class="sign"><div>Seller</div><div>Purchaser</div></div><div class="sign"><div>Witness</div><div>Transfer Officer</div></div>`, `
  .photos { display: flex; justify-content: space-around; margin: 4mm 0; } .photo { width: 42mm; height: 46mm; border: 1px solid #000; display: flex; align-items: center; justify-content: center; color: #666; } .photo img { max-width: 100%; max-height: 100%; }`);
};

const PAPERS = { booking, acceptance, intimation, process: processSheet, application, plan: paymentPlan, plots: plotHistory, transfer: transferForm };
export const letterHtml = (p, options = {}) => PAPERS[p.kind](p, options);
export const printLetter = (p, options) => printPaper(letterHtml(p, options));

/** One bank deposit of a customer with everything it paid */
export const depositHtml = (r) => {
  const c = r.customer || {};
  return doc(`Customer Deposit ${r.number}`, `${heading('CUSTOMER DEPOSIT DETAIL')}
  <div class="two">${facts('CUSTOMER', [['Name', show(c.name)], ['Code', show(c.code)], ['Mobile', show(c.mobile)], ['Email', show(c.email)]])}
  ${facts('DEPOSIT', [['Deposit No.', esc(r.number)], ['Instrument', show(r.instrument)], ['Bank', show(r.bank)], ['Bank reference', show(r.bankReference)], ['Sequence No.', show(r.bankSequence)], ['Deposit date', paperDay(r.depositDate)], ['Credit date', paperDay(r.creditDate)]])}</div>
  <table class="list"><thead><tr><th>Booking No.</th><th>Voucher</th><th>Paid for</th><th>Entered by</th><th>Entered on</th><th class="num">Amount</th></tr></thead><tbody>
  ${r.lines.map((l) => `<tr><td>${esc(l.orderNumber)}</td><td>${esc(l.voucherCode)}</td><td>${esc(l.type)}</td><td>${esc(l.byName)}</td><td>${madeOn(l.at)}</td><td class="num">${whole((l.amount || 0) + (l.surcharge || 0))}</td></tr>`).join('') || '<tr><td colspan="6">Nothing has been paid from this deposit yet.</td></tr>'}
  <tr class="total"><td colspan="5">Deposit</td><td class="num">${whole(r.amount)}</td></tr><tr class="total"><td colspan="5">Applied</td><td class="num">${whole(r.applied)}</td></tr><tr class="total"><td colspan="5">Remaining</td><td class="num">${whole(r.left)}</td></tr></tbody></table>`);
};
export const printDeposit = (r) => printPaper(depositHtml(r));

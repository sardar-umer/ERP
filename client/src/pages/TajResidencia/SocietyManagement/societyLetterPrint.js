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
    ['Booking Price', rs(money.price)], ['Category Charges', rs(money.category)], ['Processing Fee', rs(money.processing)], money.less > 0 && ['Installment Discount', rs(money.less)], ['Total Cost', rs(money.total)],
    ['Received Amount', rs(money.received)], ['Outstanding Amount', rs(money.outstanding)], ['Payment Plan', planText(p)]
  ])}
  ${numbered(p.text.notes)}
  ${p.text.closing ? `<p style="margin-top:3mm">${esc(p.text.closing)}</p>` : ''}${signature(p.text.signatory)}`);
};

const acceptance = (p, o) => {
  const { order, customer: c, money } = p;
  return doc(`Acceptance Letter ${order.orderCode}`, `${draft(p)}${top(o)}
  <div class="line"><div><b>Booking No:</b> ${esc(order.orderCode)}</div><div><b>Date:</b> ${today(p)}</div></div>
  <div class="line"><div><b>Ref No:</b> ${esc(p.letter?.number)}</div></div>
  ${p.text.subject ? `<p><b>${esc(p.text.subject)}</b></p>` : ''}${p.text.opening ? `<p>${esc(p.text.opening)}</p>` : ''}
  <h2>APPLICANT'S DETAILS</h2>
  ${facts('', [['Name', show(c.name)], ['CNIC No.', show(c.cnic)], ['Contact No.', show(c.mobile)], ['Address', show(c.address)]])}
  ${facts('BOOKING DETAILS', [
    ['Form No.', show(order.formNumber)], ['Plot No.', tbd(order.plotNumber)], ['Street No.', tbd(order.street)], ['Sector', show(order.block)], ['Plot Type', show(order.orderType)], ['Plot Size', show(order.plotSize)],
    ['Booking Price', rs(money.price)], ['Installment Plan', planText(p)]
  ])}
  ${numbered(p.text.notes)}
  ${p.text.closing ? `<p style="margin-top:3mm">${esc(p.text.closing)}</p>` : ''}${signature(p.text.signatory || 'Applicant\'s signature')}`);
};

const intimation = (p, o) => {
  const { order, transfer } = p;
  const b = transfer.purchaser;
  return doc(`Transfer Intimation ${order.orderCode}`, `${draft(p)}${top(o)}
  <div class="line"><div><b>Ref: ${esc(p.letter?.number)}</b></div><div>${today(p)}</div></div>
  <div style="margin-bottom:5mm"><b>${esc(b.name)}</b>${transfer.joint.map((j) => `<br><b>${esc(j.name)}</b> (${esc(j.cnic)})`).join('')}<br>CNIC No. ${esc(b.cnic)}<br>${b.address ? `${esc(b.address)}<br>` : ''}${esc(b.mobile)}</div>
  <p><b>Subject: ${esc(p.text.subject)}</b></p>
  <p>Dear Sir / Madam,</p>
  <p>${esc(p.text.opening)}</p>
  ${facts('', [
    ['Booking Number', esc(order.orderCode)], ['Plot No.', order.plotNumber ? esc(order.plotNumber) : `TBD${order.formNumber ? ` (Form No. ${esc(order.formNumber)})` : ''}`], ['Plot Size', show(order.plotSize)], ['Sector', show(order.block)],
    ['Type', show(order.orderType)], ['Category', esc(order.category || 'General')], ['Transferred from', `${esc(transfer.seller.name)}${transfer.seller.cnic ? `, CNIC No. ${esc(transfer.seller.cnic)}` : ''}`]
  ])}
  ${numbered(p.text.notes)}
  ${p.text.closing ? `<p>${esc(p.text.closing)}</p>` : ''}
  ${signature(p.text.signatory)}`);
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
    ['Base Price', whole(money.price + money.discount)], ['Discount', whole(money.discount)], ['Price after discount', whole(money.price)], ['Category Charges', whole(money.category)], ['Processing Fee', whole(money.processing)], ['Payment Plan', planText(p)],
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

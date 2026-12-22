/**
 * Letters and papers of a society order: booking confirmation, acceptance, transfer intimation (numbered and kept in a
 * register) and process sheet, application form, payment plan, plot history and transfer form (without a number).
 */
const crypto = require('crypto');
const Letter = require('../models/tajResidencia/TajSocietyLetter');
const Text = require('../models/tajResidencia/TajSocietyLetterText');
const Order = require('../models/tajResidencia/TajSocietyOrder');
const Customer = require('../models/tajResidencia/TajSocietyCustomer');
const Transfer = require('../models/tajResidencia/TajSocietyTransfer');
const History = require('../models/tajResidencia/TajSocietyHistory');
const Plot = require('../models/tajResidencia/TajSocietyPlot');
const { TajSocietyArchiveTable: Table, TajSocietyArchiveRow: Row } = require('../models/tajResidencia/TajSocietyArchive');
const change = require('./tajSocietyChange');
const bookings = require('./tajSocietyBookings');
const { addressOf } = require('./tajSocietyCustomers');
const { getOrderDetail } = require('./tajSocietyOrderDetail');
const { CLOSED } = require('./tajSocietyChargeTypes');
const { paymentsInTovus } = require('./tajSocietyMaster');
const { takeOver, timeOf } = require('./tajSocietyTakeOver');
const { refuse, money, words, longText, line, escapeRegex, mustBeOn, pageOf, nameOf } = require('./tajSocietyCommon');

const TYPES = { booking: 'Booking Confirmation', acceptance: 'Acceptance Letter', intimation: 'Transfer Intimation' };

// ─── The sentences ───

// `sure`: these are the words of the Taj ERP's own letters. A letter without it must be confirmed once before it gets a number
const DEFAULTS = {
  booking: {
    sure: true, subject: '', signatory: '',
    opening: 'The Management through this letter welcomes you on becoming part of Taj Residencia family and pleased to confirm your booking as per the details given below.',
    notes: [
      'The allottee shall be liable to pay whatsoever taxes as and when imposed by any competent authority under the law.',
      'Payment Schedule of upcoming installments is attached.',
      'To avoid any LPS, you are requested to pay the installments within the prescribed date.',
      'The price of Bookings in Cosmos, Blue Bell, Lotus & Lotus (Executive) is exclusive of development & category charges.'
    ].join('\n'),
    closing: 'Assuring you of our best services at all times.'
  },
  // {size} = plot size, {date} = due date of the down payment that is still open; a line with an unknown {date} is left out
  acceptance: {
    sure: true, signatory: '',
    subject: 'APPLICATION ACCEPTANCE AND CALL FOR REMAINING PAYMENT FOR PLOT BOOKING (SIZE {size})',
    opening: [
      'The Management of Taj Residencia through this letter welcomes you on becoming part of the Taj Residencia and pleased to inform you that your application as per the details given below has been accepted for further process.',
      'You are requested to deposit the remaining downpayment by {date}',
      '(Challan Form of remaining payment is enclosed / attached)'
    ].join('\n'),
    notes: [
      'Booking price is exclusive of development and category charges.',
      'The allottee shall be liable to pay whatsoever taxes as and when imposed by any government organization or competent authority under the law.',
      'THIS IS NOT A BOOKING CONFIRMATION. Confirmation letter shall be issued in due course subject to clearance of remaining downpayment within stipulated time period.',
      'This booking shall be non-transferable for a period of 1 year, subject to terms and conditions signed by applicant at the time of booking application.'
    ].join('\n'),
    closing: 'Assuring you of our best services at all times.'
  },
  intimation: {
    sure: true, subject: '', signatory: '',
    opening: 'Please refer to transfer case for below mentioned booking/plot details. We would like to notify, that the booking/plot as per the details below has been transferred in your name with all rights, deposits and liabilities.',
    notes: 'Any inconsistency subsequently observed in documents, dues, installments and additional charges etc, shall be made good by purchaser or his/her legal heirs.',
    closing: 'Thank you for your trust in our project.'
  }
};
// On the small villas this sentence takes the place of the fourth note of a booking confirmation
const VILLA_SIZE = /apna\s*g[h]?ar|gulshan\s*villa/i;
const VILLA_NOTE = 'The price of Booking is exclusive of category and utility connection charges.';
const PARTS = ['subject', 'opening', 'notes', 'closing', 'signatory'];

const textOfType = async (type) => {
  const saved = await Text.findById(type).lean();
  const { sure, ...own } = DEFAULTS[type];
  return { type, name: TYPES[type], ...own, ...(saved ? Object.fromEntries(PARTS.map((k) => [k, saved[k]])) : {}), confirmed: sure || Boolean(saved), log: saved?.log || [], rev: saved?.rev || 0 };
};
const texts = async () => ({ on: paymentsInTovus(), texts: await Promise.all(Object.keys(TYPES).map(textOfType)) });
const saveText = async (type, body, user) => {
  if (!Object.hasOwn(TYPES, type)) throw refuse(404, 'This letter does not exist');
  const now = await textOfType(type);
  if (Number(body?.rev || 0) !== now.rev) throw refuse(409, 'Somebody else changed this wording meanwhile. Open it again.');
  const set = Object.fromEntries(PARTS.map((k) => [k, longText(body[k], k === 'notes' ? 3000 : 1000)]));
  if (!set.opening && !set.notes) throw refuse(400, 'Write the sentence or the notes of the letter');
  const changed = PARTS.filter((k) => set[k] !== now[k]);
  const entry = line(user, changed.length ? `Changed: ${changed.map((k) => `${k} was "${now[k]}"`).join('; ')}` : 'Confirmed as it is');
  try {
    const saved = now.rev ? await Text.findOneAndUpdate({ _id: type, rev: now.rev }, { $set: set, $push: { log: entry }, $inc: { rev: 1 } }).lean() : await Text.create({ _id: type, ...set, log: [entry], rev: 1 });
    if (!saved) throw refuse(409, 'Somebody else changed this wording meanwhile. Open it again.');
  } catch (err) {
    throw err.code === 11000 ? refuse(409, 'Somebody else changed this wording meanwhile. Open it again.') : err;
  }
  return textOfType(type);
};

// ─── What is on the papers ───

// Parts of the price that are on installments; "Feature Price" = category charges
const PLAN_TYPES = [
  'Principal', 'Down Payment', 'Lumsum', 'Yearly Payment', 'Confirmation', 'On Posession', '3 Months After Posession', '6 Months After Possession', 'Annual Balloon Payment'
];
const LAND = ['Extra Land Charges', 'Additional Land Cost'];

const priceOf = (d) => {
  const sum = (types, key) => money(d.installments.filter((i) => types.includes(i.type)).reduce((s, i) => s + (i[key] || 0), 0));
  const feature = sum(['Feature Price'], 'amount');
  const category = feature || money(d.categoryCharges);
  // Some orders have the category charges inside their sale price, some on top of it: their installments tell which
  const inside = category > 0 && Math.abs(sum(PLAN_TYPES, 'amount') + feature - d.salePrice) < 5;
  // The Taj ERP's booking price has the extra land charges in it, but not the additional land cost: that one is shown by itself
  const price = money(d.salePrice - (inside ? category : 0) + sum(['Extra Land Charges'], 'amount'));
  const landCost = sum(['Additional Land Cost'], 'amount');
  const processing = sum(['Processing Fee'], 'amount') || money(d.processingFee);
  const counted = [...PLAN_TYPES, ...LAND, 'Feature Price', 'Processing Fee'];
  const less = sum(counted, 'discount');
  const total = money(price + landCost + category + processing - less);
  const received = sum(counted, 'paid');
  return {
    listPrice: d.listPrice, discount: d.discount, salePrice: d.salePrice, price, landCost, category, processing, less, total, received, outstanding: Math.max(0, money(total - received)), downPayment: d.downPayment
  };
};

const readOrder = async (v) => {
  const order = await Order.findOne({ orderNumber: Number(v) || 0, removedFromTajAt: null }).lean();
  if (!order) throw refuse(404, 'This sales order is not in Tovus');
  return order;
};

const paperOrder = async (order) => {
  const [{ detail }, customer, { owners }] = await Promise.all([
    getOrderDetail(order.orderNumber),
    Customer.findOne({ code: order.customerCode, cnicDigits: order.cnicDigits }).select('tajId code cnicDigits email mobile landline relationName peopleAt addresses').lean(),
    bookings.owners(order.orderNumber)
  ]);
  const plan = detail.installments.filter((i) => PLAN_TYPES.includes(i.type) && i.type !== 'Down Payment');
  return {
    order: {
      orderNumber: order.orderNumber, orderCode: order.orderCode, status: order.status, orderDate: order.orderDate, block: order.block, plotSize: order.plotSize, plotNumber: order.plotNumber,
      orderType: order.orderType, paymentPlan: order.paymentPlan, agentName: order.agentName, street: detail.plotStreet, category: detail.plotCategory,
      formNumber: detail.formNumber, reference: detail.referenceNumber, enteredBy: detail.enteredBy, comments: detail.comments
    },
    customer: {
      name: order.customerName, code: order.customerCode, cnic: order.cnic, mobile: detail.mobile || customer?.mobile || '', landline: customer?.landline || '', email: customer?.email || '',
      relationName: customer?.relationName || '', address: await addressOf(customer || { code: order.customerCode, cnicDigits: order.cnicDigits }), nextOfKin: detail.nextOfKin || null
    },
    owners: owners.map((o) => ({ name: o.name, cnic: o.cnic, mobile: o.mobile })),
    money: priceOf(detail),
    plan: { count: plan.length, amount: plan.find((i) => i.type === 'Principal')?.amount || detail.installmentAmount || 0 },
    detail
  };
};

const scheduleOf = (detail) => detail.installments
  .filter((i) => [...PLAN_TYPES, ...LAND, 'Feature Price', 'Processing Fee'].includes(i.type))
  .map((i) => ({ type: i.type, dueDate: i.dueDate, amount: i.amount, discount: i.discount || 0, paid: i.paid || 0, balance: money(i.balance - (i.discount || 0)) }));

/** The order's plots, oldest change first: the Taj ERP's log and what was changed in Tovus */
const tagTable = () => Table.findOne({ name: 'IERP.TBL_INV_ItemTagLog' }).select('name run').lean();
const namesOfUsers = async (ids) => {
  const table = await Table.findOne({ name: 'MERPUMS.RefUser' }).select('name run').lean();
  const rows = table && ids.length ? await Row.find({ t: table.name, run: table.run, 'data.ID': { $in: ids } }).select('data.ID data.DisplayName').lean() : [];
  return new Map(rows.map((r) => [r.data.ID, r.data.DisplayName]));
};
const plotsByCode = async (codes) => {
  const map = new Map();
  (await Plot.find({ itemCode: { $in: codes } }).select('itemCode plotNumber sector street category size').sort({ isActive: 1 }).lean()).forEach((p) => map.set(p.itemCode, p));
  return map;
};
const tagChanges = async (rows) => {
  const code = (v) => String(v || '').trim();
  const [plots, users] = await Promise.all([
    plotsByCode([...new Set(rows.flatMap((r) => [code(r.OldItemCode), code(r.NewItemCode)]).filter(Boolean))]), namesOfUsers([...new Set(rows.map((r) => r.CreatedByUserID))])
  ]);
  const plot = (v) => { const p = plots.get(code(v)); return code(v) ? { plot: p?.plotNumber || code(v), sector: p?.sector || '', category: p?.category || '' } : { plot: '', sector: '', category: '' }; };
  return rows.map((r) => ({ orderNumber: Number(r.OrderCode) || null, at: timeOf(r.CreatedDateTime), byName: users.get(r.CreatedByUserID) || '', before: plot(r.OldItemCode), after: plot(r.NewItemCode), note: '' }));
};
/** Changes of plots in Tovus, from the orders' own log: "Plot: 12, Lily → 14, Tulip" */
const ownPlotChanges = (order) => (order.editLog || []).filter((l) => /^Plot[ :]/.test(l.note || '')).map((l) => {
  const [, before = '', after = ''] = /^Plot: (.*?) → (.*)$/.exec(l.note) || [];
  const taken = /^Plot (.*) taken off$/.exec(l.note)?.[1] || '';
  const split = (v) => { const [plot = '', ...sector] = v.split(', '); return { plot: plot === 'none' ? '' : plot, sector: sector.join(', '), category: '' }; };
  return { orderNumber: order.orderNumber, at: l.at, byName: l.byName, before: split(taken || before), after: split(after), note: l.reason || '' };
});
const plotHistory = async (order) => {
  const table = await tagTable();
  const rows = table ? (await Row.find({ refs: `o:${order.orderNumber}`, t: table.name, run: table.run }).select('data').sort({ n: 1 }).lean()).map((r) => r.data) : [];
  return [...await tagChanges(rows), ...ownPlotChanges(order)].sort((a, b) => (a.at || 0) - (b.at || 0));
};

/** A transfer kept in Tovus or, when it was finished before, in the Taj ERP's records */
const readTransfer = async (v) => {
  const tajId = Number(v) || 0;
  const t = await Transfer.findOne({ tajId }).lean();
  // Until the switch-over a transfer that left the list is only "no longer open" here; how it ended is in the records
  if (t && (paymentsInTovus() ? t.state || !t.removedFromTajAt : !t.removedFromTajAt)) {
    return {
      id: tajId, orderNumber: t.orderNumber, type: t.typeName, date: t.transferDate || t.createdAt, seller: t.seller, purchaser: t.purchaser, joint: t.jointPurchasers || [], fee: t.fee, feePaid: t.feePaid,
      taxNote: t.taxNote, notes: t.notes, through: t.through, isSpecial: t.isSpecial, done: t.state === 'finished', cancelled: ['cancelled', 'cancelling', 'converted'].includes(t.state),
      photos: Object.keys(t.photos || {}).filter((k) => t.photos[k]?.id), enteredBy: t.createdByName
    };
  }
  const h = await History.findOne({ kind: 'transfer', tajId }).lean();
  if (!h) throw refuse(404, 'This transfer is not in Tovus');
  const person = (role) => h.people.find((p) => p.role === role) || { name: '', cnic: '', mobile: '', code: '' };
  return {
    id: tajId, orderNumber: Number(h.orders[0]) || 0, type: h.type.replace(/ \(special\)$/, ''), date: h.date, seller: person('Seller'), purchaser: person('Purchaser'), joint: [], fee: h.amount || 0, feePaid: null,
    taxNote: '', notes: h.text, through: '', isSpecial: / \(special\)$/.test(h.type), done: h.status === 'Completed', cancelled: h.status === 'Rejected', photos: [], enteredBy: h.recordedBy
  };
};
const withAddress = async (person) => {
  const c = await Customer.findOne({ code: person.code, ...(person.cnic ? { cnicDigits: String(person.cnic).replace(/\D/g, '') } : {}) }).select('tajId code cnicDigits mobile peopleAt addresses').lean();
  return { name: person.name || '', code: person.code || '', cnic: person.cnic || '', mobile: person.mobile || c?.mobile || '', address: c ? await addressOf(c) : '' };
};

// ─── The register ───

const prepare = () => takeOver('letters', {
  table: 'TBL_CRM_RefOrderLetter', Model: Letter,
  make: async () => (await History.find({ kind: 'letter', deletedInTaj: { $ne: true }, number: { $ne: '' } }).lean()).map((h) => ({
    filter: { tajId: h.tajId },
    set: {
      type: h.type === 'Transfer Intimation' ? 'intimation' : 'booking', number: h.number, orderNumber: Number(h.orders?.[0]) || null,
      transferId: h.type === 'Transfer Intimation' ? Number(h.number.split('/')[0]) || null : null, customerName: h.people?.[0]?.name || '', cnic: h.people?.[0]?.cnic || '', issuedAt: h.date, byName: h.recordedBy
    }
  }))
});

// As in the Taj ERP, the acceptance and the booking confirmation of an order have the same number
const existing = async (type, orderNumber, transferId) => Letter.findOne({ orderNumber, ...(type === 'intimation' ? { type, transferId } : { type: { $in: ['booking', 'acceptance'] } }) }).sort({ issuedAt: -1, _id: -1 }).lean();
const letterView = (l) => (l ? { number: l.number, issuedAt: l.issuedAt, byName: l.byName, inTaj: Boolean(l.tajId) } : null);

const ORDER_PAPERS = ['booking', 'acceptance', 'application', 'process', 'plan', 'plots'];

/** Everything a paper shows. id: order number, or the transfer's ID for `intimation` and `transfer` */
const paper = async (kind, id) => {
  await prepare();
  const forTransfer = ['intimation', 'transfer'].includes(kind);
  if (!forTransfer && !ORDER_PAPERS.includes(kind)) throw refuse(404, 'This paper does not exist');
  const transfer = forTransfer ? await readTransfer(id) : null;
  const order = await readOrder(transfer ? transfer.orderNumber : id);
  const { detail, ...data } = await paperOrder(order);
  const out = { kind, on: paymentsInTovus(), ...data, printedOn: new Date() };
  if (transfer) out.transfer = { ...transfer, seller: await withAddress(transfer.seller), purchaser: await withAddress(transfer.purchaser) };
  if (kind === 'plan') out.schedule = scheduleOf(detail);
  if (kind === 'plots') out.plots = await plotHistory(order);
  if (TYPES[kind]) {
    const text = await textOfType(kind);
    const notes = text.notes.split('\n').map((n) => n.trim()).filter(Boolean);
    // Not on the villas; and the small ones have their own fourth note
    if (kind === 'booking' && order.block === 'Taj Villas') notes.length = 0;
    else if (kind === 'booking' && VILLA_SIZE.test(order.plotSize)) {
      const k = notes.findIndex((n) => /^The price of Bookings? in /i.test(n));
      if (k >= 0) notes[k] = VILLA_NOTE;
    }
    // The day the open part of the down payment is due
    const open = detail.installments.filter((i) => i.type === 'Down Payment' && i.balance - (i.discount || 0) > 0 && i.dueDate).map((i) => new Date(i.dueDate));
    const due = open.length ? new Date(Math.max(...open)).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '';
    if (kind === 'acceptance') out.downPaymentOpen = Boolean(due);
    const fill = (v) => v.replace(/\{size\}/g, () => order.plotSize || '').replace(/\{date\}/g, () => due);
    // Without an open down payment nothing is asked for: neither the sentence nor the remark in brackets under it
    const asks = /\{date\}/.test(text.opening);
    const opening = text.opening.split('\n').filter((l) => due || !asks || !(/\{date\}/.test(l) || /^\s*\(.*\)\s*$/.test(l))).join('\n');
    out.text = { subject: fill(text.subject), opening: fill(opening), due, notes: notes.map(fill), closing: text.closing, signatory: text.signatory, confirmed: text.confirmed };
    out.letter = letterView(await existing(kind, order.orderNumber, transfer?.id));
  }
  return out;
};

/** The letter with its number: the one it has, or a new one */
const issue = async (body, user) => {
  const type = words(body?.type);
  if (!Object.hasOwn(TYPES, type)) throw refuse(400, 'Choose the letter');
  const data = await paper(type, body.id);
  const { order, transfer } = data;
  const old = await existing(type, order.orderNumber, transfer?.id);
  if (old) {
    if (paymentsInTovus()) await change(Letter, { _id: old._id }, (l) => ({ log: [...(l.log || []), line(user, 'Printed again')] }));
    return { ...data, letter: letterView(old), again: true };
  }
  mustBeOn('New letters are');
  if (!data.text.confirmed) throw refuse(409, `The wording of the ${TYPES[type]} has not been confirmed yet. An administrator does that on the Letters page, under Wording.`);
  if (type === 'intimation') {
    if (!transfer.done) throw refuse(409, transfer.cancelled ? 'This transfer was cancelled' : 'The letter is given when the transfer is finished');
  } else if (CLOSED.includes(order.status)) throw refuse(409, `Order ${order.orderCode} is "${order.status}": it gets no new letter`);
  const key = type === 'intimation' ? `${type}:${transfer.id}` : `booking:${order.orderNumber}`;
  const person = transfer?.purchaser || data.customer;
  for (let tries = 0; tries < 5; tries += 1) {
    const eight = 10000000 + crypto.randomInt(90000000);
    const number = type === 'intimation' ? `${transfer.id}/${eight}/${order.orderNumber}/${new Date().getFullYear()}` : String(eight);
    // eslint-disable-next-line no-await-in-loop
    if (await Letter.exists({ number })) continue;
    try {
      // eslint-disable-next-line no-await-in-loop
      const made = await Letter.create({
        key, type, number, orderNumber: order.orderNumber, transferId: transfer?.id || null, customerName: person.name, cnic: person.cnic, issuedAt: new Date(), byName: nameOf(user), log: [line(user, 'Issued')], rev: 1
      });
      return { ...data, letter: letterView(made), again: false };
    } catch (err) {
      if (err.code !== 11000) throw err;
      // eslint-disable-next-line no-await-in-loop
      const other = await existing(type, order.orderNumber, transfer?.id); // two people at the same moment
      if (other) return { ...data, letter: letterView(other), again: true };
    }
  }
  throw refuse(409, 'Could not get a letter number. Try again.');
};

const list = async (q) => {
  await prepare();
  const { page, limit } = pageOf(q);
  const and = [];
  if (Object.hasOwn(TYPES, words(q.type))) and.push({ type: words(q.type) });
  const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(words(v)) ? new Date(`${words(v)}T00:00:00+05:00`) : null);
  const from = day(q.from); const to = day(q.to);
  if (from) and.push({ issuedAt: { $gte: from } });
  if (to) and.push({ issuedAt: { $lt: new Date(to.getTime() + 864e5) } });
  const search = words(q.search);
  if (search) {
    const match = { $regex: `^${escapeRegex(search)}`, $options: 'i' };
    and.push({ $or: [{ number: match }, ...(/^\d+$/.test(search) ? [{ orderNumber: Number(search) }] : []), { customerName: { $regex: escapeRegex(search), $options: 'i' } }, { cnic: match }] });
  }
  const filter = and.length ? { $and: and } : {};
  const [rows, total] = await Promise.all([Letter.find(filter).select('-key -__v').sort({ issuedAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(), Letter.countDocuments(filter)]);
  return { on: paymentsInTovus(), types: Object.entries(TYPES).map(([value, label]) => ({ value, label })), rows, total, page, limit };
};

module.exports = { list, paper, issue, texts, saveText, tagTable, tagChanges, ownPlotChanges, readOrder, PLAN_TYPES, prepare };

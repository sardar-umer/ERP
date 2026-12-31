/**
 * Credit notes, as on the Taj ERP's Credit Notes page. Buyback: what is paid + premium (- deduction) of each order, and the
 * dealer's commission. Sales commission and general: a percentage of the sale price + premium (- deduction).
 * The note is a paper: the money itself is received in Bank Deposits, in the bank "Credit Notes" or "Rebate-NC", as before.
 */
const ExcelJS = require('exceljs');
const Note = require('../models/tajResidencia/TajSocietyCreditNote');
const Order = require('../models/tajResidencia/TajSocietyOrder');
const OrderDetail = require('../models/tajResidencia/TajSocietyOrderDetail');
const change = require('./tajSocietyChange');
const nextNumbers = require('./tajSocietyNumbers');
const { commissionOf } = require('./tajSocietyAgents');
const { withFile, readFile } = require('./tajSocietyApprovals');
const { paymentsInTovus } = require('./tajSocietyMaster');
const { NOT_IN_DUES } = require('./tajSocietyChargeTypes');
const { todayInPakistan } = require('./tajSocietyOrderDetail');
const { takeOver, rowsOf, timeOf, dayOf, textOf } = require('./tajSocietyTakeOver');
const { refuse, money, rs, words, longText, isId, isoDay, line, escapeRegex, mustBeOn, readDay, readNumber, readReason, changesOf, pageOf, nameOf } = require('./tajSocietyCommon');

const TYPES = ['Sales Commission', 'Buyback', 'General'];
const COMMISSIONS = ['Full Commission', 'Partial Commission'];
const DEFAULT_LIMIT = 5; // %, when the agent has none
const MAX_LINES = 200;
const isBuyback = (n) => n.type === 'Buyback';
const percentText = (v) => `${Number((Number(v) || 0).toFixed(4))}%`;

const prepare = () => takeOver('credit-notes', {
  table: 'TBL_CRM_CreditNote', Model: Note,
  make: async () => {
    const [notes, items] = await Promise.all([rowsOf('TBL_CRM_CreditNote'), rowsOf('TBL_CRM_CreditNoteItem')]);
    const linesOf = new Map();
    items.filter((i) => i.IsActive).forEach((i) => linesOf.set(i.CreditNoteID, [...(linesOf.get(i.CreditNoteID) || []), i])); // the others are old versions
    const orders = new Map((await Order.find({ orderCode: { $in: [...new Set(items.map((i) => textOf(i.OrderCode)))] } }).select('orderNumber orderCode customerName block agentName').lean()).map((o) => [o.orderCode, o]));
    return notes.map((n) => {
      const type = n.IsBuyback || /^buy/i.test(n.CreditNoteType) ? 'Buyback' : TYPES.includes(n.CreditNoteType) ? n.CreditNoteType : 'General';
      const lines = (linesOf.get(n.ID) || []).map((i) => {
        const o = orders.get(textOf(i.OrderCode));
        const deduction = money(i.Deduction);
        return {
          orderNumber: Number(i.OrderCode) || null, orderCode: textOf(i.OrderCode), customerName: o?.customerName || '', sector: o?.block || '', agentName: o?.agentName || '',
          salePrice: money(i.SalePrice), downPayment: money(i.DownPayment), paid: money(i.PaidAmount), deduction, maxPercent: Number(i.MaxLimitPercentage) || DEFAULT_LIMIT,
          percent: Number(i.ItemCommissionPercentage) || 0, amount: type === 'Buyback' ? Math.max(0, money(i.PaidAmount + deduction)) : money(i.ItemCommissionAmount)
        };
      });
      return {
        filter: { tajId: n.ID },
        set: {
          sequence: n.ID, number: textOf(n.CreditNoteNumber), date: dayOf(n.CreditNoteDate), type,
          commissionType: type === 'Buyback' ? '' : textOf(n.CommissionType), status: n.Status === 'Closed' ? 'Closed' : 'Open', lines, dealerCommission: money(n.DealerCommission),
          amount: money(n.CommissionAmount), issuedTo: textOf(n.IssuedTo), remarks: textOf(n.Remarks), createdAt: timeOf(n.CreatedDate), deletedAt: n.IsActive ? null : timeOf(n.UpdatedDate || n.CreatedDate),
          ...(n.IsSplit ? { teams: ['A', 'B'].map((t) => ({ name: textOf(n[`Team${t}Name`]) || `Team ${t}`, issuedTo: textOf(n[`IssuedToTeam${t}`]), percent: Number(n[`PercentageTeam${t}`]) || 0, amount: money(n[`AmountTeam${t}`]) })) } : {})
        }
      };
    });
  }
});

// ─── The orders of a note ───

const notOf = (id) => (isId(id) ? { _id: { $ne: id } } : {});

/** An order as a line of a note, and what other notes already gave on it */
const orderInfo = async (code, { type, id } = {}) => {
  await prepare();
  const order = await Order.findOne({ orderNumber: Number(words(String(code ?? ''))) || 0 }).lean();
  if (!order) throw refuse(404, `Order ${words(String(code ?? '')) || '(empty)'} is not in Tovus`);
  const [detail, others] = await Promise.all([
    OrderDetail.findOne({ orderNumber: order.orderNumber }).select('salePrice downPayment tajAgentId installments.type installments.paid').lean(),
    Note.find({ 'lines.orderNumber': order.orderNumber, deletedAt: null, ...notOf(id) }).select('number type lines').lean()
  ]);
  const last = await Note.findOne({ 'lines.orderNumber': order.orderNumber, type: { $ne: 'Buyback' }, deletedAt: null }).sort({ sequence: -1 }).select('lines').lean();
  const agent = detail?.tajAgentId ? (await rowsOf('TBL_CRM_SalesAgent')).find((a) => a.ID === detail.tajAgentId) : null;
  const on = (n) => n.lines.find((l) => l.orderNumber === order.orderNumber);
  return {
    orderNumber: order.orderNumber, orderCode: order.orderCode, status: order.status, customerName: order.customerName, sector: order.block, agentName: order.agentName,
    salePrice: money(detail?.salePrice), downPayment: money(detail?.downPayment),
    paid: money((detail?.installments || []).filter((i) => !NOT_IN_DUES.includes(i.type)).reduce((s, i) => s + (i.paid || 0), 0)),
    deduction: 0, percent: 0, amount: 0, maxPercent: (last && on(last).maxPercent) || Number(agent?.ComissionPercent) || await commissionOf(detail?.tajAgentId) || DEFAULT_LIMIT,
    issuedPercent: Number(others.filter((n) => !isBuyback(n)).reduce((s, n) => s + (on(n).percent || 0), 0).toFixed(4)),
    sameNotes: others.filter((n) => n.type === type).map((n) => n.number)
  };
};

/** Lines from an Excel file: order, deduction or premium, % */
const readExcel = async (upload, { type, id }) => {
  if (!upload || !/\.xlsx$/i.test(upload.originalname)) throw refuse(400, 'Choose an Excel file (.xlsx), like the sample');
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(upload.buffer).catch(() => { throw refuse(400, 'This Excel file could not be read'); });
  const rows = [];
  const plain = (cell) => { const v = cell.value; return v && typeof v === 'object' ? v.result ?? v.text ?? '' : v ?? ''; };
  book.worksheets[0]?.eachRow((row, n) => { if (n > 1 && plain(row.getCell(1)) !== '') rows.push([1, 2, 3].map((c) => plain(row.getCell(c)))); });
  if (!rows.length) throw refuse(400, 'There is no order in this file. The orders start in row 2.');
  if (rows.length > MAX_LINES) throw refuse(400, `A credit note can have up to ${MAX_LINES} orders`);
  const lines = [];
  for (const [k, [code, deduction, percent]] of rows.entries()) {
    const info = await orderInfo(code, { type, id });
    lines.push({
      ...info, deduction: readNumber(deduction, `deduction in row ${k + 2}`, { min: -9999999999 }), percent: readNumber(percent, `percentage in row ${k + 2}`, { max: 100, places: 4 })
    });
  }
  return lines;
};
const sampleExcel = async () => {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Orders');
  sheet.columns = [{ header: 'Order number', width: 18 }, { header: 'Deduction (-) or premium (Rs)', width: 32 }, { header: 'Commission % (not for buyback)', width: 34 }];
  sheet.getRow(1).font = { bold: true };
  sheet.addRow([100145, -128031, 0]);
  sheet.addRow([113989, 0, 2.5]);
  return Buffer.from(await book.xlsx.writeBuffer());
};

// ─── Save ───

const readNote = async (body, old, user, mayExceed) => {
  const b = body && typeof body === 'object' ? body : {};
  const type = TYPES.includes(b.type) ? b.type : null;
  if (!type) throw refuse(400, 'Choose the type of credit note');
  const buyback = type === 'Buyback';
  if (!buyback && !COMMISSIONS.includes(b.commissionType)) throw refuse(400, 'Choose full or partial commission');
  const date = readDay(b.date, 'date');
  if (date > todayInPakistan()) throw refuse(400, 'The date cannot be in the future');
  const issuedTo = words(b.issuedTo, 200);
  if (issuedTo.length < 2) throw refuse(400, 'Write to whom the note is issued');
  if (!Array.isArray(b.lines) || !b.lines.length) throw refuse(400, 'Add at least one order');
  if (b.lines.length > MAX_LINES) throw refuse(400, `A credit note can have up to ${MAX_LINES} orders`);
  const lines = [];
  const warnings = [];
  for (const row of b.lines) {
    const info = await orderInfo(row?.orderNumber, { type, id: old?._id });
    const { orderCode } = info;
    if (lines.some((l) => l.orderNumber === info.orderNumber)) throw refuse(400, `Order ${orderCode} is on this note twice`);
    // A line that was there before keeps the figures of that day
    const before = old?.lines.find((l) => l.orderNumber === info.orderNumber);
    const { salePrice, downPayment, paid } = before && !b.refresh ? before : info;
    const deduction = readNumber(row.deduction, `deduction of order ${orderCode}`, { min: -9999999999 });
    const maxPercent = readNumber(row.maxPercent ?? info.maxPercent, `commission limit of order ${orderCode}`, { max: 100, places: 4 });
    let percent = 0;
    let amount;
    if (buyback) {
      amount = Math.max(0, money(paid + deduction));
    } else {
      const net = Math.max(0, money(salePrice + deduction));
      percent = readNumber(Number(Number(row.percent || 0).toFixed(4)), `commission % of order ${orderCode}`, { max: 100, places: 4 });
      amount = money(row.amount);
      // Either may have been typed; they have to belong together
      if (!Number.isFinite(Number(row.amount)) || amount < 0 || Math.abs(money((net * percent) / 100) - amount) > Math.max(1, net / 1e5)) amount = money((net * percent) / 100);
      if (!amount) throw refuse(400, `Order ${orderCode}: write the commission`);
      const left = Number((maxPercent - info.issuedPercent).toFixed(4));
      if (percent > left + 0.0001) {
        const text = `Order ${orderCode}: ${percentText(percent)} is more than what is left of its ${percentText(maxPercent)} limit (${percentText(info.issuedPercent)} is already on other notes)`;
        if (b.commissionType === 'Partial Commission') throw refuse(409, text);
        warnings.push(text);
      }
    }
    if (info.sameNotes.length && !before) warnings.push(`Order ${orderCode} is already on ${info.sameNotes.join(', ')}`);
    lines.push({
      orderNumber: info.orderNumber, orderCode, customerName: before?.customerName || info.customerName, sector: info.sector, agentName: info.agentName,
      salePrice, downPayment, paid, deduction, maxPercent, percent, amount
    });
  }
  if (warnings.length && b.accept !== true) throw refuse(409, `${warnings.join('. ')}. Tick "Save anyway" if this is right.`);
  if (warnings.length && !mayExceed) throw refuse(403, `${warnings.join('. ')}. Saving this needs the "approve" right on Society Management.`);
  const dealerCommission = buyback ? readNumber(b.dealerCommission, 'dealer commission') : 0;
  const amount = money(lines.reduce((s, l) => s + l.amount, 0) + dealerCommission);
  if (!amount) throw refuse(400, 'The value of this note is zero');
  let teams;
  if (!buyback && b.split === true) {
    teams = [0, 1].map((k) => {
      const t = b.teams?.[k] || {};
      return { name: words(t.name) || `Team ${'AB'[k]}`, issuedTo: words(t.issuedTo, 200), share: readNumber(t.share, `share of team ${'AB'[k]}`, { max: 100, places: 4 }) };
    });
    if (Math.abs(teams[0].share + teams[1].share - 100) > 0.0001) throw refuse(400, 'The shares of the two teams must add up to 100%');
    const first = money((amount * teams[0].share) / 100);
    teams = teams.map(({ share, ...t }, k) => ({ ...t, percent: share, amount: k ? money(amount - first) : first }));
  }
  return {
    values: { type, commissionType: buyback ? '' : b.commissionType, date, issuedTo, remarks: longText(b.remarks), lines, dealerCommission, amount, teams: teams || null },
    accepted: warnings.length ? ` Accepted by ${nameOf(user)}: ${warnings.join('. ')}` : ''
  };
};

const find = async (id) => {
  await prepare();
  const note = isId(id) ? await Note.findOne({ _id: id, deletedAt: null }).lean() : null;
  if (!note) throw refuse(404, 'This credit note does not exist');
  return note;
};
/** Taj's teams have their part of the commission %, not of the amount: 60% of a 5% commission is 3 */
const shareOf = (note, k) => (note.amount ? Number(((note.teams[k].amount * 100) / note.amount).toFixed(4)) : 0);
const present = (note) => ({ ...note, id: String(note._id), rev: note.rev ?? 0, inTaj: Boolean(note.tajId), teams: note.teams?.length ? note.teams.map((t, k) => ({ ...t, share: shareOf(note, k) })) : null });

const add = async (body, user, may) => {
  mustBeOn('Credit notes are');
  await prepare();
  const { values, accepted } = await readNote(body, null, user, may.change);
  const [sequence] = await nextNumbers('credit-note', {
    highest: async () => (await Note.findOne().sort({ sequence: -1 }).select('sequence').lean())?.sequence, taken: (n) => Note.exists({ sequence: { $in: n } })
  });
  const [year, month] = isoDay(values.date).split('-');
  const { teams, ...rest } = values;
  const made = await Note.create({
    ...rest, ...(teams ? { teams } : {}), sequence, number: `TJR-CR-${year}-${month}-${String(sequence).padStart(3, '0')}`, createdByName: nameOf(user), editors: [user._id], rev: 1,
    log: [line(user, `Made: ${values.type}, ${rs(values.amount)}, ${values.lines.length} order${values.lines.length === 1 ? '' : 's'}.${accepted}`)]
  });
  return { id: String(made._id), number: made.number };
};

const LABELS = { type: 'Type', commissionType: 'Commission', date: 'Date', issuedTo: 'Issued to', remarks: 'Remarks', dealerCommission: 'Dealer commission', amount: 'Value', lines: 'Orders', teams: 'Teams' };
const show = (v, key) => {
  if (key === 'date') return isoDay(v);
  if (key === 'lines') return (v || []).map((l) => `${l.orderCode} (${[l.deduction && rs(l.deduction), l.percent && percentText(l.percent), rs(l.amount)].filter(Boolean).join(', ')})`).join(', ');
  if (key === 'teams') return v?.length ? v.map((t) => `${t.name} ${rs(t.amount)}`).join(' + ') : 'one';
  if (typeof v === 'number') return rs(v);
  return v || 'empty';
};
/** Every change goes through here: a closed note only opens again */
const write = async (id, body, user, work) => {
  mustBeOn('Credit notes are');
  await find(id);
  const saved = await change(Note, { _id: id, deletedAt: null }, async (note) => {
    if (body?.rev !== undefined && body.rev !== (note.rev ?? 0)) throw refuse(409, 'Somebody else has just changed this credit note. Open it again.');
    const { note: text, ...set } = await work(note);
    return { ...set, log: [...(note.log || []), line(user, text)] };
  });
  if (!saved) throw refuse(404, 'This credit note does not exist any more');
  return { id: String(saved._id), number: saved.number };
};
const refuseClosed = (note) => { if (note.status === 'Closed') throw refuse(409, `${note.number} is closed. Open it again before changing it.`); };

const edit = (id, body, user, may) => write(id, body, user, async (note) => {
  refuseClosed(note);
  const { values, accepted } = await readNote(body, note, user, may.change);
  const changes = changesOf(LABELS, note, values, show);
  if (!changes) throw refuse(400, 'Nothing was changed');
  return { ...values, editors: [...(note.editors || []).filter((e) => String(e) !== String(user._id)), user._id], note: changes + accepted };
});
/** Done by Audit (Audit → Society Audit) */
const setStatus = (id, body, user) => write(id, body, user, (note) => {
  if (!['Open', 'Closed'].includes(body?.status) || body.status === note.status) throw refuse(409, `${note.number} is already ${note.status.toLowerCase()}`);
  if (body.status === 'Closed' && (note.editors || []).some((e) => String(e) === String(user._id))) throw refuse(403, 'You made or changed this credit note yourself: another auditor has to close it');
  return { status: body.status, note: body.status === 'Closed' ? 'Closed (audited)' : `Opened again: ${readReason(body.reason)}` };
});
const remove = (id, body, user) => write(id, body, user, (note) => {
  refuseClosed(note);
  return { deletedAt: new Date(), note: `Deleted: ${readReason(body?.reason)}` };
});
const saveFile = async (id, upload, user) => {
  if (!upload) throw refuse(400, 'Choose a file');
  mustBeOn('Credit notes are');
  await find(id);
  return withFile(upload, user, (file) => write(id, {}, user, (note) => ({ file, note: `File ${note.file?.id ? `${note.file.name} replaced by` : 'added:'} ${file.name}` })));
};
const fileOf = async (id) => {
  const note = await find(id);
  if (!note.file?.id) throw refuse(404, 'This credit note has no file in Tovus');
  return readFile(String(note.file.id));
};

// ─── List ───

const SORTS = { newest: { sequence: -1 }, oldest: { sequence: 1 }, highest: { amount: -1, sequence: -1 }, lowest: { amount: 1, sequence: -1 } };
const filterOf = (q) => {
  const and = [{ deletedAt: null }];
  words(q.search).split(' ').filter(Boolean).forEach((w) => {
    const match = { $regex: escapeRegex(w), $options: 'i' };
    and.push({ $or: [{ number: match }, { issuedTo: match }, { remarks: match }, { 'lines.orderCode': w }, { 'lines.customerName': match }] });
  });
  if (TYPES.includes(q.type)) and.push({ type: q.type });
  if (['Open', 'Closed'].includes(q.status)) and.push({ status: q.status });
  if (COMMISSIONS.includes(q.commissionType)) and.push({ commissionType: q.commissionType });
  if (q.split === 'yes') and.push({ 'teams.0': { $exists: true } });
  if (q.split === 'no') and.push({ 'teams.0': { $exists: false } });
  if (words(q.sector)) and.push({ 'lines.sector': words(q.sector) });
  if (words(q.agent)) and.push({ 'lines.agentName': words(q.agent, 200) });
  if (words(q.from)) and.push({ date: { $gte: readDay(q.from, 'first date') } });
  if (words(q.to)) and.push({ date: { $lte: readDay(q.to, 'last date') } });
  return { $and: and };
};
const list = async (q) => {
  await prepare();
  const filter = filterOf(q);
  const { page, limit } = pageOf(q);
  const [rows, total, sum, sectors, agents] = await Promise.all([
    Note.find(filter).sort(SORTS[q.sort] || SORTS.newest).skip((page - 1) * limit).limit(limit).lean(), Note.countDocuments(filter),
    Note.aggregate([{ $match: filter }, { $group: { _id: null, amount: { $sum: '$amount' } } }]),
    Note.distinct('lines.sector', { deletedAt: null }), Note.distinct('lines.agentName', { deletedAt: null })
  ]);
  const tidy = (names) => names.filter(Boolean).sort((a, b) => a.localeCompare(b));
  return { on: paymentsInTovus(), rows: rows.map(present), total, page, limit, amount: money(sum[0]?.amount), sectors: tidy(sectors), agents: tidy(agents), today: isoDay(todayInPakistan()) };
};
const exportExcel = async (q) => {
  await prepare();
  const notes = await Note.find(filterOf(q)).sort(SORTS[q.sort] || SORTS.newest).lean();
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Credit notes', { views: [{ state: 'frozen', ySplit: 1 }] });
  const rupees = (header, key) => ({ header, key, width: 18, style: { numFmt: '#,##0.##' } });
  sheet.columns = [
    { header: 'Credit note', key: 'number', width: 22 }, { header: 'Date', key: 'date', width: 14, style: { numFmt: 'dd mmm yyyy' } }, { header: 'Type', key: 'type', width: 18 },
    { header: 'Commission', key: 'commissionType', width: 20 }, { header: 'Status', key: 'status', width: 10 }, { header: 'Issued to', key: 'issuedTo', width: 30 },
    { header: 'Order', key: 'orderCode', width: 12 }, { header: 'Booking person', key: 'customerName', width: 28 }, { header: 'Sector', key: 'sector', width: 14 }, { header: 'Agent', key: 'agentName', width: 24 },
    rupees('Sale price (Rs)', 'salePrice'), rupees('Down payment (Rs)', 'downPayment'), rupees('Paid (Rs)', 'paid'), rupees('Deduction / premium (Rs)', 'deduction'),
    { header: 'Commission %', key: 'percent', width: 14 }, rupees('Order value (Rs)', 'orderAmount'), rupees('Dealer commission (Rs)', 'dealerCommission'), rupees('Note value (Rs)', 'amount'),
    { header: 'Remarks', key: 'remarks', width: 40 }
  ];
  sheet.getRow(1).font = { bold: true };
  // The note's own amounts only in its first row, so the columns can be added up
  notes.forEach((n) => (n.lines.length ? n.lines : [{}]).forEach((l, k) => sheet.addRow({
    ...n, ...l, orderAmount: l.amount, amount: k ? null : n.amount, dealerCommission: k ? null : n.dealerCommission
  })));
  return Buffer.from(await book.xlsx.writeBuffer());
};
const details = async (id) => present(await find(id));

module.exports = { list, details, orderInfo, readExcel, sampleExcel, exportExcel, add, edit, setStatus, remove, saveFile, fileOf, TYPES, COMMISSIONS, prepare };

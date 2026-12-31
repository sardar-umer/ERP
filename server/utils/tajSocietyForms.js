/**
 * Form series: the booking forms given to agents. A form is received, then confirmed, and used by one sales order.
 * The Taj ERP also sent an SMS on "received" and "confirmed"; Tovus sends none.
 */
const ExcelJS = require('exceljs');
const Form = require('../models/tajResidencia/TajSocietyForm');
const Order = require('../models/tajResidencia/TajSocietyOrder');
const Price = require('../models/tajResidencia/TajSocietyPlotPrice');
const change = require('./tajSocietyChange');
const nextNumbers = require('./tajSocietyNumbers');
const { paymentsInTovus } = require('./tajSocietyMaster');
const { agents } = require('./tajSocietyAgents');
const { preparePrices } = require('./tajSocietyPlots');
const { takeOver, rowsOf, timeOf, textOf } = require('./tajSocietyTakeOver');
const { refuse, words, longText, line, escapeRegex, mustBeOn, readReason, changesOf, pageOf } = require('./tajSocietyCommon');

const TYPES = ['Cash Form', 'Adjustment Form', 'Rebate Form', 'Special Form', 'General Form'];
const keyOf = (v) => String(v || '').replace(/\s+/g, '').toLowerCase();
/** "Adjustment" and "CASH" are the full names shortened */
const typeOf = (v) => {
  const text = textOf(v);
  return (text && TYPES.find((t) => t.toLowerCase().startsWith(text.toLowerCase().split(' ')[0]))) || text;
};

const prepare = () => takeOver('forms', {
  table: 'TBL_CRM_AgentFormSeries', Model: Form,
  make: async () => {
    await preparePrices();
    const [forms, people, prices] = await Promise.all([rowsOf('TBL_CRM_AgentFormSeries'), rowsOf('TBL_CRM_SalesAgent'), Price.find().select('code sector size').lean()]);
    const names = new Map(people.map((a) => [a.ID, textOf(a.AgentName)]));
    const sizes = new Map(prices.map((p) => [p.code, p]));
    const numbers = new Map(forms.map((f) => [f.ID, textOf(f.FormNumber)]));
    return forms.map((f) => {
      const size = sizes.get(String(f.CatelogSize || ''));
      return {
        filter: { tajId: f.ID },
        set: {
          formNumber: textOf(f.FormNumber), reference: textOf(f.NoteReferenceNumber), formKey: keyOf(f.FormNumber), referenceKey: keyOf(f.NoteReferenceNumber), type: typeOf(f.FormType),
          sizeCode: size?.code || '', sector: size?.sector || '', size: size?.size || '', agentId: f.AgentID || null, agentName: names.get(f.AgentID) || '', narration: textOf(f.Narration),
          isReplaced: f.IsReplaced === true, replacedBy: f.ReplacedID ? numbers.get(f.ReplacedID) || '' : '', isReceived: f.IsReceived === true, receivedAt: timeOf(f.ReceivedDate),
          isConfirmed: f.IsConfirmationSent === true, confirmedAt: timeOf(f.ConfirmationDate), isOrderCreated: f.IsOrderCreated === true, orderNumber: Number(f.OrderCode) || null,
          customerCode: f.CustomerCode ? String(f.CustomerCode) : '', isActive: f.IsActive === true, createdAt: timeOf(f.CreatedDate)
        }
      };
    });
  }
});

const filterOf = (q) => {
  const and = [{ isActive: true }];
  const like = (field, v) => { if (words(v)) and.push({ [field]: { $regex: escapeRegex(keyOf(words(v))) } }); };
  like('formKey', q.formNumber);
  like('referenceKey', q.reference);
  if (words(q.agent) === 'none') and.push({ agentId: null });
  else if (Number(q.agent)) and.push({ agentId: Number(q.agent) });
  if (words(q.sector)) and.push({ sector: words(q.sector) });
  if (words(q.type)) and.push({ type: words(q.type) });
  [['received', 'isReceived'], ['confirmed', 'isConfirmed'], ['replaced', 'isReplaced'], ['ordered', 'isOrderCreated']].forEach(([k, field]) => {
    if (['yes', 'no'].includes(q[k])) and.push({ [field]: q[k] === 'yes' });
  });
  return { $and: and };
};
const list = async (q) => {
  await prepare();
  const { page, limit } = pageOf(q);
  const filter = filterOf(q);
  const [rows, total] = await Promise.all([Form.find(filter).select('-formKey -referenceKey -__v').sort({ tajId: -1 }).skip((page - 1) * limit).limit(limit).lean(), Form.countDocuments(filter)]);
  const names = new Map((await Order.find({ orderNumber: { $in: rows.map((r) => r.orderNumber).filter(Boolean) } }).select('orderNumber customerName').lean()).map((o) => [o.orderNumber, o.customerName]));
  return { rows: rows.map((r) => ({ ...r, customerName: names.get(r.orderNumber) || '' })), total, page, limit };
};
const setup = async () => {
  await prepare();
  const [sizes, people, sectors, types] = await Promise.all([
    Price.find({ isActive: true }).select('-_id code sector type size').sort({ sector: 1, type: 1, size: 1 }).lean(), agents(), Form.distinct('sector', { isActive: true }), Form.distinct('type', { isActive: true })
  ]);
  return { on: paymentsInTovus(), types: TYPES, usedTypes: types.filter(Boolean).sort(), sizes, agents: people.map(({ id, name }) => ({ id, name })), sectors: sectors.filter(Boolean).sort() };
};
const exportExcel = async (q) => {
  await prepare();
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Forms', { views: [{ state: 'frozen', ySplit: 1 }] });
  const day = { width: 14, style: { numFmt: 'dd mmm yyyy' } };
  sheet.columns = [
    ['Form number', 'formNumber', 18], ['Reference', 'reference', 22], ['Type', 'type', 18], ['Sector', 'sector', 16], ['Size', 'size', 16], ['Agent', 'agentName', 28],
    ['Received', 'received', 10], ['Received on', 'receivedAt', day], ['Confirmed', 'confirmed', 10], ['Confirmed on', 'confirmedAt', day], ['Replaced', 'replaced', 10], ['Order', 'orderNumber', 12], ['Narration', 'narration', 40]
  ].map(([header, key, w]) => ({ header, key, ...(typeof w === 'number' ? { width: w } : w) }));
  sheet.getRow(1).font = { bold: true };
  const yes = (v) => (v ? 'Yes' : 'No');
  (await Form.find(filterOf(q)).sort({ tajId: -1 }).lean()).forEach((f) => sheet.addRow({ ...f, received: yes(f.isReceived), confirmed: yes(f.isConfirmed), replaced: yes(f.isReplaced) }));
  return Buffer.from(await book.xlsx.writeBuffer());
};

// ─── Save ───

const readForm = async (body, old) => {
  const formNumber = words(body?.formNumber, 50);
  const reference = words(body?.reference, 50);
  if (!formNumber) throw refuse(400, 'Write the form number');
  if (!reference) throw refuse(400, 'Write the note reference number');
  const type = words(body.type);
  if (!TYPES.includes(type) && type !== old?.type) throw refuse(400, 'Choose the form type');
  const size = words(body.sizeCode) ? await Price.findOne({ code: words(body.sizeCode) }).lean() : null;
  if (!size && (!old || old.sizeCode || words(body.sizeCode))) throw refuse(400, 'Choose the sector and size');
  const agent = body.agentId ? (await agents()).find((a) => a.id === Number(body.agentId)) || (old?.agentId === Number(body.agentId) ? { id: old.agentId, name: old.agentName } : undefined) : null;
  if (agent === undefined) throw refuse(400, 'Choose the agent from the list');
  const isReplaced = body.isReplaced === true;
  return {
    formNumber, reference, formKey: keyOf(formNumber), referenceKey: keyOf(reference), type, sizeCode: size?.code || '', sector: size?.sector || '', size: size?.size || '',
    agentId: agent?.id ?? null, agentName: agent?.name || '', narration: longText(body.narration, 500), isReplaced, replacedBy: isReplaced ? words(body.replacedBy, 50) : ''
  };
};
const refuseSame = async ({ formKey, referenceKey, formNumber, reference }, notId) => {
  const other = await Form.findOne({ isActive: true, $or: [{ formKey }, { referenceKey }], ...(notId ? { _id: { $ne: notId } } : {}) }).select('formNumber reference formKey').lean();
  if (other) throw refuse(409, other.formKey === formKey ? `Form number ${formNumber} already exists` : `Reference ${reference} is already on form ${other.formNumber}`);
};
const twin = (err) => { throw err.code === 11000 ? refuse(409, 'This form or reference number was just saved by somebody else') : err; };

const add = async (body, user) => {
  mustBeOn('Forms are');
  await prepare();
  const values = await readForm(body);
  await refuseSame(values);
  const [tajId] = await nextNumbers('form', { highest: async () => (await Form.findOne().sort({ tajId: -1 }).select('tajId').lean())?.tajId, taken: (n) => Form.exists({ tajId: { $in: n } }) });
  await Form.create({ ...values, tajId, rev: 1, log: [line(user, 'Form added')] }).catch(twin);
  return { tajId };
};
const LABELS = { formNumber: 'Form number', reference: 'Reference', type: 'Type', sector: 'Sector', size: 'Size', agentName: 'Agent', narration: 'Narration', isReplaced: 'Replaced', replacedBy: 'Replaced by' };
const edit = async (tajId, body, user) => {
  mustBeOn('Forms are');
  await prepare();
  const saved = await change(Form, { tajId: Number(tajId) || 0, isActive: true }, async (old) => {
    if (body?.rev !== (old.rev ?? 0)) throw refuse(409, 'Somebody else has just changed this form. Open it again.');
    const values = await readForm(body, old);
    if (old.isOrderCreated && (values.formKey !== old.formKey || values.referenceKey !== old.referenceKey || values.isReplaced !== old.isReplaced)) throw refuse(409, `Form ${old.formNumber} is used by order ${old.orderNumber || '(not recorded)'}: its numbers can no longer be changed`);
    await refuseSame(values, old._id);
    const note = changesOf(LABELS, old, values, (v) => (typeof v === 'boolean' ? (v ? 'yes' : 'no') : v || 'empty'));
    if (!note) throw refuse(400, 'Nothing was changed');
    return { ...values, log: [...(old.log || []), line(user, note)] };
  }).catch(twin);
  if (!saved) throw refuse(404, 'This form does not exist');
  return { tajId: saved.tajId };
};
const remove = async (tajId, body, user) => {
  mustBeOn('Forms are');
  const reason = readReason(body?.reason);
  const saved = await change(Form, { tajId: Number(tajId) || 0, isActive: true }, (old) => {
    if (old.isOrderCreated) throw refuse(409, `Form ${old.formNumber} is used by order ${old.orderNumber || '(not recorded)'}`);
    return { isActive: false, log: [...(old.log || []), line(user, `Deleted: ${reason}`)] };
  });
  if (!saved) throw refuse(404, 'This form does not exist');
  return { tajId: saved.tajId };
};

/** One step for many forms: received, confirmed, or given to an agent. The ones it cannot be done for are told, the rest is done */
const many = async (body, user) => {
  mustBeOn('Forms are');
  await prepare();
  const ids = Array.isArray(body?.ids) ? [...new Set(body.ids.map(Number))].filter(Number.isInteger) : [];
  if (!ids.length || ids.length > 500) throw refuse(400, 'Choose between 1 and 500 forms');
  const agent = body.action === 'assign' ? (await agents()).find((a) => a.id === Number(body.agentId)) : null;
  if (body.action === 'assign' && !agent) throw refuse(400, 'Choose the agent');
  const steps = {
    received: (f) => (f.isReceived ? 'already received' : { isReceived: true, receivedAt: new Date(), note: 'Received' }),
    confirmed: (f) => (f.isConfirmed ? 'already confirmed' : !f.isReceived ? 'not received yet' : { isConfirmed: true, confirmedAt: new Date(), note: 'Confirmed' }),
    assign: (f) => (f.agentId === agent.id ? 'already with this agent' : { agentId: agent.id, agentName: agent.name, note: `Agent: ${f.agentName || 'none'} → ${agent.name}` })
  };
  if (!Object.hasOwn(steps, body.action)) throw refuse(400, 'Choose what to do with the forms');
  const forms = await Form.find({ tajId: { $in: ids }, isActive: true }).select('_id').lean();
  let done = 0;
  const skipped = [];
  for (const { _id } of forms) {
    let why = '';
    const saved = await change(Form, { _id }, (f) => {
      const step = f.isReplaced ? 'replaced by another form' : steps[body.action](f);
      why = typeof step === 'string' ? `${f.formNumber}: ${step}` : '';
      if (why) return null;
      const { note, ...set } = step;
      return { ...set, log: [...(f.log || []), line(user, note)] };
    });
    if (why) skipped.push(why); else if (saved) done += 1;
  }
  return { done, skipped };
};

const verify = async (q) => {
  await prepare();
  const form = await Form.findOne({ formKey: keyOf(words(q.formNumber)), isActive: true }).select('-_id -formKey -referenceKey -__v').lean();
  const matches = Boolean(form) && form.referenceKey !== '' && keyOf(form.reference) === keyOf(words(q.reference));
  return { found: Boolean(form), matches, form: matches ? form : null };
};

// ─── With sales orders ───

/** Before a booking: a form of the series must have the reference written on it, be valid and be free. Others are not in the series: allowed */
const checkForOrder = async ({ formNumber, referenceNumber }, orderNumber = 0) => {
  await prepare();
  const form = formNumber ? await Form.findOne({ formKey: keyOf(formNumber), isActive: true }).lean() : null;
  if (!form) return;
  if (form.isReplaced) throw refuse(409, `Form ${formNumber} was replaced${form.replacedBy ? ` by ${form.replacedBy}` : ''}: it can no longer be used`);
  if (form.isOrderCreated && form.orderNumber !== orderNumber) throw refuse(409, `Form ${formNumber} is already used on order ${form.orderNumber || '(not recorded)'}`);
  if (referenceNumber && keyOf(referenceNumber) !== form.referenceKey) throw refuse(409, `Form ${formNumber} has another note number in the form series`);
};
/** The form now belongs to this order; a form it had before is free again */
const useForOrder = async (formNumber, order, user) => {
  const key = keyOf(formNumber);
  const old = await Form.find({ orderNumber: order.orderNumber, isActive: true, formKey: { $ne: key } }).select('_id').lean();
  for (const { _id } of old) {
    await change(Form, { _id }, (f) => ({ isOrderCreated: false, orderNumber: null, customerCode: '', log: [...(f.log || []), line(user, `No longer used on order ${order.orderNumber}`)] }));
  }
  if (!key) return;
  await change(Form, { formKey: key, isActive: true }, (f) => (f.isOrderCreated ? null : {
    isOrderCreated: true, orderNumber: order.orderNumber, customerCode: order.customerCode, log: [...(f.log || []), line(user, `Used on order ${order.orderNumber}`)]
  }));
};

module.exports = { setup, list, exportExcel, add, edit, remove, many, verify, checkForOrder, useForOrder, prepare };

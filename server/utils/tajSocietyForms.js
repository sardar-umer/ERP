/**
 * Form series: the booking forms given to agents. A form is received, then confirmed, and used by one sales order.
 * The Taj ERP also sent an SMS on "received" and "confirmed"; Tovus sends none. The page looks like the Taj ERP's.
 */
const ExcelJS = require('exceljs');
const Form = require('../models/tajResidencia/TajSocietyForm');
const Order = require('../models/tajResidencia/TajSocietyOrder');
const Customer = require('../models/tajResidencia/TajSocietyCustomer');
const Price = require('../models/tajResidencia/TajSocietyPlotPrice');
const change = require('./tajSocietyChange');
const nextNumbers = require('./tajSocietyNumbers');
const { paymentsInTovus } = require('./tajSocietyMaster');
const { agents, contactsOf } = require('./tajSocietyAgents');
const { preparePrices } = require('./tajSocietyPlots');
const { takeOver, rowsOf, timeOf, textOf } = require('./tajSocietyTakeOver');
const { refuse, words, longText, line, escapeRegex, mustBeOn, readReason, changesOf } = require('./tajSocietyCommon');

const TYPES = ['Cash Form', 'Adjustment Form', 'Rebate Form', 'Special Form', 'General Form'];
const PAGE_SIZES = [10, 20, 30, 50, 100, 500, 1000];
const keyOf = (v) => String(v || '').replace(/\s+/g, '').toLowerCase();
/** A form without a note number still needs a key of its own */
const referenceKeyOf = (reference, formNumber) => keyOf(reference) || `no-note:${keyOf(formNumber)}`;
/** "Adjustment" and "CASH" are the full names shortened */
const typeOf = (v) => {
  const text = textOf(v);
  return (text && TYPES.find((t) => t.toLowerCase().startsWith(text.toLowerCase().split(' ')[0]))) || text;
};

// "forms-2": read once more, for the day a form was entered and the customer's own code
const readTajForms = () => takeOver('forms-2', {
  table: 'TBL_CRM_AgentFormSeries', Model: Form,
  make: async () => {
    const [forms, people, prices, customers] = await Promise.all([rowsOf('TBL_CRM_AgentFormSeries'), rowsOf('TBL_CRM_SalesAgent'), Price.find().select('code sector size').lean(), Customer.find().select('tajId code').lean()]);
    const names = new Map(people.map((a) => [a.ID, textOf(a.AgentName)]));
    const sizes = new Map(prices.map((p) => [p.code, p]));
    const codes = new Map(customers.map((c) => [c.tajId, c.code])); // the Taj ERP keeps its own ID of the customer here, not the customer code
    const numbers = new Map(forms.map((f) => [f.ID, textOf(f.FormNumber)]));
    return forms.map((f) => {
      const size = sizes.get(String(f.CatelogSize || ''));
      return {
        filter: { tajId: f.ID },
        set: {
          formNumber: textOf(f.FormNumber), reference: textOf(f.NoteReferenceNumber), formKey: keyOf(f.FormNumber), referenceKey: referenceKeyOf(textOf(f.NoteReferenceNumber), f.FormNumber), type: typeOf(f.FormType),
          sizeCode: size?.code || '', sector: size?.sector || '', size: size?.size || '', agentId: f.AgentID || null, agentName: names.get(f.AgentID) || '', narration: textOf(f.Narration),
          isReplaced: f.IsReplaced === true, replacedBy: f.ReplacedID ? numbers.get(f.ReplacedID) || '' : '', isReceived: f.IsReceived === true, receivedAt: timeOf(f.ReceivedDate),
          isConfirmed: f.IsConfirmationSent === true, confirmedAt: timeOf(f.ConfirmationDate), isOrderCreated: f.IsOrderCreated === true, orderNumber: Number(f.OrderCode) || null,
          customerCode: codes.get(Number(f.CustomerCode)) || '', isActive: f.IsActive === true, addedAt: timeOf(f.CreatedDate)
        }
      };
    });
  }
});

/** The sectors and sizes are needed too where the Taj ERP's forms were not imported (live) */
const prepare = async () => {
  await preparePrices();
  await readTajForms();
};

const filterOf = (q) => {
  const and = [{ isActive: true }];
  const like = (field, v) => { if (words(v)) and.push({ [field]: { $regex: escapeRegex(keyOf(words(v))) } }); };
  like('formKey', q.formNumber);
  like('referenceKey', q.reference);
  if (words(q.reference)) and.push({ reference: { $ne: '' } });
  if (words(q.agent) === 'none') and.push({ agentId: null });
  else if (Number(q.agent)) and.push({ agentId: Number(q.agent) });
  if (words(q.sector)) and.push({ sector: words(q.sector) });
  // The status boxes: a form must have every ticked one
  [['received', 'isReceived'], ['confirmed', 'isConfirmed'], ['ordered', 'isOrderCreated']].forEach(([k, field]) => { if (q[k] === 'yes') and.push({ [field]: true }); });
  return { $and: and };
};
/** With the customer, the sector's number and how to reach the agent */
const details = async (forms) => {
  const values = (field) => [...new Set(forms.map((f) => f[field]).filter((v) => v !== null && v !== undefined && v !== ''))];
  const [orders, customers, sizes, contacts] = await Promise.all([
    Order.find({ orderNumber: { $in: values('orderNumber') } }).select('orderNumber customerCode customerName').lean(), Customer.find({ code: { $in: values('customerCode') } }).select('code name').lean(),
    Price.find({ code: { $in: values('sizeCode') } }).select('code sectorCode').lean(), contactsOf(values('agentId'))
  ]);
  const byOrder = new Map(orders.map((o) => [o.orderNumber, o]));
  const names = new Map(customers.map((c) => [c.code, c.name]));
  const sectors = new Map(sizes.map((p) => [p.code, p.sectorCode]));
  return forms.map((f) => {
    const order = byOrder.get(f.orderNumber);
    const customerCode = f.customerCode || order?.customerCode || '';
    return {
      ...f, addedAt: f.addedAt || f.createdAt || null, customerCode, customerName: (order?.customerCode === customerCode && order.customerName) || names.get(customerCode) || '', sectorCode: sectors.get(f.sizeCode) || '',
      agentMobile: contacts.get(f.agentId)?.mobile || '', agentEmployee: contacts.get(f.agentId)?.employee || ''
    };
  });
};
const list = async (q) => {
  await prepare();
  const limit = PAGE_SIZES.includes(Number(q.limit)) ? Number(q.limit) : 50;
  const page = Math.max(1, Math.floor(Number(q.page)) || 1);
  const filter = filterOf(q);
  const [rows, total] = await Promise.all([Form.find(filter).select('-formKey -referenceKey -__v').sort({ tajId: -1 }).skip((page - 1) * limit).limit(limit).lean(), Form.countDocuments(filter)]);
  return { rows: await details(rows), total, page, limit };
};
const setup = async () => {
  await prepare();
  const [sizes, used] = await Promise.all([Price.find({ isActive: true }).select('-_id code sector type size').sort({ sector: 1, type: 1, size: 1 }).lean(), Form.distinct('sector', { isActive: true })]);
  return { on: paymentsInTovus(), types: TYPES, sizes, sectors: [...new Set([...sizes.map((s) => s.sector), ...used])].filter(Boolean).sort() };
};
const exportExcel = async (q) => {
  await prepare();
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('Forms', { views: [{ state: 'frozen', ySplit: 1 }] });
  const day = { width: 14, style: { numFmt: 'dd mmm yyyy' } };
  sheet.columns = [
    ['Form number', 'formNumber', 18], ['Note number', 'reference', 22], ['Form type', 'type', 18], ['Customer', 'customerName', 28], ['Customer code', 'customerCode', 14], ['Order code', 'orderNumber', 12],
    ['Sector', 'sector', 16], ['Size', 'size', 16], ['Agent', 'agentName', 28], ['Created on', 'addedAt', day],
    ['Received', 'received', 10], ['Received on', 'receivedAt', day], ['Confirmed', 'confirmed', 10], ['Confirmed on', 'confirmedAt', day], ['Order created', 'ordered', 12], ['Replaced', 'replaced', 10], ['Narration', 'narration', 40]
  ].map(([header, key, w]) => ({ header, key, ...(typeof w === 'number' ? { width: w } : w) }));
  sheet.getRow(1).font = { bold: true };
  const yes = (v) => (v ? 'Yes' : 'No');
  const local = (d) => (d ? new Date(new Date(d).getTime() + 5 * 60 * 60 * 1000) : null); // Excel shows the time as it is written: Pakistan's
  (await details(await Form.find(filterOf(q)).sort({ tajId: -1 }).lean())).forEach((f) => sheet.addRow({
    ...f, addedAt: local(f.addedAt), receivedAt: local(f.receivedAt), confirmedAt: local(f.confirmedAt), received: yes(f.isReceived), confirmed: yes(f.isConfirmed), ordered: yes(f.isOrderCreated), replaced: yes(f.isReplaced)
  }));
  return Buffer.from(await book.xlsx.writeBuffer());
};

// ─── Save ───

/** As in the Taj ERP only the form number is needed. The agent is given with "Assign Agent" */
const readForm = async (body, old) => {
  const formNumber = words(body?.formNumber, 50);
  const reference = words(body?.reference, 50);
  if (!formNumber) throw refuse(400, 'Write the form number');
  const type = words(body.type, 50);
  const code = words(body.sizeCode);
  // A size that is no longer on the price list stays as it was
  const size = !code ? null : await Price.findOne({ code }).lean() || (code === old?.sizeCode ? old : null);
  if (code && !size) throw refuse(400, 'Choose the catalog size from the list');
  if (!code && words(body.sector)) throw refuse(400, 'Choose the catalog size of this sector');
  const isReplaced = body.isReplaced === true;
  return {
    formNumber, reference, formKey: keyOf(formNumber), referenceKey: referenceKeyOf(reference, formNumber), type: TYPES.find((t) => keyOf(t) === keyOf(type)) || type, sizeCode: code, sector: size?.sector || '', size: size?.size || '',
    narration: longText(body.narration, 500), isReplaced, replacedBy: isReplaced ? words(body.replacedBy, 50) : ''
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
  await Form.create({ ...values, tajId, addedAt: new Date(), rev: 1, log: [line(user, 'Form added')] }).catch(twin);
  return { tajId };
};
const LABELS = { formNumber: 'Form number', reference: 'Reference', type: 'Type', sector: 'Sector', size: 'Size', narration: 'Narration', isReplaced: 'Replaced', replacedBy: 'Replaced by' };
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

/** One step for many forms: received, confirmed, given to an agent or taken back from one. The ones it cannot be done for are told, the rest is done */
const many = async (body, user) => {
  mustBeOn('Forms are');
  await prepare();
  const ids = Array.isArray(body?.ids) ? [...new Set(body.ids.map(Number))].filter(Number.isInteger) : [];
  if (!ids.length || ids.length > 1000) throw refuse(400, 'Choose between 1 and 1,000 forms');
  const agent = body.action === 'assign' ? (await agents()).find((a) => a.id === Number(body.agentId)) : null;
  if (body.action === 'assign' && !agent) throw refuse(400, 'Choose the agent');
  const steps = {
    received: (f) => (f.isReceived ? 'already received' : { isReceived: true, receivedAt: new Date(), note: 'Received' }),
    confirmed: (f) => (f.isConfirmed ? 'already confirmed' : !f.isReceived ? 'not received yet' : { isConfirmed: true, confirmedAt: new Date(), note: 'Confirmed' }),
    unassign: (f) => (f.agentId === null ? 'has no agent' : { agentId: null, agentName: '', note: `Agent: ${f.agentName || 'none'} → none` }),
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
  const matches = Boolean(form?.reference) && keyOf(form.reference) === keyOf(words(q.reference));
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
  if (referenceNumber && form.reference && keyOf(referenceNumber) !== form.referenceKey) throw refuse(409, `Form ${formNumber} has another note number in the form series`);
};
/** What a received form already tells about its sales order */
const forOrder = async (tajId) => {
  await prepare();
  const form = await Form.findOne({ tajId: Number(tajId) || 0, isActive: true }).lean();
  if (!form) throw refuse(404, 'This form does not exist');
  await checkForOrder({ formNumber: form.formNumber });
  if (!form.isReceived) throw refuse(409, `Form ${form.formNumber} is not received yet`);
  const customer = form.customerCode ? await Customer.findOne({ code: form.customerCode, removedFromTajAt: null }).select('tajId').lean() : null;
  return {
    id: form.tajId, formNumber: form.formNumber, referenceNumber: form.reference, agentId: form.agentId ?? '', agentName: form.agentName, sector: form.sector, size: form.size, sizeCode: form.sizeCode, customerTajId: customer?.tajId || null,
    comments: [`${form.type || 'Form'} ${form.formNumber}`, form.narration].filter(Boolean).join(': '), files: (form.files || []).map(({ id, name }) => ({ id, name }))
  };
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

/** A file the agent added in the Agent Portal */
const fileOf = async (tajId, fileId) => {
  const form = await Form.findOne({ tajId: Number(tajId) || 0 }).select('files').lean();
  if (!(form?.files || []).some((f) => String(f.id) === fileId)) throw refuse(404, 'This file does not exist');
  return require('./tajSocietyApprovals').readFile(fileId);
};

module.exports = { setup, list, details, fileOf, exportExcel, add, edit, remove, many, verify, forOrder, checkForOrder, useForOrder, prepare };

/** Papers of a sales order. The Taj ERP's list comes from its database backup; its files are still on its own server */
const Doc = require('../models/tajResidencia/TajSocietyDocument');
const Order = require('../models/tajResidencia/TajSocietyOrder');
const File = require('../models/tajResidencia/TajSocietyApprovalFile');
const History = require('../models/tajResidencia/TajSocietyHistory');
const change = require('./tajSocietyChange');
const { withFile, readFile } = require('./tajSocietyApprovals');
const { paymentsInTovus } = require('./tajSocietyMaster');
const { takeOver } = require('./tajSocietyTakeOver');
const { refuse, words, isId, line, escapeRegex, mustBeOn, readReason, pageOf, nameOf } = require('./tajSocietyCommon');

const NATURES = ['Customer Receipts', 'Confidential Documents', 'Marketing Announcements', 'Recovery Letters', 'Signatures', 'Others'];
const TAJ_NATURES = { 'Customer Recipts': 'Customer Receipts', 'Marketing Anouncements': 'Marketing Announcements' };
const TYPES = [
  'Booking', 'Transfer', 'Possession', 'Customer Request', 'Lien Marking', 'Demarcation Certificate', 'CNIC / ID Copy', 'Photographs', 'Payment Receipt / Voucher',
  'Affidavit / Undertaking', 'Filer Certificate / NTN', 'Cancellation Letter', 'Power of Attorney (SPA/GPA)', 'Nominee Documents', 'Registry', 'Fard',
  'Transfer Letter (Intiqal)', 'Sale Agreement (Iqrar Nama)', 'Biometric Verification', 'Bank Challan / Pay Order', 'Authority Letter (Mukhtar Nama)',
  'Succession Certificate (Wirasat)', 'Stamp Paper / E-Stamp', 'NICOP / Overseas Passport', 'Court Order / Stay Order', 'Clearance / No Dues Certificate', 'Miscellaneous / Other'
];

const prepare = () => takeOver('documents', {
  table: 'TBL_CRM_OrderAttachment', Model: Doc,
  make: async () => (await History.find({ kind: { $in: ['attachment', 'document'] }, deletedInTaj: { $ne: true } }).lean()).map((h) => ({
    filter: { tajKey: `${h.kind === 'document' ? 'd' : 'a'}${h.tajId}` },
    set: {
      orderNumber: Number(h.orders?.[0]) || null, customerName: h.people?.[0]?.name || '', cnicDigits: h.cnics?.[0] || '',
      nature: h.kind === 'document' ? 'Others' : TAJ_NATURES[h.type] || h.type || 'Others', type: h.kind === 'document' ? h.type : '',
      title: h.number || h.text || 'No name', notes: h.number ? h.text.replace(/ · x+$/i, '').replace(/^x+$/i, '') : '', date: h.date, byName: h.recordedBy,
      tajFile: h.kind === 'document' ? String(h.more?.['File in Taj'] || '').replace(/^~/, '') : `${h.more?.Folder || ''}${h.more?.['File in Taj'] || ''}`
    }
  }))
});

const list = async (q) => {
  await prepare();
  const { page, limit } = pageOf(q);
  const and = [{ deletedAt: null }];
  const order = Number(words(q.order));
  if (words(q.order)) and.push({ orderNumber: Number.isInteger(order) ? order : -1 });
  if (words(q.nature)) and.push({ nature: words(q.nature) });
  if (words(q.type)) and.push({ type: words(q.type) });
  if (q.file === 'here') and.push({ 'file.id': { $ne: null } });
  const search = words(q.search);
  if (search) {
    const digits = search.replace(/[\s-]/g, '');
    and.push(/^\d+$/.test(digits) ? { $or: [{ orderNumber: Number(digits) }, { cnicDigits: digits }] }
      : { $or: ['title', 'customerName', 'notes'].map((k) => ({ [k]: { $regex: escapeRegex(search), $options: 'i' } })) });
  }
  const filter = { $and: and };
  const [rows, total] = await Promise.all([Doc.find(filter).select('-tajFile -__v').sort({ date: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(), Doc.countDocuments(filter)]);
  return { on: paymentsInTovus(), natures: NATURES, types: TYPES, rows, total, page, limit };
};

const readBody = (body) => {
  const nature = words(body?.nature); const type = words(body?.type);
  if (!NATURES.includes(nature)) throw refuse(400, 'Choose what kind of paper it is');
  if (type && !TYPES.includes(type)) throw refuse(400, 'Choose a document type from the list');
  return { nature, type, notes: words(body.notes, 500) };
};

const add = async (body, upload, user) => {
  mustBeOn('The papers of the orders are');
  await prepare();
  const order = await Order.findOne({ orderNumber: Number(body?.orderNumber) || 0, removedFromTajAt: null }).lean();
  if (!order) throw refuse(404, 'This sales order is not in Tovus');
  const v = readBody(body);
  if (!upload) throw refuse(400, 'Choose the file');
  return withFile(upload, user, async (file) => {
    const { _id } = await Doc.create({
      ...v, orderNumber: order.orderNumber, customerName: order.customerName, cnicDigits: order.cnicDigits, title: words(body.title, 150) || file.name, file, date: new Date(), byName: nameOf(user), rev: 1,
      log: [line(user, 'Added')]
    });
    return { id: _id };
  });
};

const find = async (id) => {
  const doc = isId(id) ? await Doc.findOne({ _id: id, deletedAt: null }).lean() : null;
  if (!doc) throw refuse(404, 'This paper does not exist any more');
  return doc;
};

/** A paper listed in the Taj ERP gets its file here */
const attach = async (id, upload, user) => {
  mustBeOn('The papers of the orders are');
  const doc = await find(id);
  if (doc.file?.id) throw refuse(409, 'This paper has its file already. Add another paper instead.');
  if (!upload) throw refuse(400, 'Choose the file');
  return withFile(upload, user, async (file) => {
    await change(Doc, { _id: doc._id }, (now) => {
      if (now.file?.id || now.deletedAt) throw refuse(409, 'Somebody else has just changed this paper');
      return { file, log: [...(now.log || []), line(user, `File added: ${file.name}`)] };
    });
    return { id: doc._id };
  });
};

/** Taken off the list; the file stays in the database, so it can be brought back */
const remove = async (id, body, user) => {
  mustBeOn('The papers of the orders are');
  const reason = readReason(body?.reason);
  const doc = await find(id);
  await change(Doc, { _id: doc._id }, (now) => (now.deletedAt ? null : { deletedAt: new Date(), log: [...(now.log || []), line(user, `Deleted. Reason: ${reason}`)] }));
  return { id: doc._id };
};

const fileOf = async (id) => {
  const doc = await find(id);
  if (!doc.file?.id || !await File.exists({ _id: doc.file.id })) throw refuse(404, 'This file is still on the Taj ERP\'s server');
  return readFile(String(doc.file.id));
};

module.exports = { list, add, attach, remove, fileOf, prepare };

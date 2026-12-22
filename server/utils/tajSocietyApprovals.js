/**
 * Approval Master: a document goes through the stages of its type, one after the other. Each stage belongs to an
 * authority, and any user of that authority can approve it. Everything is kept in Tovus.
 */
const path = require('path');
const mongoose = require('mongoose');
const User = require('../models/User');
const Setup = require('../models/tajResidencia/TajSocietyApprovalSetup');
const Doc = require('../models/tajResidencia/TajSocietyApprovalDocument');
const File = require('../models/tajResidencia/TajSocietyApprovalFile');
const Transfer = require('../models/tajResidencia/TajSocietyTransfer');
const { paymentsInTovus } = require('./tajSocietyMaster');
// Loaded when needed: both use this file
const work = () => require('./tajSocietyTransferWork');
const audit = () => require('./tajSocietyTransferAudit');
const closings = () => require('./tajSocietyClosings');

const refuse = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const nameOf = (user) => [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email || '';
const typed = (v, label, max, required = true) => {
  const t = typeof v === 'string' ? v.trim() : '';
  if (required && !t) throw refuse(400, `Enter the ${label}`);
  if (t.length > max) throw refuse(400, `The ${label} can have up to ${max} characters`);
  return t;
};
const escapeRegex = (v) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isId = (v) => typeof v === 'string' && mongoose.isValidObjectId(v);

/** Next ID of a list; tries again when somebody else just took it */
const withNextNumber = async (Model, filter, save) => {
  for (let tries = 0; tries < 5; tries += 1) {
    const last = await Model.findOne(filter).sort({ number: -1 }).select('number').lean();
    try {
      return await save((last?.number || 0) + 1);
    } catch (err) {
      if (err.code !== 11000 || !Object.keys(err.keyPattern || {}).includes('number')) throw err;
    }
  }
  throw refuse(409, 'Several people are saving at once. Try again.');
};

// ─── Starting setup, as in the Taj ERP on 20 Dec 2026 (its API does not give it) ───

const TYPES = { 1: 'New Booking', 2: 'Transfer' };
const AUTHORITIES = {
  26: 'GM/Director Sales', 27: 'AM/Manager Operations', 28: 'AM/Manager Finance', 29: 'Sr. Manager/GM Finance', 30: 'Manager/HOD Internal Audit',
  31: 'Manager/HOD/GM Taxation', 32: 'AGM/GM/Director Operations', 33: 'Audit Officer', 34: 'Transfer Supervisor', 35: 'Operations Executive',
  36: 'Executive/Sr. Executive Transfers', 37: 'AM/Manager Transfers', 38: 'Legal/Law Officer', 39: 'Finance Executive/Officer'
};
// [ID, name, type, order, authority]
const STAGES = [
  [21, 'Operations', 1, 1, 35], [13, 'Sales', 1, 2, 26], [14, 'Operations', 1, 3, 27], [15, 'Finance', 1, 4, 28], [16, 'Accounts', 1, 5, 29],
  [17, 'Taxation', 1, 6, 31], [22, 'Operations', 1, 7, 32], [18, 'Internal Audit', 1, 8, 33], [19, 'Internal Audit', 1, 9, 30],
  [20, 'Transfers', 2, 1, 36], [23, 'Transfers', 2, 2, 37], [25, 'Legal', 2, 3, 38], [26, 'Taxation', 2, 4, 31], [24, 'Finance', 2, 5, 39],
  [27, 'Accounts', 2, 6, 29], [28, 'Internal Audit', 2, 7, 33], [29, 'Transfers', 2, 8, 32]
];

// Added in Tovus: the Taj ERP had fixed steps for these. Internal Audit comes before the last approval
const REQUEST_TYPES = { 101: ['Buyback', 'buyback'], 102: ['Cancellation', 'cancellation'], 103: ['Merger', 'merger'] };
const REQUEST_STAGES = [
  [101, 'Transfers', 101, 1, 37], [102, 'Finance', 101, 2, 39], [103, 'Internal Audit', 101, 3, 33], [104, 'Accounts', 101, 4, 29],
  [105, 'Transfers', 102, 1, 34], [106, 'Finance', 102, 2, 39], [107, 'Internal Audit', 102, 3, 33], [108, 'Accounts', 102, 4, 29],
  [109, 'Transfers', 103, 1, 37], [110, 'Finance', 103, 2, 39], [111, 'Internal Audit', 103, 3, 33]
];

let ready = null;
const add = (kind, number, values) => Setup.updateOne({ kind, number }, { $setOnInsert: values }, { upsert: true });
const addStartingSetup = async () => {
  await Setup.init(); // the unique index keeps two servers from adding it twice
  if (!await Setup.exists({ kind: 'ready', number: 1 })) await addFromTaj();
  if (!await Setup.exists({ kind: 'ready', number: 2 })) await addRequestTypes();
};
const addRequestTypes = async () => {
  for (const [n, [name, subject]] of Object.entries(REQUEST_TYPES)) await add('type', Number(n), { name, subject });
  const types = new Map((await Setup.find({ kind: 'type', subject: { $exists: true } }).select('number').lean()).map((t) => [t.number, t._id]));
  const authorities = new Map((await Setup.find({ kind: 'authority' }).select('number').lean()).map((a) => [a.number, a._id]));
  for (const [n, name, type, order, authority] of REQUEST_STAGES) await add('stage', n, { name, order, documentType: types.get(type), authority: authorities.get(authority) });
  await add('ready', 2, {});
};
const addFromTaj = async () => {
  for (const [n, name] of Object.entries(TYPES)) await add('type', Number(n), { name });
  for (const [n, name] of Object.entries(AUTHORITIES)) await add('authority', Number(n), { name });
  const ids = new Map((await Setup.find({ kind: { $in: ['type', 'authority'] } }).select('kind number').lean()).map((s) => [`${s.kind}${s.number}`, s._id]));
  for (const [n, name, type, order, authority] of STAGES) {
    await add('stage', n, { name, order, documentType: ids.get(`type${type}`), authority: ids.get(`authority${authority}`) });
  }
  await add('ready', 1, {}); // last, so a setup cut off half way goes on next time
};
const prepare = () => {
  ready = ready || addStartingSetup().catch((err) => { ready = null; throw err; });
  return ready;
};

// ─── Setup ───

const live = (kind) => Setup.find({ kind, removedAt: null });
const oneOf = async (kind, id, label) => {
  const found = isId(id) ? await Setup.findOne({ _id: id, kind, removedAt: null }).lean() : null;
  if (!found) throw refuse(404, `This ${label} does not exist`);
  return found;
};

const getSetup = async () => {
  const [types, authorities, stages, pending, auditIds] = await Promise.all([
    live('type').select('number name status subject').sort({ number: 1 }).lean(),
    live('authority').select('number name status users').sort({ number: 1 }).lean(),
    live('stage').select('number name documentType authority order canUpload').sort({ order: 1, number: 1 }).lean(),
    Doc.aggregate([{ $match: { state: 'pending' } }, { $group: { _id: '$documentType', n: { $sum: 1 } } }]),
    paymentsInTovus() ? audit().authorityIds() : [] // their stages are approved in Audit, Pre Audit: they need no users here
  ]);
  const users = await User.find({ _id: { $in: authorities.flatMap((a) => a.users || []) }, isActive: true }).select('firstName lastName email department position').lean();
  const userOf = new Map(users.map((u) => [String(u._id), person(u)]));
  const waiting = new Map(pending.map((p) => [String(p._id), p.n]));
  return {
    types: types.map((t) => ({ ...t, pending: waiting.get(String(t._id)) || 0 })),
    authorities: authorities.map((a) => ({ ...a, users: (a.users || []).map((u) => userOf.get(String(u))).filter(Boolean), ...(auditIds.includes(String(a._id)) ? { inPreAudit: true } : {}) })),
    stages
  };
};
const person = (u) => ({
  _id: u._id, name: nameOf(u), email: u.email || '', job: [u.position, u.department].filter((v) => typeof v === 'string' && v).join(', ')
});

const searchUsers = async (text) => {
  const words = text.split(/\s+/).filter(Boolean).slice(0, 5);
  if (!words.length) return [];
  const users = await User.find({
    isActive: true,
    $and: words.map((w) => ({ $or: ['firstName', 'lastName', 'email'].map((f) => ({ [f]: { $regex: escapeRegex(w), $options: 'i' } })) }))
  }).select('firstName lastName email department position').sort({ firstName: 1, lastName: 1 }).limit(25).lean();
  return users.map(person);
};

const sameName = (kind, name, exceptId) => Setup.exists({
  kind, removedAt: null, name: { $regex: `^${escapeRegex(name)}$`, $options: 'i' }, ...(exceptId ? { _id: { $ne: exceptId } } : {})
});

/** Document types and authorities: a name and a status */
const saveNamed = async (kind, label, id, body, user) => {
  const current = id ? await oneOf(kind, id, label) : null;
  const name = typed(body?.name, `${label} name`, 150);
  const status = body?.status === 'inactive' ? 'inactive' : 'active';
  if (await sameName(kind, name, current?._id)) throw refuse(409, `There is already a ${label} "${name}"`);
  if (kind === 'authority' && current && status === 'inactive') await refuseIfUsed(current);
  const values = { name, status, updatedByName: nameOf(user) };
  if (current) await Setup.updateOne({ _id: current._id }, { $set: values });
  else await withNextNumber(Setup, { kind }, (number) => Setup.create({ kind, number, ...values }));
};

/** Documents waiting at an authority nobody can approve for would be stuck */
const refuseIfUsed = async (authority) => {
  const stage = await Setup.findOne({ kind: 'stage', removedAt: null, authority: authority._id }).populate('documentType', 'name').lean();
  if (stage) throw refuse(409, `"${authority.name}" approves the stage "${stage.name}" of ${stage.documentType?.name}. Give that stage another authority first.`);
  if (await Doc.exists({ state: 'pending', 'stages.authority': authority._id })) throw refuse(409, `Pending documents still need the approval of "${authority.name}"`);
};

const remove = async (kind, label, id, user) => {
  const found = await oneOf(kind, id, label);
  if (kind === 'authority') await refuseIfUsed(found);
  if (kind === 'type') {
    if (await Doc.exists({ state: 'pending', documentType: found._id })) throw refuse(409, `"${found.name}" still has pending documents`);
    await Setup.updateMany({ kind: 'stage', documentType: found._id, removedAt: null }, { $set: { removedAt: new Date(), updatedByName: nameOf(user) } });
  }
  await Setup.updateOne({ _id: found._id }, { $set: { removedAt: new Date(), updatedByName: nameOf(user) } });
  if (kind === 'stage') await renumber(found.documentType);
};

const setUsers = async (id, body, user) => {
  const authority = await oneOf('authority', id, 'authority');
  const ids = Array.isArray(body?.users) ? [...new Set(body.users.map(String))] : null;
  if (!ids || ids.length > 200 || !ids.every(isId)) throw refuse(400, 'Choose the users');
  if (await User.countDocuments({ _id: { $in: ids }, isActive: true }) !== ids.length) throw refuse(400, 'One of these users does not exist or is not active');
  await Setup.updateOne({ _id: authority._id }, { $set: { users: ids, updatedByName: nameOf(user) } });
};

/** Orders of a type's stages are always 1, 2, 3...; `first` goes before another stage with the same order */
const renumber = async (documentType, first = null) => {
  const stages = await Setup.find({ kind: 'stage', documentType, removedAt: null }).select('order number').lean();
  stages.sort((a, b) => a.order - b.order || (String(b._id) === String(first)) - (String(a._id) === String(first)) || a.number - b.number);
  if (stages.length) await Setup.bulkWrite(stages.map((s, i) => ({ updateOne: { filter: { _id: s._id }, update: { $set: { order: i + 1 } } } })));
};

const saveStage = async (id, body, user) => {
  const current = id ? await oneOf('stage', id, 'stage') : null;
  const name = typed(body?.name, 'stage name', 150);
  const type = await oneOf('type', body?.documentType, 'document type');
  const authority = await oneOf('authority', body?.authority, 'authority');
  if (authority.status !== 'active') throw refuse(400, `"${authority.name}" is inactive`);
  const order = Number(body?.order);
  if (!Number.isInteger(order) || order < 1 || order > 100) throw refuse(400, 'The order number must be a whole number from 1 to 100');
  // Moving a stage down: it comes after the one that now has that order
  const sameType = current && String(current.documentType) === String(type._id);
  const values = {
    name, documentType: type._id, authority: authority._id, canUpload: body?.canUpload === true, updatedByName: nameOf(user),
    order: sameType && order > current.order ? order + 0.5 : order
  };
  const saved = current
    ? await Setup.findOneAndUpdate({ _id: current._id }, { $set: values }, { new: true }).lean()
    : await withNextNumber(Setup, { kind: 'stage' }, (number) => Setup.create({ kind: 'stage', number, ...values }));
  await renumber(type._id, saved._id);
  if (current && !sameType) await renumber(current.documentType);
};

// ─── Files ───

const FILE_TYPES = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
};
const MAX_FILE_MB = 10; // a database record holds at most 16 MB
const fileTypeOf = (name) => FILE_TYPES[path.extname(name || '').toLowerCase()] || null;

const saveFile = async (upload, user) => {
  if (!upload) return { id: null, name: '' };
  // Browsers send the name as UTF-8, multer reads it as latin1
  const name = path.basename(Buffer.from(upload.originalname, 'latin1').toString('utf8')).slice(-150);
  if (!fileTypeOf(name)) throw refuse(400, 'Upload a PDF, picture (JPG, PNG), Word or Excel file');
  if (!upload.size) throw refuse(400, 'This file is empty');
  const { _id } = await File.create({ name, size: upload.size, data: upload.buffer, uploadedBy: user._id });
  return { id: _id, name };
};
/** Saves the file first; when the rest is refused it is taken away again */
const withFile = async (upload, user, save) => {
  const file = await saveFile(upload, user);
  try {
    return await save(file);
  } catch (err) {
    if (file.id) await File.deleteOne({ _id: file.id }).catch(() => {});
    throw err;
  }
};
const readFile = async (id) => {
  const file = isId(id) ? await File.findById(id).lean() : null;
  if (!file) throw refuse(404, 'This file does not exist');
  return { name: file.name, type: fileTypeOf(file.name) || 'application/octet-stream', data: file.data.buffer || file.data };
};

// ─── Documents ───

const myAuthorities = (user) => Setup.distinct('_id', { kind: 'authority', users: user._id });

const TRANSFER_TYPE = 2; // number of the document type "Transfer"
const samePerson = (a, b) => (a?.code || '') === (b?.code || '') && (a?.cnicDigits || '') === (b?.cnicDigits || '');
/** Changed in the Taj ERP after it was sent: what was approved would no longer be what is transferred */
const isChanged = (sent, now) => sent.orderNumber !== now.orderNumber || !samePerson(sent.seller, now.seller) || !samePerson(sent.purchaser, now.purchaser);

/** Documents as the pages need them, with the transfer as it is in the Taj ERP now */
const present = async (rows, user) => {
  const ids = rows.filter((d) => d.transfer).map((d) => d.transfer.tajId);
  const inTovus = paymentsInTovus();
  const asked = rows.filter((d) => d.request).map((d) => d.request);
  const [mine, facts, found, auditIds] = await Promise.all([
    myAuthorities(user),
    asked.length ? closings().factsOf(asked) : new Map(),
    ids.length ? Transfer.find({ tajId: { $in: ids } }).select('-_id tajId orderNumber typeName plotSize seller purchaser fee feeDiscount feePaid taxNote stage removedFromTajAt state vouchers through jointPurchasers').lean() : [],
    inTovus && (ids.length || asked.length) ? audit().authorityIds() : []
  ]);
  const transfers = await work().withFees(found);
  const audited = new Set(auditIds);
  const own = new Set(mine.map(String));
  const byId = new Map(transfers.map((t) => [t.tajId, t]));
  return rows.map(({ createdBy, waitingFor, openTransfer, openRequest, transfer, request, ...d }) => {
    const now = transfer && byId.get(transfer.tajId);
    // Decided in Audit → Pre Audit, by the audit staff and then the Audit Director
    const inAudit = Boolean(transfer || request) && d.state === 'pending' && audited.has(String(waitingFor));
    return {
      ...d,
      isMine: String(createdBy) === String(user._id),
      inAudit,
      canDecide: d.state === 'pending' && !inAudit && own.has(String(waitingFor)),
      ...(request ? { request: { ...request, now: facts.get(String(request.id)) || null } } : {}),
      ...(transfer ? {
        transfer: {
          ...transfer,
          isChanged: Boolean(now) && isChanged(transfer, now),
          now: now ? {
            typeName: now.typeName, plotSize: now.plotSize, fee: now.fee, feeDiscount: now.feeDiscount, feePaid: now.feePaid, taxNote: now.taxNote, stage: now.stage, isActive: !now.removedFromTajAt,
            inTovus, through: now.through || '', jointPurchasers: now.jointPurchasers || []
          } : null
        }
      } : {})
    };
  });
};

/** The latest approval of each of these transfers (deleted ones do not count): Map tajId → document */
const ofTransfers = async (tajIds, user) => {
  const docs = await Doc.find({ 'transfer.tajId': { $in: tajIds }, state: { $ne: 'deleted' } }).select('-__v -history.by').sort({ number: 1 }).lean();
  const latest = new Map(docs.map((d) => [d.transfer.tajId, d]));
  return new Map((await present([...latest.values()], user)).map((d) => [d.transfer.tajId, d]));
};

/** The latest approval of each of these buybacks, cancellations or mergers: Map id → document */
const ofRequests = async (ids, user) => {
  const docs = await Doc.find({ 'request.id': { $in: ids }, state: { $ne: 'deleted' } }).select('-__v -history.by').sort({ number: 1 }).lean();
  const latest = new Map(docs.map((d) => [String(d.request.id), d]));
  return new Map((await present([...latest.values()], user)).map((d) => [String(d.request.id), d]));
};

const listDocuments = async ({ filter, sort = { number: -1 }, page, limit, user }) => {
  const [rows, total] = await Promise.all([
    Doc.find(filter).select('-__v -history.by').sort(sort).skip((page - 1) * limit).limit(limit).lean(),
    Doc.countDocuments(filter)
  ]);
  return {
    documents: await present(rows, user),
    total
  };
};

const documents = ({ name, type, state, ...rest }) => listDocuments({
  ...rest,
  filter: {
    ...(name ? { name: { $regex: escapeRegex(name), $options: 'i' } } : {}),
    ...(isId(type) ? { documentType: type } : {}),
    state: ['pending', 'approved', 'rejected', 'deleted'].includes(state) ? state : { $ne: 'deleted' }
  }
});

/** view: 'waiting' (documents this user can approve now, oldest first) or 'done' (those the user decided on) */
const myApprovals = async ({ view, ...rest }) => listDocuments(view === 'done'
  ? { ...rest, filter: { 'history.by': rest.user._id } }
  : { ...rest, filter: { state: 'pending', waitingFor: { $in: await myAuthorities(rest.user) } }, sort: { number: 1 } });

const stagesFor = async (typeId) => {
  const type = await oneOf('type', typeId, 'document type');
  if (type.status !== 'active') throw refuse(400, `"${type.name}" is inactive`);
  const stages = await live('stage').find({ documentType: type._id }).sort({ order: 1 }).populate('authority', 'name').lean();
  if (!stages.length) throw refuse(400, `"${type.name}" has no approval stages. Add them in Approval Stages first.`);
  return {
    documentType: type._id,
    typeName: type.name,
    stages: stages.map((s) => ({ name: s.name, authority: s.authority._id, authorityName: s.authority.name, canUpload: s.canUpload })),
    waitingFor: stages[0].authority._id
  };
};

const addDocument = async (body, upload, user) => {
  const name = typed(body?.name, 'document name', 200);
  const route = await stagesFor(body?.documentType);
  await withFile(upload, user, (file) => withNextNumber(Doc, {}, (number) => Doc.create({
    number, name, file, ...route, createdBy: user._id, createdByName: nameOf(user)
  })));
};

const transferRoute = async () => {
  const type = await Setup.findOne({ kind: 'type', number: TRANSFER_TYPE, removedAt: null }).select('_id').lean();
  if (!type) throw refuse(400, 'The document type "Transfer" was deleted in Approval Type');
  return stagesFor(String(type._id));
};

const requestRoute = async (kind) => {
  await prepare();
  const type = await Setup.findOne({ kind: 'type', subject: kind, removedAt: null }).select('_id').lean();
  if (!type) throw refuse(400, `The document type for a ${kind} was deleted in Approval Type`);
  return stagesFor(String(type._id));
};

/** Sends a buyback, cancellation or merger through the stages of its document type */
const sendRequest = async (request, name, user) => {
  const route = await requestRoute(request.kind);
  try {
    await withNextNumber(Doc, {}, (number) => Doc.create({ number, name, ...route, request, openRequest: request.id, createdBy: user._id, createdByName: nameOf(user) }));
  } catch (err) {
    if (err.code === 11000) throw refuse(409, `${request.label} was already sent for approval. Load the page again.`);
    throw err;
  }
};

/** Sends a transfer through the stages of the document type "Transfer". Nothing is written to the Taj ERP. */
const sendTransfer = async (tajId, upload, user) => {
  const t = Number.isInteger(tajId) ? await Transfer.findOne({ tajId, removedFromTajAt: null }).lean() : null;
  if (!t) throw refuse(404, 'This transfer is no longer in progress');
  if (!t.purchaser?.name) throw refuse(400, 'This transfer has no purchaser yet');
  const route = await transferRoute();
  if (paymentsInTovus()) await work().prepareToSend(t, user);
  const pick = ({ name, code, cnic, cnicDigits }) => ({ name, code, cnic, cnicDigits });
  try {
    await withFile(upload, user, (file) => withNextNumber(Doc, {}, (number) => Doc.create({
      number,
      name: `Transfer ${t.tajId}, order ${t.orderCode}: ${t.seller?.name || 'No name'} to ${t.purchaser.name}`.slice(0, 200),
      file,
      ...route,
      transfer: { tajId: t.tajId, orderNumber: t.orderNumber, orderCode: t.orderCode, seller: pick(t.seller || {}), purchaser: pick(t.purchaser) },
      openTransfer: t.tajId,
      createdBy: user._id,
      createdByName: nameOf(user)
    })));
  } catch (err) {
    if (err.code === 11000) throw refuse(409, `Transfer ${t.tajId} was already sent for approval. Load the page again.`);
    throw err;
  }
};

/** Only the person who added it, or an administrator, changes or deletes a document */
const ownDocument = async (id, user, isAdmin) => {
  const doc = isId(id) ? await Doc.findById(id).lean() : null;
  if (!doc) throw refuse(404, 'This document does not exist');
  if (!isAdmin && String(doc.createdBy) !== String(user._id)) throw refuse(403, 'Only the person who added this document can change it');
  if (doc.state !== 'pending') throw refuse(409, `This document is already ${doc.state}`);
  return doc;
};
const JUST_CHANGED = 'Somebody just decided on this document. Load the page again.';

const editDocument = async (id, body, upload, user, isAdmin) => {
  const doc = await ownDocument(id, user, isAdmin);
  if (doc.transfer) throw refuse(400, 'A transfer is changed on the Transfer pages, not here');
  if (doc.request) throw refuse(400, 'A buyback, cancellation or merger is changed on its own page, not here');
  // What somebody has approved must stay what they saw
  if (doc.stage > 0) throw refuse(409, 'This document already has an approval, so it cannot be changed');
  const name = typed(body?.name, 'document name', 200);
  const route = String(body?.documentType) === String(doc.documentType) ? {} : await stagesFor(body?.documentType);
  await withFile(upload, user, async (file) => {
    const done = await Doc.updateOne({ _id: doc._id, state: 'pending', stage: 0 }, { $set: { name, ...route, ...(file.id ? { file } : {}) } });
    if (!done.matchedCount) throw refuse(409, JUST_CHANGED);
  });
};

const deleteDocument = async (id, user, isAdmin) => {
  const doc = await ownDocument(id, user, isAdmin);
  if (doc.request) throw refuse(400, 'Withdraw it on its own page, so its order gets its status back');
  const done = await Doc.updateOne({ _id: doc._id, state: 'pending' }, { $set: { state: 'deleted', waitingFor: null, openTransfer: null, closedAt: new Date(), deletedByName: nameOf(user) } });
  if (!done.modifiedCount) throw refuse(409, JUST_CHANGED);
};

/**
 * body.stage = the stage on the person's screen, so a double click cannot also approve the next one.
 * viaAudit: from Audit → Pre Audit, which has checked who may decide.
 */
const decide = async (id, action, body, upload, user, { viaAudit = false } = {}) => {
  const doc = isId(id) ? await Doc.findById(id).lean() : null;
  if (!doc) throw refuse(404, 'This document does not exist');
  if (doc.state !== 'pending') throw refuse(409, `This document is already ${doc.state}`);
  if (Number(body?.stage) !== doc.stage || body?.stage === '') throw refuse(409, JUST_CHANGED);
  const stage = doc.stages[doc.stage];
  if (doc.request) closings().mustBeOn();
  const inTovus = Boolean(doc.transfer || doc.request) && paymentsInTovus();
  if (inTovus && !viaAudit && (await audit().authorityIds()).includes(String(doc.waitingFor))) throw refuse(409, 'This stage is decided in Audit → Pre Audit');
  if (!viaAudit && !await Setup.exists({ _id: doc.waitingFor, kind: 'authority', users: user._id })) throw refuse(403, `Only ${stage.authorityName} can decide on this stage`);
  const rejected = action === 'rejected';
  const note = typed(body?.note, rejected ? 'reason' : 'note', 1000, rejected);
  if (upload && !stage.canUpload) throw refuse(400, 'No file can be uploaded at this stage');
  if (doc.transfer && !rejected) {
    const now = await Transfer.findOne({ tajId: doc.transfer.tajId }).lean();
    if (now && isChanged(doc.transfer, now)) throw refuse(409, 'The order, seller or purchaser of this transfer was changed in the Taj ERP after it was sent. Reject it and send it again.');
  }
  const next = doc.stages[doc.stage + 1];
  if (inTovus && !rejected) {
    const authority = (await Setup.findById(doc.waitingFor).select('number').lean())?.number;
    if (doc.request) await closings().checkApprove(doc.request.kind, doc.request.id, { authority, last: !next, revision: body?.revision });
    else await work().checkApprove(doc.transfer.tajId, { authority, last: !next });
  }
  const closed = rejected || !next;
  await withFile(upload, user, async (file) => {
    const done = await Doc.updateOne(
      { _id: doc._id, state: 'pending', stage: doc.stage, waitingFor: doc.waitingFor, updatedAt: doc.updatedAt },
      {
        $set: {
          state: rejected ? 'rejected' : next ? 'pending' : 'approved',
          stage: rejected ? doc.stage : doc.stage + 1,
          waitingFor: closed ? null : next.authority,
          ...(rejected ? { openTransfer: null, openRequest: null } : {}),
          closedAt: closed ? new Date() : null
        },
        $push: { history: { stage: doc.stage, action, by: user._id, byName: nameOf(user), at: new Date(), note, file } }
      }
    );
    if (!done.modifiedCount) throw refuse(409, JUST_CHANGED);
  });
  if (!inTovus) return;
  if (rejected) {
    if (doc.request) await closings().rejected(doc.request.kind, doc.request.id, note, user);
    return;
  }
  if (next) { await audit().tellAudit(doc, next, user); return; }
  if (doc.request) {
    await closings().finish(doc.request.kind, doc.request.id, user).catch((err) => {
      throw refuse(err.statusCode || 500, `Your approval is saved, but ${doc.request.label} is not carried out yet: ${err.message}. Press Finish on its page to try again.`);
    });
    return;
  }
  await work().finish(doc.transfer.tajId, user).catch((err) => {
    throw refuse(err.statusCode || 500, `Your approval is saved, but the purchaser is not the owner yet: ${err.message} Open the transfer and press Finish to try again.`);
  });
};

module.exports = {
  TRANSFER_TYPE, transferRoute, requestRoute, sendRequest, ofRequests, present,
  prepare, getSetup, searchUsers, saveNamed, saveStage, setUsers, remove, documents, myApprovals, addDocument, sendTransfer, ofTransfers, editDocument, deleteDocument, decide, withFile, readFile, MAX_FILE_MB
};

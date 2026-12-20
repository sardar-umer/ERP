/**
 * Transfer check list, kept in Tovus. The Taj ERP's own (SP_CRM_GetMarkedCheckList) answers with no rows for every
 * transfer, so the items are set up here and ticked against the transfers copied from the Taj ERP.
 */
const mongoose = require('mongoose');
const TajSocietyCheckItem = require('../models/tajResidencia/TajSocietyCheckItem');
const TajSocietyCheckMark = require('../models/tajResidencia/TajSocietyCheckMark');
const TajSocietyTransfer = require('../models/tajResidencia/TajSocietyTransfer');
const TajSocietyTransferFee = require('../models/tajResidencia/TajSocietyTransferFee');

const STATES = ['not_started', 'in_progress', 'complete', 'no_items'];

const refuse = (statusCode, message) => Object.assign(new Error(message), { statusCode });

const activeItems = () => TajSocietyCheckItem.find({ isActive: true }).sort({ createdAt: 1, _id: 1 })
  .select('name transferType isRequired').lean();

/** The check list of one transfer. Complete = every required item ticked (every item when none is required). */
const checkListOf = (transfer, items, marks) => {
  const list = items.filter((i) => i.transferType === transfer.typeName).map((i) => {
    const m = marks.get(String(i._id));
    return {
      itemId: i._id,
      name: i.name,
      isRequired: i.isRequired,
      done: Boolean(m?.done),
      note: m?.note || '',
      markedByName: m?.markedByName || '',
      markedAt: m?.markedAt || null
    };
  });
  const required = list.filter((i) => i.isRequired);
  const needed = required.length ? required : list;
  const done = list.filter((i) => i.done).length;
  let state = 'in_progress';
  if (!list.length) state = 'no_items';
  else if (needed.every((i) => i.done)) state = 'complete';
  else if (!done) state = 'not_started';
  return { items: list, done, total: list.length, missingRequired: needed.filter((i) => !i.done).length, state };
};

/** Transfers (already read from the database) with their check list */
const withCheckLists = async (transfers) => {
  const [items, marks] = await Promise.all([
    activeItems(),
    TajSocietyCheckMark.find({ transferTajId: { $in: transfers.map((t) => t.tajId) } }).lean()
  ]);
  const byTransfer = new Map();
  marks.forEach((m) => {
    if (!byTransfer.has(m.transferTajId)) byTransfer.set(m.transferTajId, new Map());
    byTransfer.get(m.transferTajId).set(String(m.item), m);
  });
  return transfers.map((t) => ({ ...t, checkList: checkListOf(t, items, byTransfer.get(t.tajId) || new Map()) }));
};

/** Every transfer type known in Tovus: of the current transfers and of the fee list */
const transferTypes = async () => {
  const [a, b] = await Promise.all([TajSocietyTransfer.distinct('typeName'), TajSocietyTransferFee.distinct('typeName')]);
  return [...new Set([...a, ...b])].filter(Boolean).sort((x, y) => x.localeCompare(y));
};

const readItem = async (body, { id = null, transferType }) => {
  const name = typeof body?.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
  if (!name) throw refuse(400, 'Enter the display name');
  if (name.length > 500) throw refuse(400, 'The display name can have up to 500 characters');
  const same = (await activeItems()).find((i) => String(i._id) !== String(id)
    && i.transferType === transferType && i.name.toLowerCase() === name.toLowerCase());
  if (same) throw refuse(409, `"${same.name}" is already on the check list of ${transferType}`);
  return { name, isRequired: body.isRequired === true };
};

const validId = (id) => {
  if (!mongoose.isValidObjectId(id)) throw refuse(404, 'This check list item does not exist');
  return id;
};

const addItem = async (body, user) => {
  const transferType = body?.transferType;
  if (!(await transferTypes()).includes(transferType)) throw refuse(400, 'Choose a transfer type');
  return TajSocietyCheckItem.create({ ...await readItem(body, { transferType }), transferType, createdBy: user._id, updatedBy: user._id });
};

/** Name and mandatory only: an item stays on the check list of its transfer type */
const changeItem = async (id, body, user) => {
  const item = await TajSocietyCheckItem.findOne({ _id: validId(id), isActive: true });
  if (!item) throw refuse(404, 'This check list item does not exist');
  item.set({ ...await readItem(body, { id, transferType: item.transferType }), updatedBy: user._id });
  return item.save();
};

const removeItem = async (id, user) => {
  const item = await TajSocietyCheckItem.findOneAndUpdate({ _id: validId(id), isActive: true }, { $set: { isActive: false, updatedBy: user._id } });
  if (!item) throw refuse(404, 'This check list item does not exist');
};

/** Tick, untick or note one item of a transfer (only what is sent changes); returns the transfer's check list */
const markItem = async ({ transferId, itemId, body, user }) => {
  const set = {};
  if (typeof body?.done === 'boolean') {
    Object.assign(set, {
      done: body.done,
      markedBy: user._id,
      markedByName: [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email || '',
      markedAt: new Date()
    });
  }
  if (typeof body?.note === 'string') {
    if (body.note.trim().length > 300) throw refuse(400, 'The note can have up to 300 characters');
    Object.assign(set, { note: body.note.trim(), noteBy: user._id });
  }
  if (!Object.keys(set).length) throw refuse(400, 'Nothing to save');

  const tajId = Number(transferId);
  const transfer = Number.isInteger(tajId) ? await TajSocietyTransfer.findOne({ tajId, removedFromTajAt: null }).lean() : null;
  if (!transfer) throw refuse(404, 'This transfer is no longer in progress in the Taj ERP');
  const item = await TajSocietyCheckItem.findOne({ _id: validId(itemId), isActive: true }).lean();
  if (!item || item.transferType !== transfer.typeName) throw refuse(409, 'This item is no longer on the check list of this transfer. Load the page again.');

  const save = () => TajSocietyCheckMark.updateOne({ transferTajId: tajId, item: item._id }, { $set: set }, { upsert: true });
  // Two people marking a new item at the same moment: the second finds it there
  await save().catch((err) => { if (err.code !== 11000) throw err; return save(); });
  return (await withCheckLists([transfer]))[0].checkList;
};

module.exports = { STATES, activeItems, withCheckLists, transferTypes, addItem, changeItem, removeItem, markItem };

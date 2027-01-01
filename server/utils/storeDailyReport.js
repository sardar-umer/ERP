/**
 * Daily store report "Material Received and Issued", made from the store documents of one Pakistan day:
 *   IN   submitted GRNs, store returns (SRN), transfers from another store
 *   OUT  store issue notes (SIN), returns to vendors, transfers to another store
 * Drafts, rejected GRNs and cancelled SINs (with their reversal) are left out.
 * The store keeper submits it, somebody else approves it. What was signed is kept: when a document of that day changes
 * afterwards the report says so, and submitting again makes the next revision.
 */
const mongoose = require('mongoose');
const GoodsReceive = require('../models/procurement/GoodsReceive');
const GoodsIssue = require('../models/procurement/GoodsIssue');
const StoreReturn = require('../models/procurement/StoreReturn');
const StockTransfer = require('../models/procurement/StockTransfer');
const PurchaseReturn = require('../models/procurement/PurchaseReturn');
const Store = require('../models/procurement/Store');
const StoreDailyReport = require('../models/procurement/StoreDailyReport');
const User = require('../models/User');
const { pakistanDay, pkDayStart, pkDayEnd } = require('./pakistanDay');
require('../models/procurement/PurchaseOrder');
require('../models/procurement/CostCenter');
require('../models/general/Indent');
require('../models/hr/Department');
require('../models/hr/Project');

const refuse = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const nameOf = (u) => [u?.firstName, u?.lastName].filter(Boolean).join(' ').trim() || u?.email || '';
const first = (...values) => values.map((v) => String(v ?? '').trim()).find((v) => v && v !== '—') || '';
const qty = (v) => Math.round((Number(v) || 0) * 1000) / 1000;
const PERSON = 'firstName lastName email';

const readDay = (value) => {
  const day = String(value || '');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(day) ? new Date(`${day}T00:00:00.000Z`) : null;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== day) throw refuse(400, 'Choose the report date');
  if (day > pakistanDay()) throw refuse(400, 'The report date cannot be in the future');
  return day;
};

/** The chosen store with its sub-stores. Documents without a store belong to the first main store, as for the stock. */
const readStore = async (id) => {
  const stores = await Store.find().select('name code type parent isActive').sort({ type: 1, createdAt: 1 }).lean();
  if (!id) return { store: null, stores, ids: null };
  const store = stores.find((s) => String(s._id) === String(id));
  if (!store) throw refuse(404, 'This store does not exist');
  const ids = [store, ...stores.filter((s) => String(s.parent || '') === String(store._id))].map((s) => s._id);
  const fallback = stores.find((s) => s.isActive);
  if (fallback && String(fallback._id) === String(store._id)) ids.push(null);
  return { store, stores, ids };
};

const documentNo = ({ store, stores }, day) => {
  const word = (s) => String(s.name || '').split(/\s+/)[0].toUpperCase().replace(/[^A-Z0-9]/g, '');
  let prefix = 'ALL';
  if (store) prefix = word(store) && stores.filter((s) => word(s) === word(store)).length === 1 ? word(store) : store.code;
  return `${prefix}-STR-DMR-${day.replace(/-/g, '')}`;
};

const placeOf = (doc) => first(doc.chargeTo?.subProjectName, doc.chargeTo?.projectName, doc.project?.name);

const rowsOf = async (day, ids) => {
  const between = { $gte: pkDayStart(day), $lte: pkDayEnd(day) };
  const inStore = ids ? { store: { $in: ids } } : {};
  const indentDepartment = { path: 'purchaseOrder', select: 'indent', populate: { path: 'indent', select: 'department', populate: { path: 'department', select: 'name' } } };
  const [grns, sins, srns, transfers, vendorReturns, drafts] = await Promise.all([
    GoodsReceive.find({ ...inStore, receiveDate: between, status: { $in: ['Received', 'Complete', 'Partial'] } })
      .populate('receivedBy', PERSON).populate('project', 'name').populate('costCenter', 'name').populate(indentDepartment).sort({ createdAt: 1 }).lean(),
    GoodsIssue.find({ ...inStore, issueDate: between, status: 'Issued' }).populate('project', 'name').sort({ createdAt: 1 }).lean(),
    StoreReturn.find({ ...inStore, returnDate: between, kind: 'return' }).populate('createdBy', PERSON)
      .populate('goodsIssue', 'concernedDepartment departmentName').sort({ createdAt: 1 }).lean(),
    // Between two stores of this report nothing comes in or goes out
    ids ? StockTransfer.find({ transferDate: between, $or: [{ fromStore: { $in: ids } }, { toStore: { $in: ids } }] }).sort({ createdAt: 1 }).lean() : [],
    PurchaseReturn.find({ returnDate: between, status: { $in: ['confirmed', 'posted'] } })
      .populate({ path: 'goodsReceive', select: 'store items costCenter purchaseOrder', populate: [{ path: 'costCenter', select: 'name' }, indentDepartment] })
      .populate('createdBy', PERSON).sort({ createdAt: 1 }).lean(),
    GoodsReceive.countDocuments({ ...inStore, receiveDate: between, status: { $in: ['Draft', 'Returned'] } })
  ]);
  const has = (id) => !ids || ids.some((x) => String(x) === String(id ?? null));
  const grnDepartment = (g) => first(g?.purchaseOrder?.indent?.department?.name, g?.costCenter?.name);
  const rows = [];
  const add = (type, ref, item, quantity, department, receivedBy, remarks) => {
    if (qty(quantity) > 0) rows.push({ type, ref, item: first(item.itemName, item.itemCode), unit: first(item.unit), quantity: qty(quantity), department, receivedBy, remarks });
  };

  grns.forEach((g) => g.items.forEach((i) => add('IN', g.receiveNumber || '', i, i.acceptedQuantity ?? i.quantity,
    grnDepartment(g), first(g.preparedByName, nameOf(g.receivedBy)), first(i.notes, g.notes, g.narration, placeOf(g)))));
  srns.forEach((r) => r.items.forEach((i) => add('IN', r.returnNumber || '', i, i.quantity,
    first(r.goodsIssue?.concernedDepartment, r.goodsIssue?.departmentName), first(r.receivedByName, nameOf(r.createdBy)), `Returned from ${r.sinNumber || 'issue'}`)));
  transfers.forEach((t) => {
    const from = has(t.fromStore);
    if (from === has(t.toStore)) return;
    t.items.forEach((i) => add(from ? 'OUT' : 'IN', t.transferNumber || '', i, i.quantity, '', first(t.receivedByName),
      from ? `Transfer to ${t.toStoreSnapshot || 'another store'}` : `Transfer from ${t.fromStoreSnapshot || 'another store'}`));
  });
  sins.forEach((s) => s.items.forEach((i) => add('OUT', s.sinNumber || s.issueNumber || '', i, i.qtyIssued ?? i.quantity,
    first(s.concernedDepartment, s.departmentName, s.department), first(s.receivedByName, s.requestedByName, s.customerName),
    first(i.notes, s.requiredFor, s.purpose, s.customerName, placeOf(s)))));
  vendorReturns.filter((r) => r.goodsReceive && has(r.goodsReceive.store)).forEach((r) => r.items.forEach((i) => {
    const line = (r.goodsReceive.items || []).find((x) => String(x._id) === String(i.grnItem));
    add('OUT', r.returnNumber || '', { ...i, unit: line?.unit }, i.quantity, grnDepartment(r.goodsReceive), first(r.supplierName), 'Returned to vendor');
  }));
  rows.sort((a, b) => Number(a.type === 'OUT') - Number(b.type === 'OUT')); // IN first; the rest stays in order of entry
  return { rows, drafts };
};

/** IN and OUT per unit; "Nos." and "nos" are one unit */
const summaryOf = (rows) => {
  const units = new Map();
  rows.forEach((r) => {
    const key = r.unit.toLowerCase().replace(/[^a-z0-9]/g, '');
    const u = units.get(key) || { unit: r.unit || '—', in: 0, out: 0 };
    u[r.type === 'IN' ? 'in' : 'out'] = qty(u[r.type === 'IN' ? 'in' : 'out'] + r.quantity);
    units.set(key, u);
  });
  return [...units.values()];
};

const keyOf = (store, day) => `${store ? store._id : 'all'}-${day}`;
const sameRows = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const signer = (s) => (s?.at ? { user: s.user, name: s.name, signature: s.signature, at: s.at } : null);

const load = async ({ date, store: storeId }) => {
  const day = readDay(date);
  const scope = await readStore(storeId);
  const [{ rows, drafts }, signed] = await Promise.all([rowsOf(day, scope.ids), StoreDailyReport.findById(keyOf(scope.store, day)).lean()]);
  return { day, scope, rows, drafts, signed, changed: Boolean(signed) && !sameRows(signed.rows, rows) };
};

const view = ({ day, scope, rows: live, drafts, signed, changed }, user, mayApprove) => {
  const rows = signed ? signed.rows : live;
  return {
    day,
    store: scope.store ? { _id: scope.store._id, name: scope.store.name } : null,
    documentNo: documentNo(scope, day),
    revision: signed?.revision || 0,
    status: signed?.status || 'Not submitted',
    rows,
    summary: summaryOf(rows),
    preparedBy: signer(signed?.preparedBy),
    approvedBy: signer(signed?.approvedBy),
    drafts,
    changed,
    // The documents as they are now, to be submitted as the next revision
    now: changed ? { rows: live, summary: summaryOf(live) } : null,
    canSubmit: !signed || changed,
    canApprove: mayApprove && signed?.status === 'Submitted' && !changed && String(signed.preparedBy.user) !== String(user._id)
  };
};

const signature = async (user) => {
  const u = await User.findById(user._id).select(`${PERSON} digitalSignature`).lean();
  return { user: user._id, name: nameOf(u), signature: u?.digitalSignature || '', at: new Date() };
};
const JUST_CHANGED = 'Somebody else has just signed this report. Load it again.';

const submit = async (body, user) => {
  const { day, scope, rows, signed, changed } = await load(body);
  if (signed && !changed) throw refuse(409, 'This report is submitted already');
  // What is signed must be what was on the screen
  if (!sameRows(rows, body.rows)) throw refuse(409, 'The store documents of this day have just changed. Load the report again, then submit it.');
  const preparedBy = await signature(user);
  const revision = signed ? signed.revision + 1 : 0;
  const entry = { action: 'Submitted', revision, by: user._id, byName: preparedBy.name, at: preparedBy.at };
  const fields = { status: 'Submitted', rows, revision, preparedBy, approvedBy: { user: null, name: '', signature: '', at: null } };
  if (signed) {
    const done = await StoreDailyReport.updateOne({ _id: signed._id, revision: signed.revision }, { $set: fields, $push: { history: entry } });
    if (!done.modifiedCount) throw refuse(409, JUST_CHANGED);
    return;
  }
  try {
    await StoreDailyReport.create({ _id: keyOf(scope.store, day), day, store: scope.store?._id || null, ...fields, history: [entry] });
  } catch (err) {
    throw err.code === 11000 ? refuse(409, JUST_CHANGED) : err;
  }
};

const approve = async (body, user) => {
  const { signed, changed } = await load(body);
  if (!signed) throw refuse(409, 'The report is not submitted yet');
  if (signed.status === 'Approved') throw refuse(409, 'This report is approved already');
  if (changed) throw refuse(409, 'The store documents of this day changed after it was submitted. It has to be submitted again first.');
  if (Number(body.revision) !== signed.revision) throw refuse(409, JUST_CHANGED);
  if (String(signed.preparedBy.user) === String(user._id)) throw refuse(403, 'The report is approved by somebody else than the person who prepared it');
  const approvedBy = await signature(user);
  const done = await StoreDailyReport.updateOne({ _id: signed._id, revision: signed.revision, status: 'Submitted' }, {
    $set: { status: 'Approved', approvedBy },
    $push: { history: { action: 'Approved', revision: signed.revision, by: user._id, byName: approvedBy.name, at: approvedBy.at } }
  });
  if (!done.modifiedCount) throw refuse(409, JUST_CHANGED);
};

module.exports = { load, view, submit, approve };

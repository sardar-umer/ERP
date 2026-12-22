const { callTajProcedure } = require('./tajErpApi');
const { text, parseTimestampDay } = require('./tajErpValues');
const TajSocietyLien = require('../models/tajResidencia/TajSocietyLien');
const Order = require('../models/tajResidencia/TajSocietyOrder');
const change = require('./tajSocietyChange');
const nextNumbers = require('./tajSocietyNumbers');
const { paymentsInTovus, refuseTajCopy } = require('./tajSocietyMaster');
const { refuse, words, isoDay, line, mustBeOn, readDay, readReason, changesOf } = require('./tajSocietyCommon');

const PROCEDURE = 'SP_CRM_GetLienOrdersList';
const FRESH_MS = 2 * 60 * 1000;

const toLien = (r) => ({
  tajId: Number(r.ID),
  orderNumber: Number(text(r.OrderCode)) || null,
  orderCode: text(r.OrderCode),
  orderStatus: text(r.StatusName),
  customerName: text(r.CustomerFullName),
  customerCode: text(r.CustomerCode),
  cnic: text(r.CNIC),
  sector: text(r.CatalogueTitle),
  orderType: text(r.OrderType),
  plotSize: text(r.PlotSize),
  plotNumber: text(r.PlotNumber),
  bank: text(r.LienBank),
  createDate: parseTimestampDay(r.LienCreateDate),
  dischargeDate: parseTimestampDay(r.DischargeDate),
  referenceNumber: text(r.ReferanceNum)
});

/** Reads the list from the Taj ERP and makes the Tovus copy the same */
const readLiens = async () => {
  refuseTajCopy();
  const { rows } = await callTajProcedure(PROCEDURE, {}, { timeout: 30000 });
  const liens = rows.map(toLien).filter((l) => Number.isInteger(l.tajId) && l.tajId > 0);
  // An empty answer must not wipe the copy: it is far more likely a Taj ERP problem
  if (!liens.length && await TajSocietyLien.exists({ removedFromTajAt: null })) {
    throw new Error('The Taj ERP returned no liens');
  }
  const readAt = new Date();
  if (liens.length) {
    await TajSocietyLien.bulkWrite(liens.map((l) => ({
      updateOne: { filter: { tajId: l.tajId }, update: { $set: { ...l, readAt, removedFromTajAt: null } }, upsert: true }
    })), { ordered: false });
    await TajSocietyLien.updateMany(
      { tajId: { $nin: liens.map((l) => l.tajId) }, removedFromTajAt: null },
      { $set: { removedFromTajAt: readAt } }
    );
  }
  return readAt;
};

let reading = null; // people opening the page together share one read

const shown = () => TajSocietyLien.find({ removedFromTajAt: null })
  .select('-__v -removedFromTajAt -createdAt -updatedAt').sort({ orderNumber: 1, tajId: 1 }).lean();

/** The liens, read from the Taj ERP when the copy is older than 2 minutes; the last copy when the Taj ERP is down */
const getLiens = async ({ refresh = false } = {}) => {
  if (paymentsInTovus()) return { on: true, liens: await shown(), readAt: null, tajError: null };
  const last = await TajSocietyLien.findOne({ removedFromTajAt: null }).sort({ readAt: -1 }).select('readAt').lean();
  let readAt = last?.readAt || null;
  let tajError = null;
  if (refresh || !readAt || Date.now() - readAt.getTime() > FRESH_MS) {
    try {
      reading = reading || readLiens().finally(() => { reading = null; });
      readAt = await reading;
    } catch (err) {
      if (!readAt) throw err; // nothing to show instead
      tajError = err.message;
    }
  }
  return { on: false, liens: await shown(), readAt, tajError };
};

// ─── Kept in Tovus: added, changed and removed here ───

const DAYS = { createDate: 'Lien date', dischargeDate: 'Discharge date' };
const readLien = (body) => {
  const bank = words(body?.bank, 200);
  const referenceNumber = words(body?.referenceNumber);
  if (bank.length < 2) throw refuse(400, 'Write the bank that holds the lien');
  if (!referenceNumber) throw refuse(400, 'Write the reference number of the bank\'s letter');
  const createDate = readDay(body.createDate, 'lien date');
  const dischargeDate = words(body.dischargeDate) ? readDay(body.dischargeDate, 'discharge date') : null;
  if (dischargeDate && dischargeDate < createDate) throw refuse(400, 'The discharge date is before the lien date');
  return { bank, referenceNumber, createDate, dischargeDate };
};
const open = () => ({ $or: [{ dischargeDate: null }, { dischargeDate: { $gt: new Date() } }] });

const addLien = async (body, user) => {
  mustBeOn('Liens are');
  const values = readLien(body);
  const order = await Order.findOne({ orderNumber: Number(body.orderNumber) || 0, removedFromTajAt: null }).lean();
  if (!order) throw refuse(404, 'This sales order is not in Tovus');
  const other = await TajSocietyLien.findOne({ orderNumber: order.orderNumber, removedFromTajAt: null, ...open() }).select('bank').lean();
  if (other) throw refuse(409, `Order ${order.orderCode} is already under lien: ${other.bank}`);
  const [tajId] = await nextNumbers('lien', {
    highest: async () => (await TajSocietyLien.findOne().sort({ tajId: -1 }).select('tajId').lean())?.tajId, taken: (n) => TajSocietyLien.exists({ tajId: { $in: n } })
  });
  await TajSocietyLien.create({
    ...values, tajId, orderNumber: order.orderNumber, orderCode: order.orderCode, orderStatus: order.status, customerName: order.customerName, customerCode: order.customerCode, cnic: order.cnic,
    sector: order.block, orderType: order.orderType, plotSize: order.plotSize, plotNumber: order.plotNumber, log: [line(user, 'Lien marked')]
  });
  return { tajId };
};
const saveLien = async (tajId, work) => {
  mustBeOn('Liens are');
  const saved = await change(TajSocietyLien, { tajId: Number(tajId) || 0, removedFromTajAt: null }, work);
  if (!saved) throw refuse(404, 'This lien is not on the list any more');
  return { tajId: saved.tajId };
};
const editLien = (tajId, body, user) => {
  const values = readLien(body);
  return saveLien(tajId, (old) => {
    const note = changesOf({ bank: 'Bank', referenceNumber: 'Reference', ...DAYS }, old, values, (v, k) => (k in DAYS ? isoDay(v) || 'none' : v || 'empty'));
    if (!note) throw refuse(400, 'Nothing was changed');
    return { ...values, log: [...(old.log || []), line(user, note)] };
  });
};
const removeLien = (tajId, body, user) => {
  const reason = readReason(body?.reason);
  return saveLien(tajId, (old) => ({ removedFromTajAt: new Date(), log: [...(old.log || []), line(user, `Removed: ${reason}`)] }));
};

module.exports = { getLiens, toLien, addLien, editLien, removeLien };

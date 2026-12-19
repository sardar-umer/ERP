const { callTajProcedure } = require('./tajErpApi');
const { text, parseTimestampDay } = require('./tajErpValues');
const TajSocietyLien = require('../models/tajResidencia/TajSocietyLien');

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

/** The liens, read from the Taj ERP when the copy is older than 2 minutes; the last copy when the Taj ERP is down */
const getLiens = async ({ refresh = false } = {}) => {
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
  const liens = await TajSocietyLien.find({ removedFromTajAt: null })
    .select('-__v -removedFromTajAt -createdAt -updatedAt').sort({ orderNumber: 1, tajId: 1 }).lean();
  return { liens, readAt, tajError };
};

module.exports = { getLiens, toLien };

/**
 * Transfer fees: Taj ERP → Tovus (read only on the Taj ERP side).
 * The Taj ERP gives the fees of one exact plot size and plot type at a time and has no list of sizes, so every size
 * that Tovus knows is asked for. A fee for a size that no order has cannot be found this way.
 */
const TajSocietyTransferFee = require('../models/tajResidencia/TajSocietyTransferFee');
const TajSocietyOrder = require('../models/tajResidencia/TajSocietyOrder');
const { callTajProcedure } = require('./tajErpApi');
const { text } = require('./tajErpValues');
const backgroundCopy = require('./tajBackgroundCopy');
const nextNumbers = require('./tajSocietyNumbers');
const { paymentsInTovus, refuseTajCopy } = require('./tajSocietyMaster');

const PROCEDURE = 'SP_CRM_GetTransferFeeListing';
const PLOT_TYPES = { 1: 'Residential', 2: 'Commercial', 30: 'Villas' }; // the only ones with fees in Dec 2026
// Sizes known to have fees, for when not all orders are copied yet
const KNOWN_SIZES = ['20x40', '25x50', '30x30', '30x40', '30x60', '35x70', '40x80', '50x60', '50x90', '60x120', '75x120', '20x45 (apna ghar)', '25x50 (gulshan villa)'];

const tajSource = async (plotSize, itemTypeId) => {
  const ask = async () => (await callTajProcedure(PROCEDURE, { ProductName: plotSize, ItemTypeID: itemTypeId }, { timeout: 15000 })).rows;
  return ask().catch(ask); // one more try
};

const toFee = (r) => ({
  tajId: Number(r.TransferTypeID),
  typeName: text(r.TransferName),
  plotSize: text(r.ProductName).toLowerCase(), // "50X60" and "50x60" are the same size
  itemTypeId: Number(r.ItemTypeID) || null,
  plotType: PLOT_TYPES[r.ItemTypeID] || '',
  fee: Math.round((Number(r.TransferFee) || 0) * 100) / 100
});

/** One failed size stops the read: otherwise its fees would look deleted */
const readFees = async (source = tajSource) => {
  refuseTajCopy();
  const [orderSizes, copiedSizes] = await Promise.all([TajSocietyOrder.distinct('plotSize'), TajSocietyTransferFee.distinct('plotSize')]);
  const sizes = [...new Set([...KNOWN_SIZES, ...orderSizes, ...copiedSizes].filter(Boolean).map((s) => s.toLowerCase()))];
  const queue = sizes.flatMap((s) => Object.keys(PLOT_TYPES).map((id) => [s, Number(id)]));
  const fees = new Map();
  await Promise.all([0, 1].map(async () => {
    while (queue.length) {
      const [size, typeId] = queue.shift();
      try {
        (await source(size, typeId)).map(toFee).filter((f) => Number.isInteger(f.tajId) && f.tajId > 0).forEach((f) => fees.set(f.tajId, f));
      } catch (err) {
        queue.length = 0;
        throw err;
      }
    }
  }));
  if (!fees.size) throw new Error('The Taj ERP returned no transfer fees');
  await TajSocietyTransferFee.bulkWrite([...fees.values()].map((f) => ({
    updateOne: { filter: { tajId: f.tajId }, update: { $set: { ...f, removedFromTajAt: null } }, upsert: true }
  })), { ordered: false });
  await TajSocietyTransferFee.updateMany({ tajId: { $nin: [...fees.keys()] }, removedFromTajAt: null }, { $set: { removedFromTajAt: new Date() } });
  return fees.size;
};

const copy = backgroundCopy({ list: 'society_transfer_fees', freshMs: 60 * 60 * 1000, read: readFees });

const listFees = () => TajSocietyTransferFee.find({ removedFromTajAt: null })
  .select('-_id tajId typeName plotSize plotType fee').sort({ tajId: 1 }).lean();

/** Fees an order can have. Villas have their own ("25x50 (gulshan villa)"), and only those. */
const feesForOrder = async ({ size, orderType }) => {
  if (!paymentsInTovus() && !await TajSocietyTransferFee.exists({ removedFromTajAt: null })) await copy.run();
  const plain = (v) => /\d+x\d+/i.exec(String(v || ''))?.[0].toLowerCase();
  const wanted = plain(size);
  if (!wanted) return [];
  const plotType = /^commercial$/i.test(orderType) ? 'Commercial' : /^villas?$/i.test(orderType) ? 'Villas' : 'Residential';
  return (await listFees()).filter((f) => plain(f.plotSize) === wanted && f.plotType === plotType);
};

const refuse = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const words = (v) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');

/** Add a fee, or change its name or amount. Transfers already created keep the fee they were created with. */
const saveFee = async (id, body, user) => {
  if (!paymentsInTovus()) throw refuse(409, 'Transfer fees are still kept in the Taj ERP. Changing them in Tovus starts on the day of the switch-over.');
  const old = id === null ? null : await TajSocietyTransferFee.findOne({ tajId: Number(id) || 0, removedFromTajAt: null }).lean();
  if (id !== null && !old) throw refuse(404, 'This transfer fee does not exist');
  const typeName = words(body?.typeName);
  if (typeName.length < 3 || typeName.length > 100) throw refuse(400, 'Enter the transfer type, 3 to 100 characters');
  const fee = typeof body.fee === 'string' && !body.fee.trim() ? NaN : Number(body.fee);
  if (!Number.isFinite(fee) || fee < 0 || fee > 99999999 || Math.round(fee * 100) / 100 !== fee) throw refuse(400, 'Enter a correct fee');
  // The plot stays: another plot is another fee
  const plotSize = old ? old.plotSize : words(body.plotSize).toLowerCase();
  const plotType = old ? old.plotType : words(body.plotType);
  const itemTypeId = old ? old.itemTypeId : Number(Object.keys(PLOT_TYPES).find((k) => PLOT_TYPES[k] === plotType)) || null;
  if (!itemTypeId) throw refuse(400, 'Choose the plot type');
  const all = await listFees();
  if (!old && !all.some((f) => f.plotSize === plotSize) && !(await TajSocietyOrder.distinct('plotSize')).some((s) => s.toLowerCase() === plotSize)) throw refuse(400, 'Choose the plot size');
  const twin = all.find((f) => f.tajId !== old?.tajId && f.plotSize === plotSize && f.plotType === plotType && f.typeName.toLowerCase() === typeName.toLowerCase());
  // The Taj ERP has some twice with different fees: their amount may still be corrected
  if (twin && old?.typeName.toLowerCase() !== typeName.toLowerCase()) throw refuse(409, `"${twin.typeName}" already has a fee for ${plotSize}, ${plotType.toLowerCase()}: change that one`);
  if (old && old.typeName === typeName && old.fee === fee) throw refuse(400, 'Nothing was changed');
  const rs = (v) => `Rs ${v.toLocaleString('en-PK')}`;
  const line = {
    at: new Date(),
    byName: [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email || '',
    note: old ? `${old.typeName}, ${rs(old.fee)} → ${typeName}, ${rs(fee)}` : `Added with ${rs(fee)}`
  };
  if (old) {
    const saved = await TajSocietyTransferFee.updateOne({ tajId: old.tajId, updatedAt: old.updatedAt }, { $set: { typeName, fee }, $push: { log: line } });
    if (!saved.matchedCount) throw refuse(409, 'Somebody just changed this fee. Load the page again.');
    return { tajId: old.tajId };
  }
  const [tajId] = await nextNumbers('transfer-fee', {
    highest: async () => (await TajSocietyTransferFee.findOne().sort({ tajId: -1 }).select('tajId').lean())?.tajId,
    taken: (numbers) => TajSocietyTransferFee.exists({ tajId: { $in: numbers } })
  });
  await TajSocietyTransferFee.create({ tajId, typeName, plotSize, itemTypeId, plotType, fee, log: [line] });
  return { tajId };
};

/** Once Tovus keeps them nothing is read any more */
const refreshFeesIfOld = async (options) => (paymentsInTovus() ? { refreshing: false, lastSuccessAt: null, lastError: null } : copy.refreshIfOld(options));

module.exports = { listFees, feesForOrder, saveFee, readFees: copy.run, refreshFeesIfOld, PLOT_TYPES };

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

const PROCEDURE = 'SP_CRM_GetTransferFeeListing';
const PLOT_TYPES = { 1: 'Residential', 2: 'Commercial' }; // the only two with fees (3 to 8 tried in Dec 2026)
// Sizes known to have fees, for when not all orders are copied yet
const KNOWN_SIZES = ['20x40', '25x50', '30x30', '30x40', '30x60', '35x70', '40x80', '50x60', '50x90', '60x120', '75x120'];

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

/** Fees an order can have. Villas such as "25x50 (Gulshan Villa)" are listed under their plain size, as residential. */
const feesForOrder = async ({ size, orderType }) => {
  if (!await TajSocietyTransferFee.exists({ removedFromTajAt: null })) await copy.run();
  const plain = /^\d+x\d+/i.exec(String(size || '').trim())?.[0].toLowerCase();
  if (!plain) return [];
  return (await listFees()).filter((f) => f.plotSize === plain && f.plotType === (/^commercial$/i.test(orderType) ? 'Commercial' : 'Residential'));
};

module.exports = { listFees, feesForOrder, readFees: copy.run, refreshFeesIfOld: copy.refreshIfOld };

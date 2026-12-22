const mongoose = require('mongoose');

/**
 * Every plot of the society, also the unsold ones. From the Taj ERP's database backup: its API gives no plot list.
 * Its order is found by itemCode (TajSocietyOrder.itemCode).
 */
const tajSocietyPlotSchema = new mongoose.Schema(
  {
    tajId: { type: Number, required: true, unique: true }, // plot codes repeat in the Taj ERP, its ID does not
    itemCode: { type: String, default: '', index: true },
    plotNumber: { type: String, default: '' },
    sector: { type: String, default: '' },
    street: { type: String, default: '' },
    size: { type: String, default: '' },
    type: { type: String, default: '' }, // Residential, Commercial...
    category: { type: String, default: '' }, // "Corner, Park Face"
    sizeCode: { type: String, default: '', index: true }, // its size and price in TajSocietyPlotPrice
    bookingOrder: { type: Number, default: null }, // order being saved for it; emptied when that is done
    bookingAt: { type: Date, default: null },
    price: { type: Number, default: 0 }, // 0 for most: the price is on the order
    status: { type: String, default: '' }, // Sold, Active, Hold, Reserve, InActive, Generated
    isActive: { type: Boolean, default: true }, // false = switched off in the Taj ERP
    development: { type: String, default: '' },
    rdaNumber: { type: String, default: '' },
    possession: { type: String, default: '' }, // latest step: Possession Handed Over, Construction In Progress...
    possessionDate: { type: Date, default: null },
    asOf: { type: Date, default: null } // day of the backup it comes from
  },
  { timestamps: true }
);

module.exports = mongoose.model('TajSocietyPlot', tajSocietyPlotSchema);

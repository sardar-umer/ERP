const mongoose = require('mongoose');

/** Price list: one price per sector, type and plot size. Starts with the Taj ERP's (TBL_INV_MasterItem), kept in Tovus. */
module.exports = mongoose.model('TajSocietyPlotPrice', new mongoose.Schema(
  {
    code: { type: String, required: true, unique: true }, // the Taj ERP's size code; plots point to it (sizeCode)
    sector: { type: String, default: '' },
    sectorCode: { type: String, default: '' },
    type: { type: String, default: '' },
    size: { type: String, default: '' },
    price: { type: Number, default: 0 },
    processingFee: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
    log: [{ _id: false, at: Date, byName: String, note: String }],
    rev: { type: Number }
  },
  { timestamps: true }
));

const mongoose = require('mongoose');

/** Transfer fee per transfer type, plot size and plot type, copied from the Taj ERP (SP_CRM_GetTransferFeeListing) */
const tajSocietyTransferFeeSchema = new mongoose.Schema(
  {
    tajId: { type: Number, required: true, unique: true }, // TransferTypeID: the Taj ERP numbers each fee
    typeName: { type: String, default: '' },
    plotSize: { type: String, default: '' },
    itemTypeId: { type: Number, default: null },
    plotType: { type: String, default: '' },
    fee: { type: Number, default: 0 },
    removedFromTajAt: { type: Date, default: null }
  },
  { timestamps: true }
);

module.exports = mongoose.model('TajSocietyTransferFee', tajSocietyTransferFeeSchema);

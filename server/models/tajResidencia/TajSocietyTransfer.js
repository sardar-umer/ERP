const mongoose = require('mongoose');

const person = { name: { type: String, default: '' }, code: { type: String, default: '' }, cnic: { type: String, default: '' }, cnicDigits: { type: String, default: '' }, mobile: { type: String, default: '' } };

/** Plot transfers in progress (seller → purchaser), copied from the Taj ERP (SP_CRM_GetTransferListingGlobal) */
const tajSocietyTransferSchema = new mongoose.Schema(
  {
    tajId: { type: Number, required: true, unique: true },
    orderNumber: { type: Number, default: null, index: true },
    orderCode: { type: String, default: '' },
    transferDate: { type: Date, default: null }, // calendar day as UTC midnight; empty until T&R has cleared it
    typeName: { type: String, default: '' },
    plotSize: { type: String, default: '' },
    isSpecial: { type: Boolean, default: false },
    notes: { type: String, default: '' },
    seller: person,
    purchaser: person,
    fee: { type: Number, default: 0 },
    feeDiscount: { type: Number, default: 0 },
    feePaid: { type: Number, default: 0 },
    taxNote: { type: String, default: '' }, // tax receipt numbers, or a remark such as "Family transfer"
    hasCombinedPhoto: { type: Boolean, default: false },
    hasSellerPhoto: { type: Boolean, default: false },
    hasPurchaserPhoto: { type: Boolean, default: false },
    // Approvals given so far: 0 = waiting at T&R, 1 = T&R Supervisor, 2 = Finance, 3 = Finance Supervisor, 4 = after that
    stage: { type: Number, default: 0, index: true },
    // No longer in the Taj ERP's list of active transfers: finished or cancelled there
    removedFromTajAt: { type: Date, default: null }
  },
  { timestamps: true }
);

module.exports = mongoose.model('TajSocietyTransfer', tajSocietyTransferSchema);

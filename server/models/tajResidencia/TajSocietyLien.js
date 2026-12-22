const mongoose = require('mongoose');

/** Liens (plots mortgaged to a bank): the Tovus copy of the Taj ERP's Lien Marking list */
const tajSocietyLienSchema = new mongoose.Schema(
  {
    tajId: { type: Number, required: true, unique: true },
    orderNumber: { type: Number, default: null, index: true },
    orderCode: { type: String, default: '' },
    orderStatus: { type: String, default: '' },
    customerName: { type: String, default: '' },
    customerCode: { type: String, default: '' },
    cnic: { type: String, default: '' },
    sector: { type: String, default: '' },
    orderType: { type: String, default: '' },
    plotSize: { type: String, default: '' },
    plotNumber: { type: String, default: '' },
    bank: { type: String, default: '' },
    // Calendar days, stored as UTC midnight
    createDate: { type: Date, default: null },
    dischargeDate: { type: Date, default: null },
    referenceNumber: { type: String, default: '' },
    readAt: { type: Date, default: null },
    removedFromTajAt: { type: Date, default: null }, // or removed in Tovus
    log: { type: [{ _id: false, at: Date, byName: String, note: String }], default: undefined }, // in Tovus
    rev: { type: Number }
  },
  { timestamps: true }
);

module.exports = mongoose.model('TajSocietyLien', tajSocietyLienSchema);

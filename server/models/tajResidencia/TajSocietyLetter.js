const mongoose = require('mongoose');

/** Register of numbered letters given to customers. Starts with the Taj ERP's own (TBL_CRM_RefOrderLetter); a reprint keeps its number */
const schema = new mongoose.Schema(
  {
    tajId: { type: Number, default: undefined }, // from the Taj ERP
    key: { type: String, default: undefined }, // given in Tovus: "booking:120515", "intimation:15185". One letter each
    type: { type: String, enum: ['booking', 'acceptance', 'intimation'], required: true },
    number: { type: String, required: true },
    orderNumber: { type: Number, default: null },
    transferId: { type: Number, default: null },
    customerName: { type: String, default: '' },
    cnic: { type: String, default: '' },
    issuedAt: { type: Date, default: null },
    byName: { type: String, default: '' },
    log: { type: [{ _id: false, at: Date, byName: String, note: String }], default: undefined }, // printed again
    rev: { type: Number }
  },
  { timestamps: true }
);
schema.index({ tajId: 1 }, { unique: true, partialFilterExpression: { tajId: { $exists: true } } });
schema.index({ key: 1 }, { unique: true, partialFilterExpression: { key: { $exists: true } } });
schema.index({ number: 1 });
schema.index({ orderNumber: 1, type: 1 });
schema.index({ issuedAt: -1, _id: -1 });

module.exports = mongoose.model('TajSocietyLetter', schema);

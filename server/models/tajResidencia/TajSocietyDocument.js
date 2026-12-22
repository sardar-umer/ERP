const mongoose = require('mongoose');

/** Papers kept for a sales order: the Taj ERP's lists of files (order attachments and document manager), and files added in Tovus */
const schema = new mongoose.Schema(
  {
    tajKey: { type: String, default: undefined }, // "a36379" = order attachment, "d7537" = document manager
    orderNumber: { type: Number, default: null },
    customerName: { type: String, default: '' },
    cnicDigits: { type: String, default: '' },
    nature: { type: String, default: '' }, // Customer Receipts, Confidential Documents, Recovery Letters...
    type: { type: String, default: '' }, // Booking, Transfer, CNIC / ID Copy...
    title: { type: String, default: '' },
    notes: { type: String, default: '' },
    date: { type: Date, default: null },
    byName: { type: String, default: '' },
    file: { id: { type: mongoose.Schema.Types.ObjectId, default: null }, name: { type: String, default: '' } }, // no id = the file is still on the Taj ERP's server
    tajFile: { type: String, default: '' }, // where it is there
    deletedAt: { type: Date, default: null },
    log: { type: [{ _id: false, at: Date, byName: String, note: String }], default: undefined },
    rev: { type: Number }
  },
  { timestamps: true }
);
schema.index({ tajKey: 1 }, { unique: true, partialFilterExpression: { tajKey: { $exists: true } } });
schema.index({ orderNumber: 1, date: -1 });
schema.index({ date: -1, _id: -1 });
schema.index({ nature: 1, date: -1 });

module.exports = mongoose.model('TajSocietyDocument', schema);

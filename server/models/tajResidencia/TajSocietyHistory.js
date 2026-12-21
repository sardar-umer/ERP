const mongoose = require('mongoose');

/**
 * Records of the Taj ERP that its API does not give (finished transfers, buybacks, letters, joint owners...), from its
 * database backup. View only: new work is kept in the module's own collections. `orders`, `customers` and `cnics`
 * hold everyone and everything a record is about, so one search finds it.
 */
const tajSocietyHistorySchema = new mongoose.Schema(
  {
    kind: { type: String, required: true }, // see utils/tajSocietyRecords.js
    tajId: { type: Number, required: true }, // its ID in the Taj ERP's own table
    number: { type: String, default: '' }, // letter, credit note or form number
    date: { type: Date, default: null },
    status: { type: String, default: '' },
    type: { type: String, default: '' },
    amount: { type: Number, default: null },
    text: { type: String, default: '' }, // narration, address, file name
    orders: [String],
    customers: [String],
    cnics: [String], // digits only
    people: [{ _id: false, role: String, code: String, name: String, cnic: String, mobile: String }],
    steps: [{ _id: false, name: String, by: String, at: Date, note: String }], // approvals and rejection, in order
    lines: { type: [mongoose.Schema.Types.Mixed], default: undefined }, // merger targets, credit note orders
    more: { type: mongoose.Schema.Types.Mixed, default: undefined }, // label → value, shown as it is
    recordedBy: { type: String, default: '' },
    recordedAt: { type: Date, default: null },
    deletedInTaj: { type: Boolean, default: false },
    run: { type: String, required: true }, // import that wrote it; a newer one replaces it
    asOf: { type: Date, default: null } // day of the backup it comes from
  },
  { timestamps: false, minimize: true }
);

tajSocietyHistorySchema.index({ kind: 1, tajId: 1 }, { unique: true });
tajSocietyHistorySchema.index({ kind: 1, date: -1, tajId: -1 });
tajSocietyHistorySchema.index({ orders: 1 });
tajSocietyHistorySchema.index({ customers: 1 });
tajSocietyHistorySchema.index({ cnics: 1 });

module.exports = mongoose.model('TajSocietyHistory', tajSocietyHistorySchema);

const mongoose = require('mongoose');

/** A plot (order) that may not be transferred, by order of NAB, a court or the management. Starts with the Taj ERP's (TBL_CRM_PlotRestriction) */
const schema = new mongoose.Schema(
  {
    tajId: { type: Number, required: true, unique: true }, // goes on after the Taj ERP's numbers
    orderNumber: { type: Number, required: true },
    status: { type: String, enum: ['NOT TRANSFERABLE', 'UNDER RESTRICTION'], required: true }, // given to the order
    previousStatus: { type: String, default: '' }, // given back when the restriction is lifted
    date: { type: Date, required: true },
    reason: { type: String, default: '' },
    authority: { type: String, default: '' }, // NAB, Court, Other
    file: { type: { _id: false, id: mongoose.Schema.Types.ObjectId, name: String }, default: undefined },
    isActive: { type: Boolean, default: true },
    liftedOn: { type: Date, default: null },
    liftReason: { type: String, default: '' },
    log: { type: [{ _id: false, at: Date, byName: String, note: String }], default: undefined },
    rev: { type: Number }
  },
  { timestamps: true }
);
schema.index({ orderNumber: 1 }, { unique: true, partialFilterExpression: { isActive: true } }); // one at a time

module.exports = mongoose.model('TajSocietyRestriction', schema);

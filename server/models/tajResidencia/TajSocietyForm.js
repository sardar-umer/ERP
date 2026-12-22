const mongoose = require('mongoose');

/** A printed booking form with its note reference number. Starts with the Taj ERP's (TBL_CRM_AgentFormSeries) */
const schema = new mongoose.Schema(
  {
    tajId: { type: Number, required: true, unique: true }, // goes on after the Taj ERP's numbers
    formNumber: { type: String, required: true },
    reference: { type: String, required: true },
    formKey: { type: String, required: true }, // lower case: "tlp-1" and "TLP-1" are the same form
    referenceKey: { type: String, required: true },
    type: { type: String, default: '' }, // Cash Form, Adjustment Form...
    sizeCode: { type: String, default: '' }, // of TajSocietyPlotPrice
    sector: { type: String, default: '' },
    size: { type: String, default: '' },
    agentId: { type: Number, default: null },
    agentName: { type: String, default: '' },
    narration: { type: String, default: '' },
    isReplaced: { type: Boolean, default: false }, // no longer valid
    replacedBy: { type: String, default: '' }, // number of the form given instead
    isReceived: { type: Boolean, default: false },
    receivedAt: { type: Date, default: null }, // not known for most of the Taj ERP's
    isConfirmed: { type: Boolean, default: false },
    confirmedAt: { type: Date, default: null },
    isOrderCreated: { type: Boolean, default: false },
    orderNumber: { type: Number, default: null },
    customerCode: { type: String, default: '' },
    isActive: { type: Boolean, default: true },
    log: { type: [{ _id: false, at: Date, byName: String, note: String }], default: undefined },
    rev: { type: Number }
  },
  { timestamps: true }
);
const live = { unique: true, partialFilterExpression: { isActive: true } };
schema.index({ formKey: 1 }, live);
schema.index({ referenceKey: 1 }, live);

module.exports = mongoose.model('TajSocietyForm', schema);

const mongoose = require('mongoose');

/** The lists plots are made of: sectors, streets, categories, plot types and what a plot's state can be. Start with the Taj ERP's, kept in Tovus */
const schema = new mongoose.Schema(
  {
    kind: { type: String, enum: ['sector', 'street', 'category', 'type', 'possession', 'development', 'area', 'map'], required: true },
    code: { type: String, required: true }, // the Taj ERP's code
    name: { type: String, required: true },
    description: { type: String, default: '' },
    sectorCode: { type: String, default: '' }, // of a street
    percent: { type: Number, default: 0 }, // category: what it adds to the price
    order: { type: Number, default: 0 },
    isOpen: { type: Boolean, default: true }, // false = kept, but not offered for new plots
    removedAt: { type: Date, default: null },
    log: { type: [{ _id: false, at: Date, byName: String, note: String }], default: undefined },
    rev: { type: Number }
  },
  { timestamps: true }
);
schema.index({ kind: 1, code: 1 }, { unique: true });

module.exports = mongoose.model('TajSocietyInventoryItem', schema);

const mongoose = require('mongoose');

const slabs = { type: [Number], default: undefined };

/** Tax rates and DC rates of the Statement of Dues sheet. One record, kept in Tovus. */
const tajSocietyDuesSettingsSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'main', unique: true },
    // Percent for a value up to 50 million, up to 100 million, and above
    rates: {
      seller: { filer: slabs, nonFiler: slabs },
      purchaser: { filer: slabs, nonFiler: slabs }
    },
    defaultDcRate: { type: Number, default: 0 }, // Rs per sq ft
    dcRates: [{ _id: false, name: { type: String, trim: true }, rate: Number }], // other areas than the default
    validDays: { type: Number, default: 15 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedByName: { type: String, default: '' }
  },
  { timestamps: true }
);

module.exports = mongoose.model('TajSocietyDuesSettings', tajSocietyDuesSettingsSchema);

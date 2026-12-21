const mongoose = require('mongoose');

/**
 * Every table of the Taj ERP's databases, row by row as it was there (view only). Passwords are never brought in.
 * A table's rows are those of its current `run`: an import writes a whole new run first and switches to it at the end.
 */
const tableSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, unique: true }, // "IERP.TBL_CRM_Order"
    columns: [String],
    rows: { type: Number, default: 0 },
    blankRows: { type: Number, default: 0 }, // rows with nothing but a number: counted, not kept
    withheld: [String], // columns not brought in: passwords
    run: { type: String, required: true },
    importedAt: { type: Date, default: null },
    asOf: { type: Date, default: null }
  },
  { timestamps: false }
);

const rowSchema = new mongoose.Schema(
  {
    t: { type: String, required: true },
    run: { type: String, required: true },
    n: { type: Number, required: true }, // 1, 2, 3... without gaps, so any page is reached at once
    refs: { type: [String], default: undefined }, // o:order, c:customer code, n:CNIC digits
    data: mongoose.Schema.Types.Mixed // empty columns are left out; times are as the Taj ERP shows them
  },
  { timestamps: false, versionKey: false }
);
rowSchema.index({ t: 1, run: 1, n: 1 }, { unique: true });
rowSchema.index({ refs: 1, t: 1 }, { sparse: true });

module.exports = {
  TajSocietyArchiveTable: mongoose.model('TajSocietyArchiveTable', tableSchema),
  TajSocietyArchiveRow: mongoose.model('TajSocietyArchiveRow', rowSchema)
};

const mongoose = require('mongoose');

const { Schema } = mongoose;

/** Surcharge put on many installments at once from the Surcharge page, with what is needed to undo it */
const tajSocietySurchargeRunSchema = new Schema(
  {
    mode: { type: String, enum: ['add', 'overwrite'], required: true }, // add to the surcharge that is there, or replace it
    // saving and undoing last a moment; a run cut off by a server restart is finished later
    state: { type: String, enum: ['saving', 'done', 'undoing', 'undone'], default: 'saving' },
    beatAt: { type: Date, default: Date.now }, // when it was last worked on
    reason: { type: String, required: true },
    search: { type: Schema.Types.Mixed, default: {} }, // the page's search, shown in the list
    orders: { type: Number, default: 0 },
    total: { type: Number, default: 0 }, // what the surcharges went up (or down) by
    rows: [{ _id: false, orderNumber: Number, voucherCode: String, before: Number, after: Number }],
    skipped: [{ _id: false, orderNumber: Number, voucherCode: String, why: String }],
    by: { type: Schema.Types.ObjectId, ref: 'User' },
    byName: { type: String, default: '' },
    undoneAt: { type: Date, default: null },
    undoneBy: { type: Schema.Types.ObjectId, ref: 'User' },
    undoneByName: { type: String, default: '' },
    undoReason: { type: String, default: '' }
  },
  { timestamps: true }
);

tajSocietySurchargeRunSchema.index({ createdAt: -1 });

module.exports = mongoose.model('TajSocietySurchargeRun', tajSocietySurchargeRunSchema);

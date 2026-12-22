const mongoose = require('mongoose');

const { Schema } = mongoose;

/**
 * Money received from a society customer (the Taj ERP's "bank deposit"), and the installments it was applied to.
 * tajId: copied from the Taj ERP; what was applied there is only a sum here, its lines are in TajSocietyPayment.
 * number: received in Tovus.
 */
const tajSocietyReceiptSchema = new Schema(
  {
    tajId: { type: Number, default: undefined },
    number: { type: Number, default: undefined },

    customerTajId: { type: Number, required: true },
    customerCode: { type: String, default: '' },
    customerName: { type: String, default: '' },

    instrument: { type: String, trim: true, required: true },
    instrumentKey: { type: String, required: true }, // without spaces, in capitals: how duplicates are found
    amount: { type: Number, required: true },
    bankId: { type: Number, default: null }, // TajSocietyBank.tajId
    bank: { type: String, default: '' },
    typeCode: { type: Number, default: null },
    type: { type: String, default: '' },
    depositDate: { type: Date, default: null },
    creditDate: { type: Date, default: null },
    draweeBank: { type: String, default: '' },
    bankReference: { type: String, default: '' },
    bankSequence: { type: String, default: '' },
    notes: { type: String, default: '' },
    file: { id: { type: Schema.Types.ObjectId, default: null }, name: { type: String, default: '' } },

    tajApplied: { type: Number, default: 0 }, // applied in the Taj ERP, with surcharge
    applied: { type: Number, default: 0 }, // everything applied, with surcharge
    left: { type: Number, required: true }, // amount - applied
    lines: [{
      orderNumber: Number,
      voucherCode: String,
      type: { type: String },
      amount: Number,
      surcharge: Number,
      // The order is written after the receipt: 'saving' and 'removing' last a moment, and are finished later if the server stopped
      state: { type: String, enum: ['saving', 'applied', 'removing'], default: 'saving' },
      at: Date,
      byName: String
    }],

    verifiedByFinance: { type: Boolean, default: false },
    verifiedAt: { type: Date, default: null },
    verifiedByName: { type: String, default: '' },
    isLocked: { type: Boolean, default: false }, // made by a merger, buyback or cancellation: not edited, moved or deleted

    // Part of the money moved to another customer (mostly out of Suspense): the ID here is the new receipt's.
    // 'saving' lasts a moment; it is finished later if the server stopped before the new receipt was there
    moves: [{
      customerTajId: Number, customerCode: String, customerName: String, amount: Number, note: String,
      state: { type: String, enum: ['saving', 'done'], default: 'saving' },
      at: Date, by: { type: Schema.Types.ObjectId, ref: 'User' }, byName: String
    }],
    parentId: { type: Schema.Types.ObjectId, default: null }, // moved here from this receipt
    parentTajId: { type: Number, default: null }, // the same, moved in the Taj ERP
    // waiting, posting, posted, pending, failed; none = nothing to book; off = the link was off; moved = booked with the receipt it came from
    finance: { status: String, reason: String, amount: Number, at: Date, entries: [Schema.Types.ObjectId] },

    enteredAt: { type: Date, default: null },
    enteredByName: { type: String, default: '' },
    enteredBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    deletedAt: { type: Date, default: null },
    history: [{ _id: false, action: String, at: Date, by: { type: Schema.Types.ObjectId, ref: 'User' }, byName: String, note: String }],
    // The Taj ERP let the same instrument in twice; receipts saved in Tovus are kept apart by the index below
    noDuplicate: { type: Boolean, default: undefined },
    rev: { type: Number }
  },
  { timestamps: true }
);

tajSocietyReceiptSchema.index({ tajId: 1 }, { unique: true, partialFilterExpression: { tajId: { $exists: true } } });
tajSocietyReceiptSchema.index({ number: 1 }, { unique: true, partialFilterExpression: { number: { $exists: true } } });
tajSocietyReceiptSchema.index(
  { customerTajId: 1, bankId: 1, instrumentKey: 1 },
  { unique: true, partialFilterExpression: { noDuplicate: true }, name: 'one_instrument_per_customer_and_bank' }
);
tajSocietyReceiptSchema.index({ customerTajId: 1, enteredAt: -1 });
tajSocietyReceiptSchema.index({ customerCode: 1 });
tajSocietyReceiptSchema.index({ parentId: 1 }, { partialFilterExpression: { parentId: { $type: 'objectId' } } });
tajSocietyReceiptSchema.index({ parentTajId: 1 }, { partialFilterExpression: { parentTajId: { $type: 'number' } } });
tajSocietyReceiptSchema.index({ 'moves.state': 1 }, { sparse: true });
tajSocietyReceiptSchema.index({ 'lines.state': 1 }, { sparse: true });
tajSocietyReceiptSchema.index({ 'finance.status': 1 }, { sparse: true });
tajSocietyReceiptSchema.index({ creditDate: -1 });
tajSocietyReceiptSchema.index({ instrumentKey: 1 });
tajSocietyReceiptSchema.index({ enteredAt: -1, _id: -1 });
tajSocietyReceiptSchema.index({ depositDate: -1 });

module.exports = mongoose.model('TajSocietyReceipt', tajSocietyReceiptSchema);

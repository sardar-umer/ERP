const mongoose = require('mongoose');

/**
 * Order merger request: a client's orders are closed, and what was paid on them, less the merger fee, goes to one or
 * more customers. Kept in Tovus: the Taj ERP's API gives only the orders' status.
 */
const tajSocietyMergerSchema = new mongoose.Schema(
  {
    requestNumber: { type: Number, required: true, unique: true }, // Tovus's own count, shown as TM-1
    client: { tajId: { type: Number, required: true }, code: String, name: String, cnic: String },
    orders: [{
      _id: false,
      orderNumber: { type: Number, required: true },
      orderCode: String,
      block: String,
      plotSize: String,
      plotNumber: String,
      previousStatus: String, // given back when the request is rejected
      paid: { type: Number, required: true } // without transfer and other handling fees
    }],
    paid: { type: Number, required: true },
    fee: { type: Number, default: 0 },
    amount: { type: Number, required: true }, // paid - fee = the sum of the targets
    targets: [{ _id: false, tajId: { type: Number, required: true }, code: String, name: String, cnic: String, amount: { type: Number, required: true }, receiptId: mongoose.Schema.Types.ObjectId }],

    state: { type: String, enum: ['pending', 'approved', 'rejected', 'deleted'], default: 'pending' },
    holdsOrders: { type: Boolean, default: true }, // pending or approved: its orders cannot be in another merger
    revision: { type: Number, default: 1 }, // goes up with each edit, so nobody approves something they have not seen
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, default: '' },
    editedByName: { type: String, default: '' },
    editedAt: { type: Date, default: null },
    decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    decidedByName: { type: String, default: '' },
    decidedAt: { type: Date, default: null },
    decisionNote: { type: String, default: '', maxlength: 1000 },
    finishing: { type: Boolean, default: false }, // approved, being carried out
    log: { type: [{ _id: false, at: Date, byName: String, note: String }], default: undefined },
    // Its voucher in main Finance: posting, posted, pending, failed; none = nothing to book; off = the link was off
    finance: { status: String, reason: String, at: Date, entry: mongoose.Schema.Types.ObjectId },
  },
  { timestamps: true }
);

// An order is in one open or approved merger at most, also when two people create it at the same moment
tajSocietyMergerSchema.index({ 'orders.orderNumber': 1 }, { unique: true, partialFilterExpression: { holdsOrders: true }, name: 'one_merger_per_order' });
tajSocietyMergerSchema.index({ state: 1, requestNumber: -1 });

module.exports = mongoose.model('TajSocietyMerger', tajSocietyMergerSchema);

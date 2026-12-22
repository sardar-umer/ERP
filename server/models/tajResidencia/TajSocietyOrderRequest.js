const mongoose = require('mongoose');

/** A request on a sales order that needs approvals (buyback, cancellation, upgrade or downgrade). Kept in Tovus: the Taj ERP's API gives only the order's status. */
const tajSocietyOrderRequestSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ['buyback', 'cancellation', 'upgrade'], required: true },
    orderNumber: { type: Number, required: true },
    orderCode: { type: String, required: true },
    customerName: { type: String, default: '' }, // owner when the request was made
    customerCode: { type: String, default: '' },
    premiumAmount: { type: Number, default: 0 }, // buyback only: above 0 = premium, below 0 = discount
    // Upgrade or downgrade only: the plot the customer has, the one asked for, and the money (as it was when requested)
    change: {
      type: new mongoose.Schema({
        direction: { type: String, enum: ['upgrade', 'downgrade'], required: true },
        from: { sector: String, size: String, plotNumber: String, price: Number },
        to: { sector: String, size: String, plotNumber: String, price: Number },
        charges: { type: Number, default: 0 },
        paid: { type: Number, default: 0 }, // towards the plot's price: without fees, charges, taxes and feature price
        difference: Number, // new price - old price
        balance: Number // new price + charges - paid; below 0 = the customer gets money back
      }, { _id: false }),
      default: undefined
    },
    narration: { type: String, required: true, trim: true, maxlength: 2000 },

    // ─── Once society payments are kept in Tovus (utils/tajSocietyClosings.js) ───
    previousStatus: { type: String, default: '' }, // the order's, given back when the request is rejected or withdrawn
    penalty: { type: Number, default: 0 }, // cancellation: kept by the society
    refund: { type: Boolean, default: null }, // cancellation: is the rest given back? null = not decided yet
    // Money that stays with the society for a customer, to pay for another plot: becomes a receipt
    kept: { type: [{ _id: false, tajId: Number, code: String, name: String, cnic: String, amount: Number, receiptId: mongoose.Schema.Types.ObjectId }], default: undefined },
    cheques: { type: [{ title: String, number: String, amount: Number, issueDate: Date, at: Date, byName: String, voucher: mongoose.Schema.Types.ObjectId }], default: undefined },
    paid: { type: Number, default: null }, // on the order when it was completed
    plot: { type: { _id: false, itemCode: String, plotNumber: String, sector: String }, default: undefined }, // taken off the order
    finishing: { type: Boolean, default: false }, // approved, being carried out
    revision: { type: Number, default: 1 }, // goes up with each change of the money
    log: { type: [{ _id: false, at: Date, byName: String, note: String }], default: undefined },
    // Its voucher in main Finance: posting, posted, pending, failed; none = nothing to book; off = the link was off
    finance: { status: String, reason: String, at: Date, entry: mongoose.Schema.Types.ObjectId },

    state: { type: String, enum: ['in_progress', 'completed', 'rejected', 'deleted'], default: 'in_progress' },
    stage: { type: Number, default: 0 }, // approvals given = the step it waits at
    approvals: [{
      _id: false,
      by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      byName: String,
      at: Date,
      note: { type: String, default: '', maxlength: 500 }
    }],

    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    createdByName: { type: String, default: '' },
    closedAt: { type: Date, default: null }, // completed, rejected or deleted
    // A deleted request stays on record
    deletedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    deletedByName: { type: String, default: '' },
    deleteReason: { type: String, default: '', maxlength: 500 }
  },
  { timestamps: true }
);

// One open request per order, of whatever kind, also when two people create it at the same moment
tajSocietyOrderRequestSchema.index({ orderNumber: 1 }, { unique: true, partialFilterExpression: { state: 'in_progress' }, name: 'one_open_per_order' });
tajSocietyOrderRequestSchema.index({ kind: 1, state: 1, createdAt: -1 });

module.exports = mongoose.model('TajSocietyOrderRequest', tajSocietyOrderRequestSchema);

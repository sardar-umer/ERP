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

    state: { type: String, enum: ['in_progress', 'completed', 'deleted'], default: 'in_progress' },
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
    closedAt: { type: Date, default: null }, // completed or deleted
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

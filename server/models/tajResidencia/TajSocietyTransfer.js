const mongoose = require('mongoose');

const { ObjectId } = mongoose.Schema.Types;
const file = { id: { type: ObjectId, default: null }, name: { type: String, default: '' } };
const person = { name: { type: String, default: '' }, code: { type: String, default: '' }, cnic: { type: String, default: '' }, cnicDigits: { type: String, default: '' }, mobile: { type: String, default: '' } };

/** Plot transfers (seller → purchaser): copied from the Taj ERP (SP_CRM_GetTransferListingGlobal), or created in Tovus */
const tajSocietyTransferSchema = new mongoose.Schema(
  {
    tajId: { type: Number, required: true, unique: true },
    orderNumber: { type: Number, default: null, index: true },
    orderCode: { type: String, default: '' },
    transferDate: { type: Date, default: null }, // calendar day as UTC midnight; empty until T&R has cleared it
    typeName: { type: String, default: '' },
    plotSize: { type: String, default: '' },
    isSpecial: { type: Boolean, default: false },
    notes: { type: String, default: '' },
    seller: person,
    purchaser: person,
    fee: { type: Number, default: 0 },
    feeDiscount: { type: Number, default: 0 },
    feePaid: { type: Number, default: 0 },
    taxNote: { type: String, default: '' }, // tax receipt numbers, or a remark such as "Family transfer"
    hasCombinedPhoto: { type: Boolean, default: false },
    hasSellerPhoto: { type: Boolean, default: false },
    hasPurchaserPhoto: { type: Boolean, default: false },
    // Approvals given so far: 0 = waiting at T&R, 1 = T&R Supervisor, 2 = Finance, 3 = Finance Supervisor, 4 = after that
    stage: { type: Number, default: 0, index: true },
    // No longer in the Taj ERP's list of active transfers: finished or cancelled there
    // Closed in Tovus: this day is set too, so "in progress" is always removedFromTajAt = null
    removedFromTajAt: { type: Date, default: null },

    // ─── Only when Tovus keeps the transfers ───
    // '' = in progress. finishing and cancelling: being saved now, or cut off and to be done again
    state: { type: String, enum: ['', 'finishing', 'finished', 'cancelling', 'cancelled', 'converted'], default: '' },
    openOrder: { type: Number, default: null }, // its order while it is in progress: one per order, also when two people create it at once
    customerTajId: { type: Number, default: null }, // the purchaser in TajSocietyCustomer
    jointPurchasers: { type: [{ _id: false, tajId: Number, code: String, name: String, cnic: String, mobile: String }], default: undefined },
    through: { type: String, default: '' }, // agent
    vouchers: { type: [{ _id: false, voucherCode: String, type: { type: String }, amount: Number, dueDate: Date }], default: undefined },
    vouchersAt: { type: Date, default: null }, // when they were put on the order
    replaces: { type: Number, default: null }, // the Open Transfer it was made from
    photos: { seller: file, purchaser: file, combined: file },
    createdByName: { type: String, default: '' },
    closedByName: { type: String, default: '' },
    closeNote: { type: String, default: '' },
    log: { type: [{ _id: false, at: Date, byName: String, note: String }], default: undefined }
  },
  { timestamps: true }
);

tajSocietyTransferSchema.index({ openOrder: 1 }, { unique: true, partialFilterExpression: { openOrder: { $type: 'number' } }, name: 'one_open_per_order' });

module.exports = mongoose.model('TajSocietyTransfer', tajSocietyTransferSchema);

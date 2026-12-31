const mongoose = require('mongoose');

/**
 * Society Management customer, copied from the Taj ERP (SP_CRM_GetCustomerListing).
 * Matched on the Taj ERP's own ID: customer codes are not unique there.
 * The Taj ERP also returns the customer's app password; it is never stored, only whether a login exists.
 */
const tajSocietyCustomerSchema = new mongoose.Schema(
  {
    tajId: { type: Number, required: true, unique: true },
    code: { type: String, trim: true, default: '' },
    codeNumber: { type: Number, default: 0 }, // for sorting
    firstName: { type: String, trim: true, default: '' },
    lastName: { type: String, trim: true, default: '' },
    name: { type: String, trim: true, default: '' },
    relationName: { type: String, trim: true, default: '' },
    cnic: { type: String, trim: true, default: '' },
    cnicDigits: { type: String, default: '' }, // search with or without dashes
    mobile: { type: String, trim: true, default: '' },
    landline: { type: String, trim: true, default: '' },
    phoneDigits: { type: String, default: '' },
    email: { type: String, trim: true, default: '' },
    isFiler: { type: Boolean, default: false },
    notes: { type: String, trim: true, default: '' },
    referralName: { type: String, trim: true, default: '' },
    referralCnic: { type: String, trim: true, default: '' },
    userName: { type: String, trim: true, default: '' },
    hasLogin: { type: Boolean, default: false },

    // Kept here once the customer is saved in Tovus; until then they are the Taj ERP's records (TajSocietyHistory)
    peopleAt: { type: Date, default: null },
    addresses: [{ _id: false, id: String, type: { type: String }, text: String, city: String, country: String, isCurrent: Boolean }],
    contacts: [{ _id: false, id: String, relation: String, name: String, cnic: String, mobile: String, email: String, gender: String }], // next of kin
    photo: { type: { _id: false, id: mongoose.Schema.Types.ObjectId, name: String }, default: undefined },
    enteredByName: { type: String, default: '' }, // added in Tovus by
    addedByAgentId: { type: Number }, // added by this agent in the Agent Portal
    changeLog: [{ _id: false, at: Date, by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, byName: String, note: String }],
    rev: { type: Number },

    sourceHash: { type: String, default: '' }, // unchanged rows are not written again
    removedFromTajAt: { type: Date, default: null } // no longer in the Taj ERP's full list
  },
  { timestamps: true }
);

tajSocietyCustomerSchema.index({ codeNumber: -1, tajId: -1 });
tajSocietyCustomerSchema.index({ name: 1 });
tajSocietyCustomerSchema.index({ cnicDigits: 1 });

module.exports = mongoose.model('TajSocietyCustomer', tajSocietyCustomerSchema);

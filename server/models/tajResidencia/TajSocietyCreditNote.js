const mongoose = require('mongoose');

/** Credit note for a buyback or a sales commission. Starts with the Taj ERP's (TBL_CRM_CreditNote), kept in Tovus. */
const schema = new mongoose.Schema(
  {
    tajId: { type: Number, unique: true, sparse: true }, // of the Taj ERP; not there when made in Tovus
    sequence: { type: Number, required: true, unique: true }, // the running number in `number`: the Taj ERP's ID, its oldest numbers end differently
    number: { type: String, required: true }, // TJR-CR-2026-12-381
    date: { type: Date, required: true },
    type: { type: String, enum: ['Sales Commission', 'Buyback', 'General'], required: true },
    commissionType: { type: String, default: '' }, // Full Commission, Partial Commission
    status: { type: String, enum: ['Open', 'Closed'], default: 'Open' }, // Closed = audited
    // The order's figures as they were when the note was made
    lines: [{
      _id: false, orderNumber: Number, orderCode: String, customerName: String, sector: String, agentName: String,
      salePrice: Number, downPayment: Number, paid: Number,
      deduction: Number, // below 0 = deduction, above = premium
      maxPercent: Number, percent: Number,
      amount: Number // buyback: payable; else the commission
    }],
    dealerCommission: { type: Number, default: 0 }, // buyback only
    amount: { type: Number, default: 0 },
    issuedTo: { type: String, default: '' },
    remarks: { type: String, default: '' },
    teams: { type: [{ _id: false, name: String, issuedTo: String, percent: Number, amount: Number }], default: undefined }, // the commission shared by two
    file: { type: { _id: false, id: mongoose.Schema.Types.ObjectId, name: String }, default: undefined },
    createdByName: { type: String, default: '' },
    editors: { type: [mongoose.Schema.Types.ObjectId], default: undefined }, // who made or changed it: they do not close it themselves
    log: { type: [{ _id: false, at: Date, byName: String, note: String }], default: undefined },
    deletedAt: { type: Date, default: null },
    rev: { type: Number }
  },
  { timestamps: true }
);
schema.index({ 'lines.orderNumber': 1 });
schema.index({ date: -1, sequence: -1 });

module.exports = mongoose.model('TajSocietyCreditNote', schema);

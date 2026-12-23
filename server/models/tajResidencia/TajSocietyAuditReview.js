const mongoose = require('mongoose');

/**
 * What Audit decided on one charge of a society order, or on one change made to it (Audit → Society Audit).
 * One record per charge or change; earlier decisions are in `log`. The Taj ERP's own remarks stay in TajSocietyHistory (audit_remark).
 */
const schema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true }, // see utils/tajSocietyAudit.js
    kind: { type: String, enum: ['charge', 'change'], required: true },
    orderNumber: { type: Number, required: true },
    orderCode: { type: String, default: '' },
    customerName: { type: String, default: '' },
    voucherCode: { type: String, default: '' },
    title: { type: String, default: '' }, // "Principal, Rs 100,000" or "Changed: Discount Rs 0 → Rs 5,000"
    // The charge as it was when it was decided on: when it differs later, it has to be checked again
    figures: { type: { _id: false, amount: Number, discount: Number, surcharge: Number, surchargeDiscount: Number, dueDate: String }, default: undefined },
    state: { type: String, enum: ['cleared', 'not_cleared'], required: true },
    remark: { type: String, default: '' },
    finding: { type: mongoose.Schema.Types.ObjectId, ref: 'AuditFinding', default: null }, // of a charge that is not cleared
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    byName: { type: String, default: '' },
    at: { type: Date, required: true },
    log: [{ _id: false, at: Date, by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, byName: String, state: String, remark: String }],
    rev: { type: Number, default: 1 }
  },
  { timestamps: true }
);
schema.index({ orderNumber: 1 });
schema.index({ state: 1, at: -1 });

module.exports = mongoose.model('TajSocietyAuditReview', schema);

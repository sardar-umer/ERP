const mongoose = require('mongoose');

/** A payment plan: advance, then equal installments with the same gap between them. Kept in Tovus. */
const tajSocietyPaymentPlanSchema = new mongoose.Schema(
  {
    code: { type: Number, required: true, unique: true }, // the Taj ERP's plan code for those that came from it
    catalogue: { type: String, trim: true, default: '', maxlength: 100 }, // sector; empty = not set
    years: { type: Number, required: true }, // 0 = lump sum: all in one payment
    advancePercent: { type: Number, required: true },
    installments: { type: Number, required: true },
    gapMonths: { type: Number, required: true },
    downPaymentSplit: { type: Number, default: 0 },
    daysToStart: { type: Number, default: null }, // null = N/A
    isActive: { type: Boolean, default: true },
    removedAt: { type: Date, default: null }, // deleted ones stay on record
    updatedByName: { type: String, default: '' }
  },
  { timestamps: true }
);

module.exports = mongoose.model('TajSocietyPaymentPlan', tajSocietyPaymentPlanSchema);

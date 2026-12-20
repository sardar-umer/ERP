const mongoose = require('mongoose');

/** One line of a transfer type's check list (a document or step to confirm). Kept in Tovus: the Taj ERP's API gives no check list. */
const tajSocietyCheckItemSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 500 },
    // Each transfer type has its own check list, as in the Taj ERP
    transferType: { type: String, required: true, index: true },
    isRequired: { type: Boolean, default: false },
    // Removed items are only switched off, so what was ticked before stays on record
    isActive: { type: Boolean, default: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
  },
  { timestamps: true }
);

module.exports = mongoose.model('TajSocietyCheckItem', tajSocietyCheckItemSchema);

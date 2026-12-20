const mongoose = require('mongoose');

/** Files of Approval Master. Kept in the database: the uploads folder can be opened without signing in. */
const tajSocietyApprovalFileSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    size: { type: Number, required: true },
    data: { type: Buffer, required: true },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
  },
  { timestamps: true }
);

module.exports = mongoose.model('TajSocietyApprovalFile', tajSocietyApprovalFileSchema);

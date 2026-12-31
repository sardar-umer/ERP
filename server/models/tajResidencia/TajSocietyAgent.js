const mongoose = require('mongoose');

/** A sales agent added in Tovus. The Taj ERP's own agents are in its records (TajSocietyHistory, kind "agent"). */
module.exports = mongoose.model('TajSocietyAgent', new mongoose.Schema(
  {
    agentId: { type: Number, required: true, unique: true }, // from 100001 on, so it never meets a number of the Taj ERP
    shortName: { type: String, required: true },
    under: { type: String, default: '' }, // the agent it works under
    name: { type: String, required: true }, // as written on orders: "Kashif Khan - Counter Sales"
    nameKey: { type: String, required: true, unique: true }, // lower case: the same agent is never added twice
    mobile: { type: String, default: '' },
    commissionPercent: { type: Number, default: 0 },
    addedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    addedByName: { type: String, default: '' }
  },
  { timestamps: true }
));

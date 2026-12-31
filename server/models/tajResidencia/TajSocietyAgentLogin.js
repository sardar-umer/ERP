const mongoose = require('mongoose');

/** Email and password of a sales agent for the Agent Portal. Not a Tovus user: it opens nothing else. */
module.exports = mongoose.model('TajSocietyAgentLogin', new mongoose.Schema(
  {
    agentId: { type: Number, required: true, unique: true },
    agentName: { type: String, required: true },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true, select: false },
    session: { type: Number, default: 1 }, // goes up with every new password or when switched off: older sign-ins end
    isActive: { type: Boolean, default: true },
    lastLoginAt: { type: Date, default: null },
    log: [{ _id: false, at: Date, byName: String, note: String }]
  },
  { timestamps: true }
));

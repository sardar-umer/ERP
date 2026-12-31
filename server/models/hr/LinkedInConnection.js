const mongoose = require('mongoose');

/** The one LinkedIn profile that published jobs are posted on. The access token is stored encrypted. */
const linkedInConnectionSchema = new mongoose.Schema({
  key: { type: String, default: 'main', unique: true },
  personId: String,
  name: String,
  token: { type: String, select: false },
  expiresAt: Date,
  // LinkedIn refused the token before its end date (e.g. access removed on LinkedIn)
  refused: { type: Boolean, default: false },
  connectedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  connectedAt: Date
}, { timestamps: true });

module.exports = mongoose.model('LinkedInConnection', linkedInConnectionSchema);

const mongoose = require('mongoose');

/**
 * A second password on a Workshop section (Tracking, Personal Squad), on top of the ERP login and the role
 * permission. One document per section; no document or no hash = the section is not locked.
 * `version` goes up on every change, so unlocks given under an older password stop working.
 */
const workshopSectionLockSchema = new mongoose.Schema({
  section: { type: String, enum: ['tracking', 'squad'], required: true, unique: true },
  passwordHash: { type: String, default: '' },
  version: { type: Number, default: 1 },
  setBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  setAt: { type: Date }
}, { timestamps: true });

module.exports = mongoose.model('WorkshopSectionLock', workshopSectionLockSchema);

const mongoose = require('mongoose');

/** The sentences of a letter, when they were changed or confirmed in Tovus (defaults: utils/tajSocietyLetters.js) */
module.exports = mongoose.model('TajSocietyLetterText', new mongoose.Schema(
  {
    _id: String, // booking, acceptance, intimation
    subject: { type: String, default: '' },
    opening: { type: String, default: '' },
    notes: { type: String, default: '' }, // one per line
    closing: { type: String, default: '' },
    signatory: { type: String, default: '' }, // under the signature line
    log: { type: [{ _id: false, at: Date, byName: String, note: String }], default: undefined },
    rev: { type: Number }
  },
  { timestamps: true }
));

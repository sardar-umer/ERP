const mongoose = require('mongoose');

/** A check list item ticked (or noted) on one transfer */
const tajSocietyCheckMarkSchema = new mongoose.Schema(
  {
    transferTajId: { type: Number, required: true },
    item: { type: mongoose.Schema.Types.ObjectId, ref: 'TajSocietyCheckItem', required: true },
    done: { type: Boolean, default: false },
    note: { type: String, default: '', trim: true, maxlength: 300 },
    // Who last ticked or unticked it
    markedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    markedByName: { type: String, default: '' },
    markedAt: { type: Date, default: null },
    noteBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
  },
  { timestamps: true }
);

tajSocietyCheckMarkSchema.index({ transferTajId: 1, item: 1 }, { unique: true });

module.exports = mongoose.model('TajSocietyCheckMark', tajSocietyCheckMarkSchema);

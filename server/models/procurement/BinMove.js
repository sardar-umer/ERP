const mongoose = require('mongoose');

/**
 * Bin Move (BMV) — moves stock between bins inside one store + project (put-away, re-slotting).
 * Only the bin breakdown (BinStock) changes: the store + project ledger, average cost and accounts do not,
 * because the stock stays in the same store and project. A null location means "No bin".
 */
const binMoveSchema = new mongoose.Schema({
  moveNumber: { type: String, unique: true, trim: true },
  moveDate: { type: Date, default: Date.now },
  store: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
  project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
  item: { type: mongoose.Schema.Types.ObjectId, ref: 'Inventory', required: true },
  itemCode: { type: String, trim: true },
  itemName: { type: String, trim: true },
  unit: { type: String, trim: true },
  quantity: { type: Number, required: true, min: 0 },
  fromLocation: { type: mongoose.Schema.Types.ObjectId, ref: 'StoreLocation', default: null },
  fromCode: { type: String, trim: true, default: '' },
  toLocation: { type: mongoose.Schema.Types.ObjectId, ref: 'StoreLocation', default: null },
  toCode: { type: String, trim: true, default: '' },
  reason: { type: String, trim: true, default: '' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true }
}, { timestamps: true });

binMoveSchema.pre('save', async function (next) {
  if (!this.moveNumber) {
    const { nextDocumentNumber } = require('../../utils/documentSequence');
    this.moveNumber = await nextDocumentNumber({ key: 'BMV', model: 'BinMove', field: 'moveNumber', prefix: 'BMV', pad: 8 });
  }
  next();
});

binMoveSchema.index({ store: 1, createdAt: -1 });
binMoveSchema.index({ item: 1, store: 1 });
binMoveSchema.index({ fromLocation: 1 });
binMoveSchema.index({ toLocation: 1 });

module.exports = mongoose.model('BinMove', binMoveSchema);

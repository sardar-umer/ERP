const mongoose = require('mongoose');

/**
 * Workshop Store item — separate from the main Store module.
 * Stock = opening + IN − OUT from WorkshopStockTxn (correcting a log entry fixes the stock).
 */
const workshopStoreItemSchema = new mongoose.Schema({
  sku: { type: String, required: true, unique: true, trim: true, uppercase: true },
  name: { type: String, required: true, trim: true },
  unit: { type: String, trim: true, default: 'pc' },
  category: { type: String, trim: true, default: '' }, // Oil & lubricants, Filters, Tyres, Electrical…
  location: { type: String, trim: true, default: '' }, // rack / bin
  opening: { type: Number, default: 0 },
  min: { type: Number, default: 0 }, // reorder level
  unitCost: { type: Number, default: 0, min: 0 },
  notes: { type: String, trim: true, default: '' },
  isActive: { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

module.exports = mongoose.model('WorkshopStoreItem', workshopStoreItemSchema);

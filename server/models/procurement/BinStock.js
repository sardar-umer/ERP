const mongoose = require('mongoose');

/**
 * BinStock — how much of an item sits in one Location Master location (bin), per store + project.
 * A breakdown *under* the store + project stock (StockTransaction ledger / StockQuant):
 * valuation and average cost stay there. Stock not in any bin = ledger balance − sum of BinStock.
 * Kept in step by utils/binStock.syncBins after every stock movement. Rows at 0 are removed.
 */
const binStockSchema = new mongoose.Schema({
  store: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', required: true },
  project: { type: mongoose.Schema.Types.ObjectId, ref: 'Project', required: true },
  item: { type: mongoose.Schema.Types.ObjectId, ref: 'Inventory', required: true },
  location: { type: mongoose.Schema.Types.ObjectId, ref: 'StoreLocation', required: true },
  quantity: { type: Number, required: true, default: 0, min: 0 }
}, { timestamps: true });

binStockSchema.index({ store: 1, project: 1, item: 1, location: 1 }, { unique: true });
binStockSchema.index({ location: 1 });
binStockSchema.index({ item: 1, store: 1 });

module.exports = mongoose.model('BinStock', binStockSchema);

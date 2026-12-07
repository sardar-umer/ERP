const mongoose = require('mongoose');

/**
 * Workshop Store stock movement. IN = received (purchase / return), OUT = issued (to a vehicle / work order).
 * auto = written by a work order's repair record; those change only through the work order.
 */
const workshopStockTxnSchema = new mongoose.Schema({
  date: { type: Date, required: true, default: Date.now },
  type: { type: String, enum: ['IN', 'OUT'], required: true },
  item: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopStoreItem', required: true, index: true },
  qty: { type: Number, required: true, min: 0 },
  unitCost: { type: Number, default: 0 },
  ref: { type: String, trim: true, default: '' }, // bill / receipt / slip no.
  supplier: { type: String, trim: true, default: '' },
  vehicle: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopVehicle', default: null },
  workOrder: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopWorkOrder', default: null, index: true },
  cashApproval: { type: mongoose.Schema.Types.ObjectId, ref: 'CashApproval', default: null },
  auto: { type: Boolean, default: false },
  notes: { type: String, trim: true, default: '' },
  enteredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

module.exports = mongoose.model('WorkshopStockTxn', workshopStockTxnSchema);

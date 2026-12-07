const mongoose = require('mongoose');

/**
 * Scrap dump: old parts brought back from repairs (added automatically when a work order is completed
 * and the part is ticked "old part to scrap"), plus lots entered by hand (tyres, batteries, used oil…).
 * Proves every replaced part came back to the department, and records what the sale recovered.
 */
const workshopScrapSchema = new mongoose.Schema({
  lotNo: { type: String, required: true, unique: true, trim: true }, // SCR-0001
  date: { type: Date, required: true, index: true },
  description: { type: String, required: true, trim: true },
  category: { type: String, trim: true, default: '' }, // Metal, Tyres, Batteries, Used oil, Electrical…
  vehicle: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopVehicle', default: null, index: true },
  source: { type: String, trim: true, default: '' }, // free text when not from a vehicle
  workOrder: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopWorkOrder', default: null, index: true },
  woNumber: { type: String, trim: true, default: '' },
  partId: { type: mongoose.Schema.Types.ObjectId, default: null }, // repair part line that created this lot
  qty: { type: Number, default: 1, min: 0 },
  unit: { type: String, trim: true, default: 'pc' },
  weight: { type: Number, default: 0, min: 0 }, // kg
  estValue: { type: Number, default: 0, min: 0 },
  location: { type: String, trim: true, default: '' }, // place in the scrap yard
  status: { type: String, enum: ['In yard', 'Sold', 'Disposed'], default: 'In yard', index: true },
  buyer: { type: String, trim: true, default: '' },
  soldAmount: { type: Number, default: 0, min: 0 },
  soldDate: { type: Date, default: null },
  receiptRef: { type: String, trim: true, default: '' }, // receipt / auction / gate pass number
  notes: { type: String, trim: true, default: '' },
  enteredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

workshopScrapSchema.index({ workOrder: 1, partId: 1 });

module.exports = mongoose.model('WorkshopScrap', workshopScrapSchema);

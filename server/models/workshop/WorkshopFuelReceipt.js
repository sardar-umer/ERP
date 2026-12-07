const mongoose = require('mongoose');

/** Fuel received into a workshop tank (tanker delivery). */
const workshopFuelReceiptSchema = new mongoose.Schema({
  date: { type: Date, required: true },
  tank: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopFuelTank', required: true, index: true },
  litres: { type: Number, required: true, min: 0 },
  rate: { type: Number, default: 0, min: 0 },
  supplier: { type: String, trim: true, default: '' },
  ref: { type: String, trim: true, default: '' }, // delivery note no.
  notes: { type: String, trim: true, default: '' },
  enteredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

module.exports = mongoose.model('WorkshopFuelReceipt', workshopFuelReceiptSchema);

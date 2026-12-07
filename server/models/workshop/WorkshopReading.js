const mongoose = require('mongoose');

/** Mileage / engine-hours log of a workshop vehicle (manual entry, tracker import, work order, fuel slip). */
const workshopReadingSchema = new mongoose.Schema({
  vehicle: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopVehicle', required: true, index: true },
  date: { type: Date, required: true },
  reading: { type: Number, required: true, min: 0 },
  source: { type: String, enum: ['Manual', 'Tracker import', 'Work order', 'Fuel slip'], default: 'Manual' },
  notes: { type: String, trim: true, default: '' },
  enteredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

workshopReadingSchema.index({ vehicle: 1, date: -1 });

module.exports = mongoose.model('WorkshopReading', workshopReadingSchema);

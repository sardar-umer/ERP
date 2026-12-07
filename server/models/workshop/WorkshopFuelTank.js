const mongoose = require('mongoose');

/** Workshop fuel tank (petrol / diesel). Stock = opening + tanker receipts − fuel slips. */
const workshopFuelTankSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  fuel: { type: String, enum: ['Petrol', 'Diesel'], required: true },
  capacity: { type: Number, required: true, min: 1 },
  opening: { type: Number, default: 0, min: 0 }, // litres in the tank on openingDate
  openingDate: { type: Date, default: Date.now },
  rate: { type: Number, default: 0, min: 0 }, // current PKR per litre (updated by the last tanker receipt)
  location: { type: String, trim: true, default: '' },
  lowPercent: { type: Number, default: 20, min: 0, max: 100 }, // warning when the stock falls below this
  isActive: { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

module.exports = mongoose.model('WorkshopFuelTank', workshopFuelTankSchema);

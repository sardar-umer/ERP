const mongoose = require('mongoose');

/** Generator run log: hours run and diesel used. Diesel taken from a workshop tank writes a fuel slip (fuelIssue). */
const workshopGenLogSchema = new mongoose.Schema({
  date: { type: Date, required: true, index: true },
  generator: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopGenerator', required: true, index: true },
  hours: { type: Number, required: true, min: 0 },
  meter: { type: Number, default: null }, // hour-meter reading after the run (optional)
  diesel: { type: Number, default: 0, min: 0 },
  tank: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopFuelTank', default: null },
  fuelIssue: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopFuelIssue', default: null },
  operator: { type: String, trim: true, default: '' },
  reason: { type: String, trim: true, default: '' }, // load-shedding, maintenance run, event…
  notes: { type: String, trim: true, default: '' },
  enteredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

module.exports = mongoose.model('WorkshopGenLog', workshopGenLogSchema);

const mongoose = require('mongoose');

/**
 * Data from the vehicle trackers, imported from the tracker portal's Excel reports or entered by hand
 * (until an API connection exists): trips, ignition, positions, idle time, overspeed, harsh driving,
 * geofence, fuel-sensor readings and tamper events.
 */
const TYPES = ['trip', 'ignition', 'position', 'idle', 'overspeed', 'harsh', 'geofence', 'fuel', 'tamper'];
const workshopTrackerEventSchema = new mongoose.Schema({
  type: { type: String, enum: TYPES, required: true, index: true },
  vehicle: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopVehicle', required: true, index: true },
  date: { type: Date, required: true, index: true },
  time: { type: String, trim: true, default: '' }, // HH:MM
  end: { type: String, trim: true, default: '' }, // trip end / ignition off
  from: { type: String, trim: true, default: '' },
  to: { type: String, trim: true, default: '' },
  place: { type: String, trim: true, default: '' },
  km: { type: Number, default: null },
  minutes: { type: Number, default: null },
  speed: { type: Number, default: null },
  lat: { type: Number, default: null },
  lng: { type: Number, default: null },
  litres: { type: Number, default: null },
  event: { type: String, trim: true, default: '' }, // harsh braking / Exit / Power cut…
  driver: { type: String, trim: true, default: '' },
  status: { type: String, trim: true, default: '' }, // tamper: Open / Checked — OK / Action taken
  note: { type: String, trim: true, default: '' },
  source: { type: String, enum: ['Manual', 'Import', 'API'], default: 'Manual' },
  enteredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

workshopTrackerEventSchema.index({ type: 1, vehicle: 1, date: -1 });

module.exports = mongoose.model('WorkshopTrackerEvent', workshopTrackerEventSchema);
module.exports.TYPES = TYPES;

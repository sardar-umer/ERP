const mongoose = require('mongoose');

/**
 * Fuel slip: fuel issued from a workshop tank to a vehicle or a generator.
 * A vehicle slip with a meter reading also writes a 'Fuel slip' line in the mileage log (readingEntry);
 * the fuel average per vehicle is worked out from these readings.
 * A slip written by a generator run log has genLog set and changes only through that log.
 */
const workshopFuelIssueSchema = new mongoose.Schema({
  slipNo: { type: Number, required: true, unique: true },
  date: { type: Date, required: true, index: true },
  tank: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopFuelTank', required: true, index: true },
  vehicle: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopVehicle', default: null, index: true },
  generator: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopGenerator', default: null, index: true },
  driver: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopDriver', default: null },
  driverName: { type: String, trim: true, default: '' },
  reading: { type: Number, default: null }, // KM / HRS at fill
  readingEntry: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopReading', default: null },
  litres: { type: Number, required: true, min: 0 },
  rate: { type: Number, default: 0 }, // tank rate at the time of issue
  amount: { type: Number, default: 0 },
  issuedBy: { type: String, trim: true, default: '' },
  genLog: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopGenLog', default: null },
  notes: { type: String, trim: true, default: '' },
  enteredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

module.exports = mongoose.model('WorkshopFuelIssue', workshopFuelIssueSchema);

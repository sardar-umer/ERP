const mongoose = require('mongoose');

/** Drivers and machine operators, with licence and the vehicle each one is assigned to. */
const workshopDriverSchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true, trim: true }, // DRV-01…
  name: { type: String, required: true, trim: true },
  category: { type: String, enum: ['Lite vehicle driver', 'Heavy machine operator', 'Tractor driver', 'Motorbike rider', 'Squad driver', 'Other'], default: 'Lite vehicle driver' },
  phone: { type: String, trim: true, default: '' },
  cnic: { type: String, trim: true, default: '' },
  licenseNo: { type: String, trim: true, default: '' },
  licenseType: { type: String, trim: true, default: '' }, // LTV / HTV / Motorcycle / PSV
  licenseExpiry: { type: Date, default: null },
  vehicle: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopVehicle', default: null },
  status: { type: String, enum: ['On duty', 'On leave', 'Off duty', 'Left'], default: 'On duty' },
  employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
  notes: { type: String, trim: true, default: '' },
  isActive: { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

module.exports = mongoose.model('WorkshopDriver', workshopDriverSchema);

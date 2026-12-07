const mongoose = require('mongoose');

/**
 * Workshop vehicle register (Admin → Workshop). Replaces Admin → Vehicle Management.
 * Covers lite vehicles, motorbikes / loader rickshaws, heavy machinery and Personal Squad (SGC) vehicles.
 * Service items fall due by KM, engine hours or days; documents by expiry date.
 */

const serviceItemSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  basis: { type: String, enum: ['km', 'hrs', 'days'], required: true },
  interval: { type: Number, required: true, min: 1 },
  lastReading: { type: Number, default: null }, // KM / HRS when last done (km / hrs basis)
  lastDate: { type: Date, default: null },
  notes: { type: String, trim: true, default: '' }
});

const documentSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true }, // Token Tax, Insurance, Registration / Smart Card, Route Permit…
  expiry: { type: Date, default: null },
  ref: { type: String, trim: true, default: '' }
});

const historySchema = new mongoose.Schema({
  date: { type: Date, required: true },
  workOrderNo: { type: String, trim: true, default: '' }, // '(paper record)' for old entries
  workOrder: { type: mongoose.Schema.Types.ObjectId, default: null },
  work: { type: String, required: true, trim: true },
  reading: { type: Number, default: null },
  cost: { type: Number, default: 0 },
  by: { type: String, trim: true, default: '' },
  enteredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
});

const photoSchema = new mongoose.Schema({
  slot: { type: Number, min: 1, max: 4 },
  url: String,
  filename: String,
  originalName: String,
  uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  uploadedAt: { type: Date, default: Date.now }
});

const workshopVehicleSchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true, trim: true }, // L01, B01, H01, Q01…
  category: { type: String, enum: ['lite', 'bike', 'heavy', 'squad'], required: true, index: true },
  plate: { type: String, required: true, trim: true }, // registration no. or machine code
  make: { type: String, trim: true, default: '' },
  model: { type: String, trim: true, default: '' },
  name: { type: String, required: true, trim: true },
  year: { type: Number, default: null },
  colour: { type: String, trim: true, default: '' },
  department: { type: String, trim: true, default: '' },
  group: { type: String, trim: true, default: '' }, // e.g. "Project Taj", "TCM Taj" for bikes
  status: { type: String, enum: ['Working', 'Out of Order', 'In Workshop', 'Not recorded', 'Condemned'], default: 'Not recorded', index: true },
  fuel: { type: String, enum: ['Petrol', 'Diesel', 'Electric', 'Hybrid', 'Not recorded'], default: 'Not recorded' },
  unit: { type: String, enum: ['KM', 'HRS'], default: 'KM' },
  reading: { type: Number, default: 0, min: 0 },
  readingDate: { type: Date, default: null },
  expectedAverage: { type: Number, default: null }, // KM per litre (KM) or litres per hour (HRS)
  capacity: { type: Number, default: null }, // seats
  chassisNo: { type: String, trim: true, default: '' },
  engineNo: { type: String, trim: true, default: '' },
  purchaseDate: { type: Date, default: null },
  purchasePrice: { type: Number, default: null },
  driver: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopDriver', default: null },
  remarks: { type: String, trim: true, default: '' },
  serviceItems: [serviceItemSchema],
  documents: [documentSchema],
  history: [historySchema],
  extra: [{ label: { type: String, trim: true }, value: { type: String, trim: true } }],
  photos: [photoSchema],
  squad: {
    sr: Number,
    regCity: String,
    cls: String,
    ownership: String,
    condition: String,
    sheetRemarks: String
  },
  trakkerPhone: { type: String, trim: true, default: '' },
  trakkerDeviceId: { type: String, trim: true, default: '' }, // IMEI / device ID
  tracker: { // tracker ↔ vehicle matching (Workshop → Tracking)
    alias: { type: String, trim: true, default: '' }, // name of the vehicle in the tracker portal
    kind: { type: String, trim: true, default: '' }, // Standard GPS / Heavy machine (engine hours) / Bike mini
    sim: { type: String, trim: true, default: '' },
    recordsHours: { type: Boolean, default: false },
    fuelSensor: { type: Boolean, default: false },
    installDate: { type: Date, default: null },
    notes: { type: String, trim: true, default: '' }
  },
  legacyVehicle: { type: mongoose.Schema.Types.ObjectId, default: null }, // old Admin → Vehicle Management record
  isActive: { type: Boolean, default: true, index: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

workshopVehicleSchema.index({ plate: 1 });

module.exports = mongoose.model('WorkshopVehicle', workshopVehicleSchema);

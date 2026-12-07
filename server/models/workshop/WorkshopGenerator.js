const mongoose = require('mongoose');

/** Generator looked after by the workshop. Run hours = openingHours + logged hours; service by hours or days. */
const serviceItemSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  basis: { type: String, enum: ['hrs', 'days'], required: true },
  interval: { type: Number, required: true, min: 1 },
  lastReading: { type: Number, default: null },
  lastDate: { type: Date, default: null },
  notes: { type: String, trim: true, default: '' }
});

const historySchema = new mongoose.Schema({
  date: { type: Date, required: true },
  work: { type: String, required: true, trim: true },
  hours: { type: Number, default: null },
  cost: { type: Number, default: 0 },
  by: { type: String, trim: true, default: '' },
  enteredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
});

const workshopGeneratorSchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true, trim: true }, // GEN-01…
  name: { type: String, required: true, trim: true },
  make: { type: String, trim: true, default: '' },
  model: { type: String, trim: true, default: '' },
  kva: { type: Number, default: null },
  serialNo: { type: String, trim: true, default: '' },
  location: { type: String, trim: true, default: '' },
  status: { type: String, enum: ['Standby', 'Running', 'Out of Order', 'Condemned'], default: 'Standby' },
  openingHours: { type: Number, default: 0, min: 0 },
  openingDate: { type: Date, default: Date.now },
  expectedLph: { type: Number, default: null }, // expected diesel litres per running hour
  serviceItems: [serviceItemSchema],
  history: [historySchema],
  notes: { type: String, trim: true, default: '' },
  isActive: { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

module.exports = mongoose.model('WorkshopGenerator', workshopGeneratorSchema);

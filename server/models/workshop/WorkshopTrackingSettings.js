const mongoose = require('mongoose');

/**
 * One document: the tracker company's details, the API details, the answers to the tracker
 * capabilities report (requirement key → status / answer), and the limits used for tracker warnings.
 */
const workshopTrackingSettingsSchema = new mongoose.Schema({
  key: { type: String, default: 'main', unique: true },
  vendor: {
    company: { type: String, trim: true, default: '' }, contact: { type: String, trim: true, default: '' },
    phone: { type: String, trim: true, default: '' }, email: { type: String, trim: true, default: '' },
    quoteRef: { type: String, trim: true, default: '' }, notes: { type: String, trim: true, default: '' }
  },
  api: {
    baseUrl: { type: String, trim: true, default: '' }, docsUrl: { type: String, trim: true, default: '' },
    auth: { type: String, trim: true, default: '' }, format: { type: String, trim: true, default: '' },
    frequency: { type: String, trim: true, default: '' }, techContact: { type: String, trim: true, default: '' },
    notes: { type: String, trim: true, default: '' }
  },
  requirements: { type: mongoose.Schema.Types.Mixed, default: {} }, // { odo: { status, answer, notes, date } }
  limits: {
    speedLite: { type: Number, default: 80 }, speedBike: { type: Number, default: 60 }, speedHeavy: { type: Number, default: 30 },
    workStart: { type: String, default: '08:00' }, workEnd: { type: String, default: '18:00' },
    workDays: { type: [Number], default: [1, 2, 3, 4, 5, 6] }, // 0 = Sunday
    holidays: [{ _id: false, date: { type: String, trim: true }, name: { type: String, trim: true, default: '' } }], // 'YYYY-MM-DD': a non-working day
    fuelDrop: { type: Number, default: 10 }, // litres lost between two fuel-sensor readings…
    fuelWindow: { type: Number, default: 60 }, // …within this many minutes = possible fuel theft
    noDataDays: { type: Number, default: 3 },
    fenceName: { type: String, trim: true, default: 'Taj Residencia area' },
    fenceLat: { type: Number, default: null }, fenceLng: { type: Number, default: null }, fenceRadius: { type: Number, default: 3000 } // metres
  },
  unmatched: [{ name: String, kind: String, count: Number, lastSeen: Date }],
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true, minimize: false });

module.exports = mongoose.model('WorkshopTrackingSettings', workshopTrackingSettingsSchema);

const mongoose = require('mongoose');

/** Transport department staff: manager, supervisors, mechanics, purchaser, admin officer. */
const workshopStaffSchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true, trim: true }, // STF-01…
  name: { type: String, required: true, trim: true },
  role: { type: String, trim: true, default: '' },
  section: { type: String, trim: true, default: '' },
  duties: { type: String, trim: true, default: '' },
  isMechanic: { type: Boolean, default: false }, // can be assigned to work orders
  mechanicFor: [{ type: String, enum: ['lite', 'bike', 'heavy', 'squad'] }],
  phone: { type: String, trim: true, default: '' },
  cnic: { type: String, trim: true, default: '' },
  cnicExpiry: { type: Date, default: null },
  licenseNo: { type: String, trim: true, default: '' },
  licenseExpiry: { type: Date, default: null },
  joinDate: { type: Date, default: null },
  employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', default: null },
  notes: { type: String, trim: true, default: '' },
  isActive: { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

module.exports = mongoose.model('WorkshopStaff', workshopStaffSchema);

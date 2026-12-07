const mongoose = require('mongoose');

/** Daily Operational Report: the workshop supervisor lists every job done that day (one report per day). */
const itemSchema = new mongoose.Schema({
  vehicle: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopVehicle', default: null },
  vehicleText: { type: String, trim: true, default: '' }, // free text when the machine is not in the register
  workOrder: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopWorkOrder', default: null },
  work: { type: String, trim: true, default: '' },
  mechanic: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopStaff', default: null },
  status: { type: String, enum: ['Completed', 'In progress', 'Waiting for parts', 'Waiting for approval'], default: 'Completed' },
  hours: { type: Number, default: null }
});

const workshopDailyReportSchema = new mongoose.Schema({
  day: { type: String, required: true, unique: true }, // YYYY-MM-DD (PKT)
  date: { type: Date, required: true },
  supervisor: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopStaff', default: null },
  shift: { type: String, enum: ['Day', 'Night', 'Full day'], default: 'Day' },
  present: { type: String, trim: true, default: '' },
  items: [itemSchema],
  notes: { type: String, trim: true, default: '' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

module.exports = mongoose.model('WorkshopDailyReport', workshopDailyReportSchema);

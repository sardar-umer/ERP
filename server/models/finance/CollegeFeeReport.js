const mongoose = require('mongoose');

/** The last fee recovery report read from the colleges' system, kept so the page still works when it does not answer. */
const collegeFeeReportSchema = new mongoose.Schema({
  source: { type: String, required: true, unique: true },
  summary: mongoose.Schema.Types.Mixed,
  campuses: { type: [mongoose.Schema.Types.Mixed], default: [] },
  reportedAt: Date, // the college system's own time on the report
  fetchedAt: Date
}, { timestamps: true, minimize: false });

module.exports = mongoose.models.CollegeFeeReport
  || mongoose.model('CollegeFeeReport', collegeFeeReportSchema, 'college_fee_reports');

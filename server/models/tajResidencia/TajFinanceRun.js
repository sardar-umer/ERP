const mongoose = require('mongoose');

/** One document: the preview / posting of older Taj records in Finance (Banks screen). Also the lock: one run at a time. */
const tajFinanceRunSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, default: 'taj' },
  running: { type: Boolean, default: false },
  mode: { type: String, enum: ['preview', 'post'] },
  heartbeat: Date, // a run whose server stopped goes quiet; another may start after 10 minutes
  startedAt: Date,
  startedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  progress: { step: String, done: Number, total: Number },
  preview: mongoose.Schema.Types.Mixed, // last finished preview
  posted: mongoose.Schema.Types.Mixed // last finished posting
}, { timestamps: true, minimize: false });

module.exports = mongoose.models.TajFinanceRun || mongoose.model('TajFinanceRun', tajFinanceRunSchema);

const mongoose = require('mongoose');

/** One row per list copied from the Taj ERP (e.g. 'society_customers'): its lock and last results. */
const tajErpSyncStateSchema = new mongoose.Schema(
  {
    list: { type: String, required: true, unique: true },
    running: { type: Boolean, default: false },
    runningSince: { type: Date, default: null },
    runId: { type: String, default: null },
    heartbeatAt: { type: Date, default: null }, // long runs: last sign of life
    cursor: { type: mongoose.Schema.Types.Mixed, default: null }, // long runs: where to go on
    progress: { type: mongoose.Schema.Types.Mixed, default: null },
    lastSuccessAt: { type: Date, default: null },
    lastFullAt: { type: Date, default: null },
    lastRun: { type: mongoose.Schema.Types.Mixed, default: null },
    lastError: { type: String, default: null }
  },
  { timestamps: true }
);

module.exports = mongoose.model('TajErpSyncState', tajErpSyncStateSchema);

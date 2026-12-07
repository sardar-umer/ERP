const mongoose = require('mongoose');

/**
 * Workshop work order (Admin → Workshop → Work Orders).
 * Flow: requested → inspection (fault finding) → approval (ERP Cash Approval) → approved → repair → completed.
 * 'rejected' when the Cash Approval is rejected / cancelled; a revised estimate reopens it.
 * The stage after 'approval' follows the linked Cash Approval (utils/workshopWorkOrder.syncFromCashApproval).
 */
const STAGES = ['requested', 'inspection', 'approval', 'approved', 'repair', 'completed', 'rejected'];

const estimatePartSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  qty: { type: Number, default: 1, min: 0 },
  unit: { type: String, trim: true, default: 'pcs' },
  unitCost: { type: Number, default: 0, min: 0 },
  source: { type: String, enum: ['Market', 'Store'], default: 'Market' },
  item: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopStoreItem', default: null }
});

const repairPartSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  qty: { type: Number, default: 1, min: 0 },
  unit: { type: String, trim: true, default: 'pcs' },
  source: { type: String, enum: ['Market', 'Store'], default: 'Market' },
  item: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopStoreItem', default: null }, // Store parts: stock is issued from this item
  shop: { type: String, trim: true, default: '' }, // market shop / receipt no.
  cost: { type: Number, default: 0, min: 0 },
  scrap: { type: Boolean, default: false } // old part goes to the scrap dump when the job is completed
});

const historySchema = new mongoose.Schema({
  date: { type: Date, default: Date.now },
  stage: { type: String, trim: true },
  note: { type: String, trim: true },
  by: { type: String, trim: true, default: '' },
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { _id: false });

const workshopWorkOrderSchema = new mongoose.Schema({
  woNumber: { type: String, required: true, unique: true, trim: true }, // WO-YYMM-nn
  date: { type: Date, required: true, default: Date.now },
  department: { type: String, required: true, trim: true },
  requestedBy: { type: String, trim: true, default: '' },
  vehicle: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopVehicle', required: true, index: true },
  readingAtRequest: { type: Number, default: null },
  complaint: { type: String, required: true, trim: true },
  priority: { type: String, enum: ['Normal', 'High'], default: 'Normal' },
  mechanic: { type: mongoose.Schema.Types.ObjectId, ref: 'WorkshopStaff', default: null },
  stage: { type: String, enum: STAGES, default: 'requested', index: true },

  inspection: {
    date: Date,
    findings: { type: String, trim: true },
    cause: { type: String, trim: true },
    parts: [estimatePartSchema],
    labour: { type: Number, default: 0 }
  },

  /** ERP Cash Approval raised for this job (General module flow → Audit → CEO → Finance) */
  cashApproval: { type: mongoose.Schema.Types.ObjectId, ref: 'CashApproval', default: null, index: true },
  previousCashApprovals: [{ type: mongoose.Schema.Types.ObjectId, ref: 'CashApproval' }],
  approval: {
    status: { type: String, trim: true }, // Cash Approval status when last synced
    amount: { type: Number, default: 0 }, // approved amount
    date: Date,
    remarks: { type: String, trim: true }
  },
  /** Store-only jobs need no cash: the Transport manager approves them in the workshop */
  noCashNeeded: { type: Boolean, default: false },

  repair: {
    start: Date,
    parts: [repairPartSchema],
    labour: { type: Number, default: 0 },
    notes: { type: String, trim: true }
  },

  completion: {
    date: Date,
    reading: Number,
    handedTo: { type: String, trim: true },
    serviceDone: [{ type: mongoose.Schema.Types.ObjectId }], // vehicle.serviceItems ids reset by this job
    notes: { type: String, trim: true }
  },

  history: [historySchema],
  isActive: { type: Boolean, default: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
}, { timestamps: true });

workshopWorkOrderSchema.statics.STAGES = STAGES;

workshopWorkOrderSchema.methods.estimateTotal = function () {
  const i = this.inspection || {};
  return (i.parts || []).reduce((s, p) => s + (Number(p.qty) || 0) * (Number(p.unitCost) || 0), 0) + (Number(i.labour) || 0);
};
/** Cash needed from the Cash Approval: market parts + labour (store parts come from stock). */
workshopWorkOrderSchema.methods.cashEstimate = function () {
  const i = this.inspection || {};
  return (i.parts || []).filter((p) => p.source !== 'Store').reduce((s, p) => s + (Number(p.qty) || 0) * (Number(p.unitCost) || 0), 0) + (Number(i.labour) || 0);
};
workshopWorkOrderSchema.methods.actualTotal = function () {
  const r = this.repair || {};
  return (r.parts || []).reduce((s, p) => s + (Number(p.cost) || 0), 0) + (Number(r.labour) || 0);
};

module.exports = mongoose.model('WorkshopWorkOrder', workshopWorkOrderSchema);

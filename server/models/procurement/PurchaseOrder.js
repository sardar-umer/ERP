const mongoose = require('mongoose');
const { chargeToSchema, inheritChargeTo } = require('../../utils/projectChargeTo');

const purchaseOrderSchema = new mongoose.Schema({
  orderNumber: {
    type: String,
    required: false, // Auto-generated in pre-save hook
    unique: true,
    trim: true
  },
  vendor: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Supplier',
    required: true
  },
  companyId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'PlacementCompany',
    index: true,
    default: null
  },
  orderDate: {
    type: Date,
    required: true,
    default: Date.now
  },
  expectedDeliveryDate: {
    type: Date,
    required: true
  },
  deliveryAddress: {
    type: String,
    trim: true,
    default: ''
  },
  status: {
    type: String,
    enum: ['Draft', 'Pending Approval', 'Pending Audit', 'Forwarded to Audit Director', 'Pending Finance', 'Send to CEO Office', 'Forwarded to CEO', 'Approved', 'Sent to Store', 'GRN Created', 'Sent to Procurement', 'Sent to Audit', 'Sent to Finance', 'Ordered', 'Partially Received', 'Received', 'Cancelled', 'Rejected', 'Returned from Audit', 'Returned from CEO Office', 'Returned from CEO Secretariat', 'Returned from Finance'],
    default: 'Draft'
  },
  indent: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Indent'
  },
  quotation: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Quotation'
  },
  costCenter: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'CostCenter',
    default: null
  },
  /** Project → Sub Project this PO is charged to — copied from its indent (empty for department-only POs) */
  chargeTo: { type: chargeToSchema, default: () => ({}) },
  // Re-issue chain: a rejected PO is closed and replaced by a new PO (revisedFrom → old, supersededBy → new)
  revisedFrom: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'PurchaseOrder',
    default: null
  },
  supersededBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'PurchaseOrder',
    default: null
  },
  // Why the rejected PO was replaced (required for both copy re-issue and release for re-sourcing)
  replacementJustification: { type: String, trim: true, default: '' },
  // Release for re-sourcing: CS + quotation reopened so a new CS/PO can be made for this requisition
  resourcingReleasedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  resourcingReleasedAt: { type: Date, default: null },
  auditApprovedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  // Initial pre-audit sign-off (assistant manager / auditor) before forwarding to Audit Director
  preAuditInitialApprovedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  preAuditInitialApprovedAt: {
    type: Date
  },
  preAuditInitialComments: String,
  auditApprovedAt: {
    type: Date
  },
  auditRemarks: String,
  auditObservations: [{
    observation: { type: String, required: true },
    severity: { type: String, enum: ['low', 'medium', 'high', 'critical'], default: 'medium' },
    addedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    addedAt: { type: Date, default: Date.now },
    // Answer to the observation (provided by procurement when resubmitting)
    answer: { type: String, trim: true },
    answeredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    answeredAt: { type: Date },
    resolved: { type: Boolean, default: false }
  }],
  auditReturnedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  auditReturnedAt: { type: Date },
  auditReturnComments: { type: String },
  auditRejectedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  auditRejectedAt: { type: Date },
  auditRejectionComments: { type: String },
  auditRejectObservations: [{
    observation: String,
    severity: String,
    answer: { type: String, trim: true },
    answeredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    answeredAt: { type: Date }
  }],
  // Procurement's written response when it resubmits a rejected PO (shown to Pre-Audit / CEO Office with the PO)
  rejectionResponse: {
    text: { type: String, trim: true },
    answeredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    answeredAt: { type: Date }
  },
  // Snapshot of PO items/totals when returned or rejected from audit (for computing change summary on resubmit)
  auditSnapshotAtReturn: { type: mongoose.Schema.Types.Mixed },
  // Human-readable summary of changes made by procurement when resubmitting to audit (e.g. "Quantity of Chairs reduced from 10 to 5")
  resubmissionChangeSummary: { type: String, trim: true },
  ceoForwardedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  ceoForwardedAt: { type: Date },
  ceoApprovedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  ceoApprovedAt: { type: Date },
  ceoApprovalComments: { type: String },
  ceoDigitalSignature: { type: String },
  ceoRejectedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  ceoRejectedAt: { type: Date },
  ceoRejectionComments: { type: String },
  ceoRejectionAnswer: { type: String, trim: true },
  ceoRejectionAnsweredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  ceoRejectionAnsweredAt: { type: Date },
  ceoReturnedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  ceoReturnedAt: { type: Date },
  ceoReturnComments: { type: String },
  // Items/vendor/total when the CEO returned the PO (compared on resend: unchanged → back to CEO, changed → Pre-Audit)
  ceoSnapshotAtReturn: { type: mongoose.Schema.Types.Mixed },
  ceoResubmittedAt: { type: Date },
  // Audit Director reduced item rates (only down) before final audit approval. The PO's own items/total
  // are the revised (payable) figures; the original figures are kept here for CEO / procurement / finance.
  auditRateRevision: {
    originalSubtotal: Number,
    originalTotal: Number,
    originalItems: [{
      itemId: { type: mongoose.Schema.Types.ObjectId },
      itemName: String,
      quantity: Number,
      unit: String,
      unitPrice: Number,
      amount: Number
    }],
    revisedTotal: Number,
    lastRevisedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    lastRevisedAt: Date,
    rounds: [{
      revisedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
      revisedAt: Date,
      reason: { type: String, trim: true },
      fromTotal: Number,
      toTotal: Number,
      changes: [{
        itemId: { type: mongoose.Schema.Types.ObjectId },
        itemName: String,
        quantity: Number,
        fromUnitPrice: Number,
        toUnitPrice: Number
      }]
    }]
  },
  // Every CEO return and procurement's answer, kept round by round (nothing overwritten)
  ceoReturnRounds: [{
    returnedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    returnedAt: Date,
    comments: { type: String, trim: true },
    response: { type: String, trim: true },
    respondedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    respondedAt: Date,
    resubmittedTo: String, // 'Forwarded to CEO' (unchanged) or 'Pending Audit' (commercial changes)
    changeSummary: { type: String, trim: true },
    attachmentsAdded: [{ type: String }] // originalName of files added after the return
  }],
  financeApprovedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  financeApprovedAt: {
    type: Date
  },
  financeRemarks: String,
  financeReturnedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  financeReturnedAt: { type: Date },
  financeReturnComments: { type: String },
  // Post-GRN audit step: Procurement sends to Audit before Finance
  sentToPostGrnAuditBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  sentToPostGrnAuditAt: { type: Date },
  postGrnAuditForwardedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  postGrnAuditForwardedAt: { type: Date },
  postGrnAuditComments: { type: String, trim: true },
  priority: {
    type: String,
    enum: ['Low', 'Medium', 'High', 'Urgent'],
    default: 'Medium'
  },
  items: [{
    productCode: { type: String, trim: true },
    /** Catalog link — filled from the catalog by code / exact description on save */
    itemMaster: { type: mongoose.Schema.Types.ObjectId, ref: 'ItemMaster', default: null },
    description: {
      type: String,
      required: true,
      trim: true
    },
    specification: { type: String, trim: true },
    brand: { type: String, trim: true },
    quantity: {
      type: Number,
      required: true,
      min: 0
    },
    unit: {
      type: String,
      required: true,
      trim: true
    },
    unitPrice: {
      type: Number,
      required: true,
      min: 0
    },
    taxRate: {
      type: Number,
      default: 0,
      min: 0,
      max: 100
    },
    discount: {
      type: Number,
      default: 0,
      min: 0
    },
    amount: {
      type: Number,
      required: true
    },
    receivedQuantity: {
      type: Number,
      default: 0,
      min: 0
    },
    /** Sub Project budget category — copied from the matching indent line */
    budgetCategory: { type: String, trim: true, default: '' }
  }],
  subtotal: {
    type: Number,
    required: true,
    default: 0
  },
  taxAmount: {
    type: Number,
    default: 0
  },
  discountAmount: {
    type: Number,
    default: 0
  },
  orderDiscount: {
    type: Number,
    default: 0
  },
  shippingCost: {
    type: Number,
    default: 0
  },
  totalAmount: {
    type: Number,
    required: true,
    default: 0
  },
  paymentTerms: {
    type: String,
    trim: true
  },
  /** Partial Advance only: agreed advance as % of the total (advanceAmount follows it) or as a fixed amount */
  advancePercent: { type: Number, default: null },
  advanceAmount: { type: Number, default: null },
  shippingAddress: {
    street: String,
    city: String,
    state: String,
    zipCode: String,
    country: String
  },
  billingAddress: {
    street: String,
    city: String,
    state: String,
    zipCode: String,
    country: String
  },
  notes: {
    type: String,
    trim: true
  },
  internalNotes: {
    type: String,
    trim: true
  },
  // Approval authorities (names/designations) for signature section - prefilled from comparative statement when created from quotation
  // Per-PO title for an authority slot, e.g. { avpTaj: 'Patron-In-Chief-Education' } when someone other than
  // the AVP Taj signs that slot on this PO. Empty = the standard title.
  authorityLabelOverrides: {
    avpTaj: { type: String, trim: true, default: '' }
  },
  approvalAuthorities: {
    preparedBy: { type: String, trim: true, default: '' },
    managerProcurement: { type: String, trim: true, default: '' },
    srManagerProcurement: { type: String, trim: true, default: '' },
    chiefOperatingOfficer: { type: String, trim: true, default: '' },
    avpTaj: { type: String, trim: true, default: '' },
    technicalDepartment: { type: String, trim: true, default: '' },
    verifiedBy: { type: String, trim: true, default: '' },
    authorisedRep: { type: String, trim: true, default: '' },
    financeRep: { type: String, trim: true, default: '' }
  },
  authorityApprovals: [{
    authorityKey: { type: String, trim: true },
    authorityLabel: { type: String, trim: true },
    approver: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    approvedAt: { type: Date, default: Date.now },
    comments: { type: String, trim: true },
    /** Step closed without a signature because the approver is disabled (utils/disabledApprovers) */
    skipped: { type: Boolean, default: false }
  }],
  attachments: [{
    filename: String,
    originalName: String,
    url: String,
    mimeType: String,
    size: Number,
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    uploadedAt: {
      type: Date,
      default: Date.now
    }
  }],
  approvedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  approvedAt: {
    type: Date
  },
  receivedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  receivedAt: {
    type: Date
  },
  qaStatus: {
    type: String,
    enum: ['Pending', 'Passed', 'Rejected'],
    default: 'Pending'
  },
  qaCheckedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  qaCheckedAt: {
    type: Date
  },
  qaRemarks: {
    type: String,
    trim: true
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  updatedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  // Workflow history for audit/CEO flow (shown in Pre-Audit, CEO Secretariat, Procurement, etc.)
  workflowHistory: [{
    fromStatus: { type: String, trim: true },
    toStatus: { type: String, trim: true },
    changedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    changedAt: { type: Date, default: Date.now },
    comments: { type: String, trim: true },
    module: { type: String, trim: true } // e.g. 'Procurement', 'Pre-Audit', 'CEO Secretariat' – where the action was taken
  }]
}, {
  timestamps: true
});

// Link lines to the Item Catalog — PO lines carry the catalog code as productCode
purchaseOrderSchema.pre('save', async function(next) {
  try {
    if (this.isNew || this.isModified('items')) {
      const { annotateLines } = require('../../utils/itemCatalog');
      await annotateLines(this.items, { nameField: 'description', codeField: 'productCode' });
    }
  } catch (err) {
    console.warn('[PO] item catalog link skipped:', err.message);
  }
  next();
});

// Carry the indent's project / sub-project and line budget categories onto the PO
purchaseOrderSchema.pre('save', async function(next) {
  try {
    if (this.indent && (this.isNew || this.isModified('indent') || this.isModified('items'))) {
      const indent = await mongoose.model('Indent').findById(this.indent)
        .select('chargeTo items.itemName items.itemCode items.itemMaster items.budgetCategory').lean();
      if (indent) inheritChargeTo(this, indent, { lineName: 'description', sourceName: 'itemName', lineCode: 'productCode', sourceCode: 'itemCode' });
    }
  } catch (err) {
    console.warn('[PO] project link from indent skipped:', err.message);
  }
  next();
});

// Cost center: a PO from an indent takes the indent's cost center (cannot differ); a PO without an indent picks
// its own. Required when the chain (the indent, else this PO) started on/after the cost center go-live date.
purchaseOrderSchema.pre('save', async function(next) {
  try {
    if (!(this.isNew || this.isModified('indent') || this.isModified('costCenter') || this.isModified('companyId'))) return next();
    let chainStartDate = null;
    let inherited = false;
    if (this.indent) {
      const indent = await mongoose.model('Indent').findById(this.indent).select('costCenter createdAt').lean();
      if (indent) {
        chainStartDate = indent.createdAt;
        if (indent.costCenter) {
          this.costCenter = indent.costCenter;
          inherited = true;
        }
      }
    }
    const { checkDocumentCostCenter } = require('../../utils/costCenterPolicy');
    // The indent's cost center was already checked against the indent's company
    await checkDocumentCostCenter(this, { chainStartDate, label: 'Purchase order', checkCompany: !inherited });
    next();
  } catch (err) {
    next(err);
  }
});

// Generate order number
purchaseOrderSchema.pre('save', async function(next) {
  if (this.isNew && !this.orderNumber) {
    const date = new Date();
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    
    // Find the last order number for this month
    const lastOrder = await this.constructor.findOne({
      orderNumber: new RegExp(`^PO-${year}${month}`)
    }).sort({ orderNumber: -1 });
    
    let sequence = 1;
    if (lastOrder && lastOrder.orderNumber) {
      const lastSequence = parseInt(lastOrder.orderNumber.split('-')[2]);
      sequence = lastSequence + 1;
    }
    
    this.orderNumber = `PO-${year}${month}-${String(sequence).padStart(4, '0')}`;
  }
  
  // Calculate totals
  if (this.items && this.items.length > 0) {
    this.subtotal = this.items.reduce((sum, item) => {
      const itemTotal = (item.quantity * item.unitPrice) - (item.discount || 0);
      return sum + itemTotal;
    }, 0);
    
    this.taxAmount = this.items.reduce((sum, item) => {
      const itemTotal = (item.quantity * item.unitPrice) - (item.discount || 0);
      const tax = itemTotal * (item.taxRate || 0) / 100;
      return sum + tax;
    }, 0);
    
    this.discountAmount = this.items.reduce((sum, item) => sum + (item.discount || 0), 0);
    
    this.totalAmount = this.subtotal + this.taxAmount + (this.shippingCost || 0) - (this.orderDiscount || 0);
  }
  require('../../utils/poAdvance').syncAgreedAdvance(this);
  
  next();
});

// Update Indent fulfillment status after saving a PO
purchaseOrderSchema.post('save', async function(doc) {
  if (doc.indent) {
    try {
      const Indent = mongoose.model('Indent');
      await Indent.updateFulfillment(doc.indent);
    } catch (err) {
      console.error('Error updating indent fulfillment:', err);
    }
  }
});

// Update status based on received quantities
purchaseOrderSchema.methods.updateReceivingStatus = function() {
  const totalItems = this.items.length;
  const fullyReceived = this.items.filter(item => item.receivedQuantity >= item.quantity).length;
  const partiallyReceived = this.items.filter(item => item.receivedQuantity > 0 && item.receivedQuantity < item.quantity).length;
  
  if (fullyReceived === totalItems) {
    this.status = 'Received';
  } else if (partiallyReceived > 0 || fullyReceived > 0) {
    this.status = 'Partially Received';
  }
};

// Static method to get statistics
purchaseOrderSchema.statics.getStatistics = async function() {
  const stats = await this.aggregate([
    {
      $group: {
        _id: '$status',
        count: { $sum: 1 },
        totalAmount: { $sum: '$totalAmount' }
      }
    }
  ]);
  
  const totalOrders = await this.countDocuments();
  const totalValue = await this.aggregate([
    {
      $group: {
        _id: null,
        total: { $sum: '$totalAmount' }
      }
    }
  ]);
  
  return {
    totalOrders,
    totalValue: totalValue[0]?.total || 0,
    byStatus: stats
  };
};

// Disabled approvers (utils/disabledApprovers): skip their pending step without a signature
{
  const { attachAutoSkip, skipOnPurchaseOrder } = require('../../utils/disabledApprovers');
  attachAutoSkip(purchaseOrderSchema, {
    isWaiting: (doc) => doc.status === 'Pending Approval',
    skip: (doc, disabled) => skipOnPurchaseOrder(doc, disabled)
  });
}

// Usman Solar POs need no COO signature and skip the Audit department (after the hook above: it can also complete the authority stage)
require('../../utils/usmanSolarPo').attachUsmanSolarRules(purchaseOrderSchema);

const PurchaseOrder = mongoose.model('PurchaseOrder', purchaseOrderSchema);

module.exports = PurchaseOrder;


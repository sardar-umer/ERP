const mongoose = require('mongoose');

const { ObjectId } = mongoose.Schema.Types;
const file = { id: { type: ObjectId, default: null }, name: { type: String, default: '' } };

/** A document going through the approval stages of its type */
const tajSocietyApprovalDocumentSchema = new mongoose.Schema(
  {
    number: { type: Number, required: true, unique: true },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    documentType: { type: ObjectId, ref: 'TajSocietyApprovalSetup', required: true },
    typeName: { type: String, required: true },
    file,
    // For a plot transfer of the Taj ERP: who and what was sent for approval
    transfer: {
      type: new mongoose.Schema({
        tajId: { type: Number, required: true },
        orderNumber: Number,
        orderCode: String,
        seller: { name: String, code: String, cnic: String, cnicDigits: String },
        purchaser: { name: String, code: String, cnic: String, cnicDigits: String }
      }, { _id: false }),
      default: undefined
    },
    openTransfer: { type: Number, default: null }, // its tajId while pending or approved, so it is sent only once
    // For a buyback, cancellation or merger: which one (TajSocietyOrderRequest or TajSocietyMerger)
    request: {
      type: new mongoose.Schema({
        kind: { type: String, enum: ['buyback', 'cancellation', 'merger'], required: true },
        id: { type: ObjectId, required: true },
        label: String, // BB-75031, CN-74749, TM-12
        orders: [{ _id: false, orderNumber: Number, orderCode: String }],
        customer: { name: String, code: String, cnic: String }
      }, { _id: false }),
      default: undefined
    },
    openRequest: { type: ObjectId, default: null }, // its id while pending or approved, so it is sent only once
    // The stages as they were when it was added: later changes to the setup do not touch it
    stages: [{ _id: false, name: String, authority: { type: ObjectId, ref: 'TajSocietyApprovalSetup' }, authorityName: String, canUpload: Boolean }],
    state: { type: String, enum: ['pending', 'approved', 'rejected', 'deleted'], default: 'pending' },
    stage: { type: Number, default: 0 }, // approvals given = the stage it waits at
    waitingFor: { type: ObjectId, ref: 'TajSocietyApprovalSetup', default: null }, // authority of that stage
    history: [{
      _id: false,
      stage: Number,
      action: { type: String, enum: ['approved', 'rejected'] },
      by: { type: ObjectId, ref: 'User' },
      byName: String,
      at: Date,
      note: { type: String, default: '', maxlength: 1000 },
      file
    }],
    // Checked in Audit → Pre Audit, at the stage of this number
    audit: {
      type: new mongoose.Schema({
        stage: Number,
        initialBy: { type: ObjectId, ref: 'User' }, initialByName: String, initialAt: Date, initialComments: String,
        forwardedBy: { type: ObjectId, ref: 'User' }, forwardedByName: String, forwardedAt: Date, forwardComments: String
      }, { _id: false }),
      default: undefined
    },
    createdBy: { type: ObjectId, ref: 'User', required: true },
    createdByName: { type: String, default: '' },
    closedAt: { type: Date, default: null },
    deletedByName: { type: String, default: '' }
  },
  { timestamps: true }
);

tajSocietyApprovalDocumentSchema.index({ state: 1, waitingFor: 1 });
tajSocietyApprovalDocumentSchema.index({ 'history.by': 1 });
tajSocietyApprovalDocumentSchema.index({ 'transfer.tajId': 1, number: -1 });
tajSocietyApprovalDocumentSchema.index({ openTransfer: 1 }, { unique: true, partialFilterExpression: { openTransfer: { $type: 'number' } }, name: 'one_approval_per_transfer' });
tajSocietyApprovalDocumentSchema.index({ 'request.id': 1, number: -1 });
tajSocietyApprovalDocumentSchema.index({ openRequest: 1 }, { unique: true, partialFilterExpression: { openRequest: { $type: 'objectId' } }, name: 'one_approval_per_request' });

module.exports = mongoose.model('TajSocietyApprovalDocument', tajSocietyApprovalDocumentSchema);

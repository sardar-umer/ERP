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

module.exports = mongoose.model('TajSocietyApprovalDocument', tajSocietyApprovalDocumentSchema);

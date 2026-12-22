const mongoose = require('mongoose');

const { ObjectId } = mongoose.Schema.Types;

/** Setup of Approval Master: document types, approval authorities (groups of users) and the stages of each type */
const tajSocietyApprovalSetupSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ['type', 'authority', 'stage', 'ready'], required: true }, // ready: the starting setup is in
    number: { type: Number, required: true }, // the ID shown; authorities and stages keep the Taj ERP's
    name: { type: String, trim: true, default: '', maxlength: 150 },
    status: { type: String, enum: ['active', 'inactive'], default: 'active' },
    subject: { type: String, default: undefined }, // type: 'buyback', 'cancellation' or 'merger', whose requests go through it
    // authority
    users: [{ type: ObjectId, ref: 'User' }],
    // stage
    documentType: { type: ObjectId, ref: 'TajSocietyApprovalSetup', default: null },
    authority: { type: ObjectId, ref: 'TajSocietyApprovalSetup', default: null },
    order: { type: Number, default: 0 },
    canUpload: { type: Boolean, default: false },

    removedAt: { type: Date, default: null }, // deleted ones stay on record
    updatedByName: { type: String, default: '' }
  },
  { timestamps: true }
);

tajSocietyApprovalSetupSchema.index({ kind: 1, number: 1 }, { unique: true });
tajSocietyApprovalSetupSchema.index({ users: 1 });

module.exports = mongoose.model('TajSocietyApprovalSetup', tajSocietyApprovalSetupSchema);

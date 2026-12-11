const mongoose = require('mongoose');

const announcementSchema = new mongoose.Schema(
  {
    enabled: { type: Boolean, default: false },
    text: { type: String, trim: true, default: '' },
    // Pixels per second (frontend can interpret); keep simple numeric
    speed: { type: Number, default: 80, min: 20, max: 300 }
  },
  { _id: false }
);

const companyProfileSchema = new mongoose.Schema({
  name:        { type: String, default: 'SGC International' },
  legalName:   { type: String, default: '' },
  ntn:         { type: String, default: '' },   // FBR NTN
  strn:        { type: String, default: '' },   // Sales Tax Registration Number
  address:     { type: String, default: '' },
  city:        { type: String, default: 'Islamabad' },
  country:     { type: String, default: 'Pakistan' },
  phone:       { type: String, default: '' },
  email:       { type: String, default: 'finance@sgc.international' },
  website:     { type: String, default: 'www.sgc.international' },
  logoUrl:     { type: String, default: '' },
  currency:    { type: String, default: 'PKR' },
  bankName:    { type: String, default: '' },
  bankAccount: { type: String, default: '' },
  bankBranchCode: { type: String, default: '' },
  bankBranchName: { type: String, default: '' },
  bankIBAN:    { type: String, default: '' },
  salaryLetterRefPrefix: { type: String, default: '' },
  invoiceFooter: { type: String, default: 'Thank you for your business.' },
}, { _id: false });

const systemSettingsSchema = new mongoose.Schema(
  {
    key:            { type: String, required: true, unique: true, default: 'default' },
    announcement:   { type: announcementSchema, default: () => ({}) },
    companyProfile: { type: companyProfileSchema, default: () => ({}) },
    /**
     * Emails allowed to receive mobile chat / WhatsApp approval notifications.
     * Assignees not on this list are skipped (pilot / rollout control).
     */
    approvalMobileNotifyEmails: {
      type: [String],
      default: () => ([
        'developer@tovus.net',
        'ceo@sgc.com',
        'fahadfarid@tovus.net',
        'muhammadnawaz@tovus.net',
        'hamzatanveer@tovus.net',
        'usmantanveer@tovus.net'
      ])
    },
    /**
     * Cost center go-live: payable documents whose chain starts on/after this date must carry a cost center.
     * Null = not live yet (nothing is blocked). See utils/costCenterPolicy.
     */
    costCenterMandatoryFrom: { type: Date, default: null },
    costCenterMandatoryUpdatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    costCenterMandatoryUpdatedAt: { type: Date, default: null },
    /**
     * Approvers switched off for now: their pending approval steps are skipped (no signature) and the
     * document moves to the next step. See utils/disabledApprovers. Remove an entry to enable them again.
     */
    disabledApprovers: [{
      user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
      name: { type: String, trim: true, default: '' },
      reason: { type: String, trim: true, default: '' },
      disabledAt: { type: Date, default: Date.now },
      disabledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }
    }],
    /**
     * Project Management: let Sub Projects make sublet contracts while the Main Project's budget is still with the
     * approvers (or before a Sub Project has its share). Developer switches it on / off; `until` turns it off by itself.
     * See utils/projectBudgetGate.
     */
    projectBudgetGateBypass: {
      enabled: { type: Boolean, default: false },
      until: { type: Date, default: null },
      reason: { type: String, trim: true, default: '' },
      updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
      updatedByName: { type: String, trim: true, default: '' },
      updatedAt: { type: Date, default: null }
    },
    updatedBy:      { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  },
  { timestamps: true }
);

systemSettingsSchema.statics.getSingleton = async function () {
  let doc = await this.findOne({ key: 'default' });
  if (!doc) {
    doc = await this.create({ key: 'default' });
  }
  return doc;
};

module.exports = mongoose.model('SystemSettings', systemSettingsSchema);


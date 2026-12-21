const mongoose = require('mongoose');

/** Bank accounts society receipts are deposited in, copied from the Taj ERP (MERPFMS.BankAccount) */
const tajSocietyBankSchema = new mongoose.Schema(
  {
    tajId: { type: Number, required: true, unique: true },
    name: { type: String, trim: true, required: true },
    accountNumber: { type: String, trim: true, default: '' },
    isActive: { type: Boolean, default: true },
    noMoney: { type: Boolean, default: false } // Buy Back, Merged, Rebate, Credit Notes: an adjustment, never a bank deposit
  },
  { timestamps: true }
);

module.exports = mongoose.model('TajSocietyBank', tajSocietyBankSchema);

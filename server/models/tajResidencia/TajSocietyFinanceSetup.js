const mongoose = require('mongoose');

const { ObjectId } = mongoose.Schema.Types;

/** Which Finance accounts society receipts are booked to (one record). Used by server/utils/tajSocietyReceiptFinance.js */
const tajSocietyFinanceSetupSchema = new mongoose.Schema(
  {
    key: { type: String, default: 'main', unique: true },
    startDate: { type: Date, default: null }, // money credited before this day was booked by hand
    advancesAccount: { type: ObjectId, ref: 'Account', default: null }, // Taj Residencia: advances from customers
    // Buyback, cancellation and merger, all in Taj Residencia
    refundsAccount: { type: ObjectId, ref: 'Account', default: null }, // owed to customers until their cheque is paid
    premiumAccount: { type: ObjectId, ref: 'Account', default: null }, // buyback premium (expense)
    feesAccount: { type: ObjectId, ref: 'Account', default: null }, // penalties, merger fees, buyback discount (income)
    rebatesAccount: { type: ObjectId, ref: 'Account', default: null }, // credit notes and rebates given on plots (expense)
    // Optional: without them these stay in customer advances
    transferFeesAccount: { type: ObjectId, ref: 'Account', default: null }, // transfer and file opening fees (income)
    surchargeAccount: { type: ObjectId, ref: 'Account', default: null },
    banks: [{
      _id: false,
      bankId: Number, // TajSocietyBank.tajId
      account: { type: ObjectId, ref: 'Account', default: null },
      // Only when the bank belongs to another company: what it owes Taj Residencia, in its books and in Taj Residencia's
      theirAccount: { type: ObjectId, ref: 'Account', default: null },
      ourAccount: { type: ObjectId, ref: 'Account', default: null }
    }],
    updatedByName: { type: String, default: '' }
  },
  { timestamps: true }
);

module.exports = mongoose.model('TajSocietyFinanceSetup', tajSocietyFinanceSetupSchema);

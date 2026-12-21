const mongoose = require('mongoose');

/**
 * One payment against one installment (voucher) of a society order, with the receipt it came from. A receipt can pay
 * several vouchers. From the Taj ERP's database backup; the order pages use the copy in TajSocietyOrderDetail.
 */
const tajSocietyPaymentSchema = new mongoose.Schema(
  {
    tajId: { type: Number, required: true, unique: true },
    orderNumber: { type: Number, default: null, index: true }, // null: its voucher no longer exists in the Taj ERP
    voucherCode: { type: String, default: '', index: true },
    chargeType: { type: String, default: '' }, // of the voucher: Down Payment, Principal, Transfer Fee...
    amount: { type: Number, required: true },
    discount: { type: Number, default: 0 },
    surcharge: { type: Number, default: 0 },
    recordedAt: { type: Date, default: null },
    recordedBy: { type: String, default: '' },
    receipt: {
      tajId: { type: Number, default: null, index: true },
      instrument: { type: String, default: '' }, // cheque, transfer or receipt number
      amount: { type: Number, default: 0 }, // of the whole receipt
      bank: { type: String, default: '' },
      bankAccount: { type: String, default: '' }, // the society's own account
      creditDate: { type: Date, default: null }, // calendar days, stored as UTC midnight
      depositDate: { type: Date, default: null },
      customerCode: { type: String, default: '' },
      verifiedByFinance: { type: Boolean, default: false }
    },
    asOf: { type: Date, default: null } // day of the backup it comes from
  },
  { timestamps: true }
);

tajSocietyPaymentSchema.index({ 'receipt.tajId': 1 });

module.exports = mongoose.model('TajSocietyPayment', tajSocietyPaymentSchema);

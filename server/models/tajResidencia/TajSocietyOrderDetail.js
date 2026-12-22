const mongoose = require('mongoose');

const { Schema } = mongoose;

/**
 * Price, installments and payments of a society sales order, as last read from the Taj ERP.
 * Copied for every order by the night job, and read again each time an order is opened.
 */
const tajSocietyOrderDetailSchema = new Schema(
  {
    orderNumber: { type: Number, required: true, unique: true },
    hasDetails: { type: Boolean, default: false }, // a few old orders have no details in the Taj ERP
    listPrice: { type: Number, default: 0 },
    categoryCharges: { type: Number }, // booked in Tovus: what the plot's category adds to the list price
    discount: { type: Number, default: 0 },
    discountPercent: { type: Number, default: 0 },
    discountValue: { type: Number, default: 0 },
    salePrice: { type: Number, default: 0 },
    downPayment: { type: Number, default: 0 },
    processingFee: { type: Number, default: 0 },
    numberOfInstallments: { type: Number, default: 0 }, // often 0 in the Taj ERP even when there are installments
    installmentAmount: { type: Number, default: 0 },
    installmentStartDate: { type: Date, default: null },
    mobile: { type: String, default: '' },
    customerType: { type: String, default: '' },
    plotStreet: { type: String, default: '' },
    plotCategory: { type: String, default: '' },
    project: { type: String, default: '' },
    formNumber: { type: String, default: '' },
    referenceNumber: { type: String, default: '' },
    agentShortName: { type: String, default: '' },
    tajAgentId: { type: Number, default: null },
    commissionPercent: { type: Number, default: 0 },
    commissionValue: { type: Number, default: 0 },
    referralEmployeeCode: { type: String, default: '' },
    referralCnic: { type: String, default: '' },
    tajPlotId: { type: Number, default: null },
    itemCode: { type: String, default: '' },
    restrictedTill: { type: Date, default: null },
    enteredBy: { type: String, default: '' },
    comments: { type: String, default: '' },
    nextOfKin: { type: { _id: false, relation: String, name: String, cnic: String, mobile: String }, default: undefined },

    installments: [{
      _id: false,
      voucherCode: String,
      type: { type: String }, // Down Payment, Principal, Transfer Fee...
      dueDate: Date,
      amount: Number,
      paid: Number,
      balance: Number,
      surcharge: Number,
      surchargeDiscount: Number,
      surchargePaid: Number, // received in Tovus (the Taj ERP has it only on the payment)
      discount: Number,
      narration: String
    }],
    // Charges added, changed or deleted in Tovus, newest last. The Taj ERP kept this only in its page log
    chargeLog: [{
      _id: false,
      at: Date,
      by: { type: Schema.Types.ObjectId, ref: 'User' },
      byName: String,
      action: String, // Added, Changed, Deleted, Surcharge added, Surcharge overwritten, Surcharge undone
      voucherCode: String,
      note: String, // what changed, old → new
      reason: String,
      run: String // its surcharge run, so a run that was cut off is never counted twice
    }],
    payments: [{
      _id: false,
      voucherCode: String,
      instrument: String,
      amount: Number,
      lineId: Schema.Types.ObjectId, // received in Tovus: its line in TajSocietyReceipt
      paidOn: Date, // from the account statement; not there for transfer fees
      recordedOn: Date
    }],
    payableNow: { type: Number, default: null }, // the Taj ERP's own figure (account statement)
    rev: { type: Number }, // goes up with each payment applied in Tovus
    installmentsAt: { type: Date, default: null }, // last read of the installments, alone or with the rest
    fetchedAt: { type: Date, default: null } // last read of everything; null = only the installments are here
  },
  { timestamps: true }
);

tajSocietyOrderDetailSchema.index({ 'installments.voucherCode': 1 });

module.exports = mongoose.model('TajSocietyOrderDetail', tajSocietyOrderDetailSchema);

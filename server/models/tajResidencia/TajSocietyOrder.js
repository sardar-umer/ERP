const mongoose = require('mongoose');

/**
 * Society Management sales order (plot booking), copied from the Taj ERP (SP_CRM_GetOrdersList).
 * One record per order number. Not the Sales module's SalesOrder.
 * The customer is found by customerCode + cnicDigits in TajSocietyCustomer.
 */
const tajSocietyOrderSchema = new mongoose.Schema(
  {
    orderNumber: { type: Number, required: true, unique: true },
    orderCode: { type: String, trim: true, default: '' },
    status: { type: String, trim: true, default: '' },
    orderDate: { type: Date, default: null },
    createdDate: { type: Date, default: null }, // when it was entered in the Taj ERP

    customerName: { type: String, trim: true, default: '' },
    customerCode: { type: String, trim: true, default: '' },
    cnic: { type: String, trim: true, default: '' },
    cnicDigits: { type: String, default: '' },

    block: { type: String, trim: true, default: '' }, // Gardenia, Lily, Tulip...
    blockCode: { type: String, trim: true, default: '' },
    itemCode: { type: String, trim: true, default: '' },
    orderType: { type: String, trim: true, default: '' }, // Residential, Commercial...
    plotSize: { type: String, trim: true, default: '' },
    plotNumber: { type: String, trim: true, default: '' },
    paymentPlan: { type: String, trim: true, default: '' },
    planCode: { type: Number, default: null }, // its plan in TajSocietyPaymentPlan; from the database backup, the API gives only the name
    installmentCount: { type: Number, default: 0 },
    agentName: { type: String, trim: true, default: '' },
    isAssociate: { type: Boolean, default: false },
    comments: { type: String, trim: true, default: '' },

    sourceHash: { type: String, default: '' },
    checkedAt: { type: Date, default: null }, // last time it was read from the Taj ERP
    detailAt: { type: Date, default: null }, // last copy of its price, installments and payments (TajSocietyOrderDetail)
    installmentsAt: { type: Date, default: null }, // last copy of its installments
    plotAt: { type: Date, default: null }, // last copy of only its plot's street, category and price (Inventory pages)
    missCount: { type: Number, default: 0 }, // times in a row the Taj ERP did not have it
    removedFromTajAt: { type: Date, default: null }
  },
  { timestamps: true }
);

tajSocietyOrderSchema.index({ checkedAt: 1 });
tajSocietyOrderSchema.index({ detailAt: 1, orderNumber: -1 });
tajSocietyOrderSchema.index({ installmentsAt: 1, orderNumber: -1 });
tajSocietyOrderSchema.index({ customerCode: 1 });
tajSocietyOrderSchema.index({ planCode: 1 });
tajSocietyOrderSchema.index({ status: 1, orderNumber: -1 });
tajSocietyOrderSchema.index({ agentName: 1, orderNumber: -1 });

module.exports = mongoose.model('TajSocietyOrder', tajSocietyOrderSchema);

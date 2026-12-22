/** The Taj ERP's payment types (MERPFMS.PaymentType), shared by receipts, charges and dues */
const TYPES = {
  1: 'Principal', 2: 'Development Charges', 3: 'Surcharge-Principal', 4: 'Surcharge-Development', 6: 'Processing Fee', 7: 'Discount-Principal',
  8: 'Discount-Development', 9: 'Down Payment', 10: 'Lumsum', 11: 'Arrears', 12: 'Possession Charges', 13: 'Transfer Fee', 14: 'Feature Price',
  15: 'Refund', 16: 'Suspense', 17: 'Surcharge Adjustment', 18: 'Additional Land Cost', 19: 'Premium', 22: 'Reduced Land Cost', 23: 'Merger Fee',
  24: 'Sales Tax', 25: 'Connection Charges - Water', 26: 'Connection Charges - Sewerage', 27: 'Connection Charges - Electricity (Single Phase)',
  28: 'Connection Charges - Electricity (Three Phase)', 29: 'Security Charges (Refundable)', 30: 'Design Approval Charges', 31: 'Relocation Charges',
  32: 'Extra Land Charges', 33: 'Advance Tax', 34: 'Reinstatement Charges', 35: 'Yearly Payment', 36: 'Confirmation',
  37: '6 Months After Possession', 38: 'On Posession', 39: '3 Months After Posession', 40: 'Annual Balloon Payment',
  41: 'Upgradation & Relocation Charges', 42: 'Second Possession Charges', 43: 'Non Utilization Charges Annually', 44: 'File Opening Fee',
  45: 'Registry Facilitation Charges', 46: 'Duplicate Letter Charges'
};
// Not something a customer is charged: discounts have their own field, refunds and suspense money are not charges
const NOT_CHARGED = [7, 8, 15, 16, 17, 22];
const CHARGE_TYPES = Object.entries(TYPES).map(([code, name]) => ({ code: Number(code), name })).filter((t) => !NOT_CHARGED.includes(t.code));

// Nothing can be received on these orders; the Taj ERP does not offer their vouchers either
const CLOSED = ['Merged', 'Cancel/Refund', 'CANCELLED', 'Buyback completed', 'DORMANT', 'Cancellation Inprogress'];
// Left out of what an order owes, as on the Taj ERP's account statement (its types 13, 5 and 44): the purchaser pays these
const NOT_IN_DUES = ['Transfer Fee', 'File Opening Fee'];

module.exports = { TYPES, CHARGE_TYPES, CLOSED, NOT_IN_DUES };

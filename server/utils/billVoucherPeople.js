/**
 * Payee and preparer shown on a vendor bill's voucher (series BILL).
 *
 * Such a voucher is posted by the system when another department finishes its step (Audit approves a store bill or a
 * final settlement), so its createdBy is that person and not the preparer. The preparer is the Accounts user who made
 * the voucher or prepared the bill's payment; before that, the person who made the store bill or settlement.
 */
const mongoose = require('mongoose');
const AccountsPayable = require('../models/finance/AccountsPayable');
const ApPaymentApplication = require('../models/finance/ApPaymentApplication');
const User = require('../models/User');

const FINANCE = /finance|accounts/i;
// Documents that another department approves into Finance
const SOURCE_MODELS = { utility_bill: 'UtilityBill', final_settlement: 'FinalSettlement' };
const nameOf = (u) => [u?.firstName, u?.lastName].map((s) => String(s || '').trim()).filter(Boolean).join(' ');

/** { payeeName, preparedByName } for a bill voucher; null for any other voucher */
const billVoucherPeople = async (entry) => {
  if (!entry || entry.voucherSeries !== 'BILL') return null;
  const [bill, creator] = await Promise.all([
    entry.referenceId ? AccountsPayable.findById(entry.referenceId).select('vendor.name referenceId referenceType').lean() : null,
    User.findById(entry.createdBy?._id || entry.createdBy).select('firstName lastName department').lean()
  ]);
  const payeeName = String(bill?.vendor?.name || '').trim();
  if (creator && FINANCE.test(creator.department || '')) return { payeeName, preparedByName: nameOf(creator) };

  const payments = bill ? await ApPaymentApplication.find({
    $or: [{ accountsPayableId: bill._id }, { 'bills.billId': bill._id }],
    workflowStatus: { $ne: 'rejected' }
  }).select('createdBy').sort({ createdAt: 1 }).populate('createdBy', 'firstName lastName department').lean() : [];
  const officer = payments.map((p) => p.createdBy).find((u) => FINANCE.test(u?.department || ''));
  if (officer) return { payeeName, preparedByName: nameOf(officer) };

  const sourceModel = SOURCE_MODELS[bill?.referenceType];
  const source = sourceModel && bill.referenceId
    ? await mongoose.model(sourceModel).findById(bill.referenceId).select('createdBy').populate('createdBy', 'firstName lastName').lean()
    : null;
  return { payeeName, preparedByName: nameOf(source?.createdBy) || nameOf(creator) };
};

module.exports = { billVoucherPeople };

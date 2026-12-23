/**
 * Payee and preparer shown on a vendor bill's voucher (series BILL).
 *
 * Such a voucher is posted by the system when another department finishes its step (Audit approves a store bill, HR a
 * claim), so its createdBy is that person and not the preparer. The preparer is the Accounts user who made the voucher
 * or, for an automatic one, who prepared the bill's payment. With neither, it was posted automatically: no name is guessed.
 */
const AccountsPayable = require('../models/finance/AccountsPayable');
const ApPaymentApplication = require('../models/finance/ApPaymentApplication');
const User = require('../models/User');

const FINANCE = /finance|accounts/i;
const nameOf = (u) => [u?.firstName, u?.lastName].map((s) => String(s || '').trim()).filter(Boolean).join(' ');

/** { payeeName, preparedByName } for a bill voucher; null for any other voucher */
const billVoucherPeople = async (entry) => {
  if (!entry || entry.voucherSeries !== 'BILL') return null;
  const [bill, creator] = await Promise.all([
    entry.referenceId ? AccountsPayable.findById(entry.referenceId).select('vendor.name').lean() : null,
    User.findById(entry.createdBy?._id || entry.createdBy).select('firstName lastName department').lean()
  ]);
  const payeeName = String(bill?.vendor?.name || '').trim();
  if (creator && FINANCE.test(creator.department || '')) return { payeeName, preparedByName: nameOf(creator) };

  const payments = bill ? await ApPaymentApplication.find({
    $or: [{ accountsPayableId: bill._id }, { 'bills.billId': bill._id }],
    workflowStatus: { $ne: 'rejected' }
  }).select('createdBy').sort({ createdAt: 1 }).populate('createdBy', 'firstName lastName department').lean() : [];
  const officer = payments.map((p) => p.createdBy).find((u) => FINANCE.test(u?.department || ''));
  return { payeeName, preparedByName: officer ? nameOf(officer) : 'Posted automatically' };
};

module.exports = { billVoucherPeople };

/**
 * Death Assistance → Finance (after GM HR approval): payable bill for the family member (employee death)
 * or the employee (relative death), and Paid when the bill is paid.
 */
const mongoose = require('mongoose');
const AccountsPayable = require('../models/finance/AccountsPayable');
const FinanceHelper = require('./financeHelper');
const { getBillPayState } = require('./apBillPayState');

// Same expense head as Final Settlement bills; Finance can reclassify on the bill
const EXPENSE_ACCOUNT = FinanceHelper.ACCOUNTS.EXPENSE_SALARIES;
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const actorId = (u) => (u && typeof u === 'object' ? (u._id || u.id) : u) || null;

const isRelative = (c) => c.caseType === 'relative';
/** Relative death → the employee; employee death → family member's name, or "Family of late …" when HR left it blank */
const payeeOf = (c) => (isRelative(c) ? c.employeeName : (c.recipientName || `Family of late ${c.employeeName}`));
/** "family of late X (code)" / "death of father Y of employee X (code)" */
const caseLine = (c) => {
  const emp = `${c.employeeName}${c.employeeCode ? ` (${c.employeeCode})` : ''}`;
  if (!isRelative(c)) return `family of late ${emp}`;
  const rel = c.deceasedRelation ? String(c.deceasedRelation).toLowerCase() : 'relative';
  return `death of ${rel}${c.deceasedName ? ` ${c.deceasedName}` : ''} of employee ${emp}`;
};
const payeeLine = (c) => (isRelative(c) ? payeeOf(c) : `${payeeOf(c)}${c.recipientRelation ? ` (${c.recipientRelation})` : ''}`);

const billNumberOf = (c) => `DA-${c.employeeCode || 'EMP'}-${String(c._id).slice(-6).toUpperCase()}`;

const docsForBill = (c) => (c.documents || []).map((d) => ({
  filename: String(d.filePath || '').split('/').pop(),
  originalName: d.name,
  path: d.filePath,
  mimeType: d.mimeType,
  size: d.size,
  uploadedAt: d.uploadedAt,
  uploadedBy: d.uploadedBy?._id || d.uploadedBy
}));

const notifyFinance = async (c, bill, createdBy) => {
  try {
    const User = require('../models/User');
    const { createAndEmitNotification } = require('../services/realtimeNotificationService');
    const users = await User.find({ isActive: true, role: { $in: ['finance_manager', 'admin', 'super_admin'] } }).select('_id').lean();
    if (!users.length) return;
    await createAndEmitNotification({
      recipientIds: users.map((u) => String(u._id)),
      title: 'Death assistance ready for payment',
      message: `${c.caseNumber}: PKR ${Number(c.amount || 0).toLocaleString()} to ${payeeLine(c)}, `
        + `${caseLine(c)}. Approved by GM HR. Bill ${bill.billNumber} is in Payables.`,
      type: 'info',
      category: 'approval',
      priority: 'medium',
      actionUrl: '/finance/payables-hub',
      createdBy,
      excludeUserId: createdBy,
      metadata: { module: 'finance', entityId: bill._id, entityType: 'AccountsPayable', deathAssistanceId: c._id }
    });
  } catch (err) {
    console.error('Death assistance finance notification failed:', err.message);
  }
};

/** Heads-up to Finance as soon as HR records a case (before the bill exists) */
const notifyFinanceCaseCreated = async (c, createdBy) => {
  try {
    const User = require('../models/User');
    const { createAndEmitNotification } = require('../services/realtimeNotificationService');
    const users = await User.find({ isActive: true, role: { $in: ['finance_manager', 'admin', 'super_admin'] } }).select('_id').lean();
    const ids = users.map((u) => String(u._id)).filter((id) => id !== String(createdBy || ''));
    if (!ids.length) return;
    await createAndEmitNotification({
      recipientIds: ids,
      title: 'Death assistance created',
      message: `${c.caseNumber}: PKR ${Number(c.amount || 0).toLocaleString()} for ${payeeLine(c)}, `
        + `${caseLine(c)}. It comes to Finance for payment after GM HR approval.`,
      type: 'info',
      category: 'approval',
      priority: 'medium',
      actionUrl: `/finance/death-assistance?open=${c._id}`,
      createdBy,
      excludeUserId: createdBy,
      metadata: { module: 'finance', entityId: c._id, entityType: 'DeathAssistance' }
    });
  } catch (err) {
    console.error('Death assistance created notification failed:', err.message);
  }
};

/** Create (or re-link) the AP bill and mark the case Pending Finance. Throws a readable error. */
const sendDeathAssistanceToFinance = async (c, user) => {
  const createdBy = actorId(user);
  if (!c.companyId) throw Object.assign(new Error('Select the company that pays this assistance'), { statusCode: 400 });
  const amount = round2(c.amount);
  if (amount <= 0) throw Object.assign(new Error('Enter the assistance amount'), { statusCode: 400 });

  let bill = c.financeApBillId ? await AccountsPayable.findById(c.financeApBillId) : null;
  if (!bill || bill.status === 'cancelled') {
    bill = await AccountsPayable.findOne({ referenceType: 'death_assistance', referenceId: c._id, status: { $ne: 'cancelled' } });
  }
  if (!bill) {
    let billNumber = billNumberOf(c);
    if (await AccountsPayable.exists({ billNumber })) billNumber = `${billNumber}-${Date.now().toString().slice(-5)}`;
    const today = new Date();
    const due = new Date(today); due.setHours(23, 59, 59, 999);
    const notes = [
      `Death assistance ${c.caseNumber} — ${caseLine(c)}`,
      c.designation ? `Designation: ${c.designation}` : null,
      `Paid to: ${payeeLine(c)}${c.recipientCnic ? `, CNIC ${c.recipientCnic}` : ''}`,
      c.gmHrApprovedAt ? `Approved by GM HR on ${new Date(c.gmHrApprovedAt).toLocaleDateString('en-GB')}` : 'Direct Approval (signed memo)',
      `Payment method: ${c.paymentMethod}`,
      c.bankName || c.accountNumber ? `Bank: ${[c.bankName, c.accountTitle, c.accountNumber].filter(Boolean).join(' / ')}` : null
    ].filter(Boolean).join('. ');

    bill = await FinanceHelper.createAPFromBill({
      companyId: c.companyId,
      vendorName: payeeOf(c),
      vendorEmail: '',
      vendorId: null,
      billNumber,
      vendorInvoiceNumber: billNumber,
      billDate: today,
      dueDate: due,
      paymentTerms: 'due_on_receipt',
      amount,
      department: 'hr',
      module: 'hr',
      referenceId: c._id,
      referenceType: 'death_assistance',
      lineDescription: `Death assistance — ${caseLine(c)}`,
      notes,
      createdBy,
      debitAccountNumber: EXPENSE_ACCOUNT,
      company: c.companyName || '',
      project: '',
      costCenter: c.costCenter?._id || c.costCenter || null
    });
    await notifyFinance(c, bill, createdBy);
  } else if (!bill.costCenter && c.costCenter) {
    // Bill raised before the case had a cost center: tag it now
    await AccountsPayable.updateOne({ _id: bill._id, costCenter: null }, { $set: { costCenter: c.costCenter?._id || c.costCenter } }).catch(() => {});
  }
  await AccountsPayable.updateOne({ _id: bill._id }, { $set: { attachments: docsForBill(c) } }).catch(() => {});

  c.financeApBillId = bill._id;
  c.financeApBillNumber = bill.billNumber;
  c.financePostedAt = c.financePostedAt || new Date();
  c.financePostedBy = c.financePostedBy || createdBy;
  c.financePostError = undefined;
  c.status = 'Pending Finance';
  c.history.push({ action: `Sent to Finance — bill ${bill.billNumber}`, by: createdBy });
  await c.save();
  return bill;
};

/** Bring cases in Finance up to date with their bill: paid → Paid; voided → back to Approved (GM HR-approved) or Draft (older Direct Approval cases). */
const syncDeathAssistancePayments = async (cases = []) => {
  const list = cases.filter((c) => c && c.financeApBillId && c.status === 'Pending Finance');
  if (!list.length) return;
  const ids = list.map((c) => c.financeApBillId._id || c.financeApBillId).filter((id) => mongoose.Types.ObjectId.isValid(String(id)));
  const bills = await AccountsPayable.find({ _id: { $in: ids } })
    .select('status totalAmount duePaymentAmount amountPaid advanceApplied paymentPending advancePending approvalStatus updatedAt').lean();
  const byId = new Map(bills.map((b) => [String(b._id), b]));
  const DeathAssistance = require('../models/hr/DeathAssistance');
  await Promise.all(list.map(async (c) => {
    const bill = byId.get(String(c.financeApBillId._id || c.financeApBillId));
    let set = null;
    let unset = null;
    if (!bill || bill.status === 'cancelled') {
      set = { status: c.gmHrApprovedAt ? 'Approved' : 'Draft', financePostError: 'Finance bill was voided — send to Finance again' };
      unset = { financeApBillId: 1, financeApBillNumber: 1, financePostedAt: 1 };
    } else if (getBillPayState(bill).balance <= 0.01) {
      set = { status: 'Paid', paidAt: bill.updatedAt || new Date() };
    }
    if (!set) return;
    await DeathAssistance.updateOne({ _id: c._id }, { $set: set, ...(unset ? { $unset: unset } : {}) });
    Object.assign(c, set);
    if (unset) Object.keys(unset).forEach((k) => { c[k] = undefined; });
  }));
};

module.exports = { sendDeathAssistanceToFinance, syncDeathAssistancePayments, notifyFinanceCaseCreated };

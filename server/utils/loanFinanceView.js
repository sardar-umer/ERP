/**
 * Finance's read-only view of approved employee loans (CEO-approved and Loan – Direct Approval),
 * plus the notification Finance gets when a loan is finally approved.
 */
const Loan = require('../models/hr/Loan');

const APPROVED_STATUSES = ['Approved', 'Pending Finance', 'Disbursed', 'Active', 'Completed', 'Defaulted'];

const fmt = (n) => `Rs ${Math.round(Number(n) || 0).toLocaleString()}`;
const personName = (u) => (u && typeof u === 'object' ? [u.firstName, u.lastName].filter(Boolean).join(' ').trim() : '');
const employeeName = (e) => [e?.firstName, e?.lastName].filter(Boolean).join(' ').trim() || e?.employeeId || 'Employee';

/** 'ceo' | 'direct' | 'other' (loans approved before the approval chain, or imported ongoing loans) */
const approvalTypeOf = (l) => {
  if (l.directApproval || l.workflowStatus === 'Direct Approved') return 'direct';
  if (l.workflowStatus === 'Approved by CEO' || l.ceoApprovedAt) return 'ceo';
  return 'other';
};

const approvalInfo = (l) => {
  const type = approvalTypeOf(l);
  if (type === 'direct') {
    return { approvalType: 'direct', approvedByName: personName(l.directApprovedBy) || personName(l.approvedBy), approvedAt: l.directApprovedAt || l.approvalDate };
  }
  if (type === 'ceo') {
    return { approvalType: 'ceo', approvedByName: personName(l.ceoApprovedBy) || personName(l.approvedBy), approvedAt: l.ceoApprovedAt || l.approvalDate };
  }
  return { approvalType: 'other', approvedByName: personName(l.approvedBy), approvedAt: l.approvalDate || l.disbursementDate || l.applicationDate };
};

const EMPLOYEE_POPULATE = {
  path: 'employee',
  select: 'employeeId firstName lastName email phone department position placementDepartment placementDesignation placementCompany',
  populate: [
    { path: 'department', select: 'name code' },
    { path: 'placementDepartment', select: 'name code' },
    { path: 'position', select: 'title' },
    { path: 'placementDesignation', select: 'title' }
  ]
};
const PEOPLE = ['forwardedBy', 'assignedHod', 'hodApprovedBy', 'assignedAvp', 'avpApprovedBy', 'ceoApprovedBy',
  'returnedBy', 'directApprovedBy', 'approvedBy', 'disbursedBy', 'createdBy']
  .map((path) => ({ path, select: 'firstName lastName email digitalSignature' }));

const sameCompany = (emp, companyId) => {
  if (!companyId) return true;
  const cid = emp?.placementCompany?._id || emp?.placementCompany;
  return !cid || String(cid) === String(companyId); // employees with no company show under every company
};

/** List for Finance. `companyId` from the Finance company selector (null = all companies). */
const listApprovedLoans = async ({ companyId = null } = {}) => {
  await require('./loanFinance').syncLoanDisbursements();
  const loans = await Loan.find({ status: { $in: APPROVED_STATUSES } })
    .select('loanType loanAmount donationAmount loanTerm monthlyInstallment outstandingBalance totalPaid totalPayable status workflowStatus '
      + 'directApproval directApprovedBy directApprovedAt ceoApprovedBy ceoApprovedAt approvedBy approvalDate '
      + 'disbursementDate applicationDate isOngoingLoan employee purpose financeApBillId financeApBillNumber financePostError financePaidAt')
    .populate({
      path: 'employee',
      select: 'employeeId firstName lastName placementCompany department placementDepartment',
      populate: [{ path: 'placementDepartment', select: 'name' }, { path: 'department', select: 'name' }]
    })
    .populate('directApprovedBy', 'firstName lastName')
    .populate('ceoApprovedBy', 'firstName lastName')
    .populate('approvedBy', 'firstName lastName')
    .sort({ approvalDate: -1, createdAt: -1 })
    .limit(2000)
    .lean();

  return loans
    .filter((l) => l.employee && sameCompany(l.employee, companyId))
    .map((l) => ({
      _id: l._id,
      employee: {
        _id: l.employee._id,
        employeeId: l.employee.employeeId,
        name: employeeName(l.employee),
        department: l.employee.placementDepartment?.name || l.employee.department?.name || ''
      },
      loanType: l.loanType,
      purpose: l.purpose,
      loanAmount: l.loanAmount,
      donationAmount: l.donationAmount || 0,
      loanTerm: l.loanTerm,
      monthlyInstallment: l.monthlyInstallment,
      outstandingBalance: l.outstandingBalance,
      totalPaid: l.totalPaid,
      status: l.status,
      isOngoingLoan: Boolean(l.isOngoingLoan),
      disbursementDate: l.disbursementDate,
      financeApBillId: l.financeApBillId || null,
      financeApBillNumber: l.financeApBillNumber || '',
      financePostError: l.financePostError || '',
      financePaidAt: l.financePaidAt || null,
      ...approvalInfo(l)
    }));
};

/** One loan, populated like the HR loan page (read-only for Finance). */
const getApprovedLoan = async (id, { companyId = null } = {}) => {
  await require('./loanFinance').syncLoanDisbursements([id]);
  const loan = await Loan.findOne({ _id: id, status: { $in: APPROVED_STATUSES } })
    .populate(EMPLOYEE_POPULATE)
    .populate('documents.uploadedBy', 'firstName lastName')
    .populate(PEOPLE);
  if (!loan) throw Object.assign(new Error('Approved loan not found'), { statusCode: 404 });
  if (!sameCompany(loan.employee, companyId)) {
    throw Object.assign(new Error('This loan belongs to another finance company'), { statusCode: 403 });
  }
  const data = loan.toObject();
  data.progressPercentage = loan.progressPercentage;
  data.remainingInstallments = loan.remainingInstallments;
  data.nextDueDate = loan.nextDueDate;
  data.myWorkflowRole = null; // Finance only views
  Object.assign(data, approvalInfo(data));
  return data;
};

/** Tell Finance a loan is finally approved (CEO approval or Direct Approval activation). Never throws. */
const notifyFinanceLoanApproved = async (loanId, actorId, how) => {
  try {
    const loan = await Loan.findById(loanId).populate('employee', 'firstName lastName employeeId').lean();
    if (!loan) return;
    const User = require('../models/User');
    const users = await User.find({ isActive: true, role: { $in: ['finance_manager', 'admin', 'super_admin'] } }).select('_id').lean();
    const ids = [...new Set(users.map((u) => String(u._id)))].filter((u) => u !== String(actorId || ''));
    if (!ids.length) return;
    const { createAndEmitNotification } = require('../services/realtimeNotificationService');
    await createAndEmitNotification({
      recipientIds: ids,
      title: `Employee loan approved (${how})`,
      message: `${employeeName(loan.employee)} (${loan.employee?.employeeId || ''}): ${fmt(loan.loanAmount)}${loan.donationAmount > 0 ? ` + donation ${fmt(loan.donationAmount)}` : ''}, `
        + `${loan.loanTerm} months at ${fmt(loan.monthlyInstallment)}/month — ${how}.`,
      type: 'info',
      category: 'approval',
      priority: 'medium',
      actionUrl: `/finance/approved-loans?open=${loan._id}`,
      createdBy: actorId,
      excludeUserId: actorId,
      metadata: { module: 'loans', entityId: loan._id, entityType: 'Loan' }
    });
  } catch (err) {
    console.error('Finance loan-approved notification failed:', err.message);
  }
};

module.exports = { listApprovedLoans, getApprovedLoan, notifyFinanceLoanApproved, APPROVED_STATUSES };

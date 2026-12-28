/**
 * Employee loans → Finance (like Death Assistance).
 *
 * On final approval (CEO approval or Loan – Direct Approval) the loan gets a payable bill to the employee
 * (Dr Employee Loan 1125, plus Dr Donation Expense for a donation given with it / Cr Accounts Payable) and waits as "Pending Finance". Payroll does not deduct it.
 * When Finance pays the bill (Payables), the loan becomes Active: disbursement date = payment date,
 * installments start from HR's Deduction Start Month, never before the month Finance paid.
 * A voided bill leaves the loan in "Pending Finance" without a bill (still not deducted) until HR sends it again.
 */
const mongoose = require('mongoose');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const actorId = (u) => (u && typeof u === 'object' ? (u._id || u.id) : u) || null;
const httpError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const employeeName = (e) => [e?.firstName, e?.lastName].filter(Boolean).join(' ').trim() || e?.employeeId || 'Employee';

const PENDING_FINANCE = 'Pending Finance';

const models = () => ({
  Loan: require('../models/hr/Loan'),
  AccountsPayable: require('../models/finance/AccountsPayable')
});

/** ", with a donation of PKR 50,000 (not recovered)" — empty when there is none */
const donationText = (loan) => (Number(loan.donationAmount) > 0
  ? `, with a donation of PKR ${Number(loan.donationAmount).toLocaleString()} (not recovered)` : '');

const billNumberOf = (loan, emp) => `LN-${emp?.employeeId || 'EMP'}-${String(loan._id).slice(-6).toUpperCase()}`;

/**
 * Cost center of a loan (utils/costCenterPolicy): a picked one must be active and belong to the employee's company.
 * `required`: none at all is refused for new loans started on/after the go-live date. Ongoing (imported) loans never
 * go to Finance, so they never need one. Throws a readable 400.
 */
const checkLoanCostCenter = async (loan, required = true) => {
  const { hrCostCenterProblem } = require('./costCenterPolicy');
  let companyId = loan.companyId || null;
  if (loan.costCenter && !companyId) {
    const Employee = mongoose.model('Employee');
    const emp = await Employee.findById(loan.employee?._id || loan.employee).select('placementCompany').lean();
    companyId = emp?.placementCompany || null;
  }
  const problem = await hrCostCenterProblem({
    costCenter: loan.costCenter,
    companyId,
    startedAt: loan.createdAt || new Date(),
    required: required && !loan.isOngoingLoan
  });
  if (problem) throw httpError(problem.startsWith('Select') ? `${problem} that this loan is charged to` : `Cost center: ${problem}`);
};

/** Company that pays the loan: the one chosen on the loan, else the employee's placement company. Throws a readable 400 when missing. */
const companyOfLoan = async (loan) => {
  require('../models/hr/Bank');
  require('../models/hr/Company'); // registers PlacementCompany
  const Employee = mongoose.model('Employee');
  const emp = await Employee.findById(loan.employee?._id || loan.employee)
    .select('employeeId firstName lastName placementCompany bankName bankAccountNumber accountNumber')
    .populate('placementCompany', 'name')
    .populate('bankName', 'name')
    .lean();
  if (!emp) throw httpError('Employee not found', 404);
  if (loan.companyId) {
    const co = await mongoose.model('PlacementCompany').findById(loan.companyId).select('name').lean();
    if (co) return { emp, companyId: co._id, companyName: co.name || '' };
  }
  if (!emp.placementCompany?._id) {
    throw httpError(`Select the company that pays the loan of ${employeeName(emp)} (${emp.employeeId || ''}) — edit the loan, or set the employee's company in HR.`);
  }
  return { emp, companyId: emp.placementCompany._id, companyName: emp.placementCompany.name || '' };
};

const notifyFinance = async (loan, emp, bill, createdBy, how) => {
  try {
    const User = require('../models/User');
    const { createAndEmitNotification } = require('../services/realtimeNotificationService');
    const users = await User.find({ isActive: true, role: { $in: ['finance_manager', 'admin', 'super_admin'] } }).select('_id').lean();
    const ids = [...new Set(users.map((u) => String(u._id)))].filter((id) => id !== String(createdBy || ''));
    if (!ids.length) return;
    await createAndEmitNotification({
      recipientIds: ids,
      title: 'Employee loan ready for payment',
      message: `${employeeName(emp)} (${emp.employeeId || ''}): PKR ${Number(loan.loanAmount || 0).toLocaleString()}${donationText(loan)}, `
        + `${loan.loanTerm} months at PKR ${Number(loan.monthlyInstallment || 0).toLocaleString()}/month — ${how}. `
        + `Bill ${bill.billNumber} is in Payables.`,
      type: 'info',
      category: 'approval',
      priority: 'medium',
      actionUrl: '/finance/payables-hub',
      createdBy,
      excludeUserId: createdBy,
      metadata: { module: 'finance', entityId: bill._id, entityType: 'AccountsPayable', loanId: loan._id }
    });
  } catch (err) {
    console.error('Loan finance notification failed:', err.message);
  }
};

/**
 * Create (or re-link) the payable bill and mark the loan Pending Finance. `loan` is a Loan document;
 * it is saved here. Throws a readable error (nothing changed) when the bill cannot be raised.
 */
const sendLoanToFinance = async (loan, user, how = 'final approval') => {
  const { AccountsPayable } = models();
  const FinanceHelper = require('./financeHelper');
  const createdBy = actorId(user);
  const loanAmount = round2(loan.loanAmount);
  if (loanAmount <= 0) throw httpError('Loan amount must be greater than 0');
  const donation = round2(Math.max(0, Number(loan.donationAmount) || 0));
  const amount = round2(loanAmount + donation); // one bill, one payment
  const { emp, companyId, companyName } = await companyOfLoan(loan);

  let bill = loan.financeApBillId ? await AccountsPayable.findById(loan.financeApBillId) : null;
  if (!bill || bill.status === 'cancelled') {
    bill = await AccountsPayable.findOne({ referenceType: 'employee_loan', referenceId: loan._id, status: { $ne: 'cancelled' } });
  }
  let created = false;
  if (!bill) {
    let billNumber = billNumberOf(loan, emp);
    if (await AccountsPayable.exists({ billNumber })) billNumber = `${billNumber}-${Date.now().toString().slice(-5)}`;
    const today = new Date();
    const due = new Date(today); due.setHours(23, 59, 59, 999);
    const bank = [emp.bankName?.name, emp.bankAccountNumber || emp.accountNumber].filter(Boolean).join(' / ');
    const loanLine = `Employee loan — ${employeeName(emp)} (${emp.employeeId || ''})`;
    // Loan stays recoverable (1125); the donation is the company's expense
    let split = {};
    if (donation > 0) {
      const { ensureSystemAccount } = require('./companyChartOfAccounts');
      const loanAccount = await ensureSystemAccount(companyId, FinanceHelper.ACCOUNTS.EMPLOYEE_LOAN, { createdBy });
      const donationAccount = await ensureSystemAccount(companyId, FinanceHelper.ACCOUNTS.DONATION_EXPENSE, { createdBy });
      if (!loanAccount || !donationAccount) {
        throw httpError(`${companyName || 'This company'} has no ${loanAccount ? 'Donation Expense' : 'Employee Loan'} account in its chart of accounts`);
      }
      const donationLine = `Donation with loan (not recovered) — ${employeeName(emp)} (${emp.employeeId || ''})`;
      split = {
        lineItems: [
          { description: loanLine, quantity: 1, unitPrice: loanAmount, account: loanAccount._id },
          { description: donationLine, quantity: 1, unitPrice: donation, account: donationAccount._id }
        ],
        expenseJournalLines: [
          { account: loanAccount._id, description: loanLine, debit: loanAmount },
          { account: donationAccount._id, description: donationLine, debit: donation }
        ]
      };
    }
    const notes = [
      `Employee loan (${loan.loanType || 'Loan'}) to ${employeeName(emp)} (${emp.employeeId || ''})`,
      `${loan.loanTerm} months at PKR ${Number(loan.monthlyInstallment || 0).toLocaleString()}/month, recovered through payroll`,
      donation > 0 ? `Loan PKR ${loanAmount.toLocaleString()} + donation PKR ${donation.toLocaleString()} (not recovered) = PKR ${amount.toLocaleString()}` : null,
      loan.purpose ? `Purpose: ${loan.purpose}` : null,
      `Approved by ${how}`,
      loan.disbursementMethod ? `Payment method: ${loan.disbursementMethod}` : null,
      loan.bankAccount ? `Bank: ${loan.bankAccount}` : (bank ? `Bank: ${bank}` : null)
    ].filter(Boolean).join('. ');

    bill = await FinanceHelper.createAPFromBill({
      companyId,
      vendorName: employeeName(emp),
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
      referenceId: loan._id,
      referenceType: 'employee_loan',
      lineDescription: loanLine,
      ...split,
      notes,
      createdBy,
      debitAccountNumber: FinanceHelper.ACCOUNTS.EMPLOYEE_LOAN,
      company: companyName,
      project: '',
      costCenter: loan.costCenter?._id || loan.costCenter || null
    });
    created = true;
  } else if (!bill.costCenter && loan.costCenter) {
    // Bill raised before the loan had a cost center: tag it now
    await AccountsPayable.updateOne({ _id: bill._id, costCenter: null }, { $set: { costCenter: loan.costCenter?._id || loan.costCenter } }).catch(() => {});
  }

  const isNewLink = String(loan.financeApBillId || '') !== String(bill._id);
  loan.financeApBillId = bill._id;
  loan.financeApBillNumber = bill.billNumber;
  loan.financePostedAt = loan.financePostedAt || new Date();
  loan.financePostedBy = loan.financePostedBy || createdBy;
  loan.financePostError = undefined;
  loan.status = PENDING_FINANCE;
  if (isNewLink) loan.notes.push({ content: `Sent to Finance for payment — bill ${bill.billNumber}. Payroll deducts after Finance pays.`, addedBy: createdBy });
  await loan.save();
  if (created) await notifyFinance(loan, emp, bill, createdBy, how);
  return bill;
};

/** Who to credit on the loan's notes: the last payment's user, else whoever raised the bill / approved the loan. */
const actorOf = (bill, loan) => {
  const pays = (bill?.payments || []).filter((p) => p?.createdBy);
  return pays.length ? pays[pays.length - 1].createdBy : (bill?.createdBy || loan.financePostedBy || loan.approvedBy || loan.createdBy);
};

/** Latest payment date on the bill (falls back to when it was last updated). */
const paidOnOf = (bill) => {
  const dates = (bill.payments || []).map((p) => p?.paymentDate || p?.date).filter(Boolean).map((d) => new Date(d));
  const valid = dates.filter((d) => !Number.isNaN(d.getTime()));
  if (valid.length) return new Date(Math.max(...valid.map((d) => d.getTime())));
  return bill.updatedAt ? new Date(bill.updatedAt) : new Date();
};

/**
 * Paid bill → loan Active. First deduction: HR's Deduction Start Month, never before the month Finance paid.
 * With no month chosen, or when the payment month's payroll is already past Draft, the next month.
 * The schedule is rebuilt from that month (nothing was deducted yet) and a Draft payroll takes the installment at once.
 */
const markPaidByFinance = async (loan, bill) => {
  const { Loan } = models();
  // Several requests can see the same paid bill together: only one may go on, or the installment is deducted twice
  const claim = await Loan.updateOne({ _id: loan._id, status: PENDING_FINANCE }, { $set: { status: 'Active' } });
  if (!claim.modifiedCount) return false;
  try {
    const { saveStartChange, monthIsSigned } = require('./loanDeductionStart');
    const paidOn = paidOnOf(bill);
    const paidMonth = new Date(paidOn.getFullYear(), paidOn.getMonth(), 1);
    const next = new Date(paidOn.getFullYear(), paidOn.getMonth() + 1, 1);
    const chosen = loan.deductionStartMonth && loan.deductionStartYear
      ? new Date(loan.deductionStartYear, loan.deductionStartMonth - 1, 1)
      : next;
    let start = chosen > paidMonth ? chosen : paidMonth;
    if (start.getTime() === paidMonth.getTime()
      && await monthIsSigned(loan, { month: start.getMonth() + 1, year: start.getFullYear() })) start = next;
    const by = actorOf(bill, loan);
    const nothingDeducted = !(Number(loan.totalPaid) > 0)
      && !(loan.loanSchedule || []).some((i) => ['Paid', 'Partial'].includes(i.status));
    await saveStartChange(loan, () => {
      loan.status = 'Active';
      loan.disbursementDate = paidOn;
      loan.disbursedBy = loan.disbursedBy || by || undefined;
      loan.financePaidAt = paidOn;
      if (nothingDeducted) {
        loan.deductionStartMonth = start.getMonth() + 1;
        loan.deductionStartYear = start.getFullYear();
        loan.generateLoanSchedule();
      }
      loan.notes.push({
        content: `Paid by Finance on ${paidOn.toLocaleDateString('en-GB')} (bill ${bill.billNumber}). `
          + `Payroll deductions start ${start.toLocaleString('en-GB', { month: 'long', year: 'numeric' })}.`,
        addedBy: by
      });
    });
    return true;
  } catch (err) {
    // Not saved as paid: wait for the next check again
    await Loan.updateOne({ _id: loan._id, status: 'Active', financePaidAt: null }, { $set: { status: PENDING_FINANCE } }).catch(() => {});
    throw err;
  }
};

/**
 * Bring loans waiting on Finance up to date with their bills: paid → Active; voided → unlinked (send again).
 * Pass loan ids or documents; with none, checks every loan in Pending Finance. Never throws.
 */
const syncLoanDisbursements = async (loansOrIds = null) => {
  try {
    const { Loan, AccountsPayable } = models();
    const { getBillPayState } = require('./apBillPayState');
    const filter = { status: PENDING_FINANCE, financeApBillId: { $ne: null } };
    if (Array.isArray(loansOrIds)) {
      const ids = loansOrIds.map((l) => String(l?._id || l || '')).filter((id) => mongoose.Types.ObjectId.isValid(id));
      if (!ids.length) return 0;
      filter._id = { $in: ids };
    }
    const loans = await Loan.find(filter);
    if (!loans.length) return 0;
    const bills = await AccountsPayable.find({ _id: { $in: loans.map((l) => l.financeApBillId) } });
    const byId = new Map(bills.map((b) => [String(b._id), b]));
    let changed = 0;
    for (const loan of loans) {
      const bill = byId.get(String(loan.financeApBillId));
      if (!bill || bill.status === 'cancelled') {
        loan.financePostError = 'Finance bill was voided — send the loan to Finance again';
        loan.notes.push({ content: `Finance bill ${loan.financeApBillNumber || ''} was voided — send the loan to Finance again.`, addedBy: actorOf(bill, loan) });
        loan.financeApBillId = undefined;
        loan.financeApBillNumber = undefined;
        loan.financePostedAt = undefined;
        await loan.save();
        changed += 1;
      } else if (getBillPayState(bill).balance <= 0.01) {
        if (await markPaidByFinance(loan, bill)) changed += 1;
      }
    }
    return changed;
  } catch (err) {
    console.error('[loanFinance] sync failed:', err.message);
    return 0;
  }
};

/** Same, for one employee (used before payroll works out loan deductions). */
const syncEmployeeLoans = async (employeeId) => {
  try {
    const { Loan } = models();
    const ids = await Loan.find({ employee: employeeId, status: PENDING_FINANCE }).distinct('_id');
    if (ids.length) await syncLoanDisbursements(ids);
  } catch (err) {
    console.error('[loanFinance] employee sync failed:', err.message);
  }
};

module.exports = { sendLoanToFinance, syncLoanDisbursements, syncEmployeeLoans, companyOfLoan, checkLoanCostCenter, PENDING_FINANCE };

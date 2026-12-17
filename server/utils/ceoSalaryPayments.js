/**
 * CEO Dashboard → Payroll tab (view only).
 * Salary payments GM Finance has approved: monthly payroll and manual salary, one row per approved payment
 * (company, or company + project). Shows what Finance sees, with no action buttons.
 */

const Payroll = require('../models/hr/Payroll');
const ManualSalary = require('../models/hr/ManualSalary');
const PayrollPeriodPaymentApplication = require('../models/finance/PayrollPeriodPaymentApplication');
const ManualSalaryPaymentApplication = require('../models/finance/ManualSalaryPaymentApplication');
const {
  MONTH_NAMES,
  buildEmployeeProjectNameMap,
  mapFinancePayrollEmployee
} = require('./financePayrollQueue');
const { extractPayrollBreakdown } = require('./payrollBreakdown');

const APPROVED = 'fully_approved';

const personName = (u) => (u ? [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || u.email || '' : '');

/** The last authority who signed — GM Finance — and when */
const lastApproval = (app) => {
  const approvals = (app.financeAuthorityApprovals || []).filter((a) => a.decision !== 'rejected');
  const last = approvals.sort((a, b) => new Date(a.approvedAt || 0) - new Date(b.approvedAt || 0)).pop();
  return { approvedBy: personName(last?.approver), approvedAt: app.finalizedAt || last?.approvedAt || null };
};

const mapApp = (app, kind) => ({
  _id: app._id,
  kind,
  month: app.month,
  year: app.year,
  periodLabel: app.periodLabel || `${MONTH_NAMES[app.month]} ${app.year}`,
  isAdvance: Boolean(app.isAdvance),
  advanceBatchNumber: app.advanceBatchNumber || '',
  companyName: app.companyName || '—',
  projectName: app.projectName || '',
  payingCompanyName: app.payingCompanyName || '',
  employeeCount: app.employeeCount || (kind === 'payroll' ? app.payrollIds : app.manualSalaryIds)?.length || 0,
  netAmount: Math.round(Number(app.amount) || 0),
  grossAmount: Math.round(Number(app.paymentMeta?.grossSalary) || 0),
  reference: app.paymentMeta?.reference || '',
  paymentMethod: app.paymentMeta?.paymentMethod || '',
  voucherNumber: app.journalEntryId?.entryNumber || '',
  ...lastApproval(app),
  paidAt: app.paidAt || null,
  status: app.paidAt ? 'Paid' : 'GM Finance Approved'
});

const periodQuery = ({ month, year }) => {
  const q = { workflowStatus: APPROVED };
  const m = parseInt(month, 10);
  const y = parseInt(year, 10);
  if (m >= 1 && m <= 12) q.month = m;
  if (y) q.year = y;
  return q;
};

const findApps = (Model, query) => Model.find(query)
  .populate('journalEntryId', 'entryNumber')
  .populate('financeAuthorityApprovals.approver', 'firstName lastName email')
  .sort({ year: -1, month: -1, companyName: 1, projectName: 1 })
  .lean();

/** Months that have at least one GM Finance-approved salary payment, newest first (for the month filter) */
async function listApprovedSalaryMonths() {
  const group = [{ $match: { workflowStatus: APPROVED } }, { $group: { _id: { month: '$month', year: '$year' } } }];
  const [a, b] = await Promise.all([
    PayrollPeriodPaymentApplication.aggregate(group),
    ManualSalaryPaymentApplication.aggregate(group)
  ]);
  const seen = new Map();
  [...a, ...b].forEach(({ _id }) => seen.set(`${_id.year}-${_id.month}`, _id));
  return [...seen.values()]
    .sort((x, y) => (y.year - x.year) || (y.month - x.month))
    .map(({ month, year }) => ({ month, year, periodLabel: `${MONTH_NAMES[month]} ${year}` }));
}

/** GM Finance-approved payments of the month (both kinds) */
async function listCeoSalaryPayments({ month, year } = {}) {
  const q = periodQuery({ month, year });
  const [payrollApps, manualApps] = await Promise.all([
    findApps(PayrollPeriodPaymentApplication, q),
    findApps(ManualSalaryPaymentApplication, q)
  ]);
  return {
    payroll: payrollApps.map((app) => mapApp(app, 'payroll')),
    manual: manualApps.map((app) => mapApp(app, 'manual'))
  };
}

const notFound = () => {
  const err = new Error('Approved salary payment not found');
  err.statusCode = 404;
  return err;
};

/** One approved payment with its employees and their full salary breakdown */
async function getCeoSalaryPaymentDetail(kind, id) {
  if (kind === 'payroll') {
    const app = await PayrollPeriodPaymentApplication.findOne({ _id: id, workflowStatus: APPROVED })
      .populate('journalEntryId', 'entryNumber')
      .populate('financeAuthorityApprovals.approver', 'firstName lastName email')
      .lean();
    if (!app) throw notFound();
    const payrolls = await Payroll.find({ _id: { $in: app.payrollIds || [] } })
      .populate({
        path: 'employee',
        select: 'firstName lastName employeeId idCard branchCode bankAccountNumber accountNumber bankName placementProject placementCompany',
        populate: [
          { path: 'placementProject', select: 'name' },
          { path: 'placementCompany', select: 'name' },
          { path: 'bankName', select: 'name' }
        ]
      })
      .lean();
    const projectByEmployeeId = await buildEmployeeProjectNameMap(payrolls);
    const rows = payrolls
      .map((row) => ({
        _id: row._id,
        status: row.status,
        netSalary: row.netSalary,
        grossSalary: row.grossSalary,
        isCashSalary: Boolean(row.isCashSalary),
        isAdvancePayroll: Boolean(row.isAdvancePayroll),
        ...extractPayrollBreakdown(row),
        employee: mapFinancePayrollEmployee(row.employee, projectByEmployeeId)
      }))
      .sort((a, b) => String(a.employee?.employeeId || '').localeCompare(String(b.employee?.employeeId || ''), undefined, { numeric: true }));
    return { payment: mapApp(app, 'payroll'), payrolls: rows };
  }

  if (kind === 'manual') {
    const app = await ManualSalaryPaymentApplication.findOne({ _id: id, workflowStatus: APPROVED })
      .populate('journalEntryId', 'entryNumber')
      .populate('financeAuthorityApprovals.approver', 'firstName lastName email')
      .lean();
    if (!app) throw notFound();
    const records = await ManualSalary.find({ _id: { $in: app.manualSalaryIds || [] } })
      .select('empId name designation companyName project grossSalary incomeTax eobi netPayable workflowStatus')
      .sort({ name: 1 })
      .lean();
    return { payment: mapApp(app, 'manual'), records };
  }

  const err = new Error('Unknown salary payment type');
  err.statusCode = 400;
  throw err;
}

module.exports = {
  listApprovedSalaryMonths,
  listCeoSalaryPayments,
  getCeoSalaryPaymentDetail
};

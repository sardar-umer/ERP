const Payroll = require('../models/hr/Payroll');
const Employee = require('../models/hr/Employee');
const Project = require('../models/hr/Project');
const PayrollMonthlyComparisonReport = require('../models/hr/PayrollMonthlyComparisonReport');
const PayrollMonthlyApproval = require('../models/hr/PayrollMonthlyApproval');
const PayrollPeriodPaymentApplication = require('../models/finance/PayrollPeriodPaymentApplication');
const PayrollBankLetter = require('../models/finance/PayrollBankLetter');
const FinanceHelper = require('./financeHelper');
const { PAYROLL_FINAL_APPROVED_STATUSES, PAYROLL_FINANCE_APPROVED_STATUS } = require('./payrollAuthorityPayrollStatus');
const { getPayrollMonthlyComparisonReport } = require('./payrollMonthlyComparisonReport');
const { extractPayrollBreakdown } = require('./payrollBreakdown');

const MONTH_NAMES = [
  '', 'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

// Ready for / handled by Finance: GM HR-approved, GM Finance-approved (voucher posted, not yet paid) and Paid
const AVP_READY_STATUSES = [...PAYROLL_FINAL_APPROVED_STATUSES, PAYROLL_FINANCE_APPROVED_STATUS, 'Paid'];

const parsePeriod = (month, year) => {
  const m = parseInt(month, 10);
  const y = parseInt(year, 10);
  if (!m || m < 1 || m > 12 || !y) {
    const err = new Error('Invalid month or year');
    err.statusCode = 400;
    throw err;
  }
  return { month: m, year: y };
};

const employeeDisplayName = (emp) =>
  [emp?.firstName, emp?.lastName].filter(Boolean).join(' ').trim() || emp?.employeeId || '—';

const resolvePlacementProjectName = (placementProject, projectNameById = null) => {
  if (!placementProject) return '';
  if (typeof placementProject === 'string') return placementProject;
  if (typeof placementProject === 'object' && placementProject.name) {
    return placementProject.name;
  }
  const projectId = String(placementProject._id || placementProject);
  if (projectNameById?.has(projectId)) {
    return projectNameById.get(projectId) || '';
  }
  return '';
};

const resolvePlacementCompanyName = (placementCompany) => {
  if (!placementCompany) return '';
  if (typeof placementCompany === 'string') return placementCompany;
  if (typeof placementCompany === 'object' && placementCompany.name) {
    return placementCompany.name;
  }
  return '';
};

const buildEmployeeProjectNameMap = async (payrollRows) => {
  const employeeIds = [
    ...new Set(payrollRows.map((row) => row.employee?._id).filter(Boolean))
  ];
  if (!employeeIds.length) return new Map();

  const employees = await Employee.find({ _id: { $in: employeeIds } })
    .select('placementProject')
    .populate('placementProject', 'name')
    .lean();

  const unresolvedProjectIds = employees
    .map((emp) => emp.placementProject)
    .filter((project) => project && !(typeof project === 'object' && project.name))
    .map((project) => project._id || project);

  const projectNameById = new Map();
  if (unresolvedProjectIds.length) {
    const projects = await Project.find({ _id: { $in: unresolvedProjectIds } })
      .select('name')
      .lean();
    projects.forEach((project) => {
      projectNameById.set(String(project._id), project.name || '');
    });
  }

  const map = new Map();
  employees.forEach((emp) => {
    map.set(
      String(emp._id),
      resolvePlacementProjectName(emp.placementProject, projectNameById)
    );
  });
  return map;
};

const mapFinancePayrollEmployee = (employee, projectByEmployeeId) => {
  if (!employee) return null;

  const project = resolvePlacementProjectName(employee.placementProject)
    || projectByEmployeeId.get(String(employee._id))
    || '';

  const company = resolvePlacementCompanyName(employee.placementCompany) || '';
  const projectId = employee.placementProject ? String(employee.placementProject._id || employee.placementProject) : '';

  return {
    _id: employee._id,
    employeeId: employee.employeeId,
    name: employeeDisplayName(employee),
    idCard: employee.idCard || '',
    branchCode: employee.branchCode || '',
    accountNumber: employee.bankAccountNumber || employee.accountNumber || '',
    bankName: employee.bankName?.name || (typeof employee.bankName === 'object' ? employee.bankName?.name : '') || '',
    project,
    projectId,
    company
  };
};

const { advanceSplitOf, isAdvanceBalancePending } = require('./advanceSalarySplit');
const { advanceBookedPayroll, advanceBalanceBooking } = require('./advanceFuelSync');

const mapBankLetterRow = (payroll, employee, bank) => ({
  employeeId: employee?.employeeId || '—',
  name: employeeDisplayName(employee),
  cnic: employee?.idCard || '—',
  accountNumber: employee?.bankAccountNumber || employee?.accountNumber || '—',
  branchCode: employee?.branchCode || '—',
  bankName: bank?.name || (typeof employee?.bankName === 'object' ? employee.bankName?.name : '') || '—',
  netSalary: Math.round(Number(payroll?.netSalary) || 0),
  payrollId: String(payroll?._id || ''),
  status: payroll?.status || ''
});

const normalizeCompanyName = (value) => String(value || '').trim() || 'Unassigned';

const listCompanyPaymentStatus = async (month, year) => {
  const { month: m, year: y } = parsePeriod(month, year);
  const apps = await PayrollPeriodPaymentApplication.find({ month: m, year: y })
    .sort({ updatedAt: -1 })
    .populate('journalEntryId', 'reference status entryNumber')
    .populate('replacedVouchers.journalEntryId', 'entryNumber')
    .populate('replacedVouchers.reversalEntryId', 'entryNumber')
    .lean();

  // One entry per company + project (projectId '' = company-level payment) + advance salary or regular payment
  const byCompany = new Map();
  apps.forEach((app) => {
    // Each batch (advance salary, left employees) is its own payment line
    const key = `${normalizeCompanyName(app.companyName)}|${app.projectId ? String(app.projectId) : ''}|${app.isAdvance ? '1' : ''}|${app.advanceBatch ? String(app.advanceBatch) : ''}`;
    if (!byCompany.has(key)) byCompany.set(key, []);
    byCompany.get(key).push(app);
  });

  return [...byCompany.entries()].map(([key, companyApps]) => ({
    companyName: key.split('|')[0],
    projectId: key.split('|')[1] || '',
    isAdvance: key.split('|')[2] === '1',
    advanceBatch: key.split('|')[3] || '',
    advanceBatchNumber: companyApps[0]?.advanceBatchNumber || '',
    projectName: companyApps[0]?.projectName || '',
    draftPayment: companyApps.find((app) => app.workflowStatus === 'draft') || null,
    pendingPayment: companyApps.find((app) => app.workflowStatus === 'pending_authority') || null,
    latestRejection: companyApps.find((app) => app.workflowStatus === 'rejected') || null,
    latestApproval: companyApps.find((app) => app.workflowStatus === 'fully_approved') || null,
    approvedPayments: companyApps.filter((app) => app.workflowStatus === 'fully_approved')
  }));
};

// Advance salary whose advance (95%) is paid and whose held balance (fuel + 5%) the regular payment still owes
const ADVANCE_BALANCE_PENDING_EXPR = {
  $and: [
    { $eq: ['$isAdvancePayroll', true] },
    { $eq: ['$status', PAYROLL_FINANCE_APPROVED_STATUS] },
    { $ne: [{ $ifNull: ['$advancePayment.advancePaidAt', null] }, null] },
    { $eq: [{ $ifNull: ['$advancePayment.balancePaidAt', null] }, null] },
    { $ne: ['$salaryHold.isHeld', true] }
  ]
};

const listFinancePayrollQueue = async () => {
  const rows = await Payroll.aggregate([
    {
      $match: {
        status: { $in: AVP_READY_STATUSES }
      }
    },
    {
      $group: {
        _id: { month: '$month', year: '$year' },
        employeeCount: { $sum: 1 },
        // Half-up per employee like Math.round in the payroll export ($round would round .5 to even)
        totalNetSalary: { $sum: { $floor: { $add: [{ $ifNull: ['$netSalary', 0] }, 0.5] } } },
        totalGrossSalary: { $sum: { $floor: { $add: [{ $ifNull: ['$grossSalary', 0] }, 0.5] } } },
        pendingCount: {
          $sum: {
            $cond: [{ $or: [
              { $and: [{ $in: ['$status', PAYROLL_FINAL_APPROVED_STATUSES] }, { $ne: ['$salaryHold.isHeld', true] }] },
              ADVANCE_BALANCE_PENDING_EXPR
            ] }, 1, 0]
          }
        },
        advanceBalancePendingCount: {
          $sum: { $cond: [ADVANCE_BALANCE_PENDING_EXPR, 1, 0] }
        },
        heldCount: {
          $sum: { $cond: [{ $eq: ['$salaryHold.isHeld', true] }, 1, 0] }
        },
        advanceCount: {
          $sum: { $cond: [{ $eq: ['$isAdvancePayroll', true] }, 1, 0] }
        },
        advancePendingCount: {
          $sum: {
            $cond: [{ $and: [{ $eq: ['$isAdvancePayroll', true] }, { $in: ['$status', PAYROLL_FINAL_APPROVED_STATUSES] }, { $ne: ['$salaryHold.isHeld', true] }] }, 1, 0]
          }
        },
        paidCount: {
          $sum: {
            $cond: [{ $eq: ['$status', 'Paid'] }, 1, 0]
          }
        },
        financeApprovedCount: {
          $sum: {
            $cond: [{ $and: [
              { $eq: ['$status', PAYROLL_FINANCE_APPROVED_STATUS] },
              { $ne: ['$salaryHold.isHeld', true] },
              { $not: [ADVANCE_BALANCE_PENDING_EXPR] }
            ] }, 1, 0]
          }
        }
      }
    },
    { $sort: { '_id.year': -1, '_id.month': -1 } }
  ]);

  const periods = await Promise.all(
    rows.map(async (row) => {
      const { month, year } = row._id;
      const [comparisonDoc, approvalDoc, pendingPayments, draftPayments] = await Promise.all([
        PayrollMonthlyComparisonReport.findOne({ month, year })
          .select('status generatedAt approvedAt')
          .lean(),
        PayrollMonthlyApproval.findOne({ month, year })
          .select('authorityStatus financeAuthorityApprovals')
          .populate('financeAuthorityApprovals.approver', 'firstName lastName')
          .lean(),
        PayrollPeriodPaymentApplication.find({ month, year, workflowStatus: 'pending_authority' })
          .select('_id amount companyName journalEntryId workflowStatus')
          .lean(),
        PayrollPeriodPaymentApplication.find({ month, year, workflowStatus: 'draft' })
          .select('_id amount companyName journalEntryId workflowStatus paymentMeta')
          .lean()
      ]);

      const avpApproved = PAYROLL_FINAL_APPROVED_STATUSES.includes(comparisonDoc?.status)
        || row.pendingCount > 0
        || row.paidCount > 0
        || row.financeApprovedCount > 0;

      if (!avpApproved) return null;

      const financeStatus = pendingPayments.length
        ? 'payment_pending'
        : draftPayments.length
          ? 'draft_payment'
          : row.pendingCount > 0
            ? 'pending_payment'
            : row.financeApprovedCount > 0
              ? 'finance_approved'
              : 'paid';

      return {
        month,
        year,
        periodLabel: `${MONTH_NAMES[month]} ${year}`,
        employeeCount: row.employeeCount,
        totalNetSalary: Math.round(row.totalNetSalary || 0),
        totalGrossSalary: Math.round(row.totalGrossSalary || 0),
        pendingCount: row.pendingCount,
        paidCount: row.paidCount,
        financeApprovedCount: row.financeApprovedCount,
        heldCount: row.heldCount || 0,
        advanceCount: row.advanceCount || 0,
        advancePendingCount: row.advancePendingCount || 0,
        advanceBalancePendingCount: row.advanceBalancePendingCount || 0,
        financeStatus,
        comparisonStatus: comparisonDoc?.status || '—',
        comparisonGeneratedAt: comparisonDoc?.generatedAt || null,
        comparisonApprovedAt: comparisonDoc?.approvedAt || null,
        approvalStatus: approvalDoc?.authorityStatus || 'pending',
        pendingPaymentCount: pendingPayments.length,
        pendingPaymentAmount: pendingPayments.reduce((sum, item) => sum + (Number(item.amount) || 0), 0),
        draftPaymentCount: draftPayments.length
      };
    })
  );

  return periods.filter(Boolean);
};

/**
 * Display only, as on the HR payroll pages: Basic + House Rent + Medical of the salary are one Basic Salary.
 * A house or medical allowance given on top of the salary stays on its own. Vouchers use extractPayrollBreakdown.
 */
const shownSalaryOf = (row) => {
  const house = Number(row.houseRentAllowance) || 0;
  const medical = Number(row.medicalAllowance) || 0;
  const { houseAllowance, medicalAllowance } = extractPayrollBreakdown(row);
  return {
    shownBasicSalary: Math.round((Number(row.basicSalary) || 0) + house + medical),
    extraHouseAllowance: Math.round(houseAllowance - house),
    extraMedicalAllowance: Math.round(medicalAllowance - medical)
  };
};

const getFinancePayrollPeriodDetail = async (month, year) => {
  const { month: m, year: y } = parsePeriod(month, year);

  const payrolls = await Payroll.find({ month: m, year: y, status: { $in: AVP_READY_STATUSES } })
    .populate({
      path: 'employee',
      select: 'firstName lastName employeeId idCard branchCode bankAccountNumber accountNumber bankName placementProject placementCompany cashSalary',
      populate: [
        { path: 'placementProject', select: 'name' },
        { path: 'placementCompany', select: 'name' },
        { path: 'bankName', select: 'name' }
      ]
    })
    .sort({ 'employee.employeeId': 1 })
    .lean();

  if (!payrolls.length) {
    const err = new Error('No GM HR-approved payroll found for this period');
    err.statusCode = 404;
    throw err;
  }

  const projectByEmployeeId = await buildEmployeeProjectNameMap(payrolls);

  const summary = payrolls.reduce(
    (acc, row) => {
      acc.employeeCount += 1;
      acc.totalGrossSalary += Math.round(Number(row.grossSalary) || 0);
      acc.totalNetSalary += Math.round(Number(row.netSalary) || 0);
      if (row.salaryHold?.isHeld) {
        acc.heldCount += 1;
        acc.heldNetSalary += Math.round(Number(row.netSalary) || 0);
        return acc;
      }
      if (isAdvanceBalancePending(row)) {
        // Advance paid; the held fuel + 5% waits for the regular payment
        acc.pendingCount += 1;
        acc.advanceBalancePendingCount += 1;
        acc.advanceBalancePendingAmount += advanceSplitOf(row).heldAmount;
        return acc;
      }
      if (PAYROLL_FINAL_APPROVED_STATUSES.includes(row.status)) acc.pendingCount += 1;
      if (row.status === 'Paid') acc.paidCount += 1;
      if (row.status === PAYROLL_FINANCE_APPROVED_STATUS) acc.financeApprovedCount += 1;
      return acc;
    },
    { employeeCount: 0, totalGrossSalary: 0, totalNetSalary: 0, pendingCount: 0, paidCount: 0, financeApprovedCount: 0, heldCount: 0, heldNetSalary: 0, advanceBalancePendingCount: 0, advanceBalancePendingAmount: 0 }
  );

  const [comparisonWrap, approvalDoc, pendingPayments, draftPayments, companyPayments, bankLetters] = await Promise.all([
    getPayrollMonthlyComparisonReport(m, y).catch(() => null),
    PayrollMonthlyApproval.findOne({ month: m, year: y })
      .populate('financeApprovalAuthorities.accountsOfficerUser', 'firstName lastName')
      .populate('financeApprovalAuthorities.financeControllerUser', 'firstName lastName')
      .populate('financeApprovalAuthorities.accountsManagerUser', 'firstName lastName')
      .populate('financeAuthorityApprovals.approver', 'firstName lastName')
      .lean(),
    PayrollPeriodPaymentApplication.find({ month: m, year: y, workflowStatus: 'pending_authority' })
      .populate('journalEntryId', 'reference status entryNumber')
      .lean(),
    PayrollPeriodPaymentApplication.find({ month: m, year: y, workflowStatus: 'draft' })
      .populate('journalEntryId', 'reference status entryNumber')
      .lean(),
    listCompanyPaymentStatus(m, y),
    PayrollBankLetter.find({ month: m, year: y })
      .sort({ generatedAt: -1 })
      .populate('generatedBy', 'firstName lastName email')
      .populate('journalEntryId', 'entryNumber reference status')
      .populate('paymentApplicationId', 'workflowStatus amount finalizedAt isAdvance advanceBatch advanceBatchNumber')
      .lean()
  ]);

  // Advances not marked Paid yet: the regular payment leaves their balance (fuel + 5%) out until they are
  const unpaidAdvanceRows = await Payroll.find({
    month: m, year: y, isAdvancePayroll: true, status: { $ne: 'Paid' }, 'advancePayment.advancePaidAt': null, 'salaryHold.isHeld': { $ne: true }
  }).populate({
    path: 'employee',
    select: 'firstName lastName employeeId placementProject placementCompany',
    populate: [{ path: 'placementProject', select: 'name' }, { path: 'placementCompany', select: 'name' }]
  }).lean();
  const unpaidAdvanceProjects = await buildEmployeeProjectNameMap(unpaidAdvanceRows);

  const openPaymentByPayroll = new Map();
  [...draftPayments, ...pendingPayments].forEach((app) => [...(app.payrollIds || []), ...(app.advanceBalancePayrollIds || [])].forEach((id) => openPaymentByPayroll.set(String(id), {
    _id: app._id,
    isAdvance: Boolean(app.isAdvance),
    advanceBatch: app.advanceBatch ? String(app.advanceBatch) : '',
    workflowStatus: app.workflowStatus,
    projectId: app.projectId ? String(app.projectId) : '',
    projectName: app.projectName || ''
  })));

  return {
    month: m,
    year: y,
    periodLabel: `${MONTH_NAMES[m]} ${y}`,
    summary: {
      ...summary,
      totalGrossSalary: Math.round(summary.totalGrossSalary),
      totalNetSalary: Math.round(summary.totalNetSalary),
      financeStatus: summary.pendingCount > 0
        ? (pendingPayments.length ? 'payment_pending' : 'pending_payment')
        : summary.financeApprovedCount > 0 ? 'finance_approved' : 'paid'
    },
    comparisonReport: comparisonWrap?.report || null,
    comparisonMeta: {
      status: comparisonWrap?.status || null,
      generatedAt: comparisonWrap?.generatedAt || null,
      fromCache: comparisonWrap?.fromCache ?? false
    },
    approval: approvalDoc,
    pendingPayments,
    draftPayments,
    companyPayments,
    bankLetters,
    unpaidAdvances: unpaidAdvanceRows.map((row) => {
      const employee = mapFinancePayrollEmployee(row.employee, unpaidAdvanceProjects);
      return {
        _id: row._id,
        advanceBatchNumber: row.advanceBatchNumber || '',
        heldAmount: advanceSplitOf(row).heldAmount,
        company: employee?.company || '',
        projectId: employee?.projectId || ''
      };
    }).filter((row) => row.heldAmount > 0),
    // Fuel updated after the advance: until the advance is paid, Finance works on the figures it was approved on
    payrolls: payrolls.map((row) => (row.isAdvancePayroll && !row.advancePayment?.advancePaidAt ? advanceBookedPayroll(row) : row)).map((row) => ({
      _id: row._id,
      status: row.status,
      isAdvancePayroll: Boolean(row.isAdvancePayroll),
      advancePayrollReason: row.advancePayrollReason || '',
      advancePayrollDate: row.advancePayrollDate || null,
      advanceBatch: row.advanceBatch ? String(row.advanceBatch) : '',
      advanceBatchNumber: row.advanceBatchNumber || '',
      advanceSplit: row.isAdvancePayroll ? advanceSplitOf(row) : null,
      advanceBalancePending: isAdvanceBalancePending(row),
      advanceBalanceBooking: isAdvanceBalancePending(row) ? advanceBalanceBooking(row) : null,
      advancePaidAt: row.advancePayment?.advancePaidAt || null,
      balancePaidAt: row.advancePayment?.balancePaidAt || null,
      salaryHold: row.salaryHold?.isHeld ? {
        isHeld: true,
        reason: row.salaryHold.reason || '',
        decidedBy: row.salaryHold.decidedBy || '',
        heldAt: row.salaryHold.heldAt || null,
        paymentApplication: row.salaryHold.paymentApplication || null
      } : null,
      // In an open (draft / pending approval) payment already — company-wide or project-wise
      openPayment: openPaymentByPayroll.get(String(row._id)) || null,
      netSalary: row.netSalary,
      grossSalary: row.grossSalary,
      isCashSalary: Boolean(row.isCashSalary),
      ...extractPayrollBreakdown(row),
      ...shownSalaryOf(row),
      employee: mapFinancePayrollEmployee(row.employee, projectByEmployeeId)
    }))
  };
};

const getFinancePayrollBankLetter = async (month, year) => {
  const { month: m, year: y } = parsePeriod(month, year);

  const payrolls = await Payroll.find({
    month: m,
    year: y,
    status: { $in: [...PAYROLL_FINAL_APPROVED_STATUSES, PAYROLL_FINANCE_APPROVED_STATUS, 'Paid'] },
    'salaryHold.isHeld': { $ne: true }
  })
    .populate({
      path: 'employee',
      select: 'firstName lastName employeeId idCard branchCode bankAccountNumber accountNumber bankName cashSalary',
      populate: { path: 'bankName', select: 'name' }
    })
    .lean();

  if (!payrolls.length) {
    const err = new Error('No payroll records available for bank letter');
    err.statusCode = 404;
    throw err;
  }

  const rows = payrolls
    .filter((p) => p.employee && !p.isCashSalary)
    .map((p) => mapBankLetterRow(p, p.employee, p.employee.bankName))
    .sort((a, b) => String(a.employeeId).localeCompare(String(b.employeeId), undefined, { numeric: true }));

  const totalNetSalary = rows.reduce((sum, row) => sum + (Number(row.netSalary) || 0), 0);

  return {
    month: m,
    year: y,
    periodLabel: `${MONTH_NAMES[m]} ${y}`,
    generatedAt: new Date(),
    employeeCount: rows.length,
    totalNetSalary,
    rows
  };
};

const markFinancePayrollPeriodPaid = async (month, year, { paymentMethod = 'bank_transfer', actorId } = {}) => {
  const { month: m, year: y } = parsePeriod(month, year);

  const payrolls = await Payroll.find({
    month: m,
    year: y,
    status: { $in: PAYROLL_FINAL_APPROVED_STATUSES },
    'salaryHold.isHeld': { $ne: true }
  });

  if (!payrolls.length) {
    const err = new Error('No pending GM HR-approved payrolls to mark as paid');
    err.statusCode = 400;
    throw err;
  }

  let paid = 0;
  const errors = [];
  const loanWarnings = [];

  for (const payroll of payrolls) {
    try {
      await payroll.markAsPaid(paymentMethod === 'cash' ? 'Cash' : 'Bank Transfer');
      (payroll.$locals?.loanFailures || []).forEach((f) => loanWarnings.push({
        payrollId: String(payroll._id),
        loanId: f.loanId ? String(f.loanId) : '',
        amount: f.amount,
        message: f.message
      }));
      await FinanceHelper.recordPayrollPayment(payroll, paymentMethod, actorId);
      paid += 1;
    } catch (error) {
      errors.push({
        payrollId: String(payroll._id),
        message: error.message
      });
    }
  }

  return { paid, failed: errors.length, errors, loanWarnings };
};

module.exports = {
  shownSalaryOf,
  MONTH_NAMES,
  parsePeriod,
  listFinancePayrollQueue,
  getFinancePayrollPeriodDetail,
  getFinancePayrollBankLetter,
  markFinancePayrollPeriodPaid,
  mapBankLetterRow,
  buildEmployeeProjectNameMap,
  mapFinancePayrollEmployee
};

const express = require('express');
const { asyncHandler } = require('../middleware/errorHandler');
const { r2, sumOf, PK_TZ, pkParts, pkDate, lastMonths, groupFinance } = require('../utils/groupFinance');
const { pkDayEnd, pakistanDay } = require('../utils/pakistanDay');
const { EMPLOYED_STATUSES } = require('../utils/employeeEmploymentStatus');
const { buildReceivableRollForward } = require('../utils/tajReceivableRollForward');
const PlacementCompany = require('../models/hr/Company');
const Employee = require('../models/hr/Employee');
const Payroll = require('../models/hr/Payroll');
const Attendance = require('../models/hr/Attendance');
const PurchaseOrder = require('../models/procurement/PurchaseOrder');
require('../models/hr/Supplier'); // PurchaseOrder.vendor populate
const CashApproval = require('../models/procurement/CashApproval');
const Indent = require('../models/general/Indent');
const ConstructionProject = require('../models/projectManagement/ConstructionProject');
const ProjectInvoice = require('../models/projectManagement/ProjectInvoice');
const TajTransaction = require('../models/tajResidencia/TajTransaction');
const PropertyInvoice = require('../models/tajResidencia/PropertyInvoice');
const Complaint = require('../models/tajResidencia/Complaint');
const PresidentMeeting = require('../models/general/PresidentMeeting');
const PresidentEvent = require('../models/general/PresidentEvent');

const router = express.Router();

/** Only the President (employee position exactly "President") and the developer role */
const hasPresidentDashboardAccess = (user) => {
  if (!user) return false;
  if (String(user.role || '') === 'developer') return true;
  return String(user.position || '').trim().toLowerCase() === 'president';
};

router.use((req, res, next) => {
  if (hasPresidentDashboardAccess(req.user)) return next();
  return res.status(403).json({ success: false, message: 'You do not have access to the President Dashboard' });
});

const DAY_MS = 24 * 3600 * 1000;
const daysWaiting = (date, now) => (date ? Math.max(0, Math.floor((now - new Date(date)) / DAY_MS)) : null);

/** Run one panel; a failing panel reports its error instead of taking the whole dashboard down */
const safe = async (name, fn) => {
  try {
    return await fn();
  } catch (err) {
    console.error(`President dashboard: ${name} failed:`, err.message);
    return { error: `Could not load ${name}` };
  }
};

/** People: headcount by company, joiners / leavers, payroll trend and today's attendance */
const peoplePanel = async () => {
  const months = lastMonths(6);
  const { y, m, d } = pkParts();
  const monthStart = pkDate(y, m, 1);
  const sixStart = pkDate(months[0].y, months[0].m, 1);
  const todayStart = pkDate(y, m, d);
  const todayEnd = pkDate(y, m, d + 1);
  const active = { isDeleted: { $ne: true }, isActive: true, employmentStatus: { $in: [...EMPLOYED_STATUSES] } };
  // New employees have a hire date only; same order as the monthly payroll comparison
  const joined = { $ifNull: ['$joiningDate', { $ifNull: ['$hireDate', '$appointmentDate'] }] };

  const [headcount, byCompany, joiners, leavers, payroll, attendance] = await Promise.all([
    Employee.countDocuments(active),
    Employee.aggregate([
      { $match: active },
      { $group: { _id: '$placementCompany', count: { $sum: 1 } } },
      { $lookup: { from: 'placementcompanies', localField: '_id', foreignField: '_id', as: 'co' } },
      { $project: { count: 1, name: { $ifNull: [{ $arrayElemAt: ['$co.name', 0] }, 'Not assigned'] } } },
      { $sort: { count: -1 } }
    ]),
    Employee.aggregate([
      { $match: { isDeleted: { $ne: true }, employmentStatus: { $ne: 'Draft' }, $expr: { $gte: [joined, sixStart] } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m', date: joined, timezone: PK_TZ } }, count: { $sum: 1 } } }
    ]),
    Employee.aggregate([
      { $match: { isDeleted: { $ne: true }, employmentStatus: { $in: ['Terminated', 'Resigned', 'Retired', 'Inactive'] }, terminationDate: { $gte: sixStart } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$terminationDate', timezone: PK_TZ } }, count: { $sum: 1 } } }
    ]),
    Payroll.aggregate([
      { $match: { status: { $ne: 'Draft' }, $or: months.map((x) => ({ year: x.y, month: x.m + 1 })) } },
      { $group: { _id: { y: '$year', m: '$month' }, // Everything earned (gross salary plus fuel and other allowances, arrears): what the net is paid out of
      gross: { $sum: '$totalEarnings' }, net: { $sum: '$netSalary' }, employees: { $sum: 1 } } }
    ]),
    Attendance.aggregate([
      { $match: { isActive: { $ne: false }, date: { $gte: todayStart, $lt: todayEnd } } },
      { $group: { _id: '$status', count: { $sum: 1 } } }
    ])
  ]);

  const trend = months.map((x) => {
    const p = payroll.find((r) => r._id.y === x.y && r._id.m === x.m + 1);
    return {
      month: x.key,
      label: x.label,
      joined: joiners.find((r) => r._id === x.key)?.count || 0,
      left: leavers.find((r) => r._id === x.key)?.count || 0,
      payrollGross: r2(p?.gross),
      payrollNet: r2(p?.net),
      payrollEmployees: p?.employees || 0
    };
  });
  const lastPayroll = [...trend].reverse().find((t) => t.payrollNet > 0) || null;
  const att = (statuses) => attendance.filter((a) => statuses.includes(a._id)).reduce((t, a) => t + a.count, 0);
  const present = att(['Present', 'Late', 'Half Day']);
  const onLeave = att(['Leave', 'Sick Leave', 'Personal Leave', 'Maternity Leave', 'Paternity Leave']);
  const absent = att(['Absent']);
  const late = att(['Late']);

  return {
    headcount,
    joinedThisMonth: trend[trend.length - 1].joined,
    leftThisMonth: trend[trend.length - 1].left,
    byCompany: byCompany.map((c) => ({ name: c.name, count: c.count })),
    trend,
    lastPayroll: lastPayroll && { month: lastPayroll.month, label: lastPayroll.label, gross: lastPayroll.payrollGross, net: lastPayroll.payrollNet, employees: lastPayroll.payrollEmployees },
    attendanceToday: { marked: present + onLeave + absent, present, late, onLeave, absent },
    monthStart
  };
};

const CEO_STAGES = ['Send to CEO Office', 'Forwarded to CEO'];
/** Since when a document is at the CEO office (not its last edit, and not the last move inside the office) */
const atCeoSince = (x) => {
  const moves = (x.workflowHistory || []).filter((h) => h.toStatus);
  let since = null;
  for (let i = moves.length - 1; i >= 0 && CEO_STAGES.includes(moves[i].toStatus); i -= 1) since = moves[i].changedAt || since;
  return since || x.ceoForwardedAt || x.updatedAt || x.createdAt;
};
const MOVES = 'ceoForwardedAt workflowHistory.toStatus workflowHistory.changedAt';
const weekOld = (items) => items.filter((x) => (x.days || 0) >= 7).length;
const PO_IN_APPROVAL = ['Pending Approval', 'Pending Audit', 'Forwarded to Audit Director', 'Pending Finance', ...CEO_STAGES];
const CA_IN_APPROVAL = ['Pending Approval', 'Pending Audit', 'Forwarded to Audit Director', 'Pending Finance', ...CEO_STAGES];
const IPC_IN_APPROVAL = ['Pending Approver', 'Pending Audit', 'Forwarded to Audit Director', ...CEO_STAGES];
const INDENT_PENDING = ['Submitted', 'Under Review'];

/**
 * Decisions waiting: what sits at the CEO office now (oldest first) and what is still moving
 * through audit / finance, for purchase orders, cash approvals, contractor IPCs, project budgets and indents.
 */
const approvalsPanel = async () => {
  const now = new Date();
  const [pos, cas, ipcs, budgets, indents] = await Promise.all([
    PurchaseOrder.find({ status: { $in: PO_IN_APPROVAL } })
      .select(`orderNumber status totalAmount vendor updatedAt createdAt ${MOVES}`)
      .populate('vendor', 'name').lean(),
    CashApproval.find({ status: { $in: CA_IN_APPROVAL } })
      .select(`caNumber status totalAmount purpose originatingModule updatedAt createdAt ${MOVES}`).lean(),
    ProjectInvoice.find({ invoiceType: 'Subcontractor_IPC', status: { $ne: 'Cancelled' }, approvalStatus: { $in: IPC_IN_APPROVAL } })
      .select(`invoiceNumber ipcNumber approvalStatus netPayableAmount grossAmount project updatedAt createdAt ${MOVES}`)
      .populate('project', 'name parentProject').lean(),
    ConstructionProject.find({ parentProject: null, status: { $ne: 'Cancelled' }, budgetStatus: 'Submitted' })
      .select('name projectNumber lumpSumBudget budgetSubmittedAt budgetRequest.approvers budgetRequest.currentStep budgetRequest.lines').lean(),
    Indent.find({ status: { $in: INDENT_PENDING }, isActive: { $ne: false } }).select('indentNumber title status priority requestedDate createdAt').lean()
  ]);

  const kind = (label, list, { amount, stageOf, item }) => {
    const atCeo = list.filter((x) => CEO_STAGES.includes(stageOf(x)));
    const items = atCeo.map(item).sort((a, b) => (b.days ?? 0) - (a.days ?? 0));
    return {
      label,
      inApproval: list.length,
      inApprovalAmount: sumOf(list, amount),
      atCeo: atCeo.length,
      atCeoAmount: sumOf(atCeo, amount),
      oldestDays: items.length ? items[0].days : null,
      weekOld: weekOld(items),
      items: items.slice(0, 6)
    };
  };

  const purchaseOrders = kind('Purchase orders', pos, {
    amount: 'totalAmount',
    stageOf: (x) => x.status,
    item: (x) => ({ id: x._id, number: x.orderNumber, title: x.vendor?.name || 'Vendor', amount: r2(x.totalAmount), days: daysWaiting(atCeoSince(x), now) })
  });
  const cashApprovals = kind('Cash approvals', cas, {
    amount: 'totalAmount',
    stageOf: (x) => x.status,
    item: (x) => ({ id: x._id, number: x.caNumber, title: x.purpose || 'Cash approval', module: x.originatingModule, amount: r2(x.totalAmount), days: daysWaiting(atCeoSince(x), now) })
  });
  const contractorIpcs = kind('Contractor IPCs', ipcs, {
    amount: (x) => Number(x.netPayableAmount) || Number(x.grossAmount) || 0,
    stageOf: (x) => x.approvalStatus,
    item: (x) => ({ id: x._id, number: x.invoiceNumber || `IPC ${x.ipcNumber}`, title: x.project?.name || 'Project', projectId: x.project?._id, amount: r2(Number(x.netPayableAmount) || Number(x.grossAmount)), days: daysWaiting(atCeoSince(x), now) })
  });

  const budgetItems = budgets.map((b) => {
    const step = b.budgetRequest?.approvers?.[b.budgetRequest.currentStep];
    const lines = b.budgetRequest?.lines || [];
    // Requested remaining budget + what ongoing projects already utilized before the ERP = total budget
    const remaining = lines.length ? lines.reduce((t, l) => t + (Number(l.amount) || 0), 0) : Number(b.lumpSumBudget) || 0;
    const utilized = lines.reduce((t, l) => t + (Number(l.utilized) || 0), 0);
    return {
      id: b._id,
      number: b.projectNumber,
      title: b.name,
      withWhom: step ? `${step.name || ''}${step.role ? ` (${step.role})` : ''}`.trim() : '',
      amount: r2(remaining + utilized),
      utilized: r2(utilized),
      days: daysWaiting(b.budgetSubmittedAt, now)
    };
  }).sort((a, b) => (b.days ?? 0) - (a.days ?? 0));

  return {
    purchaseOrders,
    cashApprovals,
    contractorIpcs,
    projectBudgets: {
      label: 'Project budgets',
      inApproval: budgets.length,
      inApprovalAmount: sumOf(budgetItems, 'amount'),
      inApprovalUtilized: sumOf(budgetItems, 'utilized'),
      oldestDays: budgetItems.length ? budgetItems[0].days : null,
      weekOld: weekOld(budgetItems),
      items: budgetItems.slice(0, 6)
    },
    indents: {
      label: 'Indents',
      inApproval: indents.length,
      urgent: indents.filter((x) => ['Urgent', 'High'].includes(x.priority)).length,
      oldestDays: indents.length ? Math.max(...indents.map((x) => daysWaiting(x.requestedDate || x.createdAt, now) || 0)) : null
    },
    totalAtCeo: purchaseOrders.atCeo + cashApprovals.atCeo + contractorIpcs.atCeo,
    totalAtCeoAmount: r2(purchaseOrders.atCeoAmount + cashApprovals.atCeoAmount + contractorIpcs.atCeoAmount)
  };
};

/** Projects: main projects by status, budget vs certified vs paid, the ones running late */
const projectsPanel = async () => {
  const now = new Date();
  const mains = await ConstructionProject.find({ parentProject: null, status: { $ne: 'Cancelled' } })
    .select('name projectNumber status overallProgress startDate expectedEndDate approvedBudget.amount approvedBudget.utilized lumpSumBudget budgetStatus society sector')
    .lean();
  const mainIds = mains.map((x) => x._id);
  const subs = await ConstructionProject.find({ parentProject: { $in: mainIds }, status: { $ne: 'Cancelled' } }).select('_id parentProject').lean();
  const mainOf = new Map(subs.map((s) => [String(s._id), String(s.parentProject)]));
  const ids = [...mainIds, ...subs.map((s) => s._id)];

  const [ipcRows, clientRows] = await Promise.all([
    ProjectInvoice.aggregate([
      { $match: { project: { $in: ids }, invoiceType: 'Subcontractor_IPC', status: { $ne: 'Cancelled' } } },
      {
        $group: {
          _id: '$project',
          certified: { $sum: { $cond: [{ $in: ['$ipcKind', ['Advance', 'Retention Release']] }, 0, { $ifNull: ['$grossAmount', 0] }] } },
          paid: { $sum: { $ifNull: ['$paidAmount', 0] } }
        }
      }
    ]),
    ProjectInvoice.aggregate([
      { $match: { project: { $in: ids }, invoiceType: 'Client_Invoice', status: { $ne: 'Cancelled' } } },
      { $group: { _id: '$project', billed: { $sum: { $ifNull: ['$invoiceAmount', '$grossAmount'] } }, received: { $sum: { $ifNull: ['$paidAmount', 0] } } } }
    ])
  ]);
  const roll = (rows, fields) => {
    const out = new Map();
    rows.forEach((r) => {
      const key = mainOf.get(String(r._id)) || String(r._id);
      const cur = out.get(key) || {};
      fields.forEach((f) => { cur[f] = (cur[f] || 0) + (Number(r[f]) || 0); });
      out.set(key, cur);
    });
    return out;
  };
  const ipcByMain = roll(ipcRows, ['certified', 'paid']);
  const clientByMain = roll(clientRows, ['billed', 'received']);

  const list = mains.map((p) => {
    const id = String(p._id);
    const budget = Number(p.approvedBudget?.amount) || (p.budgetStatus === 'Approved' ? Number(p.lumpSumBudget) || 0 : 0);
    const money = ipcByMain.get(id) || {};
    const client = clientByMain.get(id) || {};
    const progress = Number(p.overallProgress) || 0;
    // Late or not by the same rule as the Project Portfolio page: the whole end date (Pakistan time) has passed, and
    // work that is 100% done is not behind
    const end = p.expectedEndDate ? pkDayEnd(p.expectedEndDate) : null;
    const overdue = Boolean(end && p.status !== 'Completed' && progress < 100 && now > end);
    let plannedProgress = null;
    if (p.startDate && p.expectedEndDate) {
      const span = end - new Date(p.startDate);
      if (span > 0) plannedProgress = Math.max(0, Math.min(100, Math.round(((now - new Date(p.startDate)) / span) * 100)));
    }
    const certified = r2(money.certified);
    let health = 'On Track';
    if (budget > 0 && certified > budget) health = 'Over Budget';
    else if (overdue || (!['Draft', 'Planning', 'Completed'].includes(p.status) && progress < 100 && plannedProgress !== null && plannedProgress - progress > 25)) health = 'Behind Schedule';
    return {
      _id: p._id,
      name: p.name,
      projectNumber: p.projectNumber,
      status: p.status,
      location: [p.society, p.sector].filter(Boolean).join(', '),
      progress,
      plannedProgress,
      overdue,
      daysOverdue: overdue ? Math.max(1, Math.ceil((now - end) / DAY_MS)) : 0,
      expectedEndDate: p.expectedEndDate,
      budget: r2(budget),
      // Ongoing projects: spent before the ERP; total budget = utilized + budget (certified / paid are ERP work only)
      utilized: budget > 0 ? r2(p.approvedBudget?.utilized) : 0,
      certified,
      paid: r2(money.paid),
      clientBilled: r2(client.billed),
      clientReceived: r2(client.received),
      health
    };
  });

  const byStatus = ['Active', 'Planning', 'On Hold', 'Completed', 'Draft']
    .map((s) => ({ status: s, count: list.filter((p) => p.status === s).length }))
    .filter((x) => x.count);
  const live = list.filter((p) => p.status !== 'Completed');
  const totalBudget = sumOf(list, 'budget');
  const weighted = totalBudget > 0
    ? Math.round(list.reduce((t, p) => t + p.progress * p.budget, 0) / totalBudget)
    : (list.length ? Math.round(list.reduce((t, p) => t + p.progress, 0) / list.length) : 0);

  return {
    count: list.length,
    byStatus,
    totals: {
      budget: totalBudget,
      utilized: sumOf(list, 'utilized'),
      certified: sumOf(list, 'certified'),
      paid: sumOf(list, 'paid'),
      clientBilled: sumOf(list, 'clientBilled'),
      clientReceived: sumOf(list, 'clientReceived')
    },
    overallProgress: weighted,
    overBudgetCount: live.filter((p) => p.health === 'Over Budget').length,
    behindCount: live.filter((p) => p.health === 'Behind Schedule').length,
    atRisk: live.filter((p) => p.health !== 'On Track')
      .sort((a, b) => (b.health === 'Over Budget') - (a.health === 'Over Budget') || b.daysOverdue - a.daysOverdue)
      .slice(0, 5),
    top: [...live].sort((a, b) => b.budget - a.budget || b.certified - a.certified).slice(0, 6)
  };
};

/**
 * Taj Residencia: cash received per month (as on the Deposits page), what residents owe, open complaints.
 * Each monthly bill carries the unpaid amount of the earlier ones, so bill balances must not be added up: what is owed
 * comes from the receivable roll-forward (bills + brought forward - received).
 */
const tajPanel = async () => {
  const months = lastMonths(12);
  const since = pkDate(months[0].y, months[0].m, 1);
  const thisMonth = pakistanDay().slice(0, 7);
  const [deposits, rollForward, owing, complaints] = await Promise.all([
    TajTransaction.aggregate([
      {
        $match: {
          transactionType: 'deposit',
          createdAt: { $gte: since },
          $or: [
            { referenceNumberExternal: { $not: /^REV-/ } },
            { referenceNumberExternal: { $exists: false } },
            { referenceNumberExternal: null }
          ]
        }
      },
      { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$createdAt', timezone: PK_TZ } }, amount: { $sum: '$amount' }, count: { $sum: 1 } } }
    ]),
    buildReceivableRollForward({ startMonth: thisMonth, endMonth: thisMonth }),
    // Properties with an unpaid bill (a bill without a property counts on its own)
    PropertyInvoice.aggregate([
      { $match: { status: { $nin: ['Cancelled', 'Paid', 'Draft'] }, balance: { $gt: 0.005 } } },
      { $group: { _id: { $ifNull: ['$property', '$_id'] } } },
      { $count: 'count' }
    ]),
    Complaint.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }])
  ]);
  const trend = months.map((x) => {
    const row = deposits.find((d) => d._id === x.key);
    return { month: x.key, label: x.label, amount: r2(row?.amount), count: row?.count || 0 };
  });
  const c = (s) => complaints.filter((x) => s.includes(x._id)).reduce((t, x) => t + x.count, 0);
  return {
    collectedThisMonth: trend[trend.length - 1].amount,
    collectedLastMonth: trend[trend.length - 2].amount,
    trend,
    outstanding: { amount: Math.max(0, r2(rollForward.check.receivableAsOfToday)), count: owing[0]?.count || 0 },
    complaints: { open: c(['New', 'Contacted', 'Hold', 'Approval Required', 'Others']), new: c(['New']), approvalRequired: c(['Approval Required']), completed: c(['Completed']) }
  };
};

/** President's agenda: today's meetings and events, the next 7 days, and requests waiting to be scheduled */
const agendaPanel = async () => {
  const { y, m, d } = pkParts();
  const todayStart = pkDate(y, m, d);
  const todayEnd = pkDate(y, m, d + 1);
  const weekEnd = pkDate(y, m, d + 8);
  const live = ['Scheduled', 'Postponed'];
  const [meetings, events, requests] = await Promise.all([
    PresidentMeeting.find({ isActive: { $ne: false }, status: { $in: live }, meetingDate: { $gte: todayStart, $lt: weekEnd } })
      .select('meetingNumber title meetingDate startTime endTime venue meetingType status attendees')
      .sort({ meetingDate: 1, startTime: 1 }).lean(),
    PresidentEvent.find({ isActive: { $ne: false }, status: { $in: live }, eventDate: { $gte: todayStart, $lt: weekEnd } })
      .select('eventNumber title eventDate startTime endTime venue eventType host status')
      .sort({ eventDate: 1, startTime: 1 }).lean(),
    PresidentMeeting.countDocuments({ isActive: { $ne: false }, status: 'Requested' })
  ]);
  const items = [
    ...meetings.map((x) => ({
      id: x._id, kind: 'Meeting', number: x.meetingNumber, title: x.title, date: x.meetingDate, startTime: x.startTime || '', endTime: x.endTime || '',
      venue: x.venue || '', type: x.meetingType || '', status: x.status, people: (x.attendees || []).length
    })),
    ...events.map((x) => ({
      id: x._id, kind: 'Event', number: x.eventNumber, title: x.title, date: x.eventDate, startTime: x.startTime || '', endTime: x.endTime || '',
      venue: typeof x.venue === 'string' ? x.venue : (x.venue?.name || ''), type: x.eventType || '', status: x.status, host: x.host || ''
    }))
  ].sort((a, b) => new Date(a.date) - new Date(b.date) || String(a.startTime).localeCompare(String(b.startTime)));
  const isToday = (x) => new Date(x.date) >= todayStart && new Date(x.date) < todayEnd;
  return {
    today: items.filter(isToday),
    upcoming: items.filter((x) => !isToday(x)).slice(0, 8),
    nextSevenDays: items.length,
    requestsWaiting: requests
  };
};

// @route   GET /api/president-dashboard/finance?companyId=
// @desc    Finance figures of one company (without companyId: the whole group), for the company selector
// @access  President and developer only
router.get('/finance', asyncHandler(async (req, res) => {
  const companyId = String(req.query.companyId || '');
  let company = null;
  if (companyId) {
    company = /^[a-f\d]{24}$/i.test(companyId) ? await PlacementCompany.findById(companyId).select('name').lean() : null;
    if (!company) return res.status(404).json({ success: false, message: 'Company not found' });
  }
  return res.json({ success: true, data: { generatedAt: new Date(), finance: await groupFinance(company) } });
}));

// @route   GET /api/president-dashboard/overview
// @desc    Group-wide command center for the President: every panel in one call
// @access  President and developer only
router.get('/overview', asyncHandler(async (req, res) => {
  const [companies, finance, people, approvals, projects, taj, agenda] = await Promise.all([
    // Companies for the selector: the active ones, as in Finance
    PlacementCompany.find({ isActive: true }).select('name companyCode').sort({ name: 1 }).lean(),
    safe('finance', () => groupFinance()),
    safe('people', peoplePanel),
    safe('approvals', approvalsPanel),
    safe('projects', projectsPanel),
    safe('Taj Residencia', tajPanel),
    safe('agenda', agendaPanel)
  ]);
  res.json({ success: true, data: { generatedAt: new Date(), companies, finance, people, approvals, projects, taj, agenda } });
}));

module.exports = router;

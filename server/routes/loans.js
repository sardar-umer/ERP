const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const mongoose = require('mongoose');
const router = express.Router();
const Loan = require('../models/hr/Loan');
const { assertPauseAllowed } = require('../utils/loanPauseSchedule');
const Employee = require('../models/hr/Employee');
const { authMiddleware } = require('../middleware/auth');
const { checkPermission } = require('../middleware/permissions');
const { isDesignatedCeoApprover } = require('../utils/executiveAccess');
const { canDirectApproveLoan } = require('../utils/loanDirectApproval');
const { sendLoanToFinance, companyOfLoan, checkLoanCostCenter, syncLoanDisbursements, PENDING_FINANCE } = require('../utils/loanFinance');
/** Company chosen on the loan form → { companyId, companyName } (empty when none / unknown) */
const loanCompanyFrom = async (value) => {
  const id = idOrNull(value);
  if (!id) return { companyId: null, companyName: '' };
  require('../models/hr/Company'); // registers PlacementCompany
  const co = await mongoose.model('PlacementCompany').findById(id).select('name').lean();
  return co ? { companyId: co._id, companyName: co.name || '' } : { companyId: null, companyName: '' };
};
const idOrNull = (v) => (v && mongoose.Types.ObjectId.isValid(String(v._id || v)) ? String(v._id || v) : null);

// ─── Attachments (PDF / image / Word / Excel, 10 MB each, up to 10 at a time) ───
const loanUploadDir = path.join(__dirname, '../uploads/loans');
const ALLOWED_ATTACHMENT_TYPES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
];
const loanUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      if (!fs.existsSync(loanUploadDir)) fs.mkdirSync(loanUploadDir, { recursive: true });
      cb(null, loanUploadDir);
    },
    filename: (req, file, cb) => {
      cb(null, `loan-${Date.now()}-${Math.round(Math.random() * 1e9)}${path.extname(file.originalname).toLowerCase()}`);
    }
  }),
  limits: { fileSize: 10 * 1024 * 1024, files: 10 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/') || ALLOWED_ATTACHMENT_TYPES.includes(file.mimetype)) cb(null, true);
    else cb(new Error('Attachments must be PDF, image, Word or Excel files'), false);
  }
});
const handleLoanUpload = (req, res, next) => {
  loanUpload.array('attachments', 10)(req, res, (err) => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ message: 'Each attachment must be 10 MB or less' });
    if (err.code === 'LIMIT_FILE_COUNT') return res.status(400).json({ message: 'Maximum 10 attachments at a time' });
    return res.status(400).json({ message: err.message || 'File upload error' });
  });
};
const removeUploadedFiles = (files = []) => files.forEach((f) => fs.unlink(f.path, () => {}));

// ─── Approval chain: HR forwards → GM HR → CEO → Approved (final). AVP removed 2026-11-30; an older loan
// still at 'Pending AVP' is approved by that AVP and then goes to the CEO. ───
const ADMIN_ROLES = ['super_admin', 'admin', 'developer'];
const isAdminUser = (user) => ADMIN_ROLES.includes(user?.role);
const IN_APPROVAL = ['Pending HOD HR', 'Pending AVP', 'Forwarded to CEO'];
const FORWARDABLE = ['Draft', 'Returned', undefined, null, ''];
const APPROVER_FIELDS = ['forwardedBy', 'assignedHod', 'hodApprovedBy', 'assignedAvp', 'avpApprovedBy', 'ceoApprovedBy', 'returnedBy', 'directApprovedBy'];
const approverPopulate = APPROVER_FIELDS.map((path) => ({ path, select: 'firstName lastName email digitalSignature' }));
const sameUser = (a, b) => Boolean(a && b) && String(a._id || a) === String(b._id || b);

// ─── Deduction Start Month ───
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthLabel = (m, y) => `${MONTH_NAMES[m - 1]} ${y}`;
/** Accepts "YYYY-MM" or { deductionStartMonth, deductionStartYear } numbers. Returns { month, year } | null | false (invalid). */
const parseDeductionStart = (body = {}) => {
  let { deductionStartMonth: m, deductionStartYear: y } = body;
  if (typeof m === 'string' && /^\d{4}-\d{1,2}$/.test(m.trim())) {
    const [yy, mm] = m.trim().split('-');
    y = yy;
    m = mm;
  }
  if ((m === undefined || m === null || m === '') && (y === undefined || y === null || y === '')) return null;
  const month = parseInt(m, 10);
  const year = parseInt(y, 10);
  if (!(month >= 1 && month <= 12) || !(year >= 2000 && year <= 2100)) return false;
  return { month, year };
};
const nextMonthFrom = (date = new Date()) => {
  const d = new Date(date);
  return { month: d.getMonth() === 11 ? 1 : d.getMonth() + 2, year: d.getMonth() === 11 ? d.getFullYear() + 1 : d.getFullYear() };
};
/** True once any installment has been recovered (payroll, lump sum, import or manual). */
const deductionHasStarted = (loan) =>
  (Number(loan.totalPaid) || 0) > 0.009 ||
  (loan.appliedPayrolls || []).length > 0 ||
  (loan.loanSchedule || []).some((i) => ['Paid', 'Partial'].includes(i.status) || (Number(i.paidAmount) || 0) > 0);

/** Which step the user can act on: 'HOD' | 'AVP' | 'CEO' | null */
const workflowRoleFor = (loan, user) => {
  const ws = loan.workflowStatus;
  if (loan.status !== 'Pending') return null;
  if (ws === 'Pending HOD HR' && (sameUser(loan.assignedHod, user._id || user.id) || isAdminUser(user))) return 'HOD';
  if (ws === 'Pending AVP' && (sameUser(loan.assignedAvp, user._id || user.id) || isAdminUser(user))) return 'AVP';
  if (ws === 'Forwarded to CEO' && isDesignatedCeoApprover(user)) return 'CEO';
  return null;
};

const EMPLOYEE_DETAIL_POPULATE = {
  path: 'employee',
  select: 'employeeId firstName lastName email phone department position placementDepartment placementDesignation placementCompany',
  populate: [
    { path: 'department', select: 'name code' },
    { path: 'placementDepartment', select: 'name code' },
    { path: 'position', select: 'title' },
    { path: 'placementDesignation', select: 'title' }
  ]
};

// Get all loans with pagination and filters
router.get('/', authMiddleware, async (req, res) => {
  try {
    await syncLoanDisbursements(); // loans Finance has paid → Disbursed
    const {
      page = 1,
      limit = 10,
      status,
      loanType,
      employeeId,
      startDate,
      endDate,
      search
    } = req.query;

    const query = {};

    // Apply filters
    if (status) query.status = status;
    if (loanType) query.loanType = loanType;
    if (employeeId) query.employee = employeeId;

    // Date range filter
    if (startDate || endDate) {
      query.applicationDate = {};
      if (startDate) query.applicationDate.$gte = new Date(startDate);
      if (endDate) query.applicationDate.$lte = new Date(endDate);
    }

    // Search filter
    if (search) {
      const trimmed = search.trim();
      const matchingEmployees = await Employee.find({
        $or: [
          { firstName: { $regex: trimmed, $options: 'i' } },
          { lastName: { $regex: trimmed, $options: 'i' } },
          { employeeId: { $regex: trimmed, $options: 'i' } }
        ]
      }).select('_id');

      const empIds = matchingEmployees.map(e => e._id);

      query.$or = [
        { purpose: { $regex: trimmed, $options: 'i' } },
        { loanNumber: { $regex: trimmed, $options: 'i' } },
        { 'guarantor.name': { $regex: trimmed, $options: 'i' } },
        { employee: { $in: empIds } }
      ];
    }

    const options = {
      page: parseInt(page),
      limit: parseInt(limit),
      populate: [
        { path: 'employee', select: 'employeeId firstName lastName email department designation' },
        { path: 'approvedBy', select: 'firstName lastName' },
        { path: 'disbursedBy', select: 'firstName lastName' },
        ...approverPopulate
      ],
      sort: { createdAt: -1, applicationDate: -1 }
    };

    const loans = await Loan.paginate(query, options);

    // Ensure virtual fields are included
    const loansWithVirtuals = loans.docs.map(loan => {
      const loanObj = loan.toObject();
      loanObj.progressPercentage = loan.progressPercentage;
      loanObj.remainingInstallments = loan.remainingInstallments;
      loanObj.nextDueDate = loan.nextDueDate;
      loanObj.myWorkflowRole = workflowRoleFor(loanObj, req.user);
      return loanObj;
    });

    res.json({
      ...loans,
      docs: loansWithVirtuals
    });
  } catch (error) {
    console.error('Error fetching loans:', error);
    res.status(500).json({ message: 'Error fetching loans', error: error.message });
  }
});

// Get loan statistics - MUST BE BEFORE /:id route
router.get('/stats/overview', authMiddleware, async (req, res) => {
  try {
    const stats = await Loan.getLoanStatistics();
    res.json(stats);
  } catch (error) {
    console.error('Error fetching loan statistics:', error);
    res.status(500).json({ message: 'Error fetching loan statistics', error: error.message });
  }
});

// Get employee loans - MUST BE BEFORE /:id route
router.get('/employee/:employeeId', authMiddleware, async (req, res) => {
  try {
    const { employeeId } = req.params;

    // First try to find employee by employeeId (string like "06386")
    let employee = await Employee.findOne({ employeeId: employeeId });

    if (!employee) {
      // If not found by employeeId, try by MongoDB ObjectId
      employee = await Employee.findById(employeeId);
    }

    if (!employee) {
      return res.status(404).json({ message: 'Employee not found' });
    }

    // Now find loans using the employee's MongoDB ObjectId
    const loans = await Loan.find({ employee: employee._id })
      .populate('employee', 'employeeId firstName lastName email')
      .sort({ applicationDate: -1 });

    res.json(loans);
  } catch (error) {
    console.error('Error fetching employee loans:', error);
    res.status(500).json({ message: 'Error fetching employee loans', error: error.message });
  }
});

// Get loan by ID
// @route   POST /api/loans/:id/documents — add attachments (multipart field "attachments"; optional "names" JSON array)
router.post('/:id/documents', authMiddleware, handleLoanUpload, async (req, res) => {
  const files = req.files || [];
  try {
    const loan = await Loan.findById(req.params.id);
    if (!loan) { removeUploadedFiles(files); return res.status(404).json({ message: 'Loan not found' }); }
    if (!files.length) return res.status(400).json({ message: 'Choose at least one file to attach' });
    // While an approver has it, only admins can change its papers
    if (IN_APPROVAL.includes(loan.workflowStatus) && !isAdminUser(req.user)) {
      removeUploadedFiles(files);
      return res.status(400).json({ message: 'Attachments are locked while the loan is out for approval. Ask the approver to return it.' });
    }
    let names = [];
    try { names = JSON.parse(req.body.names || '[]'); } catch (e) { names = []; }
    files.forEach((f, i) => {
      loan.documents.push({
        name: String(names[i] || f.originalname || 'Attachment').trim().slice(0, 200) || 'Attachment',
        filePath: `/uploads/loans/${f.filename}`,
        mimeType: f.mimetype,
        size: f.size,
        uploadedBy: req.user.id,
        uploadedAt: new Date()
      });
    });
    loan.updatedBy = req.user.id;
    await loan.save();
    const data = await Loan.findById(loan._id).select('documents').populate('documents.uploadedBy', 'firstName lastName').lean();
    res.json({ message: `${files.length} attachment(s) added`, documents: data.documents });
  } catch (error) {
    removeUploadedFiles(files);
    console.error('Error adding loan attachments:', error);
    res.status(500).json({ message: 'Error adding attachments', error: error.message });
  }
});

// @route   DELETE /api/loans/:id/documents/:docId
router.delete('/:id/documents/:docId', authMiddleware, async (req, res) => {
  try {
    const loan = await Loan.findById(req.params.id);
    if (!loan) return res.status(404).json({ message: 'Loan not found' });
    const doc = loan.documents.id(req.params.docId);
    if (!doc) return res.status(404).json({ message: 'Attachment not found' });
    const locked = loan.status !== 'Pending' || IN_APPROVAL.includes(loan.workflowStatus);
    if (locked && !isAdminUser(req.user)) {
      return res.status(400).json({ message: 'Attachments can only be removed while the loan is with HR (not forwarded / returned)' });
    }
    const filePath = doc.filePath;
    doc.deleteOne();
    loan.updatedBy = req.user.id;
    await loan.save();
    if (filePath && filePath.startsWith('/uploads/loans/')) {
      fs.unlink(path.join(loanUploadDir, path.basename(filePath)), () => {});
    }
    res.json({ message: 'Attachment removed', documents: loan.documents });
  } catch (error) {
    console.error('Error removing loan attachment:', error);
    res.status(500).json({ message: 'Error removing attachment', error: error.message });
  }
});

// @route   GET /api/loans/workflow/me — what the current user may do in the approval chain
router.get('/workflow/me', authMiddleware, (req, res) => {
  res.json({
    success: true,
    data: {
      isCeoApprover: isDesignatedCeoApprover(req.user),
      isAdmin: isAdminUser(req.user),
      canDirectApprove: canDirectApproveLoan(req.user)
    }
  });
});

// @route   PUT /api/loans/:id/forward — HR forwards to GM HR → CEO (final)
router.put('/:id/forward', authMiddleware, async (req, res) => {
  try {
    const loan = await Loan.findById(req.params.id);
    if (!loan) return res.status(404).json({ message: 'Loan not found' });
    if (loan.status !== 'Pending' || !FORWARDABLE.includes(loan.workflowStatus)) {
      return res.status(400).json({ message: `Cannot forward while the loan is ${loan.workflowStatus || loan.status}` });
    }
    if (loan.directApproval) {
      return res.status(400).json({ message: 'This is a Direct Approval loan — activate it instead, or edit it and turn Direct Approval off to send it for approval.' });
    }
    const { assignedHod } = req.body || {};
    if (!assignedHod) {
      return res.status(400).json({ message: 'Select the GM HR who will approve this loan.' });
    }
    await checkLoanCostCenter(loan);
    Object.assign(loan, {
      assignedHod,
      assignedAvp: undefined,
      forwardedBy: req.user.id,
      forwardedAt: new Date(),
      workflowStatus: 'Pending HOD HR',
      updatedBy: req.user.id
    });
    ['hodApprovedBy', 'hodApprovedAt', 'hodComments', 'avpApprovedBy', 'avpApprovedAt', 'avpComments',
      'ceoApprovedBy', 'ceoApprovedAt', 'ceoComments'].forEach((k) => { loan[k] = undefined; });
    await loan.save();
    const data = await Loan.findById(loan._id).populate(approverPopulate).populate('employee', 'employeeId firstName lastName').lean();
    res.json({ message: 'Loan forwarded to GM HR for approval', loan: data });
  } catch (error) {
    if (error.statusCode && error.statusCode < 500) return res.status(error.statusCode).json({ message: error.message });
    console.error('Error forwarding loan:', error);
    res.status(500).json({ message: 'Error forwarding loan', error: error.message });
  }
});

// @route   PUT /api/loans/:id/activate-direct — Loan – Direct Approval: Draft → Pending Finance (no GM HR / AVP / CEO).
//          A payable bill goes to Finance; the loan is Disbursed (payroll deductions start) when Finance pays it.
router.put('/:id/activate-direct', authMiddleware, async (req, res) => {
  try {
    if (!canDirectApproveLoan(req.user)) {
      return res.status(403).json({ message: 'You do not have the Loan – Direct Approval permission.' });
    }
    const loan = await Loan.findById(req.params.id);
    if (!loan) return res.status(404).json({ message: 'Loan not found' });
    if (!loan.directApproval || loan.isOngoingLoan) {
      return res.status(400).json({ message: 'Only Direct Approval loans can be activated this way.' });
    }
    if (loan.status !== 'Pending' || !FORWARDABLE.includes(loan.workflowStatus)) {
      return res.status(400).json({ message: `Cannot activate while the loan is ${loan.workflowStatus || loan.status}` });
    }
    // Same rule as a new application: one running loan per employee
    const running = await Loan.countDocuments({
      _id: { $ne: loan._id },
      employee: loan.employee,
      status: { $in: ['Active', 'Disbursed', PENDING_FINANCE] }
    });
    if (running > 0) {
      return res.status(400).json({ message: 'Employee has an active loan. Cannot activate a new loan until the existing loan is completed.' });
    }

    await companyOfLoan(loan); // Finance pays from the employee's company — stop here if it is not set
    await checkLoanCostCenter(loan);

    const uid = req.user.id;
    const now = new Date();
    const { disbursementMethod, comments } = req.body || {};
    Object.assign(loan, {
      workflowStatus: 'Direct Approved',
      directApprovedBy: uid,
      directApprovedAt: now,
      approvedBy: uid,
      approvalDate: now,
      updatedBy: uid
    });
    if (disbursementMethod) loan.disbursementMethod = disbursementMethod;
    const who = [req.user.firstName, req.user.lastName].filter(Boolean).join(' ') || req.user.email || 'user';
    loan.notes.push({
      content: `Loan – Direct Approval: approved by ${who} without GM HR / AVP / CEO approval.${comments ? ` Comments: ${String(comments).trim()}` : ''}`,
      addedBy: uid
    });
    const bill = await sendLoanToFinance(loan, req.user, 'Direct Approval');
    const data = await Loan.findById(loan._id).populate(approverPopulate)
      .populate('employee', 'employeeId firstName lastName').lean();
    res.json({ message: `Loan approved — sent to Finance for payment (bill ${bill.billNumber}). Payroll deducts after Finance pays.`, loan: data });
  } catch (error) {
    if (error.statusCode && error.statusCode < 500) return res.status(error.statusCode).json({ message: error.message });
    console.error('Error activating direct-approval loan:', error);
    res.status(500).json({ message: 'Error activating loan', error: error.message });
  }
});

// @route   PUT /api/loans/:id/workflow — { action: 'approve' | 'return' | 'reject' (CEO), comments }
router.put('/:id/workflow', authMiddleware, async (req, res) => {
  try {
    const loan = await Loan.findById(req.params.id);
    if (!loan) return res.status(404).json({ message: 'Loan not found' });
    const action = String(req.body?.action || '');
    const comments = String(req.body?.comments || '').trim();
    if (!['approve', 'return', 'reject'].includes(action)) {
      return res.status(400).json({ message: 'Action must be approve, return or reject' });
    }
    if (action !== 'approve' && !comments) {
      return res.status(400).json({ message: `Comments are required to ${action} a loan` });
    }
    const role = workflowRoleFor(loan, req.user);
    if (!role) return res.status(403).json({ message: 'You are not the current approver for this loan' });
    if (action === 'reject' && role !== 'CEO') {
      return res.status(403).json({ message: 'Only the CEO can reject a loan — return it to HR instead' });
    }

    // CEO approval sends a bill to Finance, paid from the employee's company — check that before approving
    if (action === 'approve' && role === 'CEO') await companyOfLoan(loan);

    const now = new Date();
    const uid = req.user.id;
    let message;
    if (action === 'return') {
      Object.assign(loan, {
        workflowStatus: 'Returned',
        returnedBy: uid,
        returnedAt: now,
        returnComments: `${role === 'HOD' ? 'GM HR' : role}: ${comments}`
      });
      message = 'Loan returned to HR';
    } else if (action === 'reject') {
      Object.assign(loan, {
        workflowStatus: 'Rejected by CEO',
        status: 'Rejected',
        ceoApprovedBy: uid,
        ceoApprovedAt: now,
        ceoComments: comments,
        rejectionReason: comments.slice(0, 500)
      });
      message = 'Loan rejected by CEO';
    } else if (role === 'HOD') {
      // GM HR → CEO (AVP step removed)
      Object.assign(loan, { workflowStatus: 'Forwarded to CEO', hodApprovedBy: uid, hodApprovedAt: now, hodComments: comments });
      message = 'Loan approved by GM HR — forwarded to CEO';
    } else if (role === 'AVP') {
      Object.assign(loan, { workflowStatus: 'Forwarded to CEO', avpApprovedBy: uid, avpApprovedAt: now, avpComments: comments });
      message = 'Loan approved by AVP — forwarded to CEO';
    } else {
      // CEO approval is final: a payable bill goes to Finance; the loan is Disbursed when Finance pays it
      Object.assign(loan, {
        workflowStatus: 'Approved by CEO',
        ceoApprovedBy: uid,
        ceoApprovedAt: now,
        ceoComments: comments,
        status: PENDING_FINANCE,
        approvedBy: uid,
        approvalDate: now
      });
      message = 'Loan approved by CEO — sent to Finance for payment';
    }
    loan.updatedBy = uid;
    await loan.save();
    if (loan.workflowStatus === 'Approved by CEO' && loan.status === PENDING_FINANCE && !loan.financeApBillId) {
      try {
        const bill = await sendLoanToFinance(loan, req.user, 'CEO approval');
        message = `Loan approved by CEO — sent to Finance for payment (bill ${bill.billNumber})`;
      } catch (err) {
        // Approval stands; HR can send it to Finance again from the loan
        await Loan.updateOne({ _id: loan._id }, { $set: { financePostError: err.message } });
        message = `Loan approved by CEO, but the Finance bill could not be raised: ${err.message}`;
      }
    }
    const data = await Loan.findById(loan._id).populate(approverPopulate).populate('employee', 'employeeId firstName lastName').lean();
    res.json({ message, loan: data });
  } catch (error) {
    if (error.statusCode && error.statusCode < 500) return res.status(error.statusCode).json({ message: error.message });
    console.error('Error in loan workflow:', error);
    res.status(500).json({ message: 'Error updating loan approval', error: error.message });
  }
});

router.get('/:id', authMiddleware, async (req, res) => {
  try {
    await syncLoanDisbursements([req.params.id]);
    const loan = await Loan.findById(req.params.id)
      .populate(EMPLOYEE_DETAIL_POPULATE)
      .populate('approvedBy', 'firstName lastName')
      .populate('disbursedBy', 'firstName lastName')
      .populate('createdBy', 'firstName lastName')
      .populate('updatedBy', 'firstName lastName')
      .populate('documents.uploadedBy', 'firstName lastName')
      .populate('costCenter', 'code name path')
      .populate(approverPopulate);

    if (!loan) {
      return res.status(404).json({ message: 'Loan not found' });
    }

    // Include virtual fields
    const loanWithVirtuals = loan.toObject();
    loanWithVirtuals.progressPercentage = loan.progressPercentage;
    loanWithVirtuals.remainingInstallments = loan.remainingInstallments;
    loanWithVirtuals.nextDueDate = loan.nextDueDate;
    loanWithVirtuals.myWorkflowRole = workflowRoleFor(loanWithVirtuals, req.user);

    res.json(loanWithVirtuals);
  } catch (error) {
    console.error('Error fetching loan:', error);
    res.status(500).json({ message: 'Error fetching loan', error: error.message });
  }
});

// Create new loan application
router.post('/', authMiddleware, async (req, res) => {
  try {
    const {
      employee,
      loanType,
      loanAmount,
      interestRate,
      loanTerm,
      purpose,
      collateral,
      collateralValue,
      guarantor,
      salaryDeduction,
      documents,
      monthlyInstallment: requestedEmi,
      emiManuallyAdjusted,
      isOngoingLoan,
      loanStartDate,
      installmentsAlreadyPaid,
      directApproval
    } = req.body;

    // Validate employee exists
    const employeeExists = await Employee.findById(employee);
    if (!employeeExists) {
      return res.status(400).json({ message: 'Employee not found' });
    }

    const ongoing = Boolean(isOngoingLoan);
    const direct = !ongoing && Boolean(directApproval);
    if (direct && !canDirectApproveLoan(req.user)) {
      return res.status(403).json({ message: 'You do not have the Loan – Direct Approval permission.' });
    }

    if (ongoing && !loanStartDate) {
      return res.status(400).json({ message: 'Loan start date is required for ongoing loans' });
    }

    // Deduction Start Month: chosen by HR; ongoing loans default to their start date's month,
    // new loans to next month.
    let deductionStart = parseDeductionStart(req.body);
    if (deductionStart === false) {
      return res.status(400).json({ message: 'Deduction start month is not valid' });
    }
    if (!deductionStart) {
      if (ongoing) {
        const sd = new Date(loanStartDate);
        deductionStart = { month: sd.getMonth() + 1, year: sd.getFullYear() };
      } else {
        deductionStart = nextMonthFrom(new Date());
      }
    }

    const paidEmiCount = Math.max(0, parseInt(installmentsAlreadyPaid, 10) || 0);
    if (ongoing && paidEmiCount < 0) {
      return res.status(400).json({ message: 'EMIs already paid must be 0 or greater' });
    }

    // Check if employee has any active loans (skip for ongoing import)
    if (!ongoing) {
      const activeLoans = await Loan.find({
        employee,
        status: { $in: ['Active', 'Disbursed', PENDING_FINANCE] }
      });

      if (activeLoans.length > 0) {
        return res.status(400).json({
          message: 'Employee has active loans. Cannot apply for new loan until existing loans are completed.'
        });
      }
    }

    // Calculate required fields before creating loan
    const principal = parseFloat(loanAmount);
    const annualRate = parseFloat(interestRate) || 0;
    const rate = annualRate / 100 / 12; // Monthly interest rate
    const time = parseInt(loanTerm, 10);
    const manualEmi = parseFloat(requestedEmi);
    const useManualEmi = Boolean(emiManuallyAdjusted) && Number.isFinite(manualEmi) && manualEmi > 0;

    let monthlyInstallment;
    if (useManualEmi) {
      monthlyInstallment = manualEmi;
    } else if (rate === 0) {
      monthlyInstallment = principal / time;
    } else {
      monthlyInstallment = principal * (rate * Math.pow(1 + rate, time)) / (Math.pow(1 + rate, time) - 1);
    }

    const startDate = ongoing ? new Date(loanStartDate) : undefined;

    if (ongoing && paidEmiCount > time) {
      return res.status(400).json({
        message: `EMIs already paid cannot exceed loan term (${time} months)`
      });
    }

    // Create loan object with calculated fields (schedule sets totalPayable with last-installment balance)
    const loanData = {
      employee,
      loanType,
      loanAmount,
      interestRate: annualRate,
      loanTerm: time,
      monthlyInstallment,
      totalPayable: monthlyInstallment * time,
      outstandingBalance: monthlyInstallment * time,
      emiManuallyAdjusted: useManualEmi,
      isOngoingLoan: ongoing,
      loanStartDate: startDate,
      deductionStartMonth: deductionStart.month,
      deductionStartYear: deductionStart.year,
      installmentsAlreadyPaid: ongoing ? paidEmiCount : 0,
      amountAlreadyPaid: 0,
      purpose,
      collateral,
      collateralValue,
      guarantor,
      salaryDeduction,
      documents,
      costCenter: idOrNull(req.body.costCenter),
      ...(await loanCompanyFrom(req.body.companyId || employeeExists.placementCompany)),
      createdBy: req.user.id
    };

    if (ongoing) {
      loanData.applicationDate = startDate;
      loanData.approvalDate = startDate;
      loanData.disbursementDate = startDate;
      loanData.approvedBy = req.user.id;
      loanData.disbursedBy = req.user.id;
      loanData.status = 'Active';
    } else {
      // New applications are forwarded for approval: GM HR → AVP → CEO.
      // Direct Approval loans also wait in Draft, but are activated by the permission holder instead.
      loanData.workflowStatus = 'Draft';
      loanData.directApproval = direct;
    }

    const loan = new Loan(loanData);
    // A picked cost center must suit the employee's company; it becomes required when the loan is forwarded / activated
    await checkLoanCostCenter(loan, false);

    // Generate loan schedule (balances last installment)
    loan.generateLoanSchedule();

    // If schedule could not clear principal, reject
    const lastRow = loan.loanSchedule?.[loan.loanSchedule.length - 1];
    if (lastRow && Number(lastRow.balance) > 0.01) {
      return res.status(400).json({
        message: 'Monthly EMI is too low to clear this loan in the selected months. Increase EMI or months.'
      });
    }
    if (lastRow && Number(lastRow.amount) <= 0) {
      return res.status(400).json({
        message: 'Monthly EMI is too high for this loan amount and term. Reduce EMI.'
      });
    }

    if (ongoing) {
      loan.applyPriorInstallments(paidEmiCount);
    }

    await loan.save();

    // Populate employee details for response
    await loan.populate('employee', 'employeeId firstName lastName email');

    res.status(201).json({
      message: ongoing
        ? 'Ongoing loan imported successfully'
        : direct
          ? 'Direct Approval loan saved in Draft — activate it to start payroll deductions'
          : 'Loan application submitted successfully',
      loan
    });
  } catch (error) {
    if (error.statusCode && error.statusCode < 500) return res.status(error.statusCode).json({ message: error.message });
    console.error('Error creating loan:', error);
    res.status(500).json({ message: 'Error creating loan', error: error.message });
  }
});

// Update loan application
router.put('/:id', authMiddleware, async (req, res) => {
  try {
    const loan = await Loan.findById(req.params.id);

    if (!loan) {
      return res.status(404).json({ message: 'Loan not found' });
    }

    // Only allow updates if loan is pending
    if (loan.status !== 'Pending') {
      return res.status(400).json({
        message: 'Cannot update loan application after it has been processed'
      });
    }
    // Locked while it is out for approval (admins may still correct it)
    if (IN_APPROVAL.includes(loan.workflowStatus) && !isAdminUser(req.user)) {
      return res.status(400).json({
        message: `Cannot edit while the loan is ${loan.workflowStatus === 'Pending HOD HR' ? 'Pending GM HR' : loan.workflowStatus}. Ask the approver to return it.`
      });
    }

    const updateData = {
      ...req.body,
      updatedBy: req.user.id
    };

    // Remove fields that shouldn't be updated
    delete updateData.status;
    delete updateData.approvalDate;
    delete updateData.disbursementDate;
    delete updateData.approvedBy;
    delete updateData.disbursedBy;
    delete updateData.createdBy;
    delete updateData.loanSchedule;

    const manualEmi =
      Boolean(updateData.emiManuallyAdjusted) && Number(updateData.monthlyInstallment) > 0;

    // Assign then save so pre-save + schedule regeneration run
    const editable = [
      'employee', 'loanType', 'loanAmount', 'interestRate', 'loanTerm',
      'purpose', 'collateral', 'collateralValue', 'guarantor', 'salaryDeduction',
      'updatedBy'
    ];
    editable.forEach((k) => {
      if (updateData[k] !== undefined) loan[k] = updateData[k];
    });
    if (updateData.costCenter !== undefined) loan.costCenter = idOrNull(updateData.costCenter);
    if (updateData.companyId !== undefined) Object.assign(loan, await loanCompanyFrom(updateData.companyId));
    if (loan.isModified('costCenter') || loan.isModified('employee') || loan.isModified('companyId')) await checkLoanCostCenter(loan, false);

    // Turn Direct Approval on/off while the loan is still a draft (not out for approval)
    if (updateData.directApproval !== undefined && !loan.isOngoingLoan && FORWARDABLE.includes(loan.workflowStatus)) {
      const wantDirect = Boolean(updateData.directApproval);
      if (wantDirect !== Boolean(loan.directApproval)) {
        if (!canDirectApproveLoan(req.user)) {
          return res.status(403).json({ message: 'You do not have the Loan – Direct Approval permission.' });
        }
        loan.directApproval = wantDirect;
      }
    }

    const deductionStart = parseDeductionStart(updateData);
    if (deductionStart === false) {
      return res.status(400).json({ message: 'Deduction start month is not valid' });
    }
    if (deductionStart) {
      loan.deductionStartMonth = deductionStart.month;
      loan.deductionStartYear = deductionStart.year;
    }

    if (manualEmi) {
      loan.monthlyInstallment = Math.round(Number(updateData.monthlyInstallment) * 100) / 100;
      loan.emiManuallyAdjusted = true;
    } else if (updateData.emiManuallyAdjusted === false) {
      loan.emiManuallyAdjusted = false;
    }

    loan.generateLoanSchedule();

    const lastRow = loan.loanSchedule?.[loan.loanSchedule.length - 1];
    if (lastRow && Number(lastRow.balance) > 0.5) {
      return res.status(400).json({
        message: 'Monthly EMI is too low to clear this loan in the selected months. Increase EMI or months.'
      });
    }
    if (lastRow && Number(lastRow.amount) <= 0) {
      return res.status(400).json({
        message: 'Monthly EMI is too high for this loan amount and term. Reduce EMI.'
      });
    }

    await loan.save();
    await loan.populate('employee', 'employeeId firstName lastName email');

    res.json({
      message: 'Loan application updated successfully',
      loan
    });
  } catch (error) {
    if (error.statusCode && error.statusCode < 500) return res.status(error.statusCode).json({ message: error.message });
    console.error('Error updating loan:', error);
    res.status(500).json({ message: 'Error updating loan', error: error.message });
  }
});

// Approve loan
router.patch('/:id/approve', authMiddleware, checkPermission('hr.loan.approve'), async (req, res) => {
  try {
    const { rejectionReason } = req.body;

    const loan = await Loan.findById(req.params.id);

    if (!loan) {
      return res.status(404).json({ message: 'Loan not found' });
    }

    if (loan.status !== 'Pending') {
      return res.status(400).json({
        message: 'Loan can only be approved if it is in pending status'
      });
    }
    // Approval goes through Forward → GM HR → CEO; direct approval is for admins only
    if (!isAdminUser(req.user)) {
      return res.status(400).json({ message: 'Forward the loan for approval (GM HR → CEO). The CEO gives the final approval.' });
    }
    loan.workflowStatus = 'Approved by CEO';

    loan.status = 'Approved';
    loan.approvalDate = new Date();
    loan.approvedBy = req.user.id;
    loan.updatedBy = req.user.id;

    if (rejectionReason) {
      loan.rejectionReason = rejectionReason;
    }

    await loan.save();

    await loan.populate([
      { path: 'employee', select: 'employeeId firstName lastName email' },
      { path: 'approvedBy', select: 'firstName lastName' }
    ]);

    res.json({
      message: 'Loan approved successfully',
      loan
    });
  } catch (error) {
    console.error('Error approving loan:', error);
    res.status(500).json({ message: 'Error approving loan', error: error.message });
  }
});

// Reject loan
router.patch('/:id/reject', authMiddleware, checkPermission('hr.loan.approve'), async (req, res) => {
  try {
    const { rejectionReason } = req.body;

    if (!rejectionReason) {
      return res.status(400).json({ message: 'Rejection reason is required' });
    }

    const loan = await Loan.findById(req.params.id);

    if (!loan) {
      return res.status(404).json({ message: 'Loan not found' });
    }

    if (loan.status !== 'Pending') {
      return res.status(400).json({
        message: 'Loan can only be rejected if it is in pending status'
      });
    }
    if (!isAdminUser(req.user)) {
      return res.status(400).json({ message: 'Loans are rejected by the CEO in the approval chain. Approvers can return it to HR.' });
    }

    loan.status = 'Rejected';
    loan.rejectionReason = rejectionReason;
    loan.updatedBy = req.user.id;

    await loan.save();

    await loan.populate([
      { path: 'employee', select: 'employeeId firstName lastName email' },
      { path: 'approvedBy', select: 'firstName lastName' }
    ]);

    res.json({
      message: 'Loan rejected successfully',
      loan
    });
  } catch (error) {
    console.error('Error rejecting loan:', error);
    res.status(500).json({ message: 'Error rejecting loan', error: error.message });
  }
});

// @route   POST /api/loans/:id/send-to-finance — raise (or re-raise) the Finance bill for an approved loan:
//          a CEO-approved loan whose bill failed or was voided, or an older loan still "Approved".
router.post('/:id/send-to-finance', authMiddleware, checkPermission('hr.loan.disburse'), async (req, res) => {
  try {
    const loan = await Loan.findById(req.params.id);
    if (!loan) return res.status(404).json({ message: 'Loan not found' });
    if (!['Approved', PENDING_FINANCE].includes(loan.status)) {
      return res.status(400).json({ message: `Only an approved loan can be sent to Finance (this one is ${loan.status})` });
    }
    await syncLoanDisbursements([loan._id]);
    const fresh = await Loan.findById(loan._id);
    if (fresh.status !== loan.status && fresh.status !== PENDING_FINANCE) {
      return res.status(400).json({ message: `Finance has already paid this loan (${fresh.status})` });
    }
    if (fresh.status === PENDING_FINANCE && fresh.financeApBillId) {
      return res.status(400).json({ message: `Already with Finance — bill ${fresh.financeApBillNumber}` });
    }
    const how = fresh.directApproval ? 'Direct Approval' : (fresh.ceoApprovedAt ? 'CEO approval' : 'approval');
    fresh.updatedBy = req.user.id;
    const bill = await sendLoanToFinance(fresh, req.user, how);
    const data = await Loan.findById(fresh._id).populate(approverPopulate).populate('employee', 'employeeId firstName lastName').lean();
    res.json({ message: `Sent to Finance for payment — bill ${bill.billNumber}`, loan: data });
  } catch (error) {
    if (error.statusCode && error.statusCode < 500) return res.status(error.statusCode).json({ message: error.message });
    console.error('Error sending loan to Finance:', error);
    res.status(500).json({ message: 'Error sending loan to Finance', error: error.message });
  }
});

// Disburse loan — retired: Finance pays loans from Payables (the loan becomes Disbursed when the bill is paid)
router.patch('/:id/disburse', authMiddleware, checkPermission('hr.loan.disburse'), (req, res) => {
  res.status(400).json({
    message: 'Loans are now paid by Finance: approve the loan (or use Send to Finance) and it is disbursed when Finance pays the bill.'
  });
});

// Process loan payment
router.patch('/:id/payment', authMiddleware, async (req, res) => {
  try {
    const { amount, paymentMethod } = req.body;

    if (!amount || amount <= 0) {
      return res.status(400).json({ message: 'Valid payment amount is required' });
    }

    const loan = await Loan.findById(req.params.id);

    if (!loan) {
      return res.status(404).json({ message: 'Loan not found' });
    }

    if (!['Active', 'Disbursed'].includes(loan.status)) {
      return res.status(400).json({
        message: 'Payment can only be processed for active or disbursed loans'
      });
    }

    const paymentResult = loan.processPayment(amount, paymentMethod);
    loan.updatedBy = req.user.id;

    await loan.save();

    await loan.populate('employee', 'employeeId firstName lastName email');

    res.json({
      message: 'Payment processed successfully',
      paymentResult,
      loan
    });
  } catch (error) {
    console.error('Error processing payment:', error);
    res.status(500).json({ message: 'Error processing payment', error: error.message });
  }
});

/** Build list of { month, year } from start + count (consecutive calendar months). */
const buildConsecutivePauseMonths = (startMonth, startYear, monthCount) => {
  const result = [];
  let m = Number(startMonth);
  let y = Number(startYear);
  const count = Math.min(Math.max(1, Number(monthCount) || 1), 36);

  for (let i = 0; i < count; i++) {
    result.push({ month: m, year: y });
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return result;
};

// Pause loan deduction for one or more consecutive months
router.patch('/:id/pause-months', authMiddleware, async (req, res) => {
  try {
    const { startMonth, startYear, monthCount = 1, months: explicitMonths, reason } = req.body;

    let toPause = [];
    if (Array.isArray(explicitMonths) && explicitMonths.length > 0) {
      toPause = explicitMonths.map((entry) => ({
        month: Number(entry.month),
        year: Number(entry.year)
      }));
    } else if (startMonth && startYear) {
      toPause = buildConsecutivePauseMonths(startMonth, startYear, monthCount);
    } else {
      return res.status(400).json({
        message: 'Provide startMonth + startYear + monthCount, or a months array'
      });
    }

    const invalid = toPause.find((p) => !p.month || !p.year || p.month < 1 || p.month > 12);
    if (invalid) {
      return res.status(400).json({ message: 'Each entry needs a valid month (1–12) and year' });
    }

    const loan = await Loan.findById(req.params.id);
    if (!loan) return res.status(404).json({ message: 'Loan not found' });

    if (!['Approved', 'Active', 'Disbursed'].includes(loan.status)) {
      return res.status(400).json({ message: 'Can only pause approved, active, or disbursed loans' });
    }

    const added = [];
    const skipped = [];

    for (const { month, year } of toPause) {
      const exists = loan.pausedMonths.some((p) => p.month === month && p.year === year);
      if (exists) {
        skipped.push({ month, year, reason: 'Already paused' });
        continue;
      }
      try {
        assertPauseAllowed(loan, month, year);
      } catch (pauseError) {
        skipped.push({ month, year, reason: pauseError.message });
        continue;
      }
      loan.pausedMonths.push({
        month,
        year,
        reason: reason || '',
        pausedBy: req.user.id,
        pausedAt: new Date()
      });
      added.push({ month, year });
    }

    if (added.length === 0) {
      return res.status(400).json({
        message: 'No months could be paused',
        skipped
      });
    }

    const scheduleResult = loan.reconcileScheduleWithPauses();
    loan.updatedBy = req.user.id;
    await loan.save();

    res.json({
      message: `Loan paused for ${added.length} month(s). Schedule extended — ${scheduleResult.totalInstallments} total installment(s).`,
      added,
      skipped,
      scheduleResult,
      loan
    });
  } catch (error) {
    console.error('Error pausing loan months:', error);
    res.status(500).json({ message: 'Error pausing loan months', error: error.message });
  }
});

// Pause loan deduction for a specific month
router.patch('/:id/pause-month', authMiddleware, async (req, res) => {
  try {
    const { month, year, reason } = req.body;

    if (!month || !year || month < 1 || month > 12) {
      return res.status(400).json({ message: 'Valid month (1–12) and year are required' });
    }

    const loan = await Loan.findById(req.params.id);
    if (!loan) return res.status(404).json({ message: 'Loan not found' });

    if (!['Approved', 'Active', 'Disbursed'].includes(loan.status)) {
      return res.status(400).json({ message: 'Can only pause approved, active, or disbursed loans' });
    }

    // Prevent duplicate
    const alreadyPaused = loan.pausedMonths.some(
      (p) => p.month === Number(month) && p.year === Number(year)
    );
    if (alreadyPaused) {
      return res.status(400).json({ message: `Loan is already paused for ${month}/${year}` });
    }

    try {
      assertPauseAllowed(loan, Number(month), Number(year));
    } catch (pauseError) {
      return res.status(400).json({ message: pauseError.message });
    }

    loan.pausedMonths.push({
      month: Number(month),
      year: Number(year),
      reason: reason || '',
      pausedBy: req.user.id,
      pausedAt: new Date()
    });

    const scheduleResult = loan.reconcileScheduleWithPauses();
    loan.updatedBy = req.user.id;
    await loan.save();

    res.json({
      message: `Loan paused for ${month}/${year}. Schedule extended with ${scheduleResult.totalInstallments} total installment(s).`,
      scheduleResult,
      loan
    });
  } catch (error) {
    console.error('Error pausing loan month:', error);
    res.status(500).json({ message: 'Error pausing loan month', error: error.message });
  }
});

// Resume loan (remove pause for a specific month)
router.patch('/:id/resume-month', authMiddleware, async (req, res) => {
  try {
    const { month, year } = req.body;

    if (!month || !year) {
      return res.status(400).json({ message: 'Month and year are required' });
    }

    const loan = await Loan.findById(req.params.id);
    if (!loan) return res.status(404).json({ message: 'Loan not found' });

    const before = loan.pausedMonths.length;
    loan.pausedMonths = loan.pausedMonths.filter(
      (p) => !(p.month === Number(month) && p.year === Number(year))
    );

    if (loan.pausedMonths.length === before) {
      return res.status(400).json({ message: `Loan was not paused for ${month}/${year}` });
    }

    const scheduleResult = loan.reconcileScheduleWithPauses();
    loan.updatedBy = req.user.id;
    await loan.save();

    res.json({
      message: `Loan resumed for ${month}/${year}. Schedule updated — ${scheduleResult.totalInstallments} installment(s) remaining.`,
      scheduleResult,
      loan
    });
  } catch (error) {
    console.error('Error resuming loan month:', error);
    res.status(500).json({ message: 'Error resuming loan month', error: error.message });
  }
});

// @route   PATCH /api/loans/:id/deduction-start — { deductionStartMonth: 'YYYY-MM' | 1-12, deductionStartYear?, reason? }
// Change the first payroll month the installment is deducted. Allowed until the first deduction;
// after that, skip months with Pause instead.
router.patch('/:id/deduction-start', authMiddleware, async (req, res) => {
  try {
    const loan = await Loan.findById(req.params.id);
    if (!loan) return res.status(404).json({ message: 'Loan not found' });

    if (['Completed', 'Rejected', 'Cancelled', 'Defaulted'].includes(loan.status)) {
      return res.status(400).json({ message: `Cannot change the deduction start month of a ${loan.status} loan` });
    }
    if (deductionHasStarted(loan)) {
      return res.status(400).json({
        message: 'Deduction has already started on this loan, so its start month is locked. Use Pause to skip a month.'
      });
    }
    const next = parseDeductionStart(req.body);
    if (!next) {
      return res.status(400).json({ message: 'Choose a valid deduction start month' });
    }
    const prevM = loan.deductionStartMonth;
    const prevY = loan.deductionStartYear;
    if (prevM === next.month && prevY === next.year) {
      return res.status(400).json({ message: `Deduction already starts in ${monthLabel(next.month, next.year)}` });
    }

    loan.deductionStartMonth = next.month;
    loan.deductionStartYear = next.year;
    // Nothing recovered yet, so the schedule can be rebuilt from the new first month
    loan.generateLoanSchedule();
    if ((loan.pausedMonths || []).length > 0) loan.reconcileScheduleWithPauses();
    loan.markModified('loanSchedule');

    const reason = String(req.body.reason || '').trim();
    loan.notes.push({
      content: `Deduction start month changed from ${prevM && prevY ? monthLabel(prevM, prevY) : 'not set'} to ${monthLabel(next.month, next.year)}.${reason ? ` Reason: ${reason}` : ''}`,
      addedBy: req.user.id
    });
    loan.updatedBy = req.user.id;
    await loan.save();
    await loan.populate('employee', 'employeeId firstName lastName email');

    res.json({
      message: `Payroll deduction will start from ${monthLabel(next.month, next.year)}`,
      loan
    });
  } catch (error) {
    console.error('Error changing loan deduction start month:', error);
    res.status(500).json({ message: 'Error changing deduction start month', error: error.message });
  }
});

// Adjust installment amount (permanent change to monthlyInstallment with reason log)
router.patch('/:id/adjust-installment', authMiddleware, async (req, res) => {
  try {
    const { newAmount, reason } = req.body;

    if (newAmount == null || Number(newAmount) < 0) {
      return res.status(400).json({ message: 'Valid new installment amount is required' });
    }

    const loan = await Loan.findById(req.params.id);
    if (!loan) return res.status(404).json({ message: 'Loan not found' });

    if (!['Approved', 'Active', 'Disbursed'].includes(loan.status)) {
      return res.status(400).json({ message: 'Can only adjust installment of approved, active, or disbursed loans' });
    }

    const oldAmount = loan.monthlyInstallment;
    let recalcResult;

    try {
      recalcResult = loan.recalculateScheduleFromNewEmi(Number(newAmount));
    } catch (recalcError) {
      return res.status(400).json({ message: recalcError.message });
    }

    loan.updatedBy = req.user.id;
    loan.notes.push({
      content: `EMI adjusted from Rs ${Math.round(oldAmount).toLocaleString()} to Rs ${Math.round(newAmount).toLocaleString()}. Remaining installments: ${recalcResult.remainingMonths} (total term ${recalcResult.newTerm} months).${reason ? ` Reason: ${reason}` : ''}`,
      addedBy: req.user.id,
      addedAt: new Date()
    });

    await loan.save();

    res.json({
      message: `EMI updated to Rs ${Number(newAmount).toLocaleString()}. Schedule recalculated with ${recalcResult.remainingMonths} remaining installment(s).`,
      previousAmount: oldAmount,
      newAmount: Number(newAmount),
      recalcResult,
      loan
    });
  } catch (error) {
    console.error('Error adjusting installment:', error);
    res.status(500).json({ message: 'Error adjusting installment', error: error.message });
  }
});

/** Payrolls not yet paid that already carry a loan deduction computed from the old schedule. */
const findUnpaidPayrollsWithLoanDeduction = async (employeeId) => {
  const Payroll = require('../models/hr/Payroll');
  const rows = await Payroll.find({
    employee: employeeId,
    status: { $ne: 'Paid' },
    loanDeductions: { $gt: 0 }
  }).select('month year status loanDeductions').lean();
  return rows.map((p) => ({ month: p.month, year: p.year, status: p.status, loanDeductions: p.loanDeductions }));
};

const lumpSumInput = (req) => ({
  amount: Number(req.body.amount),
  mode: req.body.mode || 'reduce_tenure',
  paymentDate: req.body.paymentDate,
  paymentMethod: req.body.paymentMethod || 'Cash',
  reference: req.body.reference ? String(req.body.reference).trim() : undefined,
  remarks: req.body.remarks ? String(req.body.remarks).trim() : undefined,
  userId: req.user.id
});

// Preview a lump-sum payment: before/after balance, installment and new schedule (nothing saved)
router.post('/:id/lump-sum/preview', authMiddleware, async (req, res) => {
  try {
    const loan = await Loan.findById(req.params.id);
    if (!loan) return res.status(404).json({ message: 'Loan not found' });

    const preview = loan.applyLumpSumPayment(lumpSumInput(req), { dryRun: true });
    const pendingPayrolls = await findUnpaidPayrollsWithLoanDeduction(loan.employee);
    res.json({ preview, pendingPayrolls });
  } catch (error) {
    if (error.statusCode === 400) return res.status(400).json({ message: error.message });
    console.error('Error previewing lump-sum payment:', error);
    res.status(500).json({ message: 'Error previewing payment', error: error.message });
  }
});

// ── Lump-sum requests (HR → Finance). The loan changes only when Finance posts the voucher. ──
const lumpSumFlow = () => require('../utils/loanLumpSumFinance');
const sendFlowError = (res, error, label) => {
  if (error.statusCode && error.statusCode < 500) {
    return res.status(error.statusCode).json({ message: error.message });
  }
  console.error(`Error ${label}:`, error);
  return res.status(500).json({ message: `Error ${label}`, error: error.message });
};

// Send a lump-sum payment to Finance for confirmation
router.post('/:id/lump-sum-requests', authMiddleware, async (req, res) => {
  try {
    const request = await lumpSumFlow().createRequest(req.params.id, req.body, req.user);
    res.status(201).json({
      message: `${request.requestNumber} sent to Finance. The loan will update once Finance posts the voucher.`,
      request
    });
  } catch (error) {
    sendFlowError(res, error, 'sending lump-sum request');
  }
});

// Lump-sum requests for one loan (newest first)
router.get('/:id/lump-sum-requests', authMiddleware, async (req, res) => {
  try {
    const requests = await lumpSumFlow().listRequestsForLoan(req.params.id);
    res.json({ requests });
  } catch (error) {
    sendFlowError(res, error, 'loading lump-sum requests');
  }
});

// Resubmit a request Finance returned (amount/date/method/ref may be corrected)
router.put('/lump-sum-requests/:requestId', authMiddleware, async (req, res) => {
  try {
    const request = await lumpSumFlow().resubmitRequest(req.params.requestId, req.body, req.user);
    res.json({ message: `${request.requestNumber} resubmitted to Finance.`, request });
  } catch (error) {
    sendFlowError(res, error, 'resubmitting lump-sum request');
  }
});

// HR withdraws a pending / returned request
router.patch('/lump-sum-requests/:requestId/cancel', authMiddleware, async (req, res) => {
  try {
    const request = await lumpSumFlow().cancelRequest(req.params.requestId, req.user, req.body?.comments);
    res.json({ message: `${request.requestNumber} cancelled.`, request });
  } catch (error) {
    sendFlowError(res, error, 'cancelling lump-sum request');
  }
});

// Add note to loan
router.post('/:id/notes', authMiddleware, async (req, res) => {
  try {
    const { content } = req.body;

    if (!content || content.trim() === '') {
      return res.status(400).json({ message: 'Note content is required' });
    }

    const loan = await Loan.findById(req.params.id);

    if (!loan) {
      return res.status(404).json({ message: 'Loan not found' });
    }

    loan.notes.push({
      content: content.trim(),
      addedBy: req.user.id
    });

    loan.updatedBy = req.user.id;
    await loan.save();

    await loan.populate([
      { path: 'employee', select: 'employeeId firstName lastName email' },
      { path: 'notes.addedBy', select: 'firstName lastName' }
    ]);

    res.json({
      message: 'Note added successfully',
      loan
    });
  } catch (error) {
    console.error('Error adding note:', error);
    res.status(500).json({ message: 'Error adding note', error: error.message });
  }
});

// Get loan schedule
router.get('/:id/schedule', authMiddleware, async (req, res) => {
  try {
    const loan = await Loan.findById(req.params.id)
      .populate('employee', 'employeeId firstName lastName email');

    if (!loan) {
      return res.status(404).json({ message: 'Loan not found' });
    }

    res.json({
      loan: {
        _id: loan._id,
        employee: loan.employee,
        loanAmount: loan.loanAmount,
        monthlyInstallment: loan.monthlyInstallment,
        totalPayable: loan.totalPayable,
        totalPaid: loan.totalPaid,
        outstandingBalance: loan.outstandingBalance,
        progressPercentage: loan.progressPercentage
      },
      schedule: loan.loanSchedule
    });
  } catch (error) {
    console.error('Error fetching loan schedule:', error);
    res.status(500).json({ message: 'Error fetching loan schedule', error: error.message });
  }
});

// Delete loan (Pending for normal users; developer may delete at any status)
router.delete('/:id', authMiddleware, checkPermission('loan_management'), async (req, res) => {
  try {
    const loan = await Loan.findById(req.params.id);

    if (!loan) {
      return res.status(404).json({ message: 'Loan not found' });
    }

    const isDeveloper =
      req.user?.role === 'developer' ||
      (Array.isArray(req.user?.roles) && req.user.roles.includes('developer'));

    if (loan.status !== 'Pending' && !isDeveloper) {
      return res.status(400).json({
        message: 'Only pending loans can be deleted'
      });
    }
    if (IN_APPROVAL.includes(loan.workflowStatus) && !isDeveloper) {
      return res.status(400).json({ message: 'Cannot delete a loan while it is out for approval' });
    }

    await Loan.findByIdAndDelete(req.params.id);

    res.json({
      message: isDeveloper && loan.status !== 'Pending'
        ? `Loan deleted successfully (developer override, was ${loan.status})`
        : 'Loan deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting loan:', error);
    res.status(500).json({ message: 'Error deleting loan', error: error.message });
  }
});

module.exports = router; 
const PaymentSettlement = require('../models/hr/PaymentSettlement');
const AccountsPayable = require('../models/finance/AccountsPayable');
const User = require('../models/User');
const FinanceHelper = require('../utils/financeHelper');
const { asyncHandler } = require('../middleware/errorHandler');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { checkSubRoleAccess } = require('../config/permissions');
const {
  getWorkflowStatusForRole,
  getWorkflowStatusForUserAndRole,
  canUserAccessStatus,
  getAllWorkflowStatuses,
  isValidStatusTransition,
  getBaseWorkflowStatus,
  getSourceStatus
} = require('../utils/paymentSettlementWorkflow');
const { createAndEmitNotification } = require('../services/realtimeNotificationService');
const {
  getEligibleUtilityBillApproverUserIds,
  assertUtilityBillApproversEligible
} = require('../utils/utilityBillApproverEligibility');
const { isWorkflowAuditBlockingEditStatus } = require('../utils/workflowAuditQueue');
const { canActAsAuditDirector } = require('../utils/auditDirectorRole');

const normalizeApproverIds = (value) => {
  if (Array.isArray(value)) return value.map(String).filter(Boolean);
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
    } catch {
      return [value].map(String).filter(Boolean);
    }
  }
  return [];
};

const uniqueApproverIds = (ids = []) => [...new Set(ids.map(String).filter(Boolean))];
const getActorId = (req) => String(req?.user?._id || req?.user?.id || '');

const addWorkflowHistory = (document, fromStatus, toStatus, changedBy, comments = '') => {
  if (!Array.isArray(document.workflowHistory)) document.workflowHistory = [];
  document.workflowHistory.push({
    fromStatus,
    toStatus,
    changedBy,
    changedAt: new Date(),
    comments
  });
};

const getUserIdsByRoles = async (roles = []) => {
  const users = await User.find({
    isActive: true,
    role: { $in: roles }
  }).select('_id');
  return users.map((u) => String(u._id));
};

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    const uploadDir = path.join(__dirname, '../../uploads/payment-settlements');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: function (req, file, cb) {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
  }
});

const fileFilter = (req, file, cb) => {
  // Allow common document types
  const allowedTypes = [
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'image/jpeg',
    'image/png',
    'image/gif',
    'text/plain'
  ];
  
  if (allowedTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('Invalid file type. Only PDF, DOC, DOCX, JPG, PNG, GIF, and TXT files are allowed.'), false);
  }
};

const upload = multer({
  storage: storage,
  fileFilter: fileFilter,
  limits: {
    fileSize: 10 * 1024 * 1024 // 10MB limit
  }
});

const notifyAuditQueue = async ({ actorId, settlement }) => {
  // Audit team by main role or assigned role / sub-role (most auditors are not main-role audit users)
  const recipientIds = await require('../utils/auditRecipients').userIdsForRoles(['audit_manager', 'auditor', 'audit_director', 'super_admin', 'admin']);
  if (!recipientIds.length) return;

  await createAndEmitNotification({
    recipientIds,
    title: 'Payment settlement pending Pre Audit',
    message: `Payment Settlement ${settlement.referenceNumber || settlement._id} moved to Audit queue. Please review in Pre-Audit.`,
    type: 'info',
    category: 'approval',
    priority: 'high',
    actionUrl: '/audit',
    createdBy: actorId,
    excludeUserId: actorId,
    metadata: {
      module: 'audit',
      entityId: settlement._id,
      entityType: 'PaymentSettlement',
      queueStage: 'pending_audit',
      targetModule: 'audit',
      targetTab: 'pre_audit'
    }
  });
};

// @desc    Get all payment settlements with pagination and filters
// @route   GET /api/payment-settlements
// @access  Private (Admin)
const getPaymentSettlements = asyncHandler(async (req, res) => {
  try {
    const {
      page = 1,
      limit = 10,
      search,
      status,
      workflowStatus,
      parentCompanyName,
      subsidiaryName,
      fromDepartment,
      sortBy = 'createdAt',
      sortOrder = 'desc'
    } = req.query;

    // Build query
    const query = {};

    // Check if user has access to payment_settlement submodule
    // If they have access, they can see all records regardless of workflow status
    const hasPaymentSettlementAccess = await checkSubRoleAccess(
      req.user.id,
      'admin',
      'payment_settlement',
      'read'
    );

    // User-based workflow status filtering (email takes priority over role)
    // Only apply workflow status filtering if user doesn't have full payment settlement access
    const userRole = req.user.role;
    const userEmail = req.user.email;
    const userWorkflowStatus = getWorkflowStatusForUserAndRole(userEmail, userRole);
    
    // If user has payment settlement access, they can see all records
    // Otherwise, filter by their assigned workflow status
    // Super admin, higher management, and admin can see all
    if (!hasPaymentSettlementAccess && userWorkflowStatus) {
      query.workflowStatus = userWorkflowStatus;
    } else if (workflowStatus) {
      // Allow explicit workflowStatus filter if provided
      query.workflowStatus = workflowStatus;
    }

    // Search functionality
    if (search) {
      query.$or = [
        { parentCompanyName: { $regex: search, $options: 'i' } },
        { subsidiaryName: { $regex: search, $options: 'i' } },
        { voucherNumber: { $regex: search, $options: 'i' } },
        { referenceNumber: { $regex: search, $options: 'i' } },
        { toWhomPaid: { $regex: search, $options: 'i' } },
        { forWhat: { $regex: search, $options: 'i' } }
      ];
    }

    // Filter by status (legacy status field)
    if (status) {
      query.status = status;
    }

    // Filter by parent company name
    if (parentCompanyName) {
      query.parentCompanyName = { $regex: parentCompanyName, $options: 'i' };
    }

    // Filter by subsidiary name
    if (subsidiaryName) {
      query.subsidiaryName = { $regex: subsidiaryName, $options: 'i' };
    }

    // Filter by department
    if (fromDepartment) {
      query.fromDepartment = { $regex: fromDepartment, $options: 'i' };
    }

    // Build sort object
    const sort = {};
    sort[sortBy] = sortOrder === 'desc' ? -1 : 1;

    // Calculate pagination
    const skip = (parseInt(page) - 1) * parseInt(limit);

    // Execute query with pagination
    const settlements = await PaymentSettlement.find(query)
      .populate('createdBy', 'firstName lastName email employeeId digitalSignature')
      .populate('updatedBy', 'firstName lastName email employeeId digitalSignature')
      .populate('approvalChain.approver', 'firstName lastName email employeeId digitalSignature')
      .populate('draftApproverIds', 'firstName lastName email employeeId digitalSignature')
      .populate('approvedByUser', 'firstName lastName email employeeId digitalSignature')
      .populate('rejectedByUser', 'firstName lastName email employeeId digitalSignature')
      .populate('workflowHistory.changedBy', 'firstName lastName email employeeId digitalSignature')
      .populate('observations.addedBy', 'firstName lastName email employeeId digitalSignature')
      .populate('observations.answeredBy', 'firstName lastName email employeeId digitalSignature')
      .sort(sort)
      .skip(skip)
      .limit(parseInt(limit));

    // Get total count for pagination
    const total = await PaymentSettlement.countDocuments(query);

    res.json({
      success: true,
      data: {
        settlements,
        pagination: {
          currentPage: parseInt(page),
          totalPages: Math.ceil(total / parseInt(limit)),
          totalItems: total,
          itemsPerPage: parseInt(limit)
        }
      }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch payment settlements',
      error: error.message
    });
  }
});

// @desc    Get single payment settlement by ID
// @route   GET /api/payment-settlements/:id
// @access  Private (Admin)
const getPaymentSettlement = asyncHandler(async (req, res) => {
  try {
    const settlement = await PaymentSettlement.findById(req.params.id)
      .populate('createdBy', 'firstName lastName email employeeId digitalSignature')
      .populate('updatedBy', 'firstName lastName email employeeId digitalSignature')
      .populate('approvalChain.approver', 'firstName lastName email employeeId digitalSignature')
      .populate('draftApproverIds', 'firstName lastName email employeeId digitalSignature')
      .populate('approvedByUser', 'firstName lastName email employeeId digitalSignature')
      .populate('rejectedByUser', 'firstName lastName email employeeId digitalSignature')
      .populate('workflowHistory.changedBy', 'firstName lastName email employeeId digitalSignature')
      .populate('observations.addedBy', 'firstName lastName email employeeId digitalSignature')
      .populate('observations.answeredBy', 'firstName lastName email employeeId digitalSignature');

    if (!settlement) {
      return res.status(404).json({
        success: false,
        message: 'Payment settlement not found'
      });
    }

    res.json({
      success: true,
      data: settlement
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch payment settlement',
      error: error.message
    });
  }
});

const getApproverCandidates = asyncHandler(async (req, res) => {
  const search = String(req.query.search || '').trim();
  const limit = Math.min(parseInt(req.query.limit, 10) || 50, 100);
  const eligibleIds = await getEligibleUtilityBillApproverUserIds();
  const filter = { isActive: true, _id: { $in: [...eligibleIds] } };

  if (search) {
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(escaped, 'i');
    filter.$and = [
      { _id: { $in: [...eligibleIds] } },
      {
        $or: [
          { firstName: rx },
          { lastName: rx },
          { email: rx },
          { employeeId: rx }
        ]
      }
    ];
    delete filter._id;
  }

  const users = await User.find(filter)
    .select('firstName lastName email employeeId department digitalSignature')
    .sort({ firstName: 1, lastName: 1 })
    .limit(limit)
    .lean();

  res.json({ success: true, data: users });
});

const submitPaymentSettlement = asyncHandler(async (req, res) => {
  const settlement = await PaymentSettlement.findById(req.params.id);
  if (!settlement) {
    return res.status(404).json({ success: false, message: 'Payment settlement not found' });
  }

  if (!['Draft', 'Rejected'].includes(settlement.approvalStatus || 'Draft')) {
    return res.status(400).json({ success: false, message: 'Only draft or rejected settlements can be submitted' });
  }

  const fromBody = normalizeApproverIds(req.body?.approverIds);
  const fromDraft = normalizeApproverIds(settlement.draftApproverIds || []);
  const approverIds = uniqueApproverIds(fromBody.length ? fromBody : fromDraft);
  if (approverIds.length !== 2) {
    return res.status(400).json({ success: false, message: 'Select Manager Approver and Head Of Department Approver' });
  }

  const actorId = getActorId(req);
  if (actorId && approverIds.includes(actorId)) {
    return res.status(400).json({ success: false, message: 'Requester cannot be selected as Manager or Head Of Department approver' });
  }

  const approverDeptCheck = await assertUtilityBillApproversEligible(approverIds);
  if (!approverDeptCheck.ok) {
    return res.status(400).json({ success: false, message: approverDeptCheck.message });
  }

  const approvers = await User.find({ _id: { $in: approverIds }, isActive: true }).select('_id');
  if (approvers.length !== 2) {
    return res.status(400).json({ success: false, message: 'Selected approval authorities are not valid' });
  }

  const previousStatus = settlement.approvalStatus || 'Draft';
  settlement.approvalStatus = 'Submitted';
  settlement.status = 'Submitted';
  settlement.approvalChain = approverIds.map((approverId) => ({ approver: approverId, status: 'pending' }));
  settlement.draftApproverIds = [];
  settlement.approvedByUser = undefined;
  settlement.approvedAt = undefined;
  settlement.rejectedByUser = undefined;
  settlement.rejectedAt = undefined;
  settlement.rejectionReason = '';
  addWorkflowHistory(settlement, previousStatus, settlement.approvalStatus, actorId, 'Submitted for approval');
  await settlement.save();

  const populated = await PaymentSettlement.findById(settlement._id)
    .populate('createdBy', 'firstName lastName email employeeId digitalSignature')
    .populate('approvalChain.approver', 'firstName lastName email employeeId digitalSignature')
    .populate('draftApproverIds', 'firstName lastName email employeeId digitalSignature')
    .populate('workflowHistory.changedBy', 'firstName lastName email employeeId digitalSignature');

  res.json({ success: true, message: 'Payment settlement submitted for approval', data: populated });
});

const approveSettlementAuthority = asyncHandler(async (req, res) => {
  const settlement = await PaymentSettlement.findById(req.params.id);
  if (!settlement) return res.status(404).json({ success: false, message: 'Payment settlement not found' });
  if (settlement.approvalStatus !== 'Submitted') {
    return res.status(400).json({ success: false, message: 'Only submitted settlements can be approved' });
  }

  const userId = getActorId(req);
  if (String(settlement.createdBy) === userId) {
    return res.status(403).json({ success: false, message: 'Requester cannot approve Manager or Head Of Department approval authority' });
  }
  const pendingIndex = (settlement.approvalChain || []).findIndex((step) => (
    String(step.approver) === userId && step.status === 'pending'
  ));
  if (pendingIndex === -1) {
    return res.status(403).json({ success: false, message: 'You are not the pending approval authority for this settlement' });
  }

  settlement.approvalChain[pendingIndex].status = 'approved';
  settlement.approvalChain[pendingIndex].actedAt = new Date();

  const previousStatus = settlement.approvalStatus;
  const allApproved = (settlement.approvalChain || []).every((step) => step.status === 'approved');
  if (allApproved) {
    settlement.approvalStatus = 'Approved';
    settlement.status = 'Approved';
    settlement.approvedByUser = userId;
    settlement.approvedAt = new Date();
    const previousWorkflowStatus = settlement.workflowStatus || 'Draft';
    settlement.workflowStatus = 'Send to Audit';
    addWorkflowHistory(settlement, previousWorkflowStatus, settlement.workflowStatus, userId, 'Sent to Pre-Audit after approval authority completed');
  }
  addWorkflowHistory(settlement, previousStatus, settlement.approvalStatus, userId, allApproved ? 'Approved' : 'Approval authority approved');
  await settlement.save();
  if (allApproved) {
    await notifyAuditQueue({ actorId: userId, settlement });
  }

  const populated = await PaymentSettlement.findById(settlement._id)
    .populate('createdBy', 'firstName lastName email employeeId digitalSignature')
    .populate('approvalChain.approver', 'firstName lastName email employeeId digitalSignature')
    .populate('approvedByUser', 'firstName lastName email employeeId digitalSignature')
    .populate('rejectedByUser', 'firstName lastName email employeeId digitalSignature')
    .populate('workflowHistory.changedBy', 'firstName lastName email employeeId digitalSignature');
  res.json({ success: true, message: 'Payment settlement approved', data: populated });
});

const rejectSettlementAuthority = asyncHandler(async (req, res) => {
  const reason = String(req.body?.rejectionReason || '').trim();
  if (!reason) return res.status(400).json({ success: false, message: 'Rejection reason is required' });

  const settlement = await PaymentSettlement.findById(req.params.id);
  if (!settlement) return res.status(404).json({ success: false, message: 'Payment settlement not found' });
  if (settlement.approvalStatus !== 'Submitted') {
    return res.status(400).json({ success: false, message: 'Only submitted settlements can be rejected' });
  }

  const userId = getActorId(req);
  if (String(settlement.createdBy) === userId) {
    return res.status(403).json({ success: false, message: 'Requester cannot reject Manager or Head Of Department approval authority' });
  }
  const pendingIndex = (settlement.approvalChain || []).findIndex((step) => (
    String(step.approver) === userId && step.status === 'pending'
  ));
  if (pendingIndex === -1) {
    return res.status(403).json({ success: false, message: 'You are not the pending approval authority for this settlement' });
  }

  settlement.approvalChain[pendingIndex].status = 'rejected';
  settlement.approvalChain[pendingIndex].actedAt = new Date();
  settlement.approvalChain[pendingIndex].comment = reason;

  const previousStatus = settlement.approvalStatus;
  settlement.approvalStatus = 'Rejected';
  settlement.status = 'Rejected';
  settlement.rejectedByUser = userId;
  settlement.rejectedAt = new Date();
  settlement.rejectionReason = reason;
  addWorkflowHistory(settlement, previousStatus, settlement.approvalStatus, userId, reason);
  await settlement.save();

  const populated = await PaymentSettlement.findById(settlement._id)
    .populate('createdBy', 'firstName lastName email employeeId digitalSignature')
    .populate('approvalChain.approver', 'firstName lastName email employeeId digitalSignature')
    .populate('approvedByUser', 'firstName lastName email employeeId digitalSignature')
    .populate('rejectedByUser', 'firstName lastName email employeeId digitalSignature')
    .populate('workflowHistory.changedBy', 'firstName lastName email employeeId digitalSignature');
  res.json({ success: true, message: 'Payment settlement rejected', data: populated });
});

// @desc    Create new payment settlement
// @route   POST /api/payment-settlements
// @access  Private (Admin)
const createPaymentSettlement = asyncHandler(async (req, res) => {
  try {
    const settlementData = {
      ...req.body,
      createdBy: getActorId(req)
    };
    delete settlementData.approvalChain;
    delete settlementData.approvalStatus;
    delete settlementData.approvedByUser;
    delete settlementData.approvedAt;
    delete settlementData.rejectedByUser;
    delete settlementData.rejectedAt;
    delete settlementData.rejectionReason;
    settlementData.draftApproverIds = uniqueApproverIds(normalizeApproverIds(req.body.draftApproverIds)).slice(0, 2);
    if (settlementData.draftApproverIds.length) {
      const approverCheck = await assertUtilityBillApproversEligible(settlementData.draftApproverIds);
      if (!approverCheck.ok) {
        return res.status(400).json({ success: false, message: approverCheck.message });
      }
    }

    // Handle file attachments if any
    if (req.files && req.files.length > 0) {
      settlementData.attachments = req.files.map(file => ({
        fileName: file.filename,
        originalName: file.originalname,
        filePath: file.path,
        fileSize: file.size,
        mimeType: file.mimetype,
        uploadedAt: new Date()
      }));
    }

    const settlement = new PaymentSettlement(settlementData);
    await settlement.save();

    // Populate the created settlement
    await settlement.populate([
      { path: 'createdBy', select: 'firstName lastName email employeeId digitalSignature' },
      { path: 'draftApproverIds', select: 'firstName lastName email employeeId digitalSignature' }
    ]);

    res.status(201).json({
      success: true,
      message: 'Payment settlement created successfully',
      data: settlement
    });
  } catch (error) {
    // Handle validation errors
    if (error.name === 'ValidationError') {
      const errors = Object.values(error.errors).map(err => ({
        field: err.path,
        message: err.message
      }));
      
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors
      });
    }

    res.status(500).json({
      success: false,
      message: 'Failed to create payment settlement',
      error: error.message
    });
  }
});

// @desc    Update payment settlement
// @route   PUT /api/payment-settlements/:id
// @access  Private (Admin)
const updatePaymentSettlement = asyncHandler(async (req, res) => {
  try {
    const existingSettlement = await PaymentSettlement.findById(req.params.id)
      .select('approvalStatus workflowStatus')
      .lean();
    if (!existingSettlement) {
      return res.status(404).json({
        success: false,
        message: 'Payment settlement not found'
      });
    }
    if (
      existingSettlement.approvalStatus === 'Approved' &&
      isWorkflowAuditBlockingEditStatus(existingSettlement.workflowStatus)
    ) {
      return res.status(400).json({
        success: false,
        message: 'This settlement is with audit and cannot be edited until it is returned for correction.'
      });
    }

    const updateData = {
      ...req.body,
      updatedBy: getActorId(req)
    };
    delete updateData.approvalChain;
    delete updateData.approvalStatus;
    delete updateData.approvedByUser;
    delete updateData.approvedAt;
    delete updateData.rejectedByUser;
    delete updateData.rejectedAt;
    delete updateData.rejectionReason;
    if (req.body.draftApproverIds !== undefined) {
      updateData.draftApproverIds = uniqueApproverIds(normalizeApproverIds(req.body.draftApproverIds)).slice(0, 2);
      if (updateData.draftApproverIds.length) {
        const approverCheck = await assertUtilityBillApproversEligible(updateData.draftApproverIds);
        if (!approverCheck.ok) {
          return res.status(400).json({ success: false, message: approverCheck.message });
        }
      }
    }

    // Handle file attachments if any
    if (req.files && req.files.length > 0) {
      const newAttachments = req.files.map(file => ({
        fileName: file.filename,
        originalName: file.originalname,
        filePath: file.path,
        fileSize: file.size,
        mimeType: file.mimetype,
        uploadedAt: new Date()
      }));

      // Merge with latest attachments from DB (full document)
      const docForAttachments = await PaymentSettlement.findById(req.params.id);
      if (docForAttachments) {
        updateData.attachments = [...(docForAttachments.attachments || []), ...newAttachments];
      } else {
        updateData.attachments = newAttachments;
      }
    }

    const settlement = await PaymentSettlement.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true, runValidators: true }
    )
      .populate('createdBy', 'firstName lastName email employeeId digitalSignature')
      .populate('updatedBy', 'firstName lastName email employeeId digitalSignature')
      .populate('approvalChain.approver', 'firstName lastName email employeeId digitalSignature')
      .populate('draftApproverIds', 'firstName lastName email employeeId digitalSignature');

    if (!settlement) {
      return res.status(404).json({
        success: false,
        message: 'Payment settlement not found'
      });
    }

    res.json({
      success: true,
      message: 'Payment settlement updated successfully',
      data: settlement
    });
  } catch (error) {
    // Handle validation errors
    if (error.name === 'ValidationError') {
      const errors = Object.values(error.errors).map(err => ({
        field: err.path,
        message: err.message
      }));
      
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors
      });
    }

    res.status(500).json({
      success: false,
      message: 'Failed to update payment settlement',
      error: error.message
    });
  }
});

// @desc    Delete payment settlement
// @route   DELETE /api/payment-settlements/:id
// @access  Private (Admin)
const deletePaymentSettlement = asyncHandler(async (req, res) => {
  try {
    const settlement = await PaymentSettlement.findByIdAndDelete(req.params.id);

    if (!settlement) {
      return res.status(404).json({
        success: false,
        message: 'Payment settlement not found'
      });
    }

    res.json({
      success: true,
      message: 'Payment settlement deleted successfully',
      data: { id: req.params.id }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to delete payment settlement',
      error: error.message
    });
  }
});

// @desc    Update settlement status (legacy)
// @route   PATCH /api/payment-settlements/:id/status
// @access  Private (Admin)
const updateSettlementStatus = asyncHandler(async (req, res) => {
  try {
    const { status } = req.body;

    if (!status) {
      return res.status(400).json({
        success: false,
        message: 'Status is required'
      });
    }

    const validStatuses = ['Draft', 'Submitted', 'Approved', 'Rejected', 'Paid'];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid status'
      });
    }

    const settlement = await PaymentSettlement.findByIdAndUpdate(
      req.params.id,
      { 
        status,
        updatedBy: req.user.id
      },
      { new: true, runValidators: true }
    )
      .populate('createdBy', 'firstName lastName email')
      .populate('updatedBy', 'firstName lastName email');

    if (!settlement) {
      return res.status(404).json({
        success: false,
        message: 'Payment settlement not found'
      });
    }

    res.json({
      success: true,
      message: 'Payment settlement status updated successfully',
      data: settlement
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to update settlement status',
      error: error.message
    });
  }
});

// @desc    Update workflow status
// @route   PATCH /api/payment-settlements/:id/workflow-status
// @access  Private (Admin)
const updateWorkflowStatus = asyncHandler(async (req, res) => {
  try {
    // Accept workflowStatus (canonical) or legacy/client alias `status`
    const workflowStatus = req.body.workflowStatus || req.body.status;
    const { comments, digitalSignature, observations } = req.body;

    if (!workflowStatus) {
      return res.status(400).json({
        success: false,
        message: 'Workflow status is required'
      });
    }

    // Validate base workflow status (extract base if it's an approved/rejected with source)
    const baseStatus = getBaseWorkflowStatus(workflowStatus);
    const validStatuses = getAllWorkflowStatuses();
    if (!validStatuses.includes(baseStatus)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid workflow status'
      });
    }

    const settlement = await PaymentSettlement.findById(req.params.id)
      .populate('workflowHistory.changedBy', 'firstName lastName email');
    if (!settlement) {
      return res.status(404).json({
        success: false,
        message: 'Payment settlement not found'
      });
    }

    const wasReturnedFromAudit = settlement.workflowStatus === 'Returned from Audit';

    // Check if user has permission to change status from current status
    const userRole = req.user.role;
    const userEmail = req.user.email;
    const userWorkflowStatus = getWorkflowStatusForUserAndRole(userEmail, userRole);
    
    // Extract base status for comparison (handles "Approved (from ...)" format)
    const currentBaseStatus = getBaseWorkflowStatus(settlement.workflowStatus);
    const sourceStatus = getSourceStatus(settlement.workflowStatus);
    
    // If user is assigned to a specific status, check if they can modify this document
    if (userWorkflowStatus) {
      // Allow if:
      // 1. Document is currently in their assigned status, OR
      // 2. Document was approved/rejected from their assigned status (source status matches), OR
      // 3. User approved/rejected it from their assigned status (check workflow history)
      const isCurrentlyAssigned = currentBaseStatus === userWorkflowStatus;
      const wasApprovedFromAssigned = sourceStatus === userWorkflowStatus && 
                                      (currentBaseStatus === 'Approved' || currentBaseStatus === 'Rejected');
      
      // Check workflow history to see if user approved/rejected from their assigned status
      let userProcessedFromAssigned = false;
      if (settlement.workflowHistory && settlement.workflowHistory.length > 0) {
        const lastAction = settlement.workflowHistory[settlement.workflowHistory.length - 1];
        if (lastAction) {
          const changedByEmail = lastAction.changedBy?.email || 
                                (typeof lastAction.changedBy === 'string' ? lastAction.changedBy : null);
          if (changedByEmail?.toLowerCase() === userEmail?.toLowerCase() &&
              lastAction.fromStatus === userWorkflowStatus &&
              (lastAction.toStatus === 'Approved' || lastAction.toStatus === 'Rejected')) {
            userProcessedFromAssigned = true;
          }
        }
      }
      
      if (!isCurrentlyAssigned && !wasApprovedFromAssigned && !userProcessedFromAssigned) {
        return res.status(403).json({
          success: false,
          message: 'You can only modify documents assigned to you'
        });
      }
    }

    // Validate status transition (use base status for validation)
    if (settlement.workflowStatus && !isValidStatusTransition(currentBaseStatus, baseStatus)) {
      return res.status(400).json({
        success: false,
        message: `Invalid status transition from ${settlement.workflowStatus} to ${workflowStatus}`
      });
    }

    // Handle answers to observations when resubmitting from "Returned from Audit"
    if (settlement.workflowStatus === 'Returned from Audit' && workflowStatus === 'Send to Audit') {
      const { observationAnswers } = req.body; // Array of { observationId, answer }
      
      if (observationAnswers && Array.isArray(observationAnswers) && settlement.observations) {
        observationAnswers.forEach(({ observationId, answer }) => {
          const observation = settlement.observations.id(observationId);
          if (observation && answer && answer.trim()) {
            observation.answer = answer.trim();
            observation.answeredBy = req.user.id;
            observation.answeredAt = new Date();
            observation.resolved = true;
          }
        });
      }
    }

    // Build final comments with observations and digital signature if provided
    let finalComments = comments || '';
    if (observations && Array.isArray(observations) && observations.length > 0) {
      const observationTexts = observations.map((obs, idx) => 
        `Observation ${idx + 1} (${obs.severity || 'medium'}): ${obs.observation}`
      ).join('; ');
      finalComments = finalComments ? `${finalComments}. Observations: ${observationTexts}` : `Observations: ${observationTexts}`;
    }
    
    // Include observation answers in comments when resubmitting
    if (settlement.observations && settlement.observations.length > 0) {
      const answeredObservations = settlement.observations.filter(obs => obs.answer && obs.resolved);
      if (answeredObservations.length > 0) {
        const answerTexts = answeredObservations.map((obs, idx) => 
          `Observation ${idx + 1} Answer: ${obs.answer}`
        ).join('; ');
        finalComments = finalComments ? `${finalComments}. ${answerTexts}` : answerTexts;
      }
    }
    
    if (digitalSignature) {
      finalComments = finalComments ? `${finalComments} [Digital Signature: ${digitalSignature}]` : `[Digital Signature: ${digitalSignature}]`;
    }
    
    // Add to workflow history
    const historyEntry = {
      fromStatus: settlement.workflowStatus || 'Draft',
      toStatus: workflowStatus,
      changedBy: req.user.id,
      changedAt: new Date(),
      comments: finalComments || '',
      digitalSignature: digitalSignature || undefined
    };

    // Update settlement
    settlement.workflowStatus = workflowStatus;
    settlement.workflowHistory = settlement.workflowHistory || [];
    settlement.workflowHistory.push(historyEntry);
    settlement.updatedBy = req.user.id;

    await settlement.save();

    if (wasReturnedFromAudit && workflowStatus === 'Send to Audit') {
      await notifyAuditQueue({ actorId: req.user.id, settlement });
    }

    // Realtime notification on forward-to-CEO transition (CEO Secretariat / CEO queue)
    if (workflowStatus === 'Forwarded to CEO') {
      const recipientIds = await getUserIdsByRoles(['higher_management', 'admin', 'super_admin', 'developer']);
      if (recipientIds.length) {
        await createAndEmitNotification({
          recipientIds,
          title: 'Payment forwarded to CEO',
          message: `Payment settlement ${settlement.referenceNumber || settlement._id} is forwarded to CEO and awaiting approval.`,
          type: 'info',
          category: 'approval',
          priority: 'high',
          actionUrl: '/general/ceo-secretariat/payments',
          createdBy: req.user.id,
          excludeUserId: req.user.id,
          metadata: {
            module: 'general',
            entityId: settlement._id,
            entityType: 'PaymentSettlement',
            queueStage: 'forwarded_to_ceo',
            targetModule: 'general',
            targetTab: 'ceo_payments'
          }
        });
      }
    }

    const updatedSettlement = await PaymentSettlement.findById(req.params.id)
      .populate('createdBy', 'firstName lastName email')
      .populate('updatedBy', 'firstName lastName email')
      .populate('workflowHistory.changedBy', 'firstName lastName email')
      .populate('observations.addedBy', 'firstName lastName email')
      .populate('observations.answeredBy', 'firstName lastName email');

    res.json({
      success: true,
      message: 'Workflow status updated successfully',
      data: updatedSettlement
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to update workflow status',
      error: error.message
    });
  }
});

// @desc    Approve document
// @route   PATCH /api/payment-settlements/:id/approve
// @access  Private (Admin)
const approveDocument = asyncHandler(async (req, res) => {
  try {
    const { digitalSignature } = req.body;
    const comments = req.body.comments || req.body.approvalComments;

    const settlement = await PaymentSettlement.findById(req.params.id);
    if (!settlement) {
      return res.status(404).json({
        success: false,
        message: 'Payment settlement not found'
      });
    }

    // Check if user has permission to approve
    const userRole = req.user.role;
    const userEmail = req.user.email;
    const normalizedRole = String(userRole).toLowerCase().replace(/\s+/g, '_');
    
    // If document is forwarded to Audit Director, allow Audit Director to approve
    if (settlement.workflowStatus === 'Forwarded to Audit Director') {
      if (!canActAsAuditDirector(req.user) && userRole !== 'developer') {
        return res.status(403).json({
          success: false,
          message: 'Only Audit Director can approve documents forwarded to them'
        });
      }
      // Skip sub-role check for Audit Director approving forwarded documents
    } else {
      // For other statuses, check workflow status assignment
      const userWorkflowStatus = getWorkflowStatusForUserAndRole(userEmail, userRole);
      
      // If user is assigned to a specific status, they can only approve documents assigned to them
      if (userWorkflowStatus && settlement.workflowStatus !== userWorkflowStatus) {
        return res.status(403).json({
          success: false,
          message: 'You can only approve documents assigned to you'
        });
      }
    }

    // Check if document can be approved (must be in a "Send to" status, "Forwarded to CEO", or "Forwarded to Audit Director")
    if (!settlement.workflowStatus || 
        (!settlement.workflowStatus.includes('Send to') && 
         settlement.workflowStatus !== 'Forwarded to CEO' && 
         settlement.workflowStatus !== 'Forwarded to Audit Director')) {
      return res.status(400).json({
        success: false,
        message: 'Document must be in a "Send to" status, "Forwarded to CEO", or "Forwarded to Audit Director" status to be approved'
      });
    }

    // Store the source status for display
    const sourceStatus = settlement.workflowStatus;
    
    // Add to workflow history
    const historyEntry = {
      fromStatus: sourceStatus,
      toStatus: 'Approved',
      changedBy: req.user.id,
      changedAt: new Date(),
      comments: comments || (digitalSignature ? `Document approved with digital signature: ${digitalSignature}` : 'Document approved'),
      digitalSignature: digitalSignature || undefined
    };

    // Update settlement - keep it in approved state but don't change workflowStatus yet
    // User will forward it after approval, so we'll update workflowStatus then
    // For now, mark as approved but keep the source status visible
    settlement.workflowStatus = `Approved (from ${sourceStatus})`;
    settlement.status = 'Approved'; // Also update legacy status
    settlement.workflowHistory = settlement.workflowHistory || [];
    settlement.workflowHistory.push(historyEntry);
    settlement.updatedBy = req.user.id;

    await settlement.save();

    // Track if Accounts Payable entry was created
    let accountsPayableCreated = false;
    let accountsPayableId = null;

    // If CEO approved (from "Forwarded to CEO"), create Accounts Payable entry
    if (sourceStatus === 'Forwarded to CEO') {
      try {
        // Check if Accounts Payable entry already exists for this settlement
        const existingAP = await AccountsPayable.findOne({ referenceId: settlement._id });
        if (!existingAP) {
          // Parse amount - handle string format like "PKR 50,000" or just "50000"
          const amountStr = settlement.grandTotal || settlement.amount || '0';
          const numericAmount = parseFloat(amountStr.toString().replace(/[^\d.-]/g, '')) || 0;
          
          if (numericAmount > 0) {
            // Generate bill number from settlement reference number or ID
            let billNumber = settlement.referenceNumber || `PS-${settlement._id.toString().slice(-8)}`;
            
            // Check if bill number already exists and make it unique if needed
            const existingBill = await AccountsPayable.findOne({ billNumber });
            if (existingBill) {
              billNumber = `${billNumber}-${Date.now().toString().slice(-6)}`;
            }
            
            // Always use today's date as billDate for Accounts Payable entries created from CEO approvals
            // This ensures they appear in the default date filter range (current month)
            const billDate = new Date();
            billDate.setHours(0, 0, 0, 0);
            
            // Calculate due date (30 days from bill date)
            const dueDate = new Date(billDate);
            dueDate.setDate(dueDate.getDate() + 30);

            // Map department to valid enum values
            const mapDepartment = (dept) => {
              if (!dept) return 'general';
              const deptLower = dept.toLowerCase().trim();
              const validDepartments = ['hr', 'admin', 'procurement', 'sales', 'finance', 'audit', 'general'];
              return validDepartments.find(valid => deptLower === valid || deptLower.includes(valid)) || 'general';
            };

            // Create Accounts Payable entry using FinanceHelper (same pattern as REF-FINAL-001: bill + lineItems + GL)
            const apEntry = await FinanceHelper.createAPFromBill({
              vendorName: settlement.toWhomPaid || settlement.subsidiaryName || 'Unknown Vendor',
              vendorEmail: '',
              vendorId: null,
              billNumber,
              billDate,
              dueDate,
              amount: numericAmount,
              department: mapDepartment(settlement.fromDepartment),
              module: 'general',
              referenceId: settlement._id,
              referenceType: 'manual',
              lineDescription: `Settlement ${settlement.referenceNumber || billNumber}`,
              createdBy: req.user.id
            });
            
            accountsPayableCreated = true;
            accountsPayableId = apEntry._id;
          }
        }
      } catch (apError) {
        // Log error but don't fail the approval
        console.error('Error creating Accounts Payable entry:', apError.message);
        // Continue with approval even if AP creation fails
      }
    }

    const updatedSettlement = await PaymentSettlement.findById(req.params.id)
      .populate('createdBy', 'firstName lastName email')
      .populate('updatedBy', 'firstName lastName email')
      .populate('workflowHistory.changedBy', 'firstName lastName email');

    res.json({
      success: true,
      message: 'Document approved successfully',
      data: updatedSettlement,
      accountsPayableCreated,
      accountsPayableId
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to approve document',
      error: error.message
    });
  }
});

// @desc    Reject document
// @route   PATCH /api/payment-settlements/:id/reject
// @access  Private (Admin)
const rejectDocument = asyncHandler(async (req, res) => {
  try {
    const { digitalSignature, observations } = req.body;
    const comments = req.body.comments || req.body.rejectionComments || req.body.approvalComments;

    if (!comments || comments.trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'Comments are required when rejecting a document'
      });
    }

    const settlement = await PaymentSettlement.findById(req.params.id);
    if (!settlement) {
      return res.status(404).json({
        success: false,
        message: 'Payment settlement not found'
      });
    }

    // Check if user has permission to reject
    const userRole = req.user.role;
    const userEmail = req.user.email;
    const userWorkflowStatus = getWorkflowStatusForUserAndRole(userEmail, userRole);
    
    // If user is assigned to a specific status, they can only reject documents assigned to them
    if (userWorkflowStatus && settlement.workflowStatus !== userWorkflowStatus) {
      return res.status(403).json({
        success: false,
        message: 'You can only reject documents assigned to you'
      });
    }

    // Check if document can be rejected (must be in a "Send to" status or "Forwarded to CEO")
    if (!settlement.workflowStatus || (!settlement.workflowStatus.includes('Send to') && settlement.workflowStatus !== 'Forwarded to CEO')) {
      return res.status(400).json({
        success: false,
        message: 'Document must be in a "Send to" status or "Forwarded to CEO" status to be rejected'
      });
    }

    // Store the source status for display
    const sourceStatus = settlement.workflowStatus;
    
    // Build comments with observations if provided
    let finalComments = comments || 'Document rejected';
    if (observations && Array.isArray(observations) && observations.length > 0) {
      const observationTexts = observations.map((obs, idx) => 
        `Observation ${idx + 1} (${obs.severity || 'medium'}): ${obs.observation}`
      ).join('; ');
      finalComments = `${finalComments}. Observations: ${observationTexts}`;
    }
    if (digitalSignature) {
      finalComments = `${finalComments} [Digital Signature: ${digitalSignature}]`;
    }
    
    // Add to workflow history
    const historyEntry = {
      fromStatus: sourceStatus,
      toStatus: 'Rejected',
      changedBy: req.user.id,
      changedAt: new Date(),
      comments: finalComments,
      digitalSignature: digitalSignature || undefined
    };

    // Update settlement with source status included
    settlement.workflowStatus = `Rejected (from ${sourceStatus})`;
    settlement.status = 'Rejected'; // Also update legacy status
    settlement.workflowHistory = settlement.workflowHistory || [];
    settlement.workflowHistory.push(historyEntry);
    settlement.updatedBy = req.user.id;

    await settlement.save();

    const updatedSettlement = await PaymentSettlement.findById(req.params.id)
      .populate('createdBy', 'firstName lastName email')
      .populate('updatedBy', 'firstName lastName email')
      .populate('workflowHistory.changedBy', 'firstName lastName email');

    res.json({
      success: true,
      message: 'Document rejected successfully',
      data: updatedSettlement
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to reject document',
      error: error.message
    });
  }
});

// @desc    Get settlement statistics
// @route   GET /api/payment-settlements/stats
// @access  Private (Admin)
const getSettlementStats = asyncHandler(async (req, res) => {
  try {
    const stats = await PaymentSettlement.aggregate([
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 }
        }
      }
    ]);

    const totalSettlements = await PaymentSettlement.countDocuments();
    const recentSettlements = await PaymentSettlement.countDocuments({
      createdAt: { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) }
    });

    const statusStats = stats.reduce((acc, stat) => {
      acc[stat._id] = stat.count;
      return acc;
    }, {});

    res.json({
      success: true,
      data: {
        total: totalSettlements,
        recent: recentSettlements,
        byStatus: statusStats
      }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch settlement statistics',
      error: error.message
    });
  }
});

// @desc    Delete attachment from payment settlement
// @route   DELETE /api/payment-settlements/:id/attachments/:attachmentId
// @access  Private (Admin)
const deleteAttachment = asyncHandler(async (req, res) => {
  try {
    const { id, attachmentId } = req.params;

    const settlement = await PaymentSettlement.findById(id);
    if (!settlement) {
      return res.status(404).json({
        success: false,
        message: 'Payment settlement not found'
      });
    }

    const attachment = settlement.attachments.id(attachmentId);
    if (!attachment) {
      return res.status(404).json({
        success: false,
        message: 'Attachment not found'
      });
    }

    // Delete file from filesystem
    try {
      if (fs.existsSync(attachment.filePath)) {
        fs.unlinkSync(attachment.filePath);
      }
    } catch (fileError) {
      // File deletion failed silently
    }

    // Remove attachment from array
    settlement.attachments.pull(attachmentId);
    await settlement.save();

    res.json({
      success: true,
      message: 'Attachment deleted successfully'
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Error deleting attachment',
      error: error.message
    });
  }
});

module.exports = {
  getPaymentSettlements,
  getPaymentSettlement,
  getApproverCandidates,
  submitPaymentSettlement,
  approveSettlementAuthority,
  rejectSettlementAuthority,
  createPaymentSettlement,
  updatePaymentSettlement,
  deletePaymentSettlement,
  updateSettlementStatus,
  updateWorkflowStatus,
  approveDocument,
  rejectDocument,
  getSettlementStats,
  deleteAttachment,
  upload
};

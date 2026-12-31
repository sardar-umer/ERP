const express = require('express');
const { authorize } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const JobPosting = require('../models/hr/JobPosting');
const Application = require('../models/hr/Application');
const Department = require('../models/hr/Department');
const Position = require('../models/hr/Position');
const Location = require('../models/hr/Location');
const LinkedInService = require('../services/linkedInService');

const router = express.Router();

/** Post a published job that is not on LinkedIn yet, and keep the result on the job */
const postOnLinkedIn = async (id) => {
  const load = () => JobPosting.findById(id)
    .populate('department', 'name')
    .populate('position', 'title')
    .populate('location', 'name');
  const claimed = await JobPosting.updateOne(
    {
      _id: id,
      status: 'published',
      linkedInPostId: { $in: [null, ''] },
      $or: [{ linkedInPostingAt: null }, { linkedInPostingAt: { $lt: new Date(Date.now() - 2 * 60 * 1000) } }]
    },
    { $set: { linkedInPostingAt: new Date() } }
  );
  if (!claimed.modifiedCount) {
    return { jobPosting: await load(), linkedIn: { success: false, message: 'the job is not published, is already on LinkedIn, or is being posted right now' } };
  }
  const linkedIn = await LinkedInService.postJob(await load());
  await JobPosting.updateOne({ _id: id }, linkedIn.success
    ? {
      $set: { linkedInPostId: linkedIn.postId, linkedInPostUrl: linkedIn.postUrl, linkedInPostedAt: new Date() },
      $unset: { linkedInError: 1, linkedInPostingAt: 1 }
    }
    : { ...(linkedIn.notConnected ? {} : { $set: { linkedInError: linkedIn.message } }), $unset: { linkedInPostingAt: 1 } });
  return { jobPosting: await load(), linkedIn };
};

// @route   /api/job-postings/linkedin/*
// @desc    The LinkedIn profile published jobs are posted on: status, connect, disconnect
// @access  Private (HR and Admin)
router.get('/linkedin/status', authorize('admin', 'hr_manager'), asyncHandler(async (req, res) => {
  res.json({ success: true, data: await LinkedInService.getStatus(req.user) });
}));

router.get('/linkedin/login-url', authorize('admin', 'hr_manager'), asyncHandler(async (req, res) => {
  res.json({ success: true, data: { url: await LinkedInService.getAuthorizationUrl(req.user) } });
}));

router.post('/linkedin/connect', authorize('admin', 'hr_manager'), asyncHandler(async (req, res) => {
  await LinkedInService.connect({ code: req.body.code, state: req.body.state, user: req.user });
  res.json({ success: true, message: 'LinkedIn connected', data: await LinkedInService.getStatus(req.user) });
}));

router.post('/linkedin/disconnect', authorize('admin', 'hr_manager'), asyncHandler(async (req, res) => {
  await LinkedInService.disconnect(req.user);
  res.json({ success: true, message: 'LinkedIn disconnected', data: await LinkedInService.getStatus(req.user) });
}));

// @route   GET /api/job-postings
// @desc    Get all job postings with pagination and filters
// @access  Private (HR and Admin)
router.get('/', 
  authorize('admin', 'hr_manager'), 
  asyncHandler(async (req, res) => {
    const {
      page = 1,
      limit = 10,
      status,
      department,
      position,
      employmentType,
      experienceLevel,
      search
    } = req.query;

    const filter = {};

    if (status) filter.status = status;
    if (department) filter.department = department;
    if (position) filter.position = position;
    if (employmentType) filter.employmentType = employmentType;
    if (experienceLevel) filter.experienceLevel = experienceLevel;
    if (search) {
      filter.$or = [
        { jobCode: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } },
        { qualificationExperience: { $regex: search, $options: 'i' } }
      ];
    }

    const options = {
      page: parseInt(page),
      limit: parseInt(limit),
      sort: { createdAt: -1 },
      populate: [
        { path: 'department', select: 'name' },
        { path: 'position', select: 'title' },
        { path: 'location', select: 'name' },
        { path: 'project', select: 'name' },
        { path: 'createdBy', select: 'firstName lastName' },
        { path: 'approvedBy', select: 'firstName lastName' }
      ]
    };

    const jobPostings = await JobPosting.paginate(filter, options);

    res.json({
      success: true,
      data: jobPostings
    });
  })
);

// @route   GET /api/job-postings/:id
// @desc    Get job posting by ID
// @access  Private (HR and Admin)
router.get('/:id', 
  authorize('admin', 'hr_manager'), 
  asyncHandler(async (req, res) => {
    const jobPosting = await JobPosting.findById(req.params.id)
      .populate('department', 'name')
      .populate('position', 'title')
      .populate('location', 'name')
      .populate('project', 'name')
      .populate('createdBy', 'firstName lastName')
      .populate('approvedBy', 'firstName lastName');

    if (!jobPosting) {
      return res.status(404).json({
        success: false,
        message: 'Job posting not found'
      });
    }

    res.json({
      success: true,
      data: jobPosting
    });
  })
);



// @route   POST /api/job-postings
// @desc    Create new job posting
// @access  Private (HR and Admin)
router.post('/', 
  authorize('admin', 'hr_manager'), 
  asyncHandler(async (req, res) => {
    const {
      department,
      position,
      location,
      project,
      description,
      responsibilities,
      qualificationExperience,
      employmentType,
      experienceLevel,
      educationLevel,
      applicationDeadline,
      positionsAvailable,
      tags,
      keywords
    } = req.body;

    // Validate required fields
    if (!department || !position || !description ||
        !responsibilities || !qualificationExperience || !experienceLevel || !educationLevel ||
        !applicationDeadline) {
      return res.status(400).json({
        success: false,
        message: 'All required fields must be provided'
      });
    }

    // Validate salary range only when provided
    if (req.body.salaryRange && req.body.salaryRange.min != null && req.body.salaryRange.max != null && req.body.salaryRange.min >= req.body.salaryRange.max) {
      return res.status(400).json({
        success: false,
        message: 'Minimum salary must be less than maximum salary'
      });
    }

    // Validate application deadline
    if (new Date(applicationDeadline) <= new Date()) {
      return res.status(400).json({
        success: false,
        message: 'Application deadline must be in the future'
      });
    }

    const jobPosting = new JobPosting({
      department,
      position,
      location,
      project,
      description,
      responsibilities,
      qualificationExperience,
      employmentType: employmentType || 'full_time',
      experienceLevel,
      educationLevel,
      salaryRange: req.body.salaryRange,
      benefits: req.body.benefits || [],
      applicationDeadline,
      positionsAvailable: positionsAvailable || 1,
      tags: tags || [],
      keywords: keywords || [],
      createdBy: req.user._id
    });

    await jobPosting.save();

    res.status(201).json({
      success: true,
      message: 'Job posting created successfully',
      data: jobPosting
    });
  })
);

// @route   PUT /api/job-postings/:id
// @desc    Update job posting
// @access  Private (HR and Admin)
router.put('/:id', 
  authorize('admin', 'hr_manager'), 
  asyncHandler(async (req, res) => {
    const jobPosting = await JobPosting.findById(req.params.id);

    if (!jobPosting) {
      return res.status(404).json({
        success: false,
        message: 'Job posting not found'
      });
    }

    // Only allow updates if job posting is in draft status
    if (jobPosting.status !== 'draft') {
      return res.status(400).json({
        success: false,
        message: 'Cannot update job posting that is not in draft status'
      });
    }

    const updatedJobPosting = await JobPosting.findByIdAndUpdate(
      req.params.id,
      { ...req.body, updatedBy: req.user._id },
      { new: true, runValidators: true }
    ).populate('department', 'name')
     .populate('position', 'title')
     .populate('location', 'name')
     .populate('project', 'name')
     .populate('createdBy', 'firstName lastName')
     .populate('approvedBy', 'firstName lastName');

    res.json({
      success: true,
      message: 'Job posting updated successfully',
      data: updatedJobPosting
    });
  })
);

// @route   PUT /api/job-postings/:id/publish
// @desc    Publish job posting
// @access  Private (HR and Admin)
router.put('/:id/publish', 
  authorize('admin', 'hr_manager'), 
  asyncHandler(async (req, res) => {
    // Draft → published in one step, so two clicks never publish (and post) twice
    const now = new Date();
    const published = await JobPosting.findOneAndUpdate(
      { _id: req.params.id, status: 'draft' },
      { $set: { status: 'published', publishedAt: now, approvedBy: req.user._id, approvedAt: now } }
    );
    if (!published) {
      const exists = await JobPosting.exists({ _id: req.params.id });
      return res.status(exists ? 400 : 404).json({
        success: false,
        message: exists ? 'Only draft job postings can be published' : 'Job posting not found'
      });
    }

    const { jobPosting, linkedIn } = await postOnLinkedIn(req.params.id);
    let message = 'Job posting published successfully';
    if (linkedIn.success) message += ' and posted to LinkedIn';
    else if (!linkedIn.notConnected) message += `, but not posted to LinkedIn: ${linkedIn.message}`;

    res.json({ success: true, message, data: jobPosting, linkedIn });
  })
);

// @route   POST /api/job-postings/:id/linkedin
// @desc    Post again: a published job that is not on LinkedIn yet
// @access  Private (HR and Admin)
router.post('/:id/linkedin',
  authorize('admin', 'hr_manager'),
  asyncHandler(async (req, res) => {
    const { jobPosting, linkedIn } = await postOnLinkedIn(req.params.id);
    if (!linkedIn.success) {
      return res.status(400).json({ success: false, message: `Not posted to LinkedIn: ${linkedIn.message}` });
    }
    res.json({ success: true, message: 'Posted to LinkedIn', data: jobPosting, linkedIn });
  })
);

// @route   PUT /api/job-postings/:id/close
// @desc    Close job posting
// @access  Private (HR and Admin)
router.put('/:id/close', 
  authorize('admin', 'hr_manager'), 
  asyncHandler(async (req, res) => {
    const jobPosting = await JobPosting.findById(req.params.id);

    if (!jobPosting) {
      return res.status(404).json({
        success: false,
        message: 'Job posting not found'
      });
    }

    if (jobPosting.status !== 'published') {
      return res.status(400).json({
        success: false,
        message: 'Only published job postings can be closed'
      });
    }

    jobPosting.status = 'closed';
    jobPosting.closedAt = new Date();
    await jobPosting.save();

    res.json({
      success: true,
      message: 'Job posting closed successfully',
      data: jobPosting
    });
  })
);

// @route   PUT /api/job-postings/:id/cancel
// @desc    Cancel job posting
// @access  Private (HR and Admin)
router.put('/:id/cancel', 
  authorize('admin', 'hr_manager'), 
  asyncHandler(async (req, res) => {
    const jobPosting = await JobPosting.findById(req.params.id);

    if (!jobPosting) {
      return res.status(404).json({
        success: false,
        message: 'Job posting not found'
      });
    }

    if (jobPosting.status === 'closed' || jobPosting.status === 'cancelled') {
      return res.status(400).json({
        success: false,
        message: 'Job posting is already closed or cancelled'
      });
    }

    jobPosting.status = 'cancelled';
    jobPosting.closedAt = new Date();
    await jobPosting.save();

    res.json({
      success: true,
      message: 'Job posting cancelled successfully',
      data: jobPosting
    });
  })
);

// @route   DELETE /api/job-postings/:id
// @desc    Delete job posting
// @access  Private (HR and Admin)
router.delete('/:id', 
  authorize('admin', 'hr_manager'), 
  asyncHandler(async (req, res) => {
    const jobPosting = await JobPosting.findById(req.params.id);

    if (!jobPosting) {
      return res.status(404).json({
        success: false,
        message: 'Job posting not found'
      });
    }

    // Check if job posting has applications and delete them
    const applicationCount = await Application.countDocuments({ jobPosting: req.params.id });
    if (applicationCount > 0) {
      console.log(`Warning: Deleting job posting with ${applicationCount} applications`);
      // Delete all related applications
      await Application.deleteMany({ jobPosting: req.params.id });
      console.log(`Deleted ${applicationCount} related applications`);
    }

    await JobPosting.findByIdAndDelete(req.params.id);

    res.json({
      success: true,
      message: 'Job posting deleted successfully'
    });
  })
);

// @route   GET /api/job-postings/stats/overview
// @desc    Get job posting statistics
// @access  Private (HR and Admin)
router.get('/stats/overview', 
  authorize('admin', 'hr_manager'), 
  asyncHandler(async (req, res) => {
    const stats = await JobPosting.aggregate([
      {
        $group: {
          _id: null,
          totalJobPostings: { $sum: 1 },
          publishedJobPostings: {
            $sum: { $cond: [{ $eq: ['$status', 'published'] }, 1, 0] }
          },
          draftJobPostings: {
            $sum: { $cond: [{ $eq: ['$status', 'draft'] }, 1, 0] }
          },
          closedJobPostings: {
            $sum: { $cond: [{ $eq: ['$status', 'closed'] }, 1, 0] }
          },
          cancelledJobPostings: {
            $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] }
          },
          totalViews: { $sum: '$views' },
          totalApplications: { $sum: '$applications' }
        }
      }
    ]);

    // Get job postings by department
    const departmentStats = await JobPosting.aggregate([
      {
        $lookup: {
          from: 'departments',
          localField: 'department',
          foreignField: '_id',
          as: 'departmentInfo'
        }
      },
      {
        $unwind: '$departmentInfo'
      },
      {
        $group: {
          _id: '$departmentInfo.name',
          count: { $sum: 1 },
          published: {
            $sum: { $cond: [{ $eq: ['$status', 'published'] }, 1, 0] }
          }
        }
      },
      {
        $sort: { count: -1 }
      }
    ]);

    // Get job postings by employment type
    const employmentTypeStats = await JobPosting.aggregate([
      {
        $group: {
          _id: '$employmentType',
          count: { $sum: 1 }
        }
      },
      {
        $sort: { count: -1 }
      }
    ]);

    res.json({
      success: true,
      data: {
        overview: stats[0] || {
          totalJobPostings: 0,
          publishedJobPostings: 0,
          draftJobPostings: 0,
          closedJobPostings: 0,
          cancelledJobPostings: 0,
          totalViews: 0,
          totalApplications: 0
        },
        byDepartment: departmentStats,
        byEmploymentType: employmentTypeStats
      }
    });
  })
);

module.exports = router; 
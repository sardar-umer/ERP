const mongoose = require('mongoose');
const mongoosePaginate = require('mongoose-paginate-v2');

const jobPostingSchema = new mongoose.Schema({
  // Basic Information
  jobCode: {
    type: String,
    required: false,
    unique: true,
    trim: true
  },
  department: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Department',
    required: true
  },
  position: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Position',
    required: true
  },
  location: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Location'
  },
  project: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Project'
  },
  
  // Job Details
  description: {
    type: String,
    required: true
  },
  responsibilities: {
    type: String,
    required: true
  },
  qualificationExperience: {
    type: String,
    required: true
  },
  
  // Employment Details
  employmentType: {
    type: String,
    enum: ['full_time', 'part_time', 'contract', 'internship', 'temporary'],
    default: 'full_time'
  },
  experienceLevel: {
    type: String,
    enum: ['entry', 'junior', 'mid', 'senior', 'lead', 'manager', 'director', 'executive'],
    required: true
  },
  educationLevel: {
    type: String,
    enum: ['high_school', 'diploma', 'bachelors', 'masters', 'phd', 'other'],
    required: true
  },
  
  // Compensation
  salaryRange: {
    min: {
      type: Number,
      required: false
    },
    max: {
      type: Number,
      required: false
    },
    currency: {
      type: String,
      default: 'PKR'
    }
  },
  benefits: [{
    type: String
  }],
  
  // Application Details
  applicationDeadline: {
    type: Date,
    required: true
  },
  positionsAvailable: {
    type: Number,
    default: 1,
    min: 1
  },
  
  // Status and Workflow
  status: {
    type: String,
    enum: ['draft', 'published', 'closed', 'cancelled'],
    default: 'draft'
  },
  isActive: {
    type: Boolean,
    default: true
  },
  
  // Metadata
  tags: [{
    type: String,
    trim: true
  }],
  keywords: [{
    type: String,
    trim: true
  }],
  
  // Audit Trail
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  approvedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  approvedAt: Date,
  publishedAt: Date,
  closedAt: Date,
  
  // Statistics
  views: {
    type: Number,
    default: 0
  },
  applications: {
    type: Number,
    default: 0
  },
  
  // LinkedIn Integration
  linkedInPostId: {
    type: String,
    trim: true
  },
  linkedInPostedAt: Date,
  linkedInPostUrl: {
    type: String,
    trim: true
  },
  linkedInError: String, // why the last try failed
  linkedInPostingAt: Date, // set while a post is being sent, so two clicks never post twice
  
  // Affiliate Link System
  affiliateCode: {
    type: String,
    unique: true,
    trim: true
  },
  applicationLink: {
    type: String,
    trim: true
  },
  
  // Timestamps
  createdAt: {
    type: Date,
    default: Date.now
  },
  updatedAt: {
    type: Date,
    default: Date.now
  }
}, {
  timestamps: true
});

// Virtual for formatted salary range
jobPostingSchema.virtual('formattedSalaryRange').get(function() {
  if (!this.salaryRange || this.salaryRange.min == null || this.salaryRange.max == null) {
    return 'Not specified';
  }
  const formatter = new Intl.NumberFormat('en-PK', {
    style: 'currency',
    currency: this.salaryRange.currency || 'PKR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  });
  
  return `${formatter.format(this.salaryRange.min)} - ${formatter.format(this.salaryRange.max)}`;
});

// Backward compatibility virtuals for legacy consumers.
jobPostingSchema.virtual('title').get(function() {
  if (this.populated('position') && this.position && this.position.title) {
    return this.position.title;
  }
  return '';
});

jobPostingSchema.virtual('requirements').get(function() {
  return this.qualificationExperience || '';
});

jobPostingSchema.virtual('qualifications').get(function() {
  return this.qualificationExperience || '';
});

// Virtual for employment type label
jobPostingSchema.virtual('employmentTypeLabel').get(function() {
  const labels = {
    full_time: 'Full Time',
    part_time: 'Part Time',
    contract: 'Contract',
    internship: 'Internship',
    temporary: 'Temporary'
  };
  return labels[this.employmentType] || this.employmentType;
});

// Virtual for experience level label
jobPostingSchema.virtual('experienceLevelLabel').get(function() {
  const labels = {
    entry: 'Entry Level',
    junior: 'Junior',
    mid: 'Mid Level',
    senior: 'Senior',
    lead: 'Lead',
    manager: 'Manager',
    director: 'Director',
    executive: 'Executive'
  };
  return labels[this.experienceLevel] || this.experienceLevel;
});

// Virtual for education level label
jobPostingSchema.virtual('educationLevelLabel').get(function() {
  const labels = {
    high_school: 'High School',
    diploma: 'Diploma',
    bachelors: 'Bachelor\'s Degree',
    masters: 'Master\'s Degree',
    phd: 'PhD',
    other: 'Other'
  };
  return labels[this.educationLevel] || this.educationLevel;
});

// Virtual for status label
jobPostingSchema.virtual('statusLabel').get(function() {
  const labels = {
    draft: 'Draft',
    published: 'Published',
    closed: 'Closed',
    cancelled: 'Cancelled'
  };
  return labels[this.status] || this.status;
});

// Virtual for days until deadline
jobPostingSchema.virtual('daysUntilDeadline').get(function() {
  const now = new Date();
  const deadline = new Date(this.applicationDeadline);
  const diffTime = deadline - now;
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  return diffDays;
});

// Virtual for deadline status
jobPostingSchema.virtual('deadlineStatus').get(function() {
  const days = this.daysUntilDeadline;
  if (days < 0) return 'expired';
  if (days <= 7) return 'urgent';
  if (days <= 30) return 'soon';
  return 'normal';
});

// Pre-save middleware to update timestamps
jobPostingSchema.pre('save', function(next) {
  this.updatedAt = new Date();
  
  // Auto-generate job code if not provided
  if (!this.jobCode) {
    const year = new Date().getFullYear();
    const random = Math.floor(Math.random() * 1000).toString().padStart(3, '0');
    this.jobCode = `JOB${year}${random}`;
  }
  
  // Auto-generate affiliate code if not provided
  if (!this.affiliateCode) {
    const timestamp = Date.now().toString(36);
    const random = Math.random().toString(36).substring(2, 8);
    this.affiliateCode = `AFF${timestamp}${random}`.toUpperCase();
  }
  
  // Generate application link if not provided
  if (!this.applicationLink) {
    this.applicationLink = `${process.env.FRONTEND_URL || 'http://localhost:3000'}/apply/${this.affiliateCode}`;
  }
  
  next();
});

// Add pagination plugin
jobPostingSchema.plugin(mongoosePaginate);

jobPostingSchema.set('toJSON', { virtuals: true });
jobPostingSchema.set('toObject', { virtuals: true });

module.exports = mongoose.model('JobPosting', jobPostingSchema); 
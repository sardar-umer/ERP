const express = require('express');
const router = express.Router();
const nonEmployeeController = require('../../controllers/hr/nonEmployeeController');
const { authMiddleware, authorize } = require('../../middleware/auth');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    const uploadDir = path.join(__dirname, '../../uploads/non-employee-attachments');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: function (req, file, cb) {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, 'attachment-' + uniqueSuffix + path.extname(file.originalname));
  }
});

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

const upload = multer({
  storage,
  limits: { files: 40, fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (/^employeePhoto_/.test(file.fieldname) && !PHOTO_TYPES.includes(file.mimetype)) {
      return cb(new Error('NOT_A_PHOTO'));
    }
    return cb(null, true);
  }
});

/** Attachments + candidate photos, with a plain message when a file is refused */
const uploadFiles = (req, res, next) => upload.any()(req, res, (err) => {
  if (!err) return next();
  if (err.message === 'NOT_A_PHOTO') {
    return res.status(400).json({ success: false, error: 'Candidate photo must be a JPG, PNG or WEBP image.' });
  }
  if (err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ success: false, error: 'Each file must be 15 MB or smaller.' });
  }
  return next(err);
});

// Ensure user is authenticated
router.use(authMiddleware);

// Routes — supports record-level `attachments`, per-row `employeeAttachments_0`, … and `employeePhoto_0`, …
router.route('/')
  .post(uploadFiles, nonEmployeeController.createRecord)
  .get(nonEmployeeController.getRecords);

// Initiator submits a Draft to HOD HR
router.put('/:id/submit', nonEmployeeController.submitDraft);

// Developer only: change or remove a candidate's photo at any stage
router.route('/:id/employees/:index/photo')
  .put(uploadFiles, nonEmployeeController.updateCandidatePhoto)
  .delete(nonEmployeeController.updateCandidatePhoto);

// CEO Dashboard specific routes
router.get('/ceo-dashboard', nonEmployeeController.getForCEO);
router.put('/:id/approve-ceo', nonEmployeeController.approveByCEO);
router.put('/:id/reject-ceo', nonEmployeeController.rejectByCEO);
router.put('/:id/return-ceo', nonEmployeeController.returnByCEO);

// HOD Approval
router.put('/:id/approve-hod', nonEmployeeController.approveByHOD);
router.put('/:id/reject-hod', nonEmployeeController.rejectByHOD);

// Sr Director Approval
router.put('/:id/approve-sr-director', nonEmployeeController.approveBySrDirector);
router.put('/:id/reject-sr-director', nonEmployeeController.rejectBySrDirector);

// AVP Approval
router.put('/:id/approve-avp', nonEmployeeController.approveByAVP);
router.put('/:id/reject-avp', nonEmployeeController.rejectByAVP);

// Chairman Approval
router.put('/:id/approve-chairman', nonEmployeeController.approveByChairman);
router.put('/:id/reject-chairman', nonEmployeeController.rejectByChairman);

router.route('/:id')
  .get(nonEmployeeController.getRecordById)
  .put(uploadFiles, nonEmployeeController.updateRecord)
  .delete(nonEmployeeController.deleteRecord);

module.exports = router;

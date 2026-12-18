const express = require('express');
const router = express.Router();
const ctrl = require('../../controllers/hr/incrementApprovalController');
const { authMiddleware, authorize } = require('../../middleware/auth');

// Increment Approval (batch, approved like New-Hiring Approval)
router.use(authMiddleware);

router.get('/employee-snapshot/:employeeId', authorize('hr_manager'), ctrl.getEmployeeSnapshot);

router.route('/')
  .get(ctrl.getRecords)
  .post(authorize('hr_manager'), ctrl.createRecord);

router.put('/:id/submit', ctrl.submitDraft);
router.put('/:id/approve', ctrl.approve);
router.put('/:id/return', ctrl.returnToInitiator);
router.put('/:id/reject', ctrl.rejectByCEO);

router.route('/:id')
  .get(ctrl.getRecordById)
  .put(ctrl.updateRecord)
  .delete(ctrl.deleteRecord);

module.exports = router;

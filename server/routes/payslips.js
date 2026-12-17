const express = require('express');
const { generatePayslipPDF } = require('../utils/payslipPdf');
const { payslipPaidDays } = require('../utils/payslipPaidDays');
const { authorize } = require('../middleware/auth');
const { asyncHandler } = require('../middleware/errorHandler');
const Payslip = require('../models/hr/Payslip');
const Employee = require('../models/hr/Employee');
const Attendance = require('../models/hr/Attendance');
const Loan = require('../models/hr/Loan');
const { calculateMonthlyTax } = require('../utils/taxCalculator');

const router = express.Router();

const isProvidentFundEnabledForEmployee = (employee) =>
  employee?.providentFund?.isActive === true;

// @route   GET /api/payslips
// @desc    Get all payslips with pagination and filters
// @access  Private (HR and Admin)
router.get('/', 
  authorize('admin', 'hr_manager'), 
  asyncHandler(async (req, res) => {
    const {
      page = 1,
      limit = 10,
      month,
      year,
      employeeId,
      department,
      status,
      search
    } = req.query;

    const filter = {};

    if (month) filter.month = parseInt(month);
    if (year) filter.year = parseInt(year);
    if (employeeId) filter.employeeId = employeeId;
    if (department) filter.department = department;
    if (status) filter.status = status;
    if (search) {
      filter.$or = [
        { employeeName: { $regex: search, $options: 'i' } },
        { payslipNumber: { $regex: search, $options: 'i' } },
        { employeeId: { $regex: search, $options: 'i' } }
      ];
    }

    const options = {
      page: parseInt(page),
      limit: parseInt(limit),
      sort: { createdAt: -1 },
      populate: [
        { path: 'employee', select: 'employeeId firstName lastName email' },
        { path: 'createdBy', select: 'firstName lastName' },
        { path: 'approvedBy', select: 'firstName lastName' }
      ]
    };

    const payslips = await Payslip.paginate(filter, options);

    res.json({
      success: true,
      data: payslips
    });
  })
);

// @route   GET /api/payslips/:id
// @desc    Get payslip by ID
// @access  Private (HR and Admin)
router.get('/:id', 
  authorize('admin', 'hr_manager'), 
  asyncHandler(async (req, res) => {
    const payslip = await Payslip.findById(req.params.id)
      .populate('employee', 'employeeId firstName lastName email phone department position providentFund')
      .populate('createdBy', 'firstName lastName')
      .populate('approvedBy', 'firstName lastName');

    if (!payslip) {
      return res.status(404).json({
        success: false,
        message: 'Payslip not found'
      });
    }

    if (!isProvidentFundEnabledForEmployee(payslip.employee)) {
      payslip.deductions.providentFund = 0;
    }

    res.json({
      success: true,
      data: payslip
    });
  })
);

// @route   POST /api/payslips
// @desc    Create new payslip
// @access  Private (HR and Admin)
router.post('/', 
  authorize('admin', 'hr_manager'), 
  asyncHandler(async (req, res) => {
    const {
      employeeId,
      month,
      year,
      earnings,
      deductions,
      attendance,
      notes
    } = req.body;

    // Get employee details
    const employee = await Employee.findOne({ employeeId })
      .populate('department', 'name')
      .populate('position', 'title');

    if (!employee) {
      return res.status(404).json({
        success: false,
        message: 'Employee not found'
      });
    }

    // Check if payslip already exists for this employee and period
    const existingPayslip = await Payslip.findOne({
      employeeId,
      month: parseInt(month),
      year: parseInt(year)
    });

    if (existingPayslip) {
      return res.status(400).json({
        success: false,
        message: 'Payslip already exists for this employee and period'
      });
    }

    // Calculate attendance data
    const attendanceData = attendance || {};
    const totalDays = attendanceData.totalDays || 0;
    const presentDays = attendanceData.presentDays || 0;
    const absentDays = attendanceData.absentDays || 0;
    const lateDays = attendanceData.lateDays || 0;
    const overtimeHours = attendanceData.overtimeHours || 0;

    // Calculate overtime pay (assuming 1.5x rate)
    const hourlyRate = employee.salary?.basic / 176; // Assuming 176 working hours per month
    const overtimePay = (overtimeHours * hourlyRate * 1.5) || 0;

    // Calculate tax
    const grossSalary = employee.salary?.gross || 0;
    const taxInfo = calculateMonthlyTax(grossSalary);

    const pfEnabled = isProvidentFundEnabledForEmployee(employee);

    // Generate payslip number
    const payslipNumber = `PS${year}${month.toString().padStart(2, '0')}${employee.employeeId}`;
    
    // Create payslip
    const payslip = new Payslip({
      employee: employee._id,
      employeeId: employee.employeeId,
      employeeName: `${employee.firstName} ${employee.lastName}`,
      department: employee.department?.name || 'Unknown',
      designation: employee.position?.title || 'Unknown',
      month: parseInt(month),
      year: parseInt(year),
      payslipNumber: payslipNumber,
      basicSalary: earnings?.basicSalary || employee.salary?.basic || 0,
      houseRent: earnings?.houseRent || employee.salary?.houseRent || 0,
      medicalAllowance: earnings?.medicalAllowance || employee.salary?.medical || 0,
      conveyanceAllowance: earnings?.conveyanceAllowance || employee.salary?.conveyance || 0,
      specialAllowance: earnings?.specialAllowance || employee.salary?.special || 0,
      otherAllowances: earnings?.otherAllowances || employee.salary?.other || 0,
      earnings: {
        basicSalary: earnings?.basicSalary || employee.salary?.basic || 0,
        houseRent: earnings?.houseRent || employee.salary?.houseRent || 0,
        medicalAllowance: earnings?.medicalAllowance || employee.salary?.medical || 0,
        conveyanceAllowance: earnings?.conveyanceAllowance || employee.salary?.conveyance || 0,
        specialAllowance: earnings?.specialAllowance || employee.salary?.special || 0,
        otherAllowances: earnings?.otherAllowances || employee.salary?.other || 0,
        overtime: earnings?.overtime || 0,
        bonus: earnings?.bonus || 0,
        incentives: earnings?.incentives || 0,
        arrears: earnings?.arrears || 0,
        otherEarnings: earnings?.otherEarnings || 0
      },
      deductions: {
        providentFund: pfEnabled ? (deductions?.providentFund || 0) : 0,
        eobi: deductions?.eobi || 0,
        incomeTax: taxInfo.monthlyTax,
        loanDeduction: deductions?.loanDeduction || 0,
        advanceDeduction: deductions?.advanceDeduction || 0,
        lateDeduction: deductions?.lateDeduction || 0,
        absentDeduction: deductions?.absentDeduction || 0,
        otherDeductions: deductions?.otherDeductions || 0
      },
      totalDays,
      presentDays,
      absentDays,
      lateDays,
      overtimeHours,
      grossSalary,
      totalEarnings: 0, // Will be calculated in pre-save hook
      totalDeductions: 0, // Will be calculated in pre-save hook
      netSalary: 0, // Will be calculated in pre-save hook
      status: 'draft',
      notes,
      createdBy: req.user._id
    });

    await payslip.save();

    res.status(201).json({
      success: true,
      message: 'Payslip created successfully',
      data: payslip
    });
  })
);

// @route   POST /api/payslips/bulk-generate
// @desc    Generate payslips for all employees for a specific month
// @access  Private (HR and Admin)
router.post('/bulk-generate', 
  authorize('admin', 'hr_manager'), 
  asyncHandler(async (req, res) => {
    const { month, year, department } = req.body;

    if (!month || !year) {
      return res.status(400).json({
        success: false,
        message: 'Month and year are required'
      });
    }

    // Build employee filter
    const employeeFilter = { isActive: true };
    if (department) {
      employeeFilter['department'] = department;
    }

    // Get all active employees
    const employees = await Employee.find(employeeFilter)
      .populate('department', 'name')
      .populate('position', 'title');

    const generatedPayslips = [];
    const errors = [];

    for (const employee of employees) {
      try {
        // Check if payslip already exists
        const existingPayslip = await Payslip.findOne({
          employeeId: employee.employeeId,
          month: parseInt(month),
          year: parseInt(year)
        });

        if (existingPayslip) {
          errors.push(`Payslip already exists for ${employee.employeeId}`);
          continue;
        }

        // Get attendance data for the month
        const startDate = new Date(year, month - 1, 1);
        const endDate = new Date(year, month, 0);
        
        const attendanceRecords = await Attendance.find({
          employee: employee._id,
          date: { $gte: startDate, $lte: endDate }
        });

        const totalDays = endDate.getDate();
        const presentDays = attendanceRecords.filter(record => record.status === 'present').length;
        const absentDays = attendanceRecords.filter(record => record.status === 'absent').length;
        const lateDays = attendanceRecords.filter(record => record.status === 'late').length;
        const overtimeHours = attendanceRecords.reduce((sum, record) => sum + (record.overtimeHours || 0), 0);

        // Set overtime pay to 0 (like bonus and incentives)
        const overtimePay = 0;

        // Calculate tax
        const grossSalary = employee.salary?.gross || 0;
        const taxInfo = calculateMonthlyTax(grossSalary);

        // Create payslip
        const payslip = new Payslip({
          employee: employee._id,
          employeeId: employee.employeeId,
          employeeName: `${employee.firstName} ${employee.lastName}`,
          department: employee.department?.name || 'Unknown',
          designation: employee.position?.title || 'Unknown',
          month: parseInt(month),
          year: parseInt(year),
          basicSalary: employee.salary?.basic || 0,
          houseRent: employee.salary?.houseRent || 0,
          medicalAllowance: employee.salary?.medical || 0,
          conveyanceAllowance: employee.salary?.conveyance || 0,
          specialAllowance: employee.salary?.special || 0,
          otherAllowances: employee.salary?.other || 0,
          earnings: {
            basicSalary: employee.salary?.basic || 0,
            houseRent: employee.salary?.houseRent || 0,
            medicalAllowance: employee.salary?.medical || 0,
            conveyanceAllowance: employee.salary?.conveyance || 0,
            specialAllowance: employee.salary?.special || 0,
            otherAllowances: employee.salary?.other || 0,
            overtime: overtimePay,
            bonus: 0,
            incentives: 0,
            arrears: 0,
            otherEarnings: 0
          },
          deductions: {
            providentFund: 0,
            eobi: 0,
            incomeTax: taxInfo.monthlyTax,
            loanDeduction: 0,
            advanceDeduction: 0,
            lateDeduction: 0,
            absentDeduction: 0,
            otherDeductions: 0
          },
          totalDays,
          presentDays,
          absentDays,
          lateDays,
          overtimeHours,
          grossSalary,
          createdBy: req.user._id
        });

        await payslip.save();
        generatedPayslips.push(payslip);

      } catch (error) {
        errors.push(`Error generating payslip for ${employee.employeeId}: ${error.message}`);
      }
    }

    res.json({
      success: true,
      message: `Generated ${generatedPayslips.length} payslips successfully`,
      data: {
        generated: generatedPayslips.length,
        errors: errors.length,
        errorDetails: errors
      }
    });
  })
);

// @route   PUT /api/payslips/:id
// @desc    Update payslip
// @access  Private (HR and Admin)
router.put('/:id', 
  authorize('admin', 'hr_manager'), 
  asyncHandler(async (req, res) => {
    const payslip = await Payslip.findById(req.params.id);

    if (!payslip) {
      return res.status(404).json({
        success: false,
        message: 'Payslip not found'
      });
    }

    // Only allow updates if payslip is in draft status
    if (payslip.status !== 'draft') {
      return res.status(400).json({
        success: false,
        message: 'Cannot update payslip that is not in draft status'
      });
    }

    const updatedPayslip = await Payslip.findByIdAndUpdate(
      req.params.id,
      {
        ...req.body,
        updatedBy: req.user._id
      },
      { new: true, runValidators: true }
    );

    res.json({
      success: true,
      message: 'Payslip updated successfully',
      data: updatedPayslip
    });
  })
);

// @route   PUT /api/payslips/:id/generate
// @desc    Generate payslip (change status from draft to generated)
// @access  Private (HR and Admin)
router.put('/:id/generate', 
  authorize('admin', 'hr_manager'), 
  asyncHandler(async (req, res) => {
    const payslip = await Payslip.findById(req.params.id);

    if (!payslip) {
      return res.status(404).json({
        success: false,
        message: 'Payslip not found'
      });
    }

    if (payslip.status !== 'draft') {
      return res.status(400).json({
        success: false,
        message: 'Only draft payslips can be generated'
      });
    }

    payslip.status = 'generated';
    payslip.generatedAt = new Date();
    await payslip.save();

    res.json({
      success: true,
      message: 'Payslip generated successfully',
      data: payslip
    });
  })
);

// @route   PUT /api/payslips/:id/approve
// @desc    Approve payslip
// @access  Private (HR and Admin)
router.put('/:id/approve', 
  authorize('admin', 'hr_manager'), 
  asyncHandler(async (req, res) => {
    const payslip = await Payslip.findById(req.params.id);

    if (!payslip) {
      return res.status(404).json({
        success: false,
        message: 'Payslip not found'
      });
    }

    if (payslip.status !== 'generated') {
      return res.status(400).json({
        success: false,
        message: 'Only generated payslips can be approved'
      });
    }

    payslip.status = 'approved';
    payslip.approvedBy = req.user._id;
    payslip.approvedAt = new Date();
    await payslip.save();

    res.json({
      success: true,
      message: 'Payslip approved successfully',
      data: payslip
    });
  })
);

// @route   PUT /api/payslips/:id/mark-paid
// @desc    Mark payslip as paid
// @access  Private (HR and Admin)
router.put('/:id/mark-paid', 
  authorize('admin', 'hr_manager'), 
  asyncHandler(async (req, res) => {
    const { paymentMethod, paymentDate } = req.body;

    const payslip = await Payslip.findById(req.params.id);

    if (!payslip) {
      return res.status(404).json({
        success: false,
        message: 'Payslip not found'
      });
    }

    if (payslip.status !== 'approved') {
      return res.status(400).json({
        success: false,
        message: 'Only approved payslips can be marked as paid'
      });
    }

    payslip.status = 'paid';
    payslip.paymentMethod = paymentMethod || 'bank_transfer';
    payslip.paymentDate = paymentDate || new Date();
    await payslip.save();

    res.json({
      success: true,
      message: 'Payslip marked as paid successfully',
      data: payslip
    });
  })
);

// @route   DELETE /api/payslips/:id
// @desc    Delete payslip
// @access  Private (HR and Admin)
router.delete('/:id', 
  authorize('admin', 'hr_manager'), 
  asyncHandler(async (req, res) => {
    const payslip = await Payslip.findById(req.params.id);

    if (!payslip) {
      return res.status(404).json({
        success: false,
        message: 'Payslip not found'
      });
    }

    // Only allow deletion if payslip is in draft status
    if (payslip.status !== 'draft') {
      return res.status(400).json({
        success: false,
        message: 'Cannot delete payslip that is not in draft status'
      });
    }

    await Payslip.findByIdAndDelete(req.params.id);

    res.json({
      success: true,
      message: 'Payslip deleted successfully'
    });
  })
);

// @route   GET /api/payslips/stats/overview
// @desc    Get payslip statistics
// @access  Private (HR and Admin)
router.get('/stats/overview', 
  authorize('admin', 'hr_manager'), 
  asyncHandler(async (req, res) => {
    const { month, year } = req.query;

    const filter = {};
    if (month) filter.month = parseInt(month);
    if (year) filter.year = parseInt(year);

    const stats = await Payslip.aggregate([
      { $match: filter },
      {
        $group: {
          _id: null,
          totalPayslips: { $sum: 1 },
          totalGrossSalary: { $sum: '$grossSalary' },
          totalNetSalary: { $sum: '$netSalary' },
          totalDeductions: { $sum: '$totalDeductions' },
          averageSalary: { $avg: '$netSalary' },
          draftCount: {
            $sum: { $cond: [{ $eq: ['$status', 'draft'] }, 1, 0] }
          },
          generatedCount: {
            $sum: { $cond: [{ $eq: ['$status', 'generated'] }, 1, 0] }
          },
          approvedCount: {
            $sum: { $cond: [{ $eq: ['$status', 'approved'] }, 1, 0] }
          },
          paidCount: {
            $sum: { $cond: [{ $eq: ['$status', 'paid'] }, 1, 0] }
          }
        }
      }
    ]);

    const result = stats[0] || {
      totalPayslips: 0,
      totalGrossSalary: 0,
      totalNetSalary: 0,
      totalDeductions: 0,
      averageSalary: 0,
      draftCount: 0,
      generatedCount: 0,
      approvedCount: 0,
      paidCount: 0
    };

    res.json({
      success: true,
      data: result
    });
  })
);

// @route   GET /api/payslips/employee/:employeeId
// @desc    Get payslips for specific employee
// @access  Private (HR and Admin)
router.get('/employee/:employeeId', 
  authorize('admin', 'hr_manager'), 
  asyncHandler(async (req, res) => {
    const { page = 1, limit = 10 } = req.query;

    const options = {
      page: parseInt(page),
      limit: parseInt(limit),
      sort: { createdAt: -1 },
      populate: [
        { path: 'createdBy', select: 'firstName lastName' },
        { path: 'approvedBy', select: 'firstName lastName' }
      ]
    };

    const payslips = await Payslip.paginate(
      { employeeId: req.params.employeeId },
      options
    );

    res.json({
      success: true,
      data: payslips
    });
  })
);

// @route   GET /api/payslips/:id/download
// @desc    Download payslip as PDF
// @access  Private (HR and Admin)
router.get('/:id/download', 
  authorize('admin', 'hr_manager'), 
  asyncHandler(async (req, res) => {
    const payslip = await Payslip.findById(req.params.id)
      .populate('employee', 'employeeId firstName lastName email phone department position')
      .populate('createdBy', 'firstName lastName')
      .populate('approvedBy', 'firstName lastName');

    if (!payslip) {
      return res.status(404).json({
        success: false,
        message: 'Payslip not found'
      });
    }

    // Same Tovus-branded payslip as the payroll download; paid days from that month's payroll
    const Payroll = require('../models/hr/Payroll');
    const payroll = await Payroll.findOne({
      employee: payslip.employee?._id || payslip.employee,
      month: payslip.month,
      year: payslip.year
    }).select('month year proration attendanceDeduction absentDays').lean();
    const data = typeof payslip.toObject === 'function' ? payslip.toObject() : payslip;
    await generatePayslipPDF({
      ...data,
      employeeId: data.employeeId || data.employee?.employeeId,
      ...payslipPaidDays(payroll || { month: data.month, year: data.year })
    }, res);
  })
);

module.exports = router; 
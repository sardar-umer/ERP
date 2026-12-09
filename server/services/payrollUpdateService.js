const mongoose = require('mongoose');

/**
 * Service to automatically update payroll when attendance records change
 * This ensures the 26-day system stays synchronized between attendance and payroll
 */
class PayrollUpdateService {
  
  /**
   * Update payroll for a specific employee and month when attendance changes
   * @param {string} employeeId - Employee ID
   * @param {number} month - Month (0-11)
   * @param {number} year - Year
   */
  static async updatePayrollForMonth(employeeId, month, year) {
    try {
      console.log(`🔄 Updating payroll for employee ${employeeId}, ${month + 1}/${year}`);
      
      const Attendance = mongoose.model('Attendance');
      const Payroll = mongoose.model('Payroll');
      
      // Get all attendance records for the month
      const monthStart = new Date(year, month, 1);
      const monthEnd = new Date(year, month + 1, 0, 23, 59, 59, 999);
      
      const attendanceRecords = await Attendance.find({
        employee: employeeId,
        date: { $gte: monthStart, $lte: monthEnd }
      }).sort({ date: 1 });
      
      if (attendanceRecords.length === 0) {
        console.log(`⚠️ No attendance records found for ${month + 1}/${year}`);
        return null;
      }
      
      // Calculate monthly attendance summary
      const attendanceSummary = this.calculateMonthlyAttendance(attendanceRecords);
      
      console.log(`📊 Monthly Attendance Summary for ${month + 1}/${year}:`);
      console.log(`   Total Records: ${attendanceRecords.length}`);
      console.log(`   Present Days: ${attendanceSummary.presentDays}`);
      console.log(`   Absent Days: ${attendanceSummary.absentDays}`);
      console.log(`   Leave Days: ${attendanceSummary.leaveDays}`);
      console.log(`   Total Working Days: ${attendanceSummary.totalWorkingDays}`);
      
      // Find existing payroll or create new one
      let payroll = await Payroll.findOne({
        employee: employeeId,
        month: month,
        year: year
      });
      
      if (payroll) {
        // 🔒 CREATED MONTHLY PAYROLL LOCK:
        // Do not alter an existing generated monthly payroll record on attendance changes.
        console.log(`🔒 Preserving existing generated payroll lock for ${month + 1}/${year} (Employee: ${employeeId})`);
        return payroll;
      } else {
        // Create new payroll
        console.log(`🆕 Creating new payroll for ${month + 1}/${year}`);
        
        const Employee = mongoose.model('Employee');
        const employee = await Employee.findById(employeeId);
        
        if (!employee) {
          throw new Error('Employee not found');
        }
        
        // Create payroll with attendance data
        const payrollData = {
          employee: employeeId,
          month: month,
          year: year,
          basicSalary: employee.salary?.basic || 0,
          totalWorkingDays: attendanceSummary.totalWorkingDays,
          presentDays: attendanceSummary.presentDays,
          absentDays: attendanceSummary.absentDays,
          leaveDays: attendanceSummary.leaveDays,
          createdBy: employeeId
        };
        
        payroll = new Payroll(payrollData);
        await payroll.save();
        
        console.log(`✅ New payroll created successfully`);
      }
      
      // Fetch updated payroll to show final values
      const updatedPayroll = await Payroll.findById(payroll._id);
      
      console.log(`📊 Final Payroll Values for ${month + 1}/${year}:`);
      console.log(`   Total Working Days: ${updatedPayroll.totalWorkingDays}`);
      console.log(`   Present Days: ${updatedPayroll.presentDays}`);
      console.log(`   Absent Days: ${updatedPayroll.absentDays}`);
      console.log(`   Daily Rate: Rs. ${updatedPayroll.dailyRate?.toFixed(2) || 'N/A'}`);
      console.log(`   Attendance Deduction: Rs. ${updatedPayroll.attendanceDeduction?.toFixed(2) || 'N/A'}`);
      console.log(`   Total Deductions: Rs. ${updatedPayroll.totalDeductions?.toFixed(2) || 'N/A'}`);
      
      return updatedPayroll;
      
    } catch (error) {
      console.error(`❌ Error updating payroll for ${month + 1}/${year}:`, error.message);
      throw error;
    }
  }
  
  /**
   * Update payroll for a specific employee and month when leave deductions change
   * @param {string} employeeId - Employee ID
   * @param {number} month - Month (0-11)
   * @param {number} year - Year
   * @param {Object} leaveDeductions - Leave deduction data
   */
  static async updatePayrollForLeaveDeductions(employeeId, month, year, leaveDeductions) {
    try {
      console.log(`🔄 Updating payroll leave deductions for employee ${employeeId}, ${month + 1}/${year}`);
      
      const Payroll = mongoose.model('Payroll');
      
      // Find existing payroll
      let payroll = await Payroll.findOne({
        employee: employeeId,
        month: month,
        year: year
      });
      
      if (!payroll) {
        console.log(`⚠️ No payroll found for ${month + 1}/${year}`);
        return null;
      }

      const { isPayrollRecordLocked } = require('../utils/payrollLock');
      if (isPayrollRecordLocked(payroll)) {
        console.log(`🔒 Skipping leave deduction update — payroll locked for ${month + 1}/${year} (status: ${payroll.status})`);
        return payroll;
      }
      // Advance salary is paid for the full month: later leaves of that month are not deducted
      if (payroll.isAdvancePayroll) {
        console.log(`⏭️ Skipping leave deduction update — advance salary payroll for ${month + 1}/${year}`);
        return payroll;
      }

      console.log(`📊 Current Leave Deductions for ${month + 1}/${year}:`);
      console.log(`   Unpaid Leave: ${leaveDeductions.unpaidLeave || 0}`);
      console.log(`   Sick Leave: ${leaveDeductions.sickLeave || 0}`);
      console.log(`   Casual Leave: ${leaveDeductions.casualLeave || 0}`);
      console.log(`   Annual Leave: ${leaveDeductions.annualLeave || 0}`);
      console.log(`   Other Leave: ${leaveDeductions.otherLeave || 0}`);
      
      // Update leave deduction fields
      payroll.leaveDeductions = {
        unpaidLeave: leaveDeductions.unpaidLeave || 0,
        sickLeave: leaveDeductions.sickLeave || 0,
        casualLeave: leaveDeductions.casualLeave || 0,
        annualLeave: leaveDeductions.annualLeave || 0,
        otherLeave: leaveDeductions.otherLeave || 0,
        totalLeaveDays: (leaveDeductions.unpaidLeave || 0) + 
                       (leaveDeductions.sickLeave || 0) + 
                       (leaveDeductions.casualLeave || 0) + 
                       (leaveDeductions.annualLeave || 0) + 
                       (leaveDeductions.otherLeave || 0)
      };
      
      // Calculate leave deduction amount
      if (payroll.dailyRate > 0) {
        const unpaidAndOtherLeaveDays = (leaveDeductions.unpaidLeave || 0) + (leaveDeductions.otherLeave || 0);
        payroll.leaveDeductionAmount = unpaidAndOtherLeaveDays * payroll.dailyRate;
        console.log(`💰 Leave Deduction Amount: ${unpaidAndOtherLeaveDays} days × Rs. ${payroll.dailyRate.toFixed(2)} = Rs. ${payroll.leaveDeductionAmount.toFixed(2)}`);
      } else {
        payroll.leaveDeductionAmount = 0;
        console.log(`💰 No Leave Deduction Amount: Daily rate not available`);
      }
      
      // 🔧 Force recalculation by clearing calculated fields
      payroll.attendanceDeduction = undefined;
      
      // Trigger recalculation via pre-save middleware (if enabled) or manual calculation
      await payroll.save();
      
      // Fetch updated payroll to show final values
      const updatedPayroll = await Payroll.findById(payroll._id);
      
      console.log(`📊 Final Leave Deduction Values for ${month + 1}/${year}:`);
      console.log(`   Total Leave Days: ${updatedPayroll.leaveDeductions?.totalLeaveDays || 0}`);
      console.log(`   Leave Deduction Amount: Rs. ${updatedPayroll.leaveDeductionAmount?.toFixed(2) || 'N/A'}`);
      console.log(`   Daily Rate: Rs. ${updatedPayroll.dailyRate?.toFixed(2) || 'N/A'}`);
      
      return updatedPayroll;
      
    } catch (error) {
      console.error(`❌ Error updating payroll leave deductions for ${month + 1}/${year}:`, error.message);
      throw error;
    }
  }

  /**
   * Calculate monthly attendance summary from attendance records
   * @param {Array} attendanceRecords - Array of attendance records
   * @returns {Object} Summary with presentDays, absentDays, leaveDays, totalWorkingDays
   */
  static calculateMonthlyAttendance(attendanceRecords) {
    let presentDays = 0;
    let absentDays = 0;
    let leaveDays = 0;
    
    attendanceRecords.forEach(record => {
      switch (record.status) {
        case 'Present':
        case 'Late':
        case 'Half Day':
          presentDays++;
          break;
        case 'Absent':
          absentDays++;
          break;
        case 'Leave':
        case 'Sick Leave':
        case 'Personal Leave':
        case 'Maternity Leave':
        case 'Paternity Leave':
          leaveDays++;
          break;
        // Holiday, Weekend, etc. are not counted
      }
    });
    
    // Calculate total working days (excluding Sundays)
    const firstRecord = attendanceRecords[0];
    if (firstRecord) {
      const year = firstRecord.date.getFullYear();
      const month = firstRecord.date.getMonth();
      const totalWorkingDays = this.calculateWorkingDaysInMonth(year, month);
      
      return {
        presentDays,
        absentDays,
        leaveDays,
        totalWorkingDays
      };
    }
    
    return {
      presentDays,
      absentDays,
      leaveDays,
      totalWorkingDays: 26 // Default fallback
    };
  }
  
  /**
   * Calculate working days in a month (excluding Sundays)
   * @param {number} year - Year
   * @param {number} month - Month (0-11)
   * @returns {number} Number of working days
   */
  static calculateWorkingDaysInMonth(year, month) {
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    let workingDays = 0;
    
    for (let day = 1; day <= daysInMonth; day++) {
      const date = new Date(year, month, day);
      const dayOfWeek = date.getDay();
      
      // Sunday = 0, so exclude Sundays
      if (dayOfWeek !== 0) {
        workingDays++;
      }
    }
    
    return workingDays;
  }
}

module.exports = PayrollUpdateService;

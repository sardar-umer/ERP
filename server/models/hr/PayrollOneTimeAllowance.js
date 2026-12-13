const mongoose = require('mongoose');

/**
 * One-time special allowance for one employee in one payroll month (e.g. Christmas 10,000 for
 * Christian staff). Tax free and never copied to later months or the employee master.
 * Applied when that month's payroll (regular or advance) is generated, and to an existing Draft payroll
 * when saved; in an advance salary it is paid in full with the advance.
 */
const payrollOneTimeAllowanceSchema = new mongoose.Schema(
  {
    employee: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true, index: true },
    month: { type: Number, required: true, min: 1, max: 12 },
    year: { type: Number, required: true, min: 2020 },
    amount: { type: Number, required: true, min: [1, 'Amount must be more than 0'] },
    reason: { type: String, trim: true, default: '', maxlength: 300 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  },
  { timestamps: true }
);

payrollOneTimeAllowanceSchema.index({ employee: 1, month: 1, year: 1 }, { unique: true });
payrollOneTimeAllowanceSchema.index({ month: 1, year: 1 });

module.exports = mongoose.model('PayrollOneTimeAllowance', payrollOneTimeAllowanceSchema);

/**
 * Increment Approval — Phase 3: put CEO-approved increments into effect.
 *
 * Payroll takes an employee's gross from the latest *implemented* EmployeeIncrement
 * (incrementService.getEmployeeCurrentSalary), whatever its date. So:
 *   - effective date today or earlier → implemented now + employee salary updated
 *   - effective date in the future    → saved as 'scheduled'; the daily job implements it on that date
 * Payrolls already created are never changed (same rule as the old increment flow).
 */
const cron = require('node-cron');
const IncrementApproval = require('../models/hr/IncrementApproval');
const EmployeeIncrement = require('../models/hr/EmployeeIncrement');
const Employee = require('../models/hr/Employee');

const PK_OFFSET_MS = 5 * 60 * 60 * 1000; // Asia/Karachi, no DST

/** First instant of tomorrow in Pakistan time — anything effective before this is due today */
const endOfTodayPk = (now = new Date()) => {
  const pk = new Date(now.getTime() + PK_OFFSET_MS);
  return new Date(Date.UTC(pk.getUTCFullYear(), pk.getUTCMonth(), pk.getUTCDate() + 1) - PK_OFFSET_MS);
};
const isDue = (date, now = new Date()) => new Date(date).getTime() < endOfTodayPk(now).getTime();

/** Same split as incrementService.updateEmployeeSalary (66.66% basic, 10% medical, 23.34% house rent) */
const setEmployeeGross = async (employeeId, gross, incrementId, effectiveDate) => {
  await Employee.updateOne(
    { _id: employeeId },
    {
      $set: {
        'salary.gross': gross,
        'salary.basic': Math.round(gross * 0.6666),
        'salary.medical': Math.round(gross * 0.10),
        'salary.houseRent': Math.round(gross * 0.2334),
        lastIncrementDate: effectiveDate
      },
      $addToSet: { incrementHistory: incrementId }
    }
  );
};

const markLine = async (approvalId, employeeId, patch) => {
  const set = {};
  Object.entries(patch).forEach(([k, v]) => { set[`employees.$[line].${k}`] = v; });
  await IncrementApproval.updateOne(
    { _id: approvalId },
    { $set: set },
    { arrayFilters: [{ 'line.employee': employeeId }] }
  );
};

/** Implement one scheduled/new increment now: salary up, status implemented */
const implementIncrement = async (inc) => {
  const emp = await Employee.findById(inc.employee).select('salary.gross').lean();
  if (!emp) throw new Error('Employee not found');
  // Keep the figure HR approved; record what the salary actually was at this moment
  inc.previousSalary = Number(emp.salary?.gross) || 0;
  inc.status = 'implemented';
  inc.implementedAt = new Date();
  await inc.save();
  await setEmployeeGross(inc.employee, inc.newSalary, inc._id, inc.effectiveDate);
  return inc;
};

/**
 * Called right after the CEO approves. Safe to call again: lines already handled are skipped.
 * @returns {{ applied:number, scheduled:number, skipped:number }}
 */
const applyIncrementApproval = async (approvalId, { actorId } = {}) => {
  const record = await IncrementApproval.findById(approvalId);
  if (!record) throw new Error('Increment request not found');
  if (record.workflowStatus !== 'Approved by CEO') throw new Error('Only a CEO-approved request can be applied');

  const result = { applied: 0, scheduled: 0, skipped: 0 };
  const due = isDue(record.effectiveDate);
  const created = [];

  for (const line of record.employees) {
    if (line.applyStatus) continue; // already handled

    // eslint-disable-next-line no-await-in-loop
    const emp = await Employee.findById(line.employee).select('salary.gross firstName lastName').lean();
    if (!emp) {
      // eslint-disable-next-line no-await-in-loop
      await markLine(record._id, line.employee, { applyStatus: 'skipped', applyNote: 'Employee record not found', appliedAt: new Date() });
      result.skipped += 1;
      continue;
    }
    const actual = Number(emp.salary?.gross) || 0;
    if (Number(line.proposedGross) <= actual) {
      // eslint-disable-next-line no-await-in-loop
      await markLine(record._id, line.employee, {
        applyStatus: 'skipped',
        appliedAt: new Date(),
        applyNote: `Not applied: current salary (${actual.toLocaleString()}) is already at or above the approved ${Number(line.proposedGross).toLocaleString()}`
      });
      result.skipped += 1;
      continue;
    }

    const inc = new EmployeeIncrement({
      employee: line.employee,
      incrementType: 'annual',
      previousSalary: actual,
      newSalary: Number(line.proposedGross),
      incrementAmount: Number(line.proposedGross) - actual,
      incrementPercentage: actual > 0 ? Number((((Number(line.proposedGross) - actual) / actual) * 100).toFixed(2)) : 0,
      reason: (line.remarks || `Increment Approval ${record.recordNumber}`).slice(0, 500),
      status: due ? 'implemented' : 'scheduled',
      requestedBy: record.initiator,
      approvedBy: record.ceoApprovedBy || actorId,
      requestDate: record.initiatedAt || record.createdAt,
      effectiveDate: record.effectiveDate,
      comments: `Increment Approval ${record.recordNumber}`,
      incrementApproval: record._id,
      implementedAt: due ? new Date() : undefined
    });
    // eslint-disable-next-line no-await-in-loop
    await inc.save();
    created.push(inc._id);

    if (due) {
      // eslint-disable-next-line no-await-in-loop
      await setEmployeeGross(line.employee, inc.newSalary, inc._id, record.effectiveDate);
      result.applied += 1;
    } else {
      result.scheduled += 1;
    }
    // eslint-disable-next-line no-await-in-loop
    await markLine(record._id, line.employee, {
      applyStatus: due ? 'applied' : 'scheduled',
      appliedIncrement: inc._id,
      appliedAt: new Date(),
      applyNote: due ? '' : `Salary changes on the effective date`
    });
  }

  await IncrementApproval.updateOne(
    { _id: record._id },
    {
      $addToSet: { appliedIncrements: { $each: created } },
      $set: { appliedAt: new Date() },
      $unset: { applyError: 1 }
    }
  );
  return result;
};

/** Daily: implement scheduled increments whose date has come, and retry approvals that failed to apply */
const runDueIncrements = async () => {
  const summary = { implemented: 0, retried: 0, errors: 0 };

  const dueList = await EmployeeIncrement.find({ status: 'scheduled', effectiveDate: { $lt: endOfTodayPk() } });
  for (const inc of dueList) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await implementIncrement(inc);
      if (inc.incrementApproval) {
        // eslint-disable-next-line no-await-in-loop
        await markLine(inc.incrementApproval, inc.employee, { applyStatus: 'applied', appliedAt: new Date(), applyNote: '' });
      }
      summary.implemented += 1;
    } catch (e) {
      summary.errors += 1;
      console.error('[IncrementApproval] could not implement scheduled increment', String(inc._id), e.message);
    }
  }

  const failed = await IncrementApproval.find({ workflowStatus: 'Approved by CEO', applyError: { $exists: true, $ne: '' } }).select('_id');
  for (const r of failed) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await applyIncrementApproval(r._id);
      summary.retried += 1;
    } catch (e) {
      summary.errors += 1;
      // eslint-disable-next-line no-await-in-loop
      await IncrementApproval.updateOne({ _id: r._id }, { $set: { applyError: e.message } });
    }
  }
  if (summary.implemented || summary.retried || summary.errors) {
    console.log('[IncrementApproval] daily run:', JSON.stringify(summary));
  }
  return summary;
};

let task = null;
const startIncrementApplyScheduler = () => {
  if (task) return;
  // 00:30 Pakistan time every day, plus one catch-up run shortly after the server starts
  task = cron.schedule('30 0 * * *', () => { runDueIncrements().catch((e) => console.error('[IncrementApproval] daily run failed', e.message)); }, { timezone: 'Asia/Karachi' });
  setTimeout(() => { runDueIncrements().catch((e) => console.error('[IncrementApproval] start-up run failed', e.message)); }, 60 * 1000);
};

module.exports = { applyIncrementApproval, runDueIncrements, startIncrementApplyScheduler, isDue, endOfTodayPk };

/**
 * Payroll batches kept apart from the month's general payroll: advance salary (ADV-…) and employees left out of the
 * month's run (LEFT-…, full salary). Both have the same approval and their own Finance payment.
 * Advance salary batches: every advance run gets its own number (ADV-2026-12-01) and its own HR approval
 * (Deputy Manager Payroll HR → GM HR). Approving a batch moves only that batch's payrolls; the month's regular
 * approval never touches them, and one batch never touches another.
 */
const mongoose = require('mongoose');
const PayrollAdvanceBatch = require('../models/hr/PayrollAdvanceBatch');
const Payroll = require('../models/hr/Payroll');
const User = require('../models/User');
const {
  PAYROLL_AUTHORITY_SLOT_CONFIG,
  isFinalPayrollAuthoritySlot,
  populateMonthlyApproval,
  getApprovedAuthorityKeys,
  allPayrollAuthoritiesApproved,
  syncAuthorityStatus,
  getRequiredPayrollAuthoritySlots,
  getNextPendingPayrollAuthoritySlot,
  matchUserToFinanceSlots
} = require('./payrollMonthlyApproval');
const { applyBulkPayrollStatusForAuthoritySlot, PAYROLL_STATUS_BY_AUTHORITY_SLOT } = require('./payrollAuthorityPayrollStatus');

const MONTH_NAMES = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const httpError = (status, message) => Object.assign(new Error(message), { statusCode: status });
const userIdOf = (user) => String(user?.id || user?._id || '');

const PREFIX = { advance: 'ADV', left: 'LEFT' };
const isLeftBatch = (batch) => batch?.kind === 'left';
const batchText = (batch) => (isLeftBatch(batch) ? 'left employees payroll' : 'advance salary');

const batchNumberFor = (year, month, number, kind = 'advance') =>
  `${PREFIX[kind]}-${year}-${String(month).padStart(2, '0')}-${String(number).padStart(2, '0')}`;

/** Same people as the monthly approval: the person making it is Deputy Manager Payroll HR, GM HR is picked. */
const buildAuthorities = (creatorId, gmHrUserId) => {
  const creator = String(creatorId || '');
  const gmHr = String(gmHrUserId || '');
  if (!gmHr) throw httpError(400, 'Select GM HR to approve this batch');
  if (gmHr === creator) throw httpError(400, 'GM HR must be a different user from you (Deputy Manager Payroll HR)');
  if (!mongoose.Types.ObjectId.isValid(gmHr)) throw httpError(400, 'Invalid GM HR user');
  return { accountsOfficerUser: creator, financeControllerUser: gmHr, accountsManagerUser: null };
};

/** New batch for the month, numbered after the month's last batch. Retries if two are made at the same moment. */
const createAdvanceBatch = async ({ month, year, reason = '', user, gmHrUserId, kind = 'advance' }) => {
  const creatorId = userIdOf(user);
  const authorities = buildAuthorities(creatorId, gmHrUserId);
  const gmHrExists = await User.exists({ _id: authorities.financeControllerUser });
  if (!gmHrExists) throw httpError(400, 'GM HR user not found');

  for (let attempt = 0; attempt < 5; attempt += 1) {
    // sequence runs over all batches of the month (unique index); ADV and LEFT each count their own numbers
    // eslint-disable-next-line no-await-in-loop
    const made = await PayrollAdvanceBatch.find({ month, year }).select('sequence batchNumber kind').lean();
    const sequence = Math.max(0, ...made.map((b) => b.sequence || 0)) + 1;
    const number = Math.max(0, ...made.filter((b) => (b.kind || 'advance') === kind)
      .map((b) => Number(String(b.batchNumber).split('-').pop()) || 0)) + 1;
    try {
      // eslint-disable-next-line no-await-in-loop
      return await PayrollAdvanceBatch.create({
        batchNumber: batchNumberFor(year, month, number, kind),
        kind,
        month,
        year,
        sequence,
        reason: String(reason || '').trim(),
        createdBy: creatorId,
        financeApprovalAuthorities: authorities,
        financeAuthoritiesAssignedBy: creatorId,
        financeAuthoritiesAssignedAt: new Date(),
        authorityStatus: 'pending'
      });
    } catch (err) {
      if (err?.code !== 11000) throw err;
    }
  }
  throw httpError(409, 'Could not number the batch, please try again');
};

/** Batch with nothing in it (every employee skipped): remove it so numbers are not wasted on empty batches */
const finishAdvanceBatch = async (batch) => {
  if (!batch) return null;
  const count = await Payroll.countDocuments({ advanceBatch: batch._id });
  if (!count) {
    await PayrollAdvanceBatch.deleteOne({ _id: batch._id });
    return null;
  }
  await PayrollAdvanceBatch.updateOne({ _id: batch._id }, { $set: { payrollCount: count } });
  return batch;
};

const assertAdvanceBatchApproved = async (batchId) => {
  const batch = await PayrollAdvanceBatch.findById(batchId);
  if (!batch || !allPayrollAuthoritiesApproved(batch)) {
    throw httpError(400, `All approval authorities of batch ${batch?.batchNumber || ''} must approve first`.replace('  ', ' '));
  }
  return batch;
};

/** Payroll counts per status for each batch */
const withCounts = async (batches) => {
  if (!batches.length) return [];
  const ids = batches.map((b) => b._id);
  const rows = await Payroll.aggregate([
    { $match: { advanceBatch: { $in: ids } } },
    {
      $group: {
        _id: { batch: '$advanceBatch', status: '$status' },
        count: { $sum: 1 },
        advance: { $sum: { $ifNull: ['$advanceSplit.advanceAmount', 0] } },
        held: { $sum: { $ifNull: ['$advanceSplit.heldAmount', 0] } },
        net: { $sum: { $floor: { $add: [{ $ifNull: ['$netSalary', 0] }, 0.5] } } }
      }
    }
  ]);
  return batches.map((b) => {
    const mine = rows.filter((r) => String(r._id.batch) === String(b._id));
    const statusCounts = Object.fromEntries(mine.map((r) => [r._id.status, r.count]));
    return {
      ...(b.toObject ? b.toObject() : b),
      payrollCount: mine.reduce((t, r) => t + r.count, 0),
      statusCounts,
      draftCount: statusCounts.Draft || 0,
      advanceTotal: Math.round(mine.reduce((t, r) => t + r.advance, 0)),
      heldTotal: Math.round(mine.reduce((t, r) => t + r.held, 0)),
      netTotal: Math.round(mine.reduce((t, r) => t + r.net, 0))
    };
  });
};

const listAdvanceBatches = async ({ month, year } = {}) => {
  const filter = {};
  if (month) filter.month = Number(month);
  if (year) filter.year = Number(year);
  const batches = await populateMonthlyApproval(
    PayrollAdvanceBatch.find(filter).sort({ year: -1, month: -1, sequence: 1 }).populate('createdBy', 'firstName lastName')
  );
  return withCounts(batches);
};

const getAdvanceBatch = async (batchId) => {
  if (!mongoose.Types.ObjectId.isValid(String(batchId))) throw httpError(400, 'Invalid batch');
  const batch = await populateMonthlyApproval(PayrollAdvanceBatch.findById(batchId).populate('createdBy', 'firstName lastName'));
  if (!batch) throw httpError(404, 'Batch not found');
  return (await withCounts([batch]))[0];
};

/** Change GM HR while nobody has approved yet */
const setAdvanceBatchAuthorities = async (batchId, gmHrUserId, user) => {
  const batch = await PayrollAdvanceBatch.findById(batchId);
  if (!batch) throw httpError(404, 'Batch not found');
  if ((batch.financeAuthorityApprovals || []).length) {
    throw httpError(400, 'Approval has already started on this batch; authorities can no longer change');
  }
  batch.financeApprovalAuthorities = buildAuthorities(userIdOf(user), gmHrUserId);
  batch.financeAuthoritiesAssignedBy = userIdOf(user);
  batch.financeAuthoritiesAssignedAt = new Date();
  syncAuthorityStatus(batch);
  await batch.save();
  return getAdvanceBatch(batch._id);
};

/**
 * Record the current user's approval on a batch (in chain order). Moves only that batch's payrolls.
 * GM HR's approval books the payroll accruals and tells Finance the batch is ready.
 */
const approveAdvanceBatch = async (batchId, user, comments = '') => {
  const batch = await PayrollAdvanceBatch.findById(batchId);
  if (!batch) throw httpError(404, 'Batch not found');

  const slots = getRequiredPayrollAuthoritySlots(batch);
  if (slots.length < PAYROLL_AUTHORITY_SLOT_CONFIG.length) {
    throw httpError(400, 'Approval authorities are not set for this batch');
  }
  const matchedSlots = matchUserToFinanceSlots(slots, user);
  if (!matchedSlots.length) throw httpError(403, `You are not an approval authority for ${batch.batchNumber}`);

  const approvedKeys = getApprovedAuthorityKeys(batch);
  const pendingMatched = matchedSlots.filter((slot) => !approvedKeys.has(slot.key));
  if (!pendingMatched.length) throw httpError(400, `You have already approved ${batch.batchNumber}`);

  const next = getNextPendingPayrollAuthoritySlot(batch);
  const canAct = pendingMatched.filter((slot) => next && slot.key === next.key);
  if (!canAct.length) throw httpError(403, `Waiting for ${next?.label || 'the previous authority'} to approve first`);

  const now = new Date();
  canAct.forEach((slot) => batch.financeAuthorityApprovals.push({
    authorityKey: slot.key,
    authorityLabel: slot.label,
    approver: userIdOf(user),
    decision: 'approved',
    approvedAt: now,
    comments: String(comments || '')
  }));
  syncAuthorityStatus(batch);
  await batch.save();

  const acted = canAct[0];
  const bulk = await applyBulkPayrollStatusForAuthoritySlot(batch.month, batch.year, acted.key, userIdOf(user), {
    advanceBatchId: batch._id
  });

  const remaining = slots.filter((slot) => !getApprovedAuthorityKeys(batch).has(slot.key)).length;
  if (isFinalPayrollAuthoritySlot(acted.key) && bulk.payrollIds?.length) {
    const FinanceHelper = require('./financeHelper');
    const finalized = await Payroll.find({ _id: { $in: bulk.payrollIds } });
    for (const payroll of finalized) {
      try {
        // eslint-disable-next-line no-await-in-loop
        await FinanceHelper.recordPayrollAccrual(payroll, userIdOf(user));
      } catch (err) {
        console.error(`[advance batch ${batch.batchNumber}] accrual failed for payroll ${payroll._id}:`, err.message);
      }
    }
  }

  if (isFinalPayrollAuthoritySlot(acted.key) && remaining === 0) {
    try {
      const { createAndEmitNotification } = require('../services/realtimeNotificationService');
      const financeUsers = await User.find({ role: { $in: ['finance_manager', 'admin', 'super_admin'] }, isActive: true })
        .select('_id').lean();
      if (financeUsers.length) {
        await createAndEmitNotification({
          recipientIds: financeUsers.map((u) => u._id),
          actorId: userIdOf(user),
          title: `${isLeftBatch(batch) ? 'Left employees payroll' : 'Advance salary'} ${batch.batchNumber} ready for Finance`,
          message: `${batch.batchNumber} (${MONTH_NAMES[batch.month]} ${batch.year} ${batchText(batch)}, ${bulk.payrollIds.length} employee(s)) is approved by GM HR. Process its payment and bank letter.`,
          type: 'info',
          category: 'approval',
          priority: 'high',
          actionUrl: `/finance/payroll-queue?month=${batch.month}&year=${batch.year}`,
          metadata: { module: 'finance', entityType: 'PayrollAdvanceBatch', batchId: batch._id, month: batch.month, year: batch.year }
        });
      }
    } catch (err) {
      console.error(`[advance batch ${batch.batchNumber}] finance notification failed:`, err.message);
    }
  }

  const statusLabel = PAYROLL_STATUS_BY_AUTHORITY_SLOT[acted.key] || 'next step';
  return {
    batch: await getAdvanceBatch(batch._id),
    payrollsUpdated: bulk.modified,
    message: remaining === 0
      ? `${batch.batchNumber} fully approved; ${bulk.modified} payroll(s) moved to "${statusLabel}" and sent to Finance.`
      : `Your approval on ${batch.batchNumber} was recorded; ${bulk.modified} payroll(s) moved to "${statusLabel}". ${remaining} approval(s) remaining.`
  };
};

/** Who already has a payroll for the month (advance batch or regular), for the advance employee picker */
const monthPayrollOwners = async (month, year) => {
  const rows = await Payroll.find({ month: Number(month), year: Number(year) })
    .select('employee isAdvancePayroll advanceBatchNumber status')
    .lean();
  return rows.map((r) => ({
    employee: String(r.employee),
    isAdvancePayroll: Boolean(r.isAdvancePayroll),
    advanceBatchNumber: r.advanceBatchNumber || '',
    status: r.status
  }));
};

/**
 * A batch can take more employees or lose some only while it is still in Draft: no approval recorded yet and every
 * payroll in it still Draft. month / year, when given, must be the batch's own.
 */
const assertAdvanceBatchEditable = async (batchId, { month = null, year = null, kind = null } = {}) => {
  const batch = await PayrollAdvanceBatch.findById(batchId);
  if (!batch) throw httpError(404, 'Batch not found');
  if (kind && kind !== (batch.kind || 'advance')) {
    throw httpError(400, `${batch.batchNumber} is a ${batchText(batch)} batch`);
  }
  if ((month && Number(month) !== batch.month) || (year && Number(year) !== batch.year)) {
    throw httpError(400, `${batch.batchNumber} is for ${batch.month}/${batch.year}`);
  }
  if (batch.authorityStatus !== 'pending' || (batch.financeAuthorityApprovals || []).length) {
    throw httpError(400, `${batch.batchNumber} already has an approval — employees can only be added or removed while it is in Draft`);
  }
  const notDraft = await Payroll.countDocuments({ advanceBatch: batch._id, status: { $ne: 'Draft' } });
  if (notDraft) {
    throw httpError(400, `${batch.batchNumber} is no longer in Draft — employees can only be added or removed while it is in Draft`);
  }
  return batch;
};

module.exports = {
  assertAdvanceBatchEditable,
  batchNumberFor,
  createAdvanceBatch,
  finishAdvanceBatch,
  assertAdvanceBatchApproved,
  listAdvanceBatches,
  getAdvanceBatch,
  setAdvanceBatchAuthorities,
  approveAdvanceBatch,
  monthPayrollOwners
};

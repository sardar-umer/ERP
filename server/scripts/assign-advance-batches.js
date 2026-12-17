/**
 * One-time: put advance salaries made before batches existed into their own batches (ADV-YYYY-MM-NN), one batch per
 * advance run (same person, same moment), numbered by when the run was made.
 *
 *  - Run already approved by HR (no payroll left in Draft): the batch carries the month approval's sign-offs, as that
 *    is how it was approved. Its open Finance payments (draft / pending GM Finance) are tagged with the batch.
 *  - Run still in Draft: the batch waits for its own approval (Deputy Manager Payroll HR → GM HR); GM HR is pre-filled
 *    with the month's GM HR and can be changed on the Payroll page before anyone approves.
 *  - Left alone (stays "Earlier advances"): a run mixing Draft and approved payrolls, a run with a Paid payroll or one
 *    in a payment GM Finance already signed, or a payment holding employees of two runs.
 * Vouchers are never changed.
 *
 * Usage: node server/scripts/assign-advance-batches.js --uri <mongodb uri> [--direct] [--write]
 * Without --write nothing is written. Safe to run again: payrolls already in a batch are skipped.
 */
const mongoose = require('mongoose');

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : null;
};
const URI = arg('--uri');
const WRITE = process.argv.includes('--write');
const DIRECT = process.argv.includes('--direct');
const MONTHS = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const fmt = (n) => Math.round(Number(n) || 0).toLocaleString('en-PK');

const run = async () => {
  if (!URI) throw new Error('--uri is required');
  await mongoose.connect(URI, DIRECT ? { directConnection: true } : {});
  const db = mongoose.connection.db;
  const Payrolls = db.collection('payrolls');
  const Batches = db.collection('payrolladvancebatches');
  const Apps = db.collection('payrollperiodpaymentapplications');
  const MonthApprovals = db.collection('payrollmonthlyapprovals');

  console.log(WRITE ? 'WRITE MODE' : 'DRY RUN (add --write to save)');
  const rows = await Payrolls.find({ isAdvancePayroll: true, advanceBatch: { $in: [null] } })
    .project({ month: 1, year: 1, status: 1, netSalary: 1, advancePayrollDate: 1, createdAt: 1, advancePayrollBy: 1, advancePayrollReason: 1, advancePayment: 1 })
    .sort({ createdAt: 1 })
    .toArray();
  if (!rows.length) {
    console.log('No advance salaries without a batch. Nothing to do.');
    return;
  }

  // One run = same month, same person, same moment (to the minute)
  const runs = new Map();
  rows.forEach((r) => {
    const at = new Date(r.advancePayrollDate || r.createdAt);
    const key = `${r.year}-${r.month}|${String(r.advancePayrollBy || '')}|${at.toISOString().slice(0, 16)}`;
    if (!runs.has(key)) runs.set(key, { month: r.month, year: r.year, by: r.advancePayrollBy || null, at, reason: r.advancePayrollReason || '', rows: [] });
    runs.get(key).rows.push(r);
  });

  const advanceApps = await Apps.find({ isAdvance: true }).project({ payrollIds: 1, workflowStatus: 1, companyName: 1, projectName: 1, advanceBatch: 1, paidAt: 1 }).toArray();
  const ordered = [...runs.values()].sort((a, b) => a.at - b.at);
  const nextSeq = {};
  let made = 0;
  let skipped = 0;

  for (const r of ordered) {
    const label = `${MONTHS[r.month]} ${r.year} run of ${r.at.toISOString().replace('T', ' ').slice(0, 16)} UTC (${r.rows.length} employees, net ${fmt(r.rows.reduce((s, x) => s + (x.netSalary || 0), 0))})`;
    const ids = new Set(r.rows.map((x) => String(x._id)));
    const drafts = r.rows.filter((x) => x.status === 'Draft').length;
    const apps = advanceApps.filter((a) => (a.payrollIds || []).some((id) => ids.has(String(id))));

    const problems = [];
    if (drafts && drafts < r.rows.length) problems.push(`${drafts} Draft and ${r.rows.length - drafts} approved payrolls mixed`);
    if (r.rows.some((x) => x.status === 'Paid' || x.advancePayment?.advancePaidAt)) problems.push('already paid');
    apps.forEach((a) => {
      if (!['draft', 'pending_authority'].includes(a.workflowStatus)) problems.push(`payment for ${a.companyName} is ${a.workflowStatus}`);
      if ((a.payrollIds || []).some((id) => !ids.has(String(id)))) problems.push(`payment for ${a.companyName} also holds employees of another run`);
      if (a.advanceBatch) problems.push(`payment for ${a.companyName} already has a batch`);
    });
    if (problems.length) {
      skipped += 1;
      console.log(`\nLEFT ALONE: ${label}\n  ${problems.join('; ')}`);
      continue;
    }

    const mk = `${r.year}-${r.month}`;
    if (nextSeq[mk] === undefined) {
      // eslint-disable-next-line no-await-in-loop
      const last = await Batches.find({ month: r.month, year: r.year }).sort({ sequence: -1 }).limit(1).toArray();
      nextSeq[mk] = (last[0]?.sequence || 0) + 1;
    }
    const sequence = nextSeq[mk];
    nextSeq[mk] += 1;
    const batchNumber = `ADV-${r.year}-${String(r.month).padStart(2, '0')}-${String(sequence).padStart(2, '0')}`;
    // eslint-disable-next-line no-await-in-loop
    const monthApproval = await MonthApprovals.findOne({ month: r.month, year: r.year });
    const approved = drafts === 0;
    const fa = monthApproval?.financeApprovalAuthorities || {};
    const gmHr = fa.financeControllerUser && String(fa.financeControllerUser) !== String(r.by || '') ? fa.financeControllerUser : null;

    const batch = {
      _id: new mongoose.Types.ObjectId(),
      batchNumber,
      month: r.month,
      year: r.year,
      sequence,
      reason: r.reason,
      createdBy: r.by,
      payrollCount: r.rows.length,
      financeApprovalAuthorities: approved
        ? { accountsOfficerUser: fa.accountsOfficerUser || r.by, accountsManagerUser: null, financeControllerUser: fa.financeControllerUser || null }
        : { accountsOfficerUser: r.by, accountsManagerUser: null, financeControllerUser: gmHr },
      financeAuthorityApprovals: approved ? (monthApproval?.financeAuthorityApprovals || []) : [],
      financeAuthoritiesAssignedBy: approved ? (monthApproval?.financeAuthoritiesAssignedBy || r.by) : r.by,
      financeAuthoritiesAssignedAt: approved ? (monthApproval?.financeAuthoritiesAssignedAt || r.at) : new Date(),
      authorityStatus: approved ? 'approved' : 'pending',
      createdAt: r.at,
      updatedAt: new Date(),
      __v: 0
    };
    made += 1;
    console.log(`\n${batchNumber}: ${label}`);
    console.log(`  HR approval: ${approved ? `approved (sign-offs copied from the ${MONTHS[r.month]} approval)` : `pending — GM HR ${gmHr ? 'pre-filled from the month approval, can be changed' : 'to be picked on the Payroll page'}`}`);
    console.log(`  Finance payments tagged: ${apps.length ? apps.map((a) => `${a.companyName}${a.projectName ? ` — ${a.projectName}` : ''} (${a.workflowStatus}, ${a.payrollIds.length})`).join(', ') : 'none yet'}`);
    const notInPayment = r.rows.filter((x) => !apps.some((a) => a.payrollIds.some((id) => String(id) === String(x._id)))).length;
    if (approved && notInPayment) console.log(`  Not yet in any Finance payment: ${notInPayment}`);

    if (WRITE) {
      // eslint-disable-next-line no-await-in-loop
      await Batches.insertOne(batch);
      // eslint-disable-next-line no-await-in-loop
      const pr = await Payrolls.updateMany({ _id: { $in: r.rows.map((x) => x._id) }, advanceBatch: { $in: [null] } }, { $set: { advanceBatch: batch._id, advanceBatchNumber: batchNumber } });
      // eslint-disable-next-line no-await-in-loop
      const ar = apps.length
        ? await Apps.updateMany({ _id: { $in: apps.map((a) => a._id) }, advanceBatch: { $in: [null] } }, { $set: { advanceBatch: batch._id, advanceBatchNumber: batchNumber } })
        : { modifiedCount: 0 };
      console.log(`  saved: ${pr.modifiedCount} payrolls, ${ar.modifiedCount} payments`);
    }
  }
  console.log(`\n${made} batch(es) ${WRITE ? 'made' : 'to make'}, ${skipped} run(s) left alone.`);
};

run()
  .catch((e) => { console.error('ERROR', e.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());

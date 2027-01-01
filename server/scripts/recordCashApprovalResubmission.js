/**
 * One-time: CA-202612-0006 was returned by the CEO on 31 Dec 2026 and resubmitted the same day, before the system
 * recorded what an initiator changes after a CEO return. This adds that record, so that the CEO sees it in the document.
 *
 * The version the CEO returned is rebuilt from Audit's copy of 17 Dec plus the one change recorded at the resubmission
 * of 17 Dec (Cofee, rate 290 to 2090); its total must be the recorded 766,484, otherwise nothing is done.
 *
 * Usage: node server/scripts/recordCashApprovalResubmission.js --uri <mongodb uri> [--direct] [--write]
 * Without --write nothing is written. Safe to run again. Only the `resubmissions` field is added.
 */
const mongoose = require('mongoose');
const { buildCashApprovalChanges } = require('../utils/cashApprovalResubmission');

const CA_NUMBER = 'CA-202612-0006';
const TOTAL_AT_RETURN = 766484;
const arg = (name) => { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : null; };
const WRITE = process.argv.includes('--write');

(async () => {
  const uri = arg('--uri');
  if (!uri) throw new Error('--uri is required');
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000, ...(process.argv.includes('--direct') ? { directConnection: true } : {}) });
  const col = mongoose.connection.db.collection('cashapprovals');
  const ca = await col.findOne({ caNumber: CA_NUMBER });
  if (!ca) throw new Error(`${CA_NUMBER} not found`);
  if (ca.resubmissions?.length) { console.log('Already recorded, nothing to do.'); return; }

  const history = ca.workflowHistory || [];
  const at = history.findIndex((h) => h.fromStatus === 'Returned from CEO Office' && h.toStatus === 'Forwarded to CEO');
  const back = history[at];
  const returned = history[at - 1];
  if (!back || returned?.toStatus !== 'Returned from CEO Office') throw new Error('The CEO return and resubmission were not found');
  if (ca.status !== 'Forwarded to CEO' || at !== history.length - 1) throw new Error(`The request has moved on since (now ${ca.status}); not recorded`);

  const items = JSON.parse(JSON.stringify(ca.auditSnapshotAtReturn?.items || []));
  const coffee = items.find((i) => i.itemName === 'Cofee');
  if (coffee?.unitPrice !== 290) throw new Error('Audit copy is not as expected');
  coffee.unitPrice = 2090;
  coffee.amount = coffee.quantity * 2090;
  const total = items.reduce((s, i) => s + (Number(i.amount) || 0), 0);
  if (total !== TOTAL_AT_RETURN) throw new Error(`Rebuilt total ${total} is not ${TOTAL_AT_RETURN}`);

  const all = buildCashApprovalChanges({ items }, ca);
  // Names were not recorded on 17 Dec, so a renamed line cannot be dated: it goes in the remark
  const renamed = all.filter((c) => c.field === 'Item name');
  const changes = all.filter((c) => c.field !== 'Item name');
  const record = {
    _id: new mongoose.Types.ObjectId(),
    returnedBy: returned.changedBy,
    returnedAt: returned.changedAt,
    returnedStage: returned.module,
    reason: returned.comments,
    resubmittedBy: back.changedBy,
    resubmittedAt: back.changedAt,
    note: '',
    compared: true,
    changes,
    totalFrom: TOTAL_AT_RETURN,
    totalTo: ca.totalAmount,
    systemRemark: renamed.map((c) => `Item name "${c.from}" was also changed to "${c.to}" on 17 or 31 December 2026 (the exact day was not recorded).`).join(' ')
  };
  changes.forEach((c) => console.log(`${c.item}: ${c.field} ${c.from} -> ${c.to} | ${c.amountFrom} -> ${c.amountTo}`));
  console.log(`${changes.length} changes, total ${record.totalFrom} -> ${record.totalTo}`);
  console.log(record.systemRemark);
  if (!WRITE) { console.log('Nothing written (add --write).'); return; }
  const r = await col.updateOne({ _id: ca._id, status: 'Forwarded to CEO', 'resubmissions.0': { $exists: false } }, { $set: { resubmissions: [record] } });
  console.log(r.modifiedCount === 1 ? 'Recorded.' : 'Not recorded: the request changed meanwhile.');
})()
  .catch((e) => { console.error(e.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());

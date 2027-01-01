/**
 * One-time (Jan 2027): the Sr Director step was removed from New-Hiring Approval and Increment Approval. Requests
 * already approved by the Chairman and still waiting at the Sr Director move to the CEO. No signature is added for the Sr Director.
 *
 * Usage: node server/scripts/skipSrDirectorStep.js --uri <mongodb uri> [--direct] [--write]
 * Without --write nothing is written. Safe to run again. Only workflowStatus (and updatedAt) changes.
 */
const mongoose = require('mongoose');

const arg = (name) => { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : null; };
const WRITE = process.argv.includes('--write');

(async () => {
  const uri = arg('--uri');
  if (!uri) throw new Error('--uri is required');
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10000, ...(process.argv.includes('--direct') ? { directConnection: true } : {}) });
  for (const [name, title, unit] of [['nonemployeerecords', 'New-Hiring', 'candidates'], ['incrementapprovals', 'Increment', 'employees']]) {
    const col = mongoose.connection.db.collection(name);
    const rows = await col.find({ workflowStatus: 'Pending Sr Director' }).toArray();
    console.log(`${title}: ${rows.length} request(s) waiting at the Sr Director`);
    for (const r of rows) {
      const label = `${r.recordNumber} (${(r.employees || []).length} ${unit})`;
      if (!r.chairmanApprovedBy) { console.log(`${label}: no Chairman approval, left as it is`); continue; }
      if (!WRITE) { console.log(`${label}: would move to the CEO`); continue; }
      const res = await col.updateOne(
        { _id: r._id, workflowStatus: 'Pending Sr Director' },
        { $set: { workflowStatus: 'Forwarded to CEO', updatedAt: new Date() } }
      );
      console.log(`${label}: ${res.modifiedCount === 1 ? 'moved to the CEO' : 'changed meanwhile, not moved'}`);
    }
  }
  if (!WRITE) console.log('Nothing written (add --write).');
})()
  .catch((e) => { console.error(e.message); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());

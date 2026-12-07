/**
 * Put the COO back into Main Project budget approval chains that are still open (Dec 2026):
 * Javed Karim Butt (Sr. Manager Costing) → COO → Pre-Audit → Audit Director → CEO.
 *
 *   node server/scripts/add-coo-to-budget-approvals.js                          dry run: list what would change
 *   node server/scripts/add-coo-to-budget-approvals.js --apply --backup=FILE    write (old chains saved to FILE first)
 *
 * Only budgets in Draft (incl. returned) or Submitted are touched; approved budgets are left alone.
 * The COO step goes right after Javed Karim Butt (or after the Costing row; first when neither is there).
 * Submitted budgets already past that point come back to the COO: signatures given after it stay, and once the COO
 * approves the budget moves on to the first step that has not signed yet. The COO is notified for those.
 * Uses MONGODB_URI (and MONGODB_DB, default sgc_erp).
 */
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const args = process.argv.slice(2);
const flag = (name) => args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
const value = (name) => (flag(name) || '').split('=').slice(1).join('=');
const APPLY = Boolean(flag('apply'));

const User = require('../models/User');
const ConstructionProject = require('../models/projectManagement/ConstructionProject');

const personName = (u) => [u?.firstName, u?.lastName].filter(Boolean).join(' ').trim();
const isAudit = (a) => ['audit_initial', 'audit_director'].includes(a?.stage);
const isCostingRow = (a) => !isAudit(a) && (/javed\s+karim\s+butt/i.test(a?.name || '') || /costing/i.test(a?.role || ''));
const isCooRow = (a, cooId) => String(a?.user || '') === cooId || (!isAudit(a) && /chief operating officer|\bcoo\b/i.test(a?.role || ''));

(async () => {
  await mongoose.connect(process.env.MONGODB_URI, {
    dbName: process.env.MONGODB_DB || 'sgc_erp',
    directConnection: true,
    serverSelectionTimeoutMS: 10000
  });

  const coos = await User.find({ $expr: { $regexMatch: { input: { $concat: ['$firstName', ' ', '$lastName'] }, regex: 'nawaz\\s+janjua', options: 'i' } } })
    .select('firstName lastName position isActive').lean();
  if (coos.length !== 1) {
    console.error(`Expected one user named Nawaz Janjua, found ${coos.length}: ${coos.map(personName).join(', ')}`);
    process.exit(1);
  }
  const coo = coos[0];
  const cooId = String(coo._id);
  console.log(`COO: ${personName(coo)} (${coo.position || 'no designation'}) ${cooId}${coo.isActive === false ? ' — ACCOUNT INACTIVE' : ''}\n`);
  if (coo.isActive === false && APPLY) {
    console.error('The COO\'s user account is inactive — he could not sign. Activate the account first, then run with --apply.');
    process.exit(1);
  }

  const projects = await ConstructionProject.find({
    parentProject: null,
    budgetStatus: { $in: ['Draft', 'Submitted'] },
    'budgetRequest.approvers.0': { $exists: true }
  }).select('name projectNumber budgetStatus budgetRequest');

  const backup = [];
  const notify = [];
  let changed = 0;
  for (const p of projects) {
    const br = p.budgetRequest;
    const chain = br.approvers;
    const label = `${p.projectNumber || p._id} ${p.name} [${p.budgetStatus}]`;
    const before = chain.map((a, i) => `${i === br.currentStep ? '▶ ' : ''}${a.name || a.role} (${a.status})`).join(' → ');
    if (chain.some((a) => isCooRow(a, cooId))) {
      console.log(`SKIP ${label}: already has the COO\n   ${before}\n`);
      continue;
    }
    const costingIdx = chain.findIndex(isCostingRow);
    const at = costingIdx >= 0 ? costingIdx + 1 : 0;

    let newStep = br.currentStep;
    let backToCoo = false;
    if (p.budgetStatus === 'Submitted' && br.currentStep >= at) {
      newStep = at; // past Javed already: it is the COO's turn now
      backToCoo = true;
    }

    backup.push({ _id: p._id, budgetStatus: p.budgetStatus, approvers: chain.map((a) => a.toObject()), currentStep: br.currentStep });
    chain.splice(at, 0, {
      role: 'Chief Operating Officer', stage: 'person', user: coo._id, name: personName(coo),
      designation: coo.position || '', status: 'Pending', remarks: '', signature: '', changes: []
    });
    br.currentStep = newStep;
    const after = chain.map((a, i) => `${i === br.currentStep ? '▶ ' : ''}${a.name || a.role} (${a.status})`).join(' → ');
    console.log(`${APPLY ? 'UPDATED' : 'WOULD UPDATE'} ${label}${costingIdx < 0 ? ' — no Costing row, COO put first' : ''}${backToCoo ? ' — now waiting for the COO' : ''}`);
    console.log(`   before: ${before}\n   after:  ${after}\n`);
    changed += 1;

    if (APPLY) {
      br.history.push({ action: 'COO approval step added back (after Sr. Manager Costing)', name: 'System', at: new Date() });
      p.markModified('budgetRequest');
      await p.save();
      if (backToCoo) notify.push(p);
    }
  }

  if (APPLY && backup.length) {
    const file = value('backup') || `backups/add-coo-to-budget-approvals-${Date.now()}.json`;
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ takenAt: new Date(), coo: cooId, projects: backup }, null, 2));
    console.log(`Backup of the old chains: ${file}`);
  }

  if (notify.length) {
    try {
      const { createAndEmitNotification } = require('../services/realtimeNotificationService');
      for (const p of notify) {
        await createAndEmitNotification({
          recipientIds: [cooId],
          title: `Budget for your approval: ${p.name}`,
          message: `The budget for ${p.name} is waiting for your approval (COO step added back to budget approvals).`,
          type: 'info', category: 'approval', priority: 'high',
          actionUrl: `/budget-approvals?project=${p._id}`,
          metadata: { entityId: p._id, entityType: 'ConstructionProject' }
        });
      }
      console.log(`Notified the COO about ${notify.length} budget(s)`);
    } catch (err) {
      console.warn('Could not notify the COO:', err.message);
    }
  }

  console.log(`\n${changed} budget(s) ${APPLY ? 'updated' : 'would be updated'}, ${projects.length - changed} left as they are.`);
  await mongoose.disconnect();
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

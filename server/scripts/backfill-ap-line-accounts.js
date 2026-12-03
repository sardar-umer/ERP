/**
 * AP bills raised from HR (employee loans, death assistance, final settlements) were saved with no account on
 * their lines — the debit account lived only in the posted voucher. The bill Edit screen then showed
 * "Default (Auto/6200)". This copies the voucher's debit account onto each such line (nothing else changes,
 * no journal is touched). Safe to run more than once. Usage:
 *   node server/scripts/backfill-ap-line-accounts.js --dry-run     (report only)
 *   node server/scripts/backfill-ap-line-accounts.js               (apply)
 * Uses MONGODB_URI in production (NODE_ENV=production), otherwise MONGODB_URI_LOCAL.
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });
const mongoose = require('mongoose');

const DRY = process.argv.includes('--dry-run');
const TYPES = ['employee_loan', 'death_assistance', 'final_settlement'];
const uri = process.env.NODE_ENV === 'production' ? process.env.MONGODB_URI : (process.env.MONGODB_URI_LOCAL || process.env.MONGODB_URI);

(async () => {
  await mongoose.connect(uri, uri.includes(':27018') ? { directConnection: true } : {});
  const AccountsPayable = require('../models/finance/AccountsPayable');
  const Account = require('../models/finance/Account');
  const { findBillPostedJournal } = require('../utils/apBillJournalSync');

  const blank = (li) => !li.account && !li.expenseAccount && !li.expenseAccountNumber;
  const bills = await AccountsPayable.find({ referenceType: { $in: TYPES }, status: { $ne: 'cancelled' } })
    .select('billNumber referenceType lineItems status').lean();
  const todo = bills.filter((b) => (b.lineItems || []).some(blank));
  console.log(`${DRY ? '[dry run] ' : ''}${bills.length} HR bills, ${todo.length} with lines missing an account`);

  let fixed = 0;
  let skipped = 0;
  for (const b of todo) {
    const je = await findBillPostedJournal(b);
    const debits = (je?.lines || []).filter((l) => (Number(l.debit) || 0) > 0 && l.account);
    if (!debits.length) {
      console.log(`  skip ${b.billNumber} (${b.referenceType}): no posted voucher`);
      skipped += 1;
      continue;
    }
    const set = {};
    const shown = [];
    for (const [i, li] of b.lineItems.entries()) {
      if (!blank(li)) continue;
      const pick = debits.length === b.lineItems.length ? debits[i] : debits[0];
      set[`lineItems.${i}.account`] = pick.account;
      const acc = await Account.findById(pick.account).select('accountNumber name').lean();
      shown.push(`${acc?.accountNumber || '?'} ${acc?.name || ''}`.trim());
    }
    console.log(`  ${b.billNumber} (${b.referenceType}, ${b.status}, voucher ${je.entryNumber}): ${shown.join(', ')}`);
    if (!DRY) await AccountsPayable.updateOne({ _id: b._id }, { $set: set });
    fixed += 1;
  }
  console.log(`${DRY ? 'Would fix' : 'Fixed'} ${fixed} bills, skipped ${skipped}`);
  await mongoose.disconnect();
})().catch(async (e) => {
  console.error(e);
  await mongoose.disconnect();
  process.exit(1);
});

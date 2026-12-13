/**
 * Fiscal periods were once unique on { year, month } — one period per month for the whole database. Periods are per
 * finance company now (unique on { companyId, year, month }), but an old database can still carry the unique
 * year_1_month_1 index, and then a second company cannot get that month ("Generate Financial Year" makes fewer than
 * 12 periods or fails). This drops that old index and creates it again without the unique rule (as the model declares).
 * Periods themselves are not changed.
 *
 *   node server/scripts/fix-fiscal-period-index.js                 dry run on the local database (MONGODB_URI_LOCAL)
 *   node server/scripts/fix-fiscal-period-index.js --apply         fix the local database
 *   node server/scripts/fix-fiscal-period-index.js --prod          dry run on production (SSH tunnel, port 27018)
 *   node server/scripts/fix-fiscal-period-index.js --prod --apply  fix production
 */
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const args = process.argv.slice(2);
const APPLY = args.includes('--apply');
const PROD = args.includes('--prod');

const uri = () => {
  if (!PROD) {
    require('dotenv').config({ path: path.join(__dirname, '../../.env.local') });
    require('dotenv').config({ path: path.join(__dirname, '../../.env') });
    return process.env.MONGODB_URI_LOCAL; // never the production URI without --prod
  }
  const text = fs.readFileSync(path.join(__dirname, '../../.env.production'), 'utf8');
  const raw = text.match(/^MONGODB_URI\s*=\s*(.+)$/m)[1].trim().replace(/^['"]|['"]$/g, '');
  const u = new URL(raw);
  u.port = '27018';
  u.pathname = '/sgc_erp';
  u.searchParams.set('directConnection', 'true');
  return u.toString();
};

(async () => {
  await mongoose.connect(uri(), { serverSelectionTimeoutMS: 15000 });
  const db = mongoose.connection.db;
  console.log(`${PROD ? 'PRODUCTION' : `Database ${db.databaseName}`} — ${APPLY ? 'APPLY' : 'dry run (add --apply to fix)'}\n`);

  const col = db.collection('fiscalperiods');
  const indexes = await col.indexes();
  indexes.forEach((i) => console.log(`  ${i.name.padEnd(28)} ${JSON.stringify(i.key)}${i.unique ? '  UNIQUE' : ''}`));
  const old = indexes.find((i) => i.name === 'year_1_month_1' && i.unique);
  const perCompany = indexes.find((i) => i.unique && i.key.companyId === 1 && i.key.year === 1 && i.key.month === 1);

  const byMonth = await col.aggregate([
    { $group: { _id: { year: '$year', month: '$month' }, companies: { $addToSet: '$companyId' } } },
    { $group: { _id: null, months: { $sum: 1 } } }
  ]).toArray();
  console.log(`\n  ${byMonth[0]?.months || 0} month(s) have periods.`);

  if (!old) {
    console.log('\nNothing to fix: year_1_month_1 is not unique.');
  } else if (!APPLY) {
    console.log('\nyear_1_month_1 is UNIQUE — only one company can have each month. Run with --apply to fix.');
  } else {
    if (!perCompany) {
      await col.createIndex({ companyId: 1, year: 1, month: 1 }, { unique: true });
      console.log('\nCreated the per-company unique index { companyId, year, month }.');
    }
    await col.dropIndex('year_1_month_1');
    await col.createIndex({ year: 1, month: 1 });
    console.log('\nDone: year_1_month_1 is now an ordinary (not unique) index.');
  }
  await mongoose.disconnect();
})().catch(async (e) => {
  console.error(e.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});

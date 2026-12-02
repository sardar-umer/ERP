/**
 * Worksheet rows of the blue-collar KPIs from HR's documents (Driver, Security Guard, Watchman, Office Boy,
 * Janitor, Executive Protection) were saved with only the short KPI name, e.g. "Office Cleaning & Housekeeping".
 * This rewrites those rows to HR's full text — "Office Cleaning & Housekeeping: Ensure daily cleaning ...
 * Target: Minimum 95% cleanliness inspection score." — on every month's sheet that carries the current pack.
 * Only the KPI text changes; weights and marks stay as they are. Rows whose text was edited by hand are left alone.
 *
 * Usage:
 *   node server/scripts/expand-blue-collar-kpi-titles.js            # dry run
 *   node server/scripts/expand-blue-collar-kpi-titles.js --apply
 */
const path = require('path');
const fsSync = require('fs');

const repoRoot = path.join(__dirname, '..', '..');
const envPath = path.join(repoRoot, '.env');
const localPath = path.join(repoRoot, '.env.local');
if (fsSync.existsSync(envPath)) require('dotenv').config({ path: envPath });
if (fsSync.existsSync(localPath)) require('dotenv').config({ path: localPath, override: true });

const { connectDB, disconnectDB } = require('../config/database');
const Employee = require('../models/hr/Employee');
require('../models/hr/Designation');
const KPIWorksheet = require('../models/hr/KPIWorksheet');
const { findCatalogEntryForTitle, isExactCatalogMatch, catalogRowTitle } = require('../utils/blueCollarKpiCatalog');

async function main() {
  const apply = process.argv.includes('--apply');
  await connectDB();
  console.log(`${apply ? 'APPLYING' : 'DRY RUN'}\n`);

  const employees = await Employee.find({ isDeleted: { $ne: true } })
    .select('_id employeeId firstName lastName position placementDesignation')
    .populate('placementDesignation', 'title')
    .lean();

  const summary = {};
  for (const emp of employees) {
    const title = emp.placementDesignation?.title || emp.position || '';
    const entry = findCatalogEntryForTitle(title);
    if (!entry || !isExactCatalogMatch(title, entry)) continue;
    const fullByShort = new Map(
      (entry.items || []).filter((i) => i.details).map((i) => [i.kpi.trim().toLowerCase(), catalogRowTitle(i)])
    );
    if (!fullByShort.size) continue;

    const sheets = await KPIWorksheet.find({ employee: emp._id }).select('_id year month rows').lean();
    for (const sheet of sheets) {
      const $set = {};
      (sheet.rows || []).forEach((r, i) => {
        const full = fullByShort.get(String(r.kpiArea || '').trim().toLowerCase());
        if (full && full !== r.kpiArea) $set[`rows.${i}.kpiArea`] = full;
      });
      const n = Object.keys($set).length;
      // Only sheets on the current pack: an older KPI set can share a title (e.g. "Washroom Cleaning & Hygiene")
      // whose wording was different then
      if (!n || n < fullByShort.size) continue;
      const s = summary[entry.designation] || (summary[entry.designation] = { sheets: 0, rows: 0 });
      s.sheets += 1;
      s.rows += n;
      console.log(`  ${emp.employeeId || emp._id} ${emp.firstName || ''} ${emp.lastName || ''} — ${title} ${sheet.year}-${String(sheet.month).padStart(2, '0')}: ${n} row(s)`);
      if (apply) await KPIWorksheet.updateOne({ _id: sheet._id }, { $set });
    }
  }

  console.log('');
  Object.entries(summary).forEach(([d, s]) => console.log(`${d.padEnd(30)} sheets: ${s.sheets}, rows: ${s.rows}`));
  if (!Object.keys(summary).length) console.log('Nothing to change.');
  if (!apply) console.log('\nDry run only — re-run with --apply to update the worksheets.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    try { await disconnectDB(); } catch (_) { /* ignore */ }
  });

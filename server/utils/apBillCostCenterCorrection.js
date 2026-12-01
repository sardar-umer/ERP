/**
 * Finance corrects the cost center(s) of a vendor bill.
 *
 * A bill can have one cost center per line (centralized store bills: one per item row). Finance can change any row;
 * the bill's own cost center then becomes the row cost center with the largest amount. The bill's posted journal and
 * its General Ledger rows follow, so the Cost Center P&L moves with the correction, and a linked centralized store
 * bill gets the same row cost centers.
 */
const mongoose = require('mongoose');
const GeneralLedger = require('../models/finance/GeneralLedger');
const FinanceHelper = require('./financeHelper');
const { findBillPostedJournal } = require('./apBillJournalSync');
const { cleanId, financeCostCenterMapper } = require('./storeBillLineCostCenters');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const lineAmount = (li) => round2((Number(li.quantity) || 1) * (Number(li.unitPrice) || 0));
const statusError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });

/** Row cost center with the largest amount */
const mainCostCenterOf = (lineItems, rowIds) => {
  const totals = new Map();
  rowIds.forEach((id, i) => { if (id) totals.set(id, (totals.get(id) || 0) + lineAmount(lineItems[i] || {})); });
  if (!totals.size) return null;
  return [...totals.entries()].sort((a, b) => b[1] - a[1])[0][0];
};

/** Re-tag the bill's posted journal and repost its General Ledger rows (amounts and balances do not change) */
const retagJournal = async (bill, rowIds, mainId) => {
  const journal = await findBillPostedJournal(bill);
  if (!journal) return null;
  const toFinance = financeCostCenterMapper(bill.companyId || journal.companyId);
  const mainFinance = await toFinance(mainId);
  const positiveRows = (bill.lineItems || []).map((li, i) => ({ amount: lineAmount(li), id: rowIds[i] }))
    .filter((r) => r.amount > 0);
  const debitLines = journal.lines.filter((l) => (Number(l.debit) || 0) > 0);
  // Expense lines were posted one per bill line, in order; if that no longer lines up, tag them all with the main one
  const oneToOne = debitLines.length === positiveRows.length;
  let d = 0;
  for (const line of journal.lines) {
    if ((Number(line.debit) || 0) > 0) {
      const rowId = oneToOne ? positiveRows[d].id : mainId;
      line.costCenter = (await toFinance(rowId || mainId)) || mainFinance || line.costCenter || null;
      d += 1;
    } else {
      line.costCenter = mainFinance || line.costCenter || null;
    }
  }
  if (mainFinance) journal.costCenter = mainFinance;
  journal.markModified('lines');
  await journal.save();
  await GeneralLedger.deleteMany({ journalEntry: journal._id });
  await FinanceHelper.postToGeneralLedger(journal._id);
  return journal;
};

/** Copy the corrected row cost centers back to the centralized store bill the Finance bill came from */
const syncStoreBill = async (bill, rowIds, mainId) => {
  if (bill.referenceType !== 'utility_bill' || !bill.referenceId) return;
  const UtilityBill = require('../models/hr/UtilityBill');
  const ub = await UtilityBill.findById(bill.referenceId).select('billLines costCenter').lean();
  if (!ub) return;
  const $set = { costCenter: mainId };
  // Finance lines were built from the store bill rows with an amount, in order
  const rowIdx = (ub.billLines || []).map((l, i) => (round2(l.amount) > 0 ? i : -1)).filter((i) => i >= 0);
  if (rowIdx.length === rowIds.length) {
    rowIdx.forEach((storeIdx, i) => { if (rowIds[i]) $set[`billLines.${storeIdx}.costCenter`] = rowIds[i]; });
  }
  await UtilityBill.updateOne({ _id: ub._id }, { $set });
};

/**
 * @param bill       AccountsPayable document
 * @param rowIds     store cost center id per bill line (same order as bill.lineItems); for a bill without lines,
 *                   one id for the whole bill
 * @returns { changed: [{ row, from, to }], mainId, journal }
 */
const correctBillCostCenters = async (bill, rowIds, { actorId, reason }) => {
  const CostCenter = mongoose.model('CostCenter');
  const { costCenterProblem } = require('./costCenterPolicy');
  const lines = bill.lineItems || [];
  const ids = (lines.length ? rowIds.slice(0, lines.length) : rowIds.slice(0, 1)).map(cleanId);
  if (!ids.length || ids.some((id) => !id)) throw statusError(lines.length > 1 ? 'Pick a cost center for every line' : 'Pick a cost center');
  for (const id of [...new Set(ids)]) {
    const problem = await costCenterProblem(id, bill.companyId);
    if (problem) throw statusError(`Cost center: ${problem}`);
  }

  const before = lines.length ? lines.map((li) => cleanId(li.costCenter) || cleanId(bill.costCenter)) : [cleanId(bill.costCenter)];
  const mainId = lines.length ? mainCostCenterOf(lines, ids) : ids[0];
  const changed = ids.map((to, i) => ({ row: i, from: before[i], to })).filter((c) => c.from !== c.to);
  if (!changed.length && cleanId(bill.costCenter) === mainId) throw statusError('Nothing changed — the bill already has these cost centers');
  const hadAny = before.some(Boolean);
  if (hadAny && !String(reason || '').trim()) throw statusError('Give a reason for changing the cost center');

  lines.forEach((li, i) => { li.costCenter = ids[i]; });
  bill.costCenter = mainId;
  bill.markModified('lineItems');

  // History text: "Line 2 (Electricity …): CC-013 Horticulture → CC-014 Infrastructure"
  const ccDocs = await CostCenter.find({ _id: { $in: [...new Set([...before, ...ids].filter(Boolean))] } }).select('code name').lean();
  const label = (id) => { const c = ccDocs.find((x) => String(x._id) === String(id)); return c ? `${c.code} — ${c.name}` : 'none'; };
  const parts = changed.map((c) => (lines.length > 1
    ? `line ${c.row + 1}${lines[c.row]?.itemName ? ` (${String(lines[c.row].itemName).slice(0, 40)})` : ''}: ${label(c.from)} → ${label(c.to)}`
    : `${label(c.from)} → ${label(c.to)}`));
  bill.workflowHistory = Array.isArray(bill.workflowHistory) ? bill.workflowHistory : [];
  bill.workflowHistory.push({
    fromStatus: bill.status,
    toStatus: bill.status,
    changedBy: actorId,
    changedAt: new Date(),
    comments: `Cost center ${hadAny ? 'changed' : 'set'}: ${parts.join('; ') || label(mainId)}${reason ? `. Reason: ${String(reason).trim()}` : ''}`,
    module: 'Finance'
  });
  await bill.save();

  const journal = await retagJournal(bill, lines.length ? ids : [mainId], mainId);
  await syncStoreBill(bill, ids, mainId).catch((e) => console.error('Store bill cost center sync failed:', e.message));
  return { changed, mainId, journal, mainLabel: label(mainId) };
};

module.exports = { correctBillCostCenters, mainCostCenterOf };

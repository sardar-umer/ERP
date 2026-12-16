/**
 * Brings Taj Residencia's books in line with everything already in Taj Utilities & Charges:
 *
 *  1. bills      every bill's receivable at its OWN charges (+ arrears brought forward on a property's first bill);
 *                receivables whose bill is gone, or booked twice, go back to zero
 *  2. deposits   Dr bank (Taj bank mapping), Cr Resident Advances — an unmapped bank is left waiting
 *  3. payments   Dr Resident Advances, Cr Accounts Receivable (+ surcharge)
 *  4. transfers  between residents
 *  5. receipts   Receipts screen / BankIslami: Dr bank, Cr Accounts Receivable
 *
 * Safe to run again: bills are compared with what is booked at that moment, the rest only when never booked.
 * Run from the Banks screen (preview first) or server/scripts/tajFinanceBackfill.js.
 */
const mongoose = require('mongoose');
const TF = require('./tajFinancePosting');
const TajFinanceRun = require('../models/tajResidencia/TajFinanceRun');

const MODULE = 'taj_utilities';
const STEPS = ['bills', 'deposits', 'payments', 'transfers', 'receipts'];
const STALE_MS = 10 * 60 * 1000;
const PREVIEW_VALID_MS = 24 * 60 * 60 * 1000;
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const M = (n) => mongoose.model(n);
const httpError = (statusCode, message) => Object.assign(new Error(message), { statusCode });

// ── 1. Bills ────────────────────────────────────────────────────────────────

/** Every difference between the bills and what is booked, read in bulk. Writes nothing. */
async function compareBills() {
  const accounts = await TF.billAccounts();
  const [invoices, records, entries] = await Promise.all([
    M('PropertyInvoice').find({}).lean(),
    M('AccountsReceivable').find({ module: MODULE }).sort({ createdAt: 1 }).select('invoiceNumber referenceId totalAmount status').lean(),
    M('JournalEntry').find({ module: MODULE, status: 'posted', referenceType: 'invoice' }).select('referenceId lines.account lines.debit lines.credit').lean()
  ]);
  const booked = new Map();
  entries.forEach((e) => {
    const k = String(e.referenceId);
    if (!booked.has(k)) booked.set(k, new Map());
    const m = booked.get(k);
    (e.lines || []).forEach((l) => m.set(String(l.account), r2((m.get(String(l.account)) || 0) + (l.debit || 0) - (l.credit || 0))));
  });
  // Correcting an entry of another company from Taj Residencia would put both companies' books wrong
  const used = [...new Set(entries.flatMap((e) => (e.lines || []).map((l) => String(l.account))))];
  const foreign = await M('Account').countDocuments({ _id: { $in: used }, companyId: { $ne: accounts.companyId } });
  if (foreign) throw httpError(409, `Some Taj bills are booked on ${foreign} account(s) outside Taj Residencia. Move them first (moveTajReceivablesToTajResidencia.js)`);
  const onAr = (ar) => booked.get(String(ar._id))?.get(String(accounts.ar._id)) || 0;

  const byBill = new Map();
  records.forEach((ar) => {
    const k = String(ar.referenceId || '');
    if (!byBill.has(k)) byBill.set(k, []);
    byBill.get(k).push(ar);
  });
  const billIds = new Set(invoices.map((i) => String(i._id)));
  const goneByNumber = new Map();
  records.forEach((ar) => {
    if (!billIds.has(String(ar.referenceId || '')) && !goneByNumber.has(ar.invoiceNumber)) goneByNumber.set(ar.invoiceNumber, ar);
  });

  const broughtForward = TF.broughtForwardIds(invoices);
  const out = {
    accounts, broughtForward, changed: [], gone: [],
    stats: { bills: invoices.length, right: 0, corrected: 0, neverBooked: 0, gone: 0, duplicates: 0, receivableNow: 0, receivableAfter: 0, broughtForward: 0 }
  };
  const { stats } = out;
  const takenOver = new Set();
  for (const inv of invoices) {
    const target = await TF.billReceivableParts(inv, { isBroughtForward: broughtForward.has(String(inv._id)) });
    stats.receivableAfter += target.total;
    stats.broughtForward += target.broughtForward;
    let list = byBill.get(String(inv._id)) || [];
    if (!list.length) {
      const old = goneByNumber.get(inv.invoiceNumber);
      if (old && !takenOver.has(String(old._id))) { takenOver.add(String(old._id)); list = [old]; }
    }
    if (!list.length) {
      if (target.total > 0) { stats.neverBooked += 1; out.changed.push(inv); } else stats.right += 1;
      continue;
    }
    const live = list.filter((a) => a.status !== 'cancelled');
    const primary = live[0] || list[0];
    const dups = live.filter((a) => a !== primary);
    list.forEach((a) => { stats.receivableNow += onAr(a); });
    const same = !dups.length && r2(primary.totalAmount) === target.total && String(primary.referenceId) === String(inv._id)
      && primary.status !== 'cancelled' && !TF.billDifference(booked.get(String(primary._id)) || new Map(), target, accounts).length;
    stats.duplicates += dups.length;
    if (same) stats.right += 1;
    else { stats.corrected += 1; out.changed.push(inv); }
  }
  records.forEach((ar) => {
    if (billIds.has(String(ar.referenceId || '')) || takenOver.has(String(ar._id))) return;
    stats.receivableNow += onAr(ar);
    if (ar.status === 'cancelled' && !TF.billDifference(booked.get(String(ar._id)) || new Map(), null, accounts).length) return;
    stats.gone += 1;
    out.gone.push(ar._id);
  });
  ['receivableNow', 'receivableAfter', 'broughtForward'].forEach((k) => { stats[k] = r2(stats[k]); });
  return out;
}

// ── 2–5. Money ──────────────────────────────────────────────────────────────

const neverBooked = { financePosting: { $exists: false } };
const newTally = () => ({ count: 0, amount: 0, posted: { count: 0, amount: 0 }, waiting: { count: 0, amount: 0 }, skipped: { count: 0, amount: 0 }, failed: { count: 0, amount: 0 }, reasons: {} });
const tallyUp = (t, fp, amount) => {
  const key = { posted: 'posted', pending: 'waiting', skipped: 'skipped' }[fp?.status] || 'failed';
  t.count += 1;
  t.amount = r2(t.amount + (amount || 0));
  t[key].count += 1;
  t[key].amount = r2(t[key].amount + (amount || 0));
  if (key !== 'posted') {
    const reason = String(fp?.reason || 'Not booked, no reason given').replace(/[.$]/g, ' ');
    t.reasons[reason] = t.reasons[reason] || { count: 0, amount: 0 };
    t.reasons[reason].count += 1;
    t.reasons[reason].amount = r2(t.reasons[reason].amount + (amount || 0));
  }
};

/**
 * Do the work (write = false: only report).
 * Options: write, only (Set of steps), limit (per step, for tests), userId, onProgress(step, done, total).
 */
async function runBackfill({ write = false, only = null, limit = 0, userId, onProgress = async () => {} } = {}) {
  const steps = new Set(only || STEPS);
  const wants = (s) => steps.has(s);
  const TT = M('TajTransaction');
  const PR = M('PropertyReceipt');
  const result = { write, errors: [], errorCount: 0 };
  const fail = (what, err) => {
    result.errorCount += 1;
    if (result.errors.length < 20) result.errors.push(`${what}: ${err.message}`);
  };
  const each = async (step, list, fn) => {
    const rows = limit ? list.slice(0, limit) : list;
    for (let i = 0; i < rows.length; i += 1) {
      if (i % 100 === 0) await onProgress(step, i, rows.length);
      await fn(rows[i]);
    }
    await onProgress(step, rows.length, rows.length);
  };

  if (wants('bills')) {
    await onProgress('bills', 0, 0);
    const plan = await compareBills();
    result.bills = plan.stats;
    if (write) {
      await each('bills', plan.changed, async (inv) => {
        try {
          const now = await M('PropertyInvoice').findById(inv._id).lean(); // it may have changed since the comparison
          if (now) await TF.syncBill(now, { isBroughtForward: plan.broughtForward.has(String(inv._id)), userId, accounts: plan.accounts });
        } catch (err) { fail(inv.invoiceNumber, err); }
      });
      await each('receivables of deleted bills', plan.gone, async (id) => {
        const ar = await M('AccountsReceivable').findById(id).lean();
        try {
          if (ar && !(await M('PropertyInvoice').exists({ _id: ar.referenceId }))) await TF.correctReceivable({ ar, why: 'gone', userId, accounts: plan.accounts });
        } catch (err) { fail(ar?.invoiceNumber || id, err); }
      });
    }
  }

  const banks = new Map();
  const bankResult = async (bank, method) => {
    const k = `${String(bank || '').trim().toLowerCase()}|${bank ? '' : String(method || '').toLowerCase()}`;
    if (!banks.has(k)) banks.set(k, await TF.resolveBankMapping(bank, method));
    const map = banks.get(k);
    return { status: !map.ok ? 'pending' : map.skip ? 'skipped' : 'posted', reason: map.reason };
  };

  if (wants('deposits')) {
    const t = newTally();
    const list = await TT.find({ ...neverBooked, transactionType: 'deposit' }).sort({ createdAt: 1 }).lean();
    await each('deposits', list, async (tx) => {
      if (write) tallyUp(t, await TF.postDeposit(tx._id, { userId: tx.createdBy || userId }), tx.amount);
      else if (TF.isRestoredDeposit(tx)) tallyUp(t, await TF.restorePreview(tx), tx.amount);
      else tallyUp(t, await bankResult(tx.bank, tx.paymentMethod), tx.amount);
    });
    result.deposits = t;
  }

  if (wants('payments')) {
    const t = newTally();
    const list = await TT.find({ ...neverBooked, transactionType: 'bill_payment' }).sort({ createdAt: 1 }).lean();
    await each('payments', list, async (tx) => {
      if (!write) { tallyUp(t, { status: 'posted' }, tx.amount); return; }
      const inv = tx.referenceId ? await M('PropertyInvoice').findById(tx.referenceId).lean() : null;
      tallyUp(t, await TF.postBillPayment(tx._id, {
        userId: tx.createdBy || userId, invoice: inv, paymentDate: TF.paymentOf(inv, tx)?.paymentDate || tx.createdAt
      }), tx.amount);
    });
    result.payments = t;
  }

  if (wants('transfers')) {
    const t = newTally();
    const list = (await TT.find({ ...neverBooked, transactionType: 'transfer', targetResident: { $ne: null } }).sort({ createdAt: 1 }).lean())
      .filter((tx) => r2(tx.balanceAfter) <= r2(tx.balanceBefore)); // the outgoing side only
    await each('transfers', list, async (tx) => {
      if (!write) { tallyUp(t, { status: 'posted' }, tx.amount); return; }
      tallyUp(t, await TF.postTransfer({
        fromResident: tx.resident, toResident: tx.targetResident, amount: tx.amount, date: tx.createdAt, txId: tx._id,
        userId: tx.createdBy || userId, note: tx.description
      }), tx.amount);
    });
    result.transfers = t;
  }

  if (wants('receipts')) {
    const t = newTally();
    const list = await PR.find({ ...neverBooked, status: { $ne: 'Cancelled' } }).sort({ receiptDate: 1 }).lean();
    await each('receipts', list, async (rc) => {
      tallyUp(t, write ? await TF.postReceipt(rc._id, { userId: rc.createdBy || userId }) : await bankResult(rc.bankName, rc.paymentMethod), rc.amount);
    });
    result.receipts = t;
  }

  // Bills and payments went in step by step: put every payment on its final bill
  if (write) await require('./tajReceivableSettlement').settleAll({ doWrite: true });
  result.check = await TF.financeCheck();
  return result;
}

// ── From the Banks screen ───────────────────────────────────────────────────

const status = async () => {
  const s = await TajFinanceRun.findOne({ key: 'taj' }).populate('startedBy', 'firstName lastName').lean();
  const alive = Boolean(s?.running && s.heartbeat && Date.now() - new Date(s.heartbeat).getTime() < STALE_MS);
  return { running: alive, mode: s?.mode || null, startedAt: s?.startedAt || null, startedBy: s?.startedBy || null, progress: s?.progress || null, preview: s?.preview || null, posted: s?.posted || null };
};

/** Take the lock; returns the function that does the work, so the request can answer at once. */
async function startRun({ mode, userId }) {
  if (!['preview', 'post'].includes(mode)) throw httpError(400, 'Choose preview or post');
  const now = new Date();
  if (mode === 'post') {
    const s = await status();
    const at = s.preview?.finishedAt ? new Date(s.preview.finishedAt).getTime() : 0;
    if (!at || s.preview.error || now.getTime() - at > PREVIEW_VALID_MS) throw httpError(409, 'Run a preview first and check it, then post');
  }
  await TajFinanceRun.updateOne({ key: 'taj' }, { $setOnInsert: { key: 'taj', running: false } }, { upsert: true });
  const lock = await TajFinanceRun.findOneAndUpdate(
    { key: 'taj', $or: [{ running: { $ne: true } }, { heartbeat: { $lt: new Date(now.getTime() - STALE_MS) } }] },
    { $set: { running: true, mode, heartbeat: now, startedAt: now, startedBy: userId, progress: { step: 'bills', done: 0, total: 0 } } },
    { new: true }
  );
  if (!lock) throw httpError(409, 'A preview or posting is already running');
  const mine = { key: 'taj', startedAt: now };

  return async () => {
    const beat = setInterval(() => TajFinanceRun.updateOne(mine, { $set: { heartbeat: new Date() } }).catch(() => {}), 30 * 1000);
    let result;
    try {
      result = await runBackfill({
        write: mode === 'post',
        userId,
        onProgress: (step, done, total) => TajFinanceRun.updateOne(mine, { $set: { progress: { step, done, total }, heartbeat: new Date() } })
      });
    } catch (err) {
      console.error('Taj finance run failed:', err);
      result = { error: err.message };
    }
    clearInterval(beat);
    // Posting makes the old preview out of date
    await TajFinanceRun.updateOne(mine, {
      $set: { running: false, [mode === 'post' ? 'posted' : 'preview']: { ...result, finishedAt: new Date() }, ...(mode === 'post' ? { preview: null } : {}) }
    });
    return result;
  };
}

module.exports = { runBackfill, compareBills, startRun, status, STEPS };

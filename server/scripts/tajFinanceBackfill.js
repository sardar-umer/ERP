/**
 * One-time back-posting (Dec 2026, Taj → Finance Phase 3). Brings Taj Residencia's books in line with Taj:
 *
 *  1. bills      every Taj bill's receivable at its OWN charges (+ arrears brought forward on a property's first
 *                bill): one correction entry per bill for the difference against what is booked (per account,
 *                dated on the bill), a new booking for bills never booked, and receivables whose Taj bill no
 *                longer exists (or duplicates) reversed to zero. Re-running books nothing twice: the difference
 *                is worked out against everything already booked on the receivable.
 *  2. deposits   past deposits without a booking  → Dr bank (Taj bank mapping), Cr Resident Advances
 *                (a deposit restored after an invoice was deleted never touches a bank: see tajFinancePosting)
 *  3. payments   past bill payments               → Dr Resident Advances, Cr Accounts Receivable (+ surcharge)
 *  4. transfers  past resident-to-resident transfers
 *  5. receipts   past Receipts-screen / BankIslami receipts → Dr bank, Cr Accounts Receivable
 * Steps 2–5 use the same code as live posting; a deposit on an unmapped bank is left "waiting" for Post pending.
 *
 * Usage:
 *   node server/scripts/tajFinanceBackfill.js --uri <mongodb uri> [--direct] [--write] [--only bills,deposits,...] [--limit N]
 * Without --write it is a dry run (nothing written).
 */
const path = require('path');
const fs = require('fs');
const mongoose = require('mongoose');

const arg = (name) => {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : null;
};
const URI = arg('--uri');
const WRITE = process.argv.includes('--write');
const DIRECT = process.argv.includes('--direct');
const LIMIT = Number(arg('--limit')) || 0;
const ONLY = new Set(String(arg('--only') || 'bills,deposits,payments,transfers,receipts').split(',').map((s) => s.trim()));
const MODULE = 'taj_utilities';
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const fmt = (n) => r2(n).toLocaleString('en-PK');

const loadModels = (dir) => fs.readdirSync(dir).forEach((f) => {
  const p = path.join(dir, f);
  if (fs.statSync(p).isDirectory()) loadModels(p);
  else if (f.endsWith('.js')) { try { require(p); } catch (e) { /* not a model */ } }
});

const REVENUE_BY_TYPE = { CAM: '4010', ELECTRICITY: '4020', RENT: '4030', SALES: '4001', SERVICE: '4100' };

(async () => {
  if (!URI) throw new Error('--uri is required');
  await mongoose.connect(URI, { serverSelectionTimeoutMS: 15000, ...(DIRECT ? { directConnection: true } : {}) });
  loadModels(path.join(__dirname, '..', 'models'));
  const FinanceHelper = require('../utils/financeHelper');
  const AccountResolver = require('../utils/accountResolver');
  const TF = require('../utils/tajFinancePosting');
  const { getTajResidenciaCompanyId } = require('../utils/tajCompany');
  const M = (n) => mongoose.model(n);
  const TAJ = await getTajResidenciaCompanyId();
  if (!TAJ) throw new Error('Taj Residencia company not found');
  const user = await M('User').findOne({ role: { $in: ['super_admin', 'developer'] } }).select('_id').lean();
  const userId = user?._id;
  console.log(`Taj Residencia ${TAJ} | ${WRITE ? 'WRITE' : 'DRY RUN'} | steps: ${[...ONLY].join(', ')}${LIMIT ? ` | limit ${LIMIT}` : ''}\n`);

  const resolve = async (num) => AccountResolver.resolveSystemAccount(TAJ, num);
  const fallbackRev = (await resolve('4001')) || (await resolve('4010')) || (await resolve('4000'));
  const revCache = new Map();
  const revenueFor = async (type) => {
    const key = String(type || '').toUpperCase();
    if (revCache.has(key)) return revCache.get(key);
    const num = REVENUE_BY_TYPE[key];
    const acc = (num && await resolve(num)) || fallbackRev;
    revCache.set(key, acc);
    return acc;
  };
  const arAcc = await resolve('1100');
  const obAcc = (await M('Account').findOne({ companyId: TAJ, accountNumber: '3002' }).lean())
    || (await M('Account').findOne({ companyId: TAJ, type: 'Equity', name: /retained earnings/i }).lean());
  if (!arAcc || !fallbackRev) throw new Error('Taj Residencia 1100 / revenue accounts missing');

  // ── 1. Bills ───────────────────────────────────────────────────────────────
  if (ONLY.has('bills')) {
    const invoices = await M('PropertyInvoice').find({})
      .select('property invoiceNumber invoiceDate periodFrom createdAt chargeTypes charges subtotal totalArrears grandTotal dueDate customerName customerEmail')
      .lean();
    const invById = new Map(invoices.map((i) => [String(i._id), i]));
    const bf = TF.broughtForwardIds(invoices);
    const ars = await M('AccountsReceivable').find({ module: MODULE }).sort({ createdAt: 1 }).lean();
    const arsByInv = new Map();
    for (const a of ars) {
      const k = String(a.referenceId || '');
      if (!arsByInv.has(k)) arsByInv.set(k, []);
      arsByInv.get(k).push(a);
    }
    // Booked amounts per receivable, per account
    const jes = await M('JournalEntry').find({ module: MODULE, status: 'posted', referenceType: 'invoice' })
      .select('referenceId date lines.account lines.debit lines.credit').lean();
    const booked = new Map();
    const firstDate = new Map();
    for (const e of jes) {
      const k = String(e.referenceId);
      if (!booked.has(k)) booked.set(k, new Map());
      const m = booked.get(k);
      for (const l of e.lines || []) m.set(String(l.account), r2((m.get(String(l.account)) || 0) + (l.debit || 0) - (l.credit || 0)));
      if (!firstDate.has(k) || e.date < firstDate.get(k)) firstDate.set(k, e.date);
    }

    // Receivables whose Taj bill is gone, by number: a later bill with the same number takes it over
    const orphanByNumber = new Map();
    for (const [k, list] of arsByInv) {
      if (invById.has(k)) continue;
      for (const a of list) if (a.invoiceNumber && !orphanByNumber.has(a.invoiceNumber)) orphanByNumber.set(a.invoiceNumber, a);
    }
    const consumed = new Set();

    const stats = { invoices: invoices.length, unchanged: 0, corrected: 0, newBookings: 0, orphansReversed: 0, duplicatesReversed: 0, zero: 0, errors: 0,
      arBefore: 0, arAfter: 0, broughtForward: 0 };
    const errors = [];
    let done = 0;

    const correct = async (ar, target, inv, why) => {
      const have = booked.get(String(ar._id)) || new Map();
      const want = new Map();
      const add = (id, v) => want.set(String(id), r2((want.get(String(id)) || 0) + v));
      if (target) {
        add(arAcc._id, target.total);
        for (const c of target.charges) add((await revenueFor(c.type))._id, -c.amount);
        if (target.broughtForward > 0) add((obAcc || fallbackRev)._id, -target.broughtForward);
      }
      const ids = new Set([...have.keys(), ...want.keys()]);
      const lines = [];
      for (const id of ids) {
        const d = r2((want.get(id) || 0) - (have.get(id) || 0));
        if (Math.abs(d) < 0.01) continue;
        lines.push({ account: id, debit: d > 0 ? d : 0, credit: d < 0 ? -d : 0 });
      }
      const arBefore = have.get(String(arAcc._id)) || 0;
      stats.arBefore += arBefore;
      stats.arAfter += want.get(String(arAcc._id)) || 0;
      if (!lines.length) { stats.unchanged += 1; return; }
      if (why === 'orphan') stats.orphansReversed += 1;
      else if (why === 'duplicate') stats.duplicatesReversed += 1;
      else stats.corrected += 1;
      if (!WRITE) return;
      const customerId = ar.customer?.customerId || null;
      const label = inv?.invoiceNumber || ar.invoiceNumber;
      await FinanceHelper.createAndPostJournalEntry({
        companyId: TAJ,
        date: firstDate.get(String(ar._id)) || inv?.invoiceDate || ar.invoiceDate || new Date(),
        reference: `TAJ-FIX-${label}`.slice(0, 80),
        description: (why === 'orphan'
          ? `Taj receivable reversed — bill ${label} no longer exists in Taj`
          : why === 'duplicate'
            ? `Taj receivable reversed — duplicate booking of ${label}`
            : `Taj receivable corrected to own charges — ${label} (arrears are earlier bills' charges)`).slice(0, 500),
        department: 'general',
        module: MODULE,
        referenceId: ar._id,
        referenceType: 'invoice',
        createdBy: userId,
        lines: lines.map((l) => ({
          ...l,
          description: String(l.account) === String(arAcc._id) ? `Receivable ${label}` : `Revenue correction ${label}`,
          ...(String(l.account) === String(arAcc._id) && customerId ? { partyType: 'Customer', party: customerId } : {})
        }))
      });
      const total = target ? target.total : 0;
      await M('AccountsReceivable').updateOne({ _id: ar._id }, {
        $set: {
          companyId: TAJ,
          totalAmount: total,
          subtotal: total,
          ...(target ? {} : { status: 'cancelled', notes: `${ar.notes ? `${ar.notes} | ` : ''}${why === 'orphan' ? 'Taj bill no longer exists' : 'Duplicate booking'} — reversed Dec 2026` })
        }
      });
    };

    for (const inv of invoices) {
      if (LIMIT && done >= LIMIT) break;
      done += 1;
      try {
        const target = await TF.billReceivableParts(inv, { isBroughtForward: bf.has(String(inv._id)) });
        stats.broughtForward += target.broughtForward;
        const list = arsByInv.get(String(inv._id)) || [];
        const reuse = !list.length && orphanByNumber.get(inv.invoiceNumber);
        if (reuse && !consumed.has(String(reuse._id))) {
          consumed.add(String(reuse._id));
          if (WRITE) await M('AccountsReceivable').updateOne({ _id: reuse._id }, { $set: { referenceId: inv._id } });
          await correct(reuse, target, inv, 'correct');
          continue;
        }
        if (!list.length) {
          if (target.total <= 0) { stats.zero += 1; continue; }
          stats.newBookings += 1;
          stats.arAfter += target.total;
          if (WRITE) await TF.postBill(inv, { userId });
          continue;
        }
        const [primary, ...dups] = list;
        await correct(primary, target, inv, 'correct');
        for (const d of dups) await correct(d, null, inv, 'duplicate');
      } catch (err) {
        stats.errors += 1;
        if (errors.length < 15) errors.push(`${inv.invoiceNumber}: ${err.message}`);
      }
      if (done % 1000 === 0) console.log(`  bills ${done}/${invoices.length}…`);
    }
    // Receivables whose Taj bill is gone
    for (const [k, list] of arsByInv) {
      if (invById.has(k)) continue;
      for (const ar of list) {
        if (consumed.has(String(ar._id))) continue;
        try { await correct(ar, null, null, 'orphan'); } catch (err) { stats.errors += 1; if (errors.length < 15) errors.push(`${ar.invoiceNumber}: ${err.message}`); }
      }
    }
    console.log('1. Bills');
    console.log(`   bills ${stats.invoices}: corrected ${stats.corrected}, already right ${stats.unchanged}, never booked → booked ${stats.newBookings}, zero ${stats.zero}`);
    console.log(`   receivables reversed: bill gone ${stats.orphansReversed}, duplicate ${stats.duplicatesReversed}; errors ${stats.errors}`);
    console.log(`   receivable on these bills: ${fmt(stats.arBefore)} → ${fmt(stats.arAfter)} (of which brought forward from before the system ${fmt(stats.broughtForward)})`);
    errors.forEach((e) => console.log(`   ! ${e}`));
  }

  // ── 2–5. Money ─────────────────────────────────────────────────────────────
  const TT = M('TajTransaction');
  const noBooking = { financePosting: { $exists: false } };
  const tally = () => ({ n: 0, amount: 0, posted: 0, pending: 0, failed: 0, skipped: 0, reasons: {} });
  const count = (t, fp, amount) => {
    t.n += 1; t.amount = r2(t.amount + (amount || 0));
    const st = fp?.status || 'failed';
    t[st] = (t[st] || 0) + 1;
    if (st !== 'posted' && fp?.reason) t.reasons[fp.reason] = (t.reasons[fp.reason] || 0) + 1;
  };
  const show = (title, t) => {
    console.log(`${title}: ${t.n} (${fmt(t.amount)}) → booked ${t.posted}, waiting ${t.pending}, failed ${t.failed}, not booked ${t.skipped}`);
    Object.entries(t.reasons).sort((a, b) => b[1] - a[1]).slice(0, 8).forEach(([r, n]) => console.log(`     ${n} × ${r}`));
  };

  if (ONLY.has('deposits')) {
    const t = tally();
    const list = await TT.find({ ...noBooking, transactionType: 'deposit' }).sort({ createdAt: 1 }).limit(LIMIT || 0).lean();
    for (const tx of list) {
      if (!WRITE) {
        if (TF.isRestoredDeposit(tx)) {
          count(t, await TF.restorePreview(tx), tx.amount);
          continue;
        }
        const map = await TF.resolveBankMapping(tx.bank, tx.paymentMethod);
        count(t, { status: !map.ok ? 'pending' : map.skip ? 'skipped' : 'posted', reason: map.reason }, tx.amount);
        continue;
      }
      count(t, await TF.postDeposit(tx._id, { userId: tx.createdBy || userId }), tx.amount);
      if (t.n % 500 === 0) console.log(`  deposits ${t.n}/${list.length}…`);
    }
    show('2. Deposits', t);
  }

  if (ONLY.has('payments')) {
    const t = tally();
    const list = await TT.find({ ...noBooking, transactionType: 'bill_payment' }).sort({ createdAt: 1 }).limit(LIMIT || 0).lean();
    const invCache = new Map();
    for (const tx of list) {
      let inv = null;
      if (tx.referenceId) {
        const k = String(tx.referenceId);
        if (!invCache.has(k)) invCache.set(k, await M('PropertyInvoice').findById(tx.referenceId).lean());
        inv = invCache.get(k);
      }
      const pay = inv ? (inv.payments || []).find((p) => String(p.notes || '').includes(String(tx._id)))
        || (inv.payments || []).find((p) => r2(p.amount) === r2(tx.amount) && p.recordedBy && String(p.recordedBy) === String(tx.createdBy)) : null;
      if (!WRITE) { count(t, { status: 'posted' }, tx.amount); continue; }
      count(t, await TF.postBillPayment(tx._id, { userId: tx.createdBy || userId, invoice: inv, surcharge: pay?.latePaymentSurcharge || 0, paymentDate: pay?.paymentDate || tx.createdAt }), tx.amount);
      if (t.n % 500 === 0) console.log(`  payments ${t.n}/${list.length}…`);
    }
    show('3. Bill payments', t);
  }

  if (ONLY.has('transfers')) {
    const t = tally();
    const list = await TT.find({ ...noBooking, transactionType: 'transfer', targetResident: { $ne: null } }).sort({ createdAt: 1 }).lean();
    for (const tx of list) {
      if (r2(tx.balanceAfter) > r2(tx.balanceBefore)) continue; // incoming leg
      if (!WRITE) { count(t, { status: 'posted' }, tx.amount); continue; }
      count(t, await TF.postTransfer({ fromResident: tx.resident, toResident: tx.targetResident, amount: tx.amount, date: tx.createdAt, txId: tx._id, userId: tx.createdBy || userId, note: tx.description }), tx.amount);
    }
    show('4. Transfers', t);
  }

  if (ONLY.has('receipts')) {
    const t = tally();
    const list = await M('PropertyReceipt').find({ ...noBooking, status: { $ne: 'Cancelled' } }).sort({ receiptDate: 1 }).lean();
    for (const rc of list) {
      if (!WRITE) {
        const map = await TF.resolveBankMapping(rc.bankName, rc.paymentMethod);
        count(t, { status: !map.ok ? 'pending' : map.skip ? 'skipped' : 'posted', reason: map.reason }, rc.amount);
        continue;
      }
      count(t, await TF.postReceipt(rc._id, { userId: rc.createdBy || userId }), rc.amount);
    }
    show('5. Receipts', t);
  }

  console.log('\nFinance vs Taj:');
  const check = await TF.financeCheck();
  check.rows.forEach((r) => console.log(`  ${r.label}: Finance ${fmt(r.finance)} | Taj ${fmt(r.taj)} | difference ${fmt(r.difference)}`));
  check.notes.forEach((n) => console.log(`  note: ${n}`));
  if (!WRITE) console.log('\nDRY RUN — nothing written');
  await mongoose.disconnect();
})().catch(async (e) => { console.error('ERR', e); await mongoose.disconnect().catch(() => {}); process.exit(1); });

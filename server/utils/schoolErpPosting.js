/**
 * School ERP (TIGES) Phase 3: school records → the school company's books.
 *
 *   Opening balance   Dr Receivable                    Cr Opening balance account (Cr deposit account for deposit heads)
 *   Fee voucher       Dr Receivable                    Cr income per fee head / deposit account (liability heads)
 *   Payment           Dr bank or cash                  Cr Receivable
 *   Payment typed in  Dr the income account of that    Cr Receivable
 *   by hand before    voucher (bank is already there)
 *   Reversal          Dr Receivable                    Cr bank  (only when the wrong payment was already booked;
 *                                                      a payment reversed before it was ever booked is never booked)
 *   Refund            Dr Receivable                    Cr bank
 *
 * Opening balances are worked out here (vouchers issued − payments received up to the cut-off date), so every
 * student's receivable is always vouchers − payments. The school's own figure is only shown next to it.
 *
 * One journal per campus, per day and per kind (receipts also per bank), with a line per voucher / receipt.
 * SchoolPosting holds what is in the books for each record. If the school changes a booked record, the next run
 * takes the old lines out and puts the new ones in. Changing the mapping never touches what is already booked.
 *
 * A record that can't be booked correctly is held with the reason and tried again on the next run.
 */
const crypto = require('crypto');
const mongoose = require('mongoose');
const {
  SchoolStudent, SchoolFeeVoucher, SchoolFeePayment, SchoolFeeAdjustment, SchoolOpeningBalance, SchoolErpSyncState, SchoolErpMapping, SchoolPosting
} = require('../models/finance/SchoolErp');
const { getMapping, bankDigits } = require('./schoolErpMapping');

const SOURCE = 'TIGES';
const MODULE = 'school_fees';
const BATCH_SIZE = 200;
/** Only takes effect on a record booked on its own before (its date or month changed) */
const IN_OPENING = 'Now part of the opening balance';
const STALE_LOCK_MS = 30 * 60 * 1000;
const MAX_ENTRY_DELAY_DAYS = 300; // a date this long before the record was typed in is almost always a wrong year
const DAY_MS = 24 * 60 * 60 * 1000;

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const httpError = (status, message) => Object.assign(new Error(message), { statusCode: status });
const cutOff = () => process.env.SCHOOL_ERP_OPENING_AS_OF || '2026-06-30';
const postingEnabled = () => String(process.env.SCHOOL_ERP_POSTING_ENABLED || '').toLowerCase() === 'true';
/** Calendar day in Pakistan */
const dayOf = (d) => (d ? new Date(new Date(d).getTime() + 5 * 60 * 60 * 1000).toISOString().slice(0, 10) : null);
const dateOf = (day) => new Date(`${day}T00:00:00.000Z`);
const sigOf = (facts) => crypto.createHash('sha1').update(JSON.stringify(facts)).digest('hex').slice(0, 16);
const niceDay = (day) => dateOf(day).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Why this date can't be trusted, or null */
const dateProblem = (day, enteredAt, { canBeLater = false } = {}) => {
  if (!day) return 'No date';
  if (day < '2000-01-01') return 'Wrong date';
  if (!enteredAt) return null;
  const late = (new Date(enteredAt) - dateOf(day)) / DAY_MS;
  if (late > MAX_ENTRY_DELAY_DAYS) return 'Wrong date (long before the day it was entered)';
  if (late < -1 && !canBeLater) return 'Wrong date (after the day it was entered)';
  return null;
};

/** The school marks corrections of a wrong entry as "reversal"; a few older ones are typed "refund" but say so in the reason */
const isReversal = (adj) => adj.type === 'reversal' || /revers|voucher deleted/i.test(adj.reason || '');

// ── Vouchers Finance typed by hand ──────────────────────────────────────────

const HAND_DAYS_BEFORE = 7;
const HAND_DAYS_AFTER = 3;
const FEE_ENTRY_FIELDS = 'entryNumber date description reference lines status isReversed reversalOf module';
const standing = (je) => Boolean(je) && je.status === 'posted' && !je.isReversed && !je.reversalOf;

/** Payments that count: not reversed by the school (a reversed one still counts once it is in the books) */
async function loadPaymentFacts() {
  const src = { source: SOURCE };
  const [payments, adjustments, bookedRows] = await Promise.all([
    SchoolFeePayment.find(src).select('paymentId amount receivedDate status bankAccountNumber bankReference studentId mode').lean(),
    SchoolFeeAdjustment.find({ ...src, status: { $nin: ['reversed', 'cancelled'] } }).select('paymentId type reason amount').lean(),
    SchoolPosting.find({ ...src, kind: 'payment', posted: { $ne: null } }).select('key').lean()
  ]);
  const booked = new Set(bookedRows.map((b) => b.key));
  const reversed = new Map(adjustments.filter((a) => a.paymentId && isReversal(a)).map((a) => [a.paymentId, r2(a.amount)]));
  const undone = (p) => p.status === 'reversed' || reversed.get(p.paymentId) === r2(p.amount);
  return { payments, booked, undone };
}

/**
 * Which receipts a hand-typed voucher stands for. Each of its bank lines must equal one bank's receipts of one day:
 * first the receipts carrying the line's bank reference, else the only day and bank with exactly that total.
 */
function matchHandEntry(entry, feeAccounts, facts, taken) {
  const debits = entry.lines.filter((l) => r2(l.debit) > 0);
  const credits = entry.lines.filter((l) => r2(l.credit) > 0);
  if (!debits.length || credits.some((l) => !feeAccounts.has(String(l.account)))) return { ok: false, reason: 'It also holds other accounts than student fees', lines: [] };
  if (new Set(credits.map((l) => String(l.account))).size !== 1) return { ok: false, reason: 'It uses more than one fee account', lines: [] };
  const from = dayOf(new Date(new Date(entry.date).getTime() - HAND_DAYS_BEFORE * DAY_MS));
  const to = dayOf(new Date(new Date(entry.date).getTime() + HAND_DAYS_AFTER * DAY_MS));
  const used = new Set(taken);
  const free = () => facts.payments.filter((p) => {
    const day = dayOf(p.receivedDate);
    return p.studentId && ['active', 'reversed'].includes(p.status) && !facts.undone(p) && !used.has(p.paymentId) && day > cutOff() && day >= from && day <= to;
  });
  const groupsOf = (list) => {
    const m = new Map();
    list.forEach((p) => {
      const k = `${dayOf(p.receivedDate)}|${p.mode === 'cash' ? 'cash' : bankDigits(p.bankAccountNumber)}`;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(p);
    });
    return [...m.values()];
  };
  const lines = new Array(debits.length);
  const take = (i, group, by) => {
    group.forEach((p) => used.add(p.paymentId));
    lines[i] = {
      amount: r2(debits[i].debit), reference: debits[i].reference || '', account: debits[i].account, by,
      day: dayOf(group[0].receivedDate), bankAccountNumber: group[0].bankAccountNumber || '', paymentIds: group.map((p) => p.paymentId)
    };
  };
  const equal = (groups, amount) => groups.filter((g) => r2(g.reduce((s, p) => s + p.amount, 0)) === amount);
  // Lines with a reference first, so an amount-only match never takes their receipts
  debits.forEach((l, i) => {
    const ref = String(l.reference || '').trim();
    if (ref.length < 6) return;
    const hit = equal(groupsOf(free().filter((p) => String(p.bankReference || '').includes(ref))), r2(l.debit));
    if (hit.length === 1) take(i, hit[0], 'reference');
  });
  debits.forEach((l, i) => {
    if (lines[i]) return;
    const hit = equal(groupsOf(free()), r2(l.debit));
    if (hit.length === 1) take(i, hit[0], 'amount');
    else lines[i] = { amount: r2(l.debit), reference: l.reference || '', account: l.account, by: null, paymentIds: [] };
  });
  const ok = lines.every((l) => l.by);
  return { ok, reason: ok ? null : 'No matching school receipts for every line', lines };
}

/**
 * The linked vouchers as they stand now: which receipts they cover and the income account they used.
 * A voucher reversed later covers nothing any more, so its receipts are booked the normal way.
 */
async function handBookedCover(mapping, facts) {
  const cover = new Map();
  const problems = [];
  const active = new Set();
  if (!mapping.handBooked?.length) return { cover, problems, active };
  const entries = await mongoose.model('JournalEntry').find({ _id: { $in: mapping.handBooked.map((h) => h.journalEntryId) } }).select(FEE_ENTRY_FIELDS).lean();
  const byId = new Map(entries.map((e) => [String(e._id), e]));
  const { payments, booked, undone } = facts || await loadPaymentFacts();
  const payById = new Map(payments.map((p) => [p.paymentId, p]));
  mapping.handBooked.forEach((h) => {
    const je = byId.get(String(h.journalEntryId));
    if (!standing(je)) return;
    active.add(String(je._id));
    const total = r2(h.paymentIds.map((id) => payById.get(id)).filter((p) => p && (booked.has(p.paymentId) || !undone(p))).reduce((s, p) => s + p.amount, 0));
    const inBooks = r2(je.lines.reduce((s, l) => s + (l.debit || 0), 0));
    if (total !== inBooks) problems.push(`${je.entryNumber} is ${inBooks.toLocaleString('en-PK')} but its school receipts are now ${total.toLocaleString('en-PK')}: unlink it and check`);
    const account = je.lines.find((l) => l.credit > 0)?.account;
    h.paymentIds.forEach((id) => cover.set(id, { account, entryNumber: je.entryNumber }));
  });
  return { cover, problems, active };
}

/** Finance confirms that a hand-typed voucher stands for the receipts Tovus matched to it */
async function linkHandEntry(journalEntryId, userId) {
  if (!mongoose.isValidObjectId(journalEntryId)) throw httpError(400, 'Voucher not found');
  const { mapping } = await getMapping();
  if (!mapping.saved) throw httpError(400, 'Save the school mapping first');
  await refuseWhileRunning();
  const found = (await manualFeeEntries(mapping)).find((e) => String(e._id) === String(journalEntryId));
  if (!found) throw httpError(404, 'This voucher is not a posted student fee entry');
  if (found.linked) throw httpError(409, `${found.entryNumber} is already linked`);
  if (!found.match.ok) throw httpError(400, `${found.entryNumber}: ${found.match.reason}`);
  const row = {
    journalEntryId: found._id, entryNumber: found.entryNumber, amount: found.amount,
    paymentIds: found.match.lines.flatMap((l) => l.paymentIds), linkedBy: userId || null, linkedAt: new Date()
  };
  // The same voucher or receipt can't be linked twice, even by two people at once
  const res = await SchoolErpMapping.updateOne(
    { source: SOURCE, 'handBooked.journalEntryId': { $ne: found._id }, 'handBooked.paymentIds': { $nin: row.paymentIds } },
    { $push: { handBooked: row } }
  );
  if (!res.modifiedCount) throw httpError(409, 'Already linked. Refresh and try again.');
}

async function unlinkHandEntry(journalEntryId) {
  if (!mongoose.isValidObjectId(journalEntryId)) throw httpError(400, 'Voucher not found');
  await refuseWhileRunning();
  const res = await SchoolErpMapping.updateOne({ source: SOURCE, 'handBooked.journalEntryId': journalEntryId }, { $pull: { handBooked: { journalEntryId } } });
  if (!res.modifiedCount) throw httpError(404, 'This voucher is not linked');
}

async function refuseWhileRunning() {
  if (await SchoolErpSyncState.exists({ source: SOURCE, postingRunning: true, postingSince: { $gte: new Date(Date.now() - STALE_LOCK_MS) } })) {
    throw httpError(409, 'Posting is running. Try again when it has finished.');
  }
}

// ── What the books should hold ──────────────────────────────────────────────

/**
 * Every school record → a row to book, or a held row with the reason. Pure reading, nothing is written.
 * Returns { rows, held, notes, opening }.
 */
async function buildDesired(mapping, cover = new Map()) {
  const src = { source: SOURCE };
  const [students, vouchers, payments, adjustments, bookedRows] = await Promise.all([
    SchoolStudent.find(src).select('studentId name campusCode').lean(),
    SchoolFeeVoucher.find(src).select('-raw').lean(),
    SchoolFeePayment.find(src).select('-raw').lean(),
    SchoolFeeAdjustment.find(src).select('-raw').lean(),
    SchoolPosting.find({ ...src, kind: { $in: ['payment', 'opening'] }, posted: { $ne: null } }).select('kind key').lean()
  ]);
  const booked = new Set(bookedRows.filter((b) => b.kind === 'payment').map((b) => b.key));
  const studentById = new Map(students.map((s) => [s.studentId, s]));
  const campusOk = new Set(mapping.campuses.filter((c) => c.costCenter).map((c) => c.code));
  const headByCode = new Map(mapping.feeHeads.map((h) => [h.code, h]));
  const bankByDigits = new Map(mapping.banks.filter((b) => b.account).map((b) => [bankDigits(b.accountNumber), b.account]));
  const voucherStudent = new Map(vouchers.map((v) => [v.voucherNumber, v.studentId]));
  const reversalOf = new Map();
  adjustments.forEach((a) => {
    if (a.paymentId && a.status !== 'reversed' && a.status !== 'cancelled' && isReversal(a)) reversalOf.set(a.paymentId, a);
  });

  const ar = mapping.receivableAccount;
  const rows = [];
  const held = [];
  const notes = [];
  const opening = new Map(); // studentId → { vouchers, payments, deposits: Map(account → amount) }
  const CUT = cutOff();
  const nameOf = (id, fallback) => studentById.get(id)?.name || fallback || id;
  const openOf = (id) => {
    if (!opening.has(id)) opening.set(id, { billed: 0, received: 0, deposits: new Map() });
    return opening.get(id);
  };
  const hold = (kind, key, doc, reason, day) => held.push({
    kind, key, label: doc.voucherNumber || doc.paymentId || key, reason, day: day || null,
    amount: r2(doc.amount), studentId: doc.studentId || '', studentName: doc.studentId ? nameOf(doc.studentId, doc.studentName) : '', campusCode: doc.campusCode || ''
  });
  const bankFor = (doc) => {
    if (doc.mode === 'cash') {
      const acc = mapping.cashMode === 'per_campus'
        ? mapping.cashByCampus.find((c) => c.code === doc.campusCode)?.account : mapping.cashAccount;
      return acc ? { account: acc } : { problem: 'No cash account for this campus' };
    }
    if (!doc.bankAccountNumber) return { problem: 'No bank account number' };
    const acc = bankByDigits.get(bankDigits(doc.bankAccountNumber));
    return acc ? { account: acc } : { problem: `Bank account …${String(doc.bankAccountNumber).slice(-4)} is not linked in Mapping` };
  };
  const common = (kind, doc, day) => {
    if (doc.status === 'suspense') return 'In suspense: the school has not matched it to a student yet';
    if (!doc.studentId) return 'No student';
    if (!campusOk.has(doc.campusCode)) return doc.campusCode ? `Campus ${doc.campusCode} has no cost center` : 'No campus';
    // Vouchers are prepared first and issued days or weeks later
    return dateProblem(day, doc.sourceCreatedAt, { canBeLater: kind === 'voucher' });
  };

  // Fee vouchers
  vouchers.forEach((v) => {
    const day = dayOf(v.issueDate);
    if (v.status === 'cancelled') { rows.push({ kind: 'voucher', key: v.voucherId, remove: true, reason: 'Cancelled by the school' }); return; }
    const heads = (v.feeHeads || []).map((h) => ({ ...h, map: headByCode.get(h.code) }));
    const counted = heads.filter((h) => h.map?.treatment !== 'skip' && r2(h.amount) !== 0);
    let problem = common('voucher', v, day);
    const unmapped = counted.find((h) => !h.map?.account);
    if (!problem && unmapped) problem = `Fee head ${unmapped.head || unmapped.code} has no account`;
    if (!problem && counted.some((h) => h.amount < 0)) problem = 'A fee head is negative';
    if (!problem && Math.abs(r2(heads.reduce((s, h) => s + h.amount, 0)) - r2(v.amount)) > 0.5) problem = 'Fee heads do not add up to the voucher amount';
    if (problem) { hold('voucher', v.voucherId, v, problem, day); return; }
    const total = r2(counted.reduce((s, h) => s + h.amount, 0));
    if (total <= 0) return;

    // A fee for a month before the cut-off belongs to the old year even when its voucher was issued later
    const oldMonth = mapping.oldFeeMonths !== 'income' && /^\d{4}-\d{2}$/.test(v.feeMonth || '') && v.feeMonth <= CUT.slice(0, 7);
    if (oldMonth && day > CUT) notes.push({ type: 'oldFeeMonth', key: v.voucherNumber, amount: total, studentName: nameOf(v.studentId, v.studentName), detail: v.feeMonth });
    if (day <= CUT || oldMonth) {
      const o = openOf(v.studentId);
      rows.push({ kind: 'voucher', key: v.voucherId, remove: true, reason: IN_OPENING });
      o.billed = r2(o.billed + total);
      o.campusCode = o.campusCode || v.campusCode;
      counted.filter((h) => h.map.treatment === 'liability').forEach((h) => {
        const k = String(h.map.account);
        o.deposits.set(k, r2((o.deposits.get(k) || 0) + h.amount));
      });
      return;
    }
    const name = nameOf(v.studentId, v.studentName);
    const text = `${name} · ${v.voucherNumber}${v.feeMonth ? ` · ${v.feeMonth}` : ''}`;
    rows.push({
      kind: 'voucher', key: v.voucherId, label: v.voucherNumber, day, campusCode: v.campusCode, studentId: v.studentId, studentName: name, amount: total,
      sig: sigOf([day, v.campusCode, v.studentId, v.voucherNumber, counted.map((h) => [h.code, r2(h.amount)]).sort()]),
      lines: [
        { role: 'ar', account: ar, debit: total, credit: 0, description: text, reference: v.voucherNumber },
        ...counted.map((h) => ({ role: 'sum', account: h.map.account, debit: 0, credit: r2(h.amount), description: h.head || h.code }))
      ]
    });
  });

  // Payments
  payments.forEach((p) => {
    const day = dayOf(p.receivedDate);
    const rev = reversalOf.get(p.paymentId);
    const undone = p.status === 'reversed' || (rev && r2(rev.amount) === r2(p.amount));
    if (undone && !booked.has(p.paymentId)) return; // wrong entry corrected before it reached the books
    if (undone) {
      if (!rev) { // marked reversed with no adjustment record: take the booking out
        rows.push({ kind: 'payment', key: p.paymentId, remove: true, reason: 'Reversed by the school' });
      }
      return; // the booked payment stays, its reversal is booked below
    }
    if (r2(p.amount) <= 0) return;
    const hand = cover.get(p.paymentId); // its bank side is in a voucher Finance typed by hand
    const bank = hand ? { account: hand.account } : bankFor(p);
    const refs = (p.voucherNumbers || []).map((x) => x.voucherNumber).filter(Boolean);
    let problem = common('payment', p, day);
    if (!problem && r2(p.lateFine) > 0) problem = 'Late fine: no account chosen for it';
    if (!problem && day > CUT && bank.problem) problem = bank.problem;
    if (problem) { hold('payment', p.paymentId, p, problem, day); return; }
    const unknown = refs.length > 0 && refs.every((n) => !voucherStudent.has(n));
    const other = refs.find((n) => voucherStudent.has(n) && voucherStudent.get(n) !== p.studentId);

    if (day <= CUT) {
      if (unknown) notes.push({ type: 'openingPaymentNoVoucher', key: p.paymentId, amount: r2(p.amount), studentName: nameOf(p.studentId), detail: refs.join(', ') });
      rows.push({ kind: 'payment', key: p.paymentId, remove: true, reason: IN_OPENING });
      const o = openOf(p.studentId);
      o.received = r2(o.received + p.amount);
      o.campusCode = o.campusCode || p.campusCode;
      return;
    }
    if (unknown) notes.push({ type: 'paymentNoVoucher', key: p.paymentId, amount: r2(p.amount), studentName: nameOf(p.studentId), detail: refs.join(', ') });
    if (other) notes.push({ type: 'paymentOtherStudent', key: p.paymentId, amount: r2(p.amount), studentName: nameOf(p.studentId), detail: other });
    const name = nameOf(p.studentId);
    const amount = r2(p.amount);
    rows.push({
      kind: 'payment', key: p.paymentId, label: p.paymentId, day, campusCode: p.campusCode, studentId: p.studentId, studentName: name, amount: -amount,
      sig: sigOf([day, p.campusCode, p.studentId, amount, hand ? `hand ${hand.entryNumber}` : p.mode === 'cash' ? 'cash' : bankDigits(p.bankAccountNumber)]),
      bankAccount: hand ? `hand|${hand.entryNumber}` : String(bank.account),
      handEntry: hand?.entryNumber || null,
      lines: [
        hand
          ? { role: 'sum', account: hand.account, debit: amount, credit: 0, description: `Already received in ${hand.entryNumber}`, reference: hand.entryNumber }
          : { role: 'bank', account: bank.account, debit: amount, credit: 0, description: name, reference: p.bankReference || p.paymentId, bankRef: `${p.studentId}|${p.bankReference || p.paymentId}` },
        { role: 'ar', account: ar, debit: 0, credit: amount, description: `${name} · ${p.paymentId}${refs.length ? ` · ${refs.join(', ')}` : ''}`, reference: p.paymentId }
      ]
    });
  });

  // Reversals of booked payments, and real refunds
  adjustments.forEach((a) => {
    const inactive = a.status === 'reversed' || a.status === 'cancelled';
    const day = dayOf(a.date);
    const amount = r2(a.amount);
    const reversal = isReversal(a);
    const kind = reversal ? 'reversal' : 'refund';
    if (inactive) { rows.push({ kind, key: a.adjustmentId, remove: true, reason: 'Cancelled by the school' }); return; }
    if (amount <= 0) return;
    if (reversal && a.paymentId && !booked.has(a.paymentId)) return;
    if (reversal && !a.paymentId) { hold(kind, a.adjustmentId, a, 'Reversal does not say which payment', day); return; }
    const pay = payments.find((p) => p.paymentId === a.paymentId);
    const doc = {
      ...a, studentId: a.studentId || pay?.studentId, campusCode: a.campusCode || pay?.campusCode,
      mode: a.bankAccountNumber ? a.mode : (pay?.mode || a.mode), bankAccountNumber: a.bankAccountNumber || pay?.bankAccountNumber
    };
    const bank = bankFor(doc);
    // Adjustments carry the payment's entry time, so only the date itself is checked
    const problem = common(kind, { ...doc, sourceCreatedAt: null }, day) || (day > CUT && bank.problem);
    if (problem) { hold(kind, a.adjustmentId, doc, problem, day); return; }
    if (day <= CUT && !reversal) {
      rows.push({ kind, key: a.adjustmentId, remove: true, reason: IN_OPENING });
      const o = openOf(doc.studentId);
      o.received = r2(o.received - amount);
      o.campusCode = o.campusCode || doc.campusCode;
      return;
    }
    const name = nameOf(doc.studentId);
    const text = `${name} · ${kind} of ${a.paymentId || a.voucherNumber || ''}${a.reason ? ` · ${a.reason}` : ''}`.slice(0, 300);
    rows.push({
      kind, key: a.adjustmentId, label: a.paymentId || a.adjustmentId, day, campusCode: doc.campusCode, studentId: doc.studentId, studentName: name, amount,
      sig: sigOf([day, doc.campusCode, doc.studentId, amount, bankDigits(doc.bankAccountNumber)]),
      bankAccount: String(bank.account),
      lines: [
        { role: 'ar', account: ar, debit: amount, credit: 0, description: text, reference: a.paymentId || '' },
        { role: 'bank', account: bank.account, debit: 0, credit: amount, description: text, reference: a.bankReference || a.paymentId || '', bankRef: a.adjustmentId }
      ]
    });
  });

  // Opening balance per student
  const openingRows = [];
  opening.forEach((o, studentId) => {
    const balance = r2(o.billed - o.received);
    const deposits = [...o.deposits].filter(([, amt]) => amt > 0);
    const name = nameOf(studentId);
    if (!balance && !deposits.length) { rows.push({ kind: 'opening', key: studentId, remove: true, reason: 'No balance on the cut-off date' }); return; }
    const equity = r2(balance - deposits.reduce((s, [, amt]) => s + amt, 0));
    const side = (amt) => (amt > 0 ? { debit: 0, credit: amt } : { debit: r2(-amt), credit: 0 });
    const row = {
      kind: 'opening', key: studentId, label: `Opening ${name}`, day: CUT, campusCode: o.campusCode, studentId, studentName: name, amount: balance,
      sig: sigOf([CUT, o.campusCode, balance, deposits.sort()]),
      lines: [
        ...(balance ? [{ role: 'ar', account: ar, debit: balance > 0 ? balance : 0, credit: balance < 0 ? r2(-balance) : 0, description: `${name} · balance at ${CUT}`, reference: 'OPENING' }] : []),
        ...deposits.map(([account, amt]) => ({ role: 'sum', account, ...side(amt), description: 'Deposits billed before the cut-off date' })),
        ...(equity ? [{ role: 'sum', account: mapping.openingAccount, ...side(equity), description: 'Student balances brought forward' }] : [])
      ]
    };
    rows.push(row);
    openingRows.push(row);
  });

  // Booked before, but nothing of this student is in the opening balances any more
  bookedRows.filter((b) => b.kind === 'opening' && !opening.has(b.key))
    .forEach((b) => rows.push({ kind: 'opening', key: b.key, remove: true, reason: 'No balance on the cut-off date' }));

  return { rows, held, notes, openingRows };
}

// ── What to write now ───────────────────────────────────────────────────────

const flip = (lines) => lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit, description: `Correction: ${l.description || ''}`.slice(0, 300) }));

/** Compare the desired rows with what is booked. `upTo` (YYYY-MM-DD) leaves later records for another run. */
async function buildPlan({ upTo } = {}) {
  const { mapping, problems, options } = await getMapping();
  const { cover, problems: handProblems } = await handBookedCover(mapping);
  const desired = await buildDesired(mapping, cover);
  const existing = await SchoolPosting.find({ source: SOURCE }).lean();
  const byKey = new Map(existing.map((e) => [`${e.kind}|${e.key}`, e]));
  const limitDay = upTo || dayOf(new Date());
  const actions = [];
  let later = 0;
  desired.rows.forEach((row) => {
    const old = byKey.get(`${row.kind}|${row.key}`)?.posted || null;
    if (row.remove) {
      if (old) actions.push({ ...row, action: 'remove', old, ...pickMeta(byKey.get(`${row.kind}|${row.key}`)) });
      return;
    }
    if (old && old.sig === row.sig) return;
    if (!old && row.day > limitDay) { later += 1; return; }
    actions.push({ ...row, action: old ? 'change' : 'new', old });
  });
  return { mapping, problems: [...problems, ...handProblems], options, desired, existing, actions, later, limitDay };
}
const pickMeta = (e) => ({ label: e.label, campusCode: e.campusCode, studentId: e.studentId, studentName: e.studentName });

/** The books take the record's own date; a closed month can't be changed, so then today */
function makeDayResolver(companyId) {
  const FiscalPeriod = require('../models/finance/FiscalPeriod');
  const cache = new Map();
  const today = dayOf(new Date());
  return async (day) => {
    if (!cache.has(day)) {
      cache.set(day, await FiscalPeriod.validatePostingDate(dateOf(day), companyId).then(() => day).catch(() => today));
    }
    return cache.get(day);
  };
}

const KIND_ORDER = ['opening', 'voucher', 'payment', 'reversal', 'refund'];
const KIND_TEXT = {
  opening: 'School opening balances', voucher: 'School fee vouchers issued', payment: 'School fees received',
  reversal: 'School receipts reversed', refund: 'School fee refunds', correction: 'School fee corrections'
};

/** Group the actions into journals: one per kind, campus, day (and bank), at most BATCH_SIZE records each */
async function buildBatches(plan) {
  const bookDay = makeDayResolver(plan.mapping.companyId);
  const groups = new Map();
  for (const a of plan.actions) {
    const correction = a.action !== 'new';
    const day = await bookDay(correction && a.kind !== 'opening' && a.action === 'remove' ? a.old.day : a.day || a.old.day);
    const kind = correction ? 'correction' : a.kind;
    const key = [kind, a.campusCode, day, correction ? '' : a.bankAccount || ''].join('|');
    if (!groups.has(key)) groups.set(key, { kind, campusCode: a.campusCode, day, items: [] });
    groups.get(key).items.push(a);
  }
  const rank = (k) => (k === 'correction' ? KIND_ORDER.length : KIND_ORDER.indexOf(k));
  const batches = [];
  [...groups.values()]
    .sort((x, y) => x.day.localeCompare(y.day) || rank(x.kind) - rank(y.kind) || String(x.campusCode).localeCompare(String(y.campusCode)))
    .forEach((g) => {
      for (let i = 0; i < g.items.length; i += BATCH_SIZE) batches.push({ ...g, items: g.items.slice(i, i + BATCH_SIZE) });
    });
  return batches;
}

/** Journal lines of a batch: one line per voucher / receipt, one bank line per transfer, totals per income account */
function journalLines(batch, costCenter) {
  const lines = [];
  const merged = new Map();
  const add = (l) => {
    const merge = l.role === 'sum' ? `sum|${l.account}|${l.description}` : l.role === 'bank' ? `bank|${l.account}|${l.bankRef}|${l.credit > 0}` : null;
    if (merge && merged.has(merge)) {
      const m = merged.get(merge);
      m.net = r2(m.net + l.debit - l.credit);
      return;
    }
    const line = { account: l.account, description: String(l.description || '').slice(0, 300), reference: String(l.reference || '').slice(0, 100), costCenter, net: r2(l.debit - l.credit) };
    if (merge) merged.set(merge, line);
    lines.push(line);
  };
  batch.items.forEach((a) => {
    if (a.old) flip(a.old.lines).forEach(add);
    if (a.action !== 'remove') a.lines.forEach(add);
  });
  return lines.filter((l) => l.net !== 0).map(({ net, ...l }) => ({ ...l, debit: net > 0 ? net : 0, credit: net < 0 ? r2(-net) : 0 }));
}

/** Settle a claimed batch: the journal exists → mark its records booked; it doesn't → release them */
async function settleBatch(batchId) {
  const JournalEntry = mongoose.model('JournalEntry');
  const je = await JournalEntry.findOne({ referenceId: batchId, module: MODULE, status: 'posted' }).select('_id entryNumber').lean();
  const rows = await SchoolPosting.find({ 'pending.batchId': batchId }).lean();
  if (!je) {
    await SchoolPosting.updateMany({ 'pending.batchId': batchId }, { $set: { pending: null } });
    await SchoolPosting.deleteMany({ source: SOURCE, posted: null, pending: null, 'history.0': { $exists: false } });
    return null;
  }
  const GeneralLedger = mongoose.model('GeneralLedger');
  if (!await GeneralLedger.exists({ journalEntry: je._id })) await require('./financeHelper').postToGeneralLedger(je._id);
  const at = new Date();
  if (rows.length) {
    await SchoolPosting.bulkWrite(rows.map((r) => {
      const { batchId: _b, remove, ...booked } = r.pending;
      return {
        updateOne: {
          filter: { _id: r._id, 'pending.batchId': batchId },
          update: {
            $set: { posted: remove ? null : { ...booked, journalEntryId: je._id, entryNumber: je.entryNumber, postedAt: at }, pending: null },
            $push: { history: { journalEntryId: je._id, entryNumber: je.entryNumber, at, note: remove ? 'removed' : r.posted ? 'changed' : 'posted' } }
          }
        }
      };
    }));
  }
  return je;
}

async function postBatch(batch, { mapping, userId, department }) {
  const FinanceHelper = require('./financeHelper');
  const batchId = new mongoose.Types.ObjectId();
  const costCenter = mapping.campuses.find((c) => c.code === batch.campusCode)?.costCenter || null;
  // Claim first: the unique index stops the same record being booked by two runs
  await SchoolPosting.bulkWrite(batch.items.map((a) => ({
    updateOne: {
      filter: { source: SOURCE, kind: a.kind, key: a.key, pending: null, ...(a.old ? { 'posted.sig': a.old.sig } : { posted: null }) },
      update: {
        $set: {
          label: a.label, studentId: a.studentId, studentName: a.studentName, campusCode: a.campusCode,
          pending: a.action === 'remove' ? { batchId, remove: true } : { batchId, sig: a.sig, day: a.day, amount: a.amount, lines: a.lines }
        }
      },
      upsert: !a.old
    }
  })));
  try {
    const claimed = await SchoolPosting.countDocuments({ 'pending.batchId': batchId });
    if (claimed !== batch.items.length) throw new Error('Some records were booked by another run');
    const lines = journalLines(batch, costCenter);
    if (!lines.length) { // only the day or the reference changed: nothing to move in the ledger
      const rows = await SchoolPosting.find({ 'pending.batchId': batchId }).lean();
      for (const r of rows) {
        const { batchId: _b, remove, ...booked } = r.pending;
        await SchoolPosting.updateOne({ _id: r._id }, { $set: { posted: { ...booked, journalEntryId: r.posted?.journalEntryId, entryNumber: r.posted?.entryNumber, postedAt: r.posted?.postedAt }, pending: null } });
      }
      return null;
    }
    const campus = mapping.campuses.find((c) => c.code === batch.campusCode)?.name || batch.campusCode;
    const own = batch.items.map((a) => a.day).filter((d) => d && d !== batch.day).sort();
    await FinanceHelper.createAndPostJournalEntry({
      companyId: mapping.companyId,
      date: dateOf(batch.day),
      reference: `SCHOOL-${batch.kind.toUpperCase()}-${batch.campusCode}-${batch.day}`,
      description: `${KIND_TEXT[batch.kind]}${batch.kind === 'payment' && batch.items[0].handEntry ? ` (bank already in ${batch.items[0].handEntry})` : ''} · ${campus} · ${niceDay(batch.day)} · ${batch.items.length} record(s)${
        own.length ? ` · dated ${[...new Set([own[0], own[own.length - 1]])].map(niceDay).join(' to ')} by the school, that month is closed` : ''}`,
      department,
      module: MODULE,
      costCenter,
      referenceId: batchId,
      // 'invoice' / 'receipt' entries are not looked up as payable documents when saved
      referenceType: batch.kind === 'payment' ? 'receipt' : 'invoice',
      voucherSeries: batch.kind === 'payment' ? 'RV' : 'JV',
      createdBy: userId,
      lines
    });
  } catch (err) {
    const je = await settleBatch(batchId); // booked although a later step failed, or released for the next run
    if (!je) throw err;
    return je;
  }
  return settleBatch(batchId);
}

// ── Run ─────────────────────────────────────────────────────────────────────

/**
 * Student fee income Finance typed in by hand: booking the school data on top would count it twice.
 * `linked`: its receipts are known, so posting leaves the bank alone. Otherwise `match` is what Tovus found for it.
 */
async function manualFeeEntries(mapping) {
  const Account = mongoose.model('Account');
  const heads = mapping.feeHeads.filter((h) => h.treatment === 'income' && h.account).map((h) => h.account);
  const parents = (await Account.find({ _id: { $in: heads } }).select('parentAccount').lean()).map((a) => a.parentAccount).filter(Boolean);
  const studentFee = await Account.find({ companyId: mapping.companyId, type: 'Revenue', name: /student fee/i }).select('_id').lean();
  const ids = [...heads, ...parents, ...studentFee.map((a) => a._id)];
  const entries = await mongoose.model('JournalEntry').find({
    companyId: mapping.companyId, status: 'posted', isReversed: { $ne: true }, reversalOf: null, module: { $ne: MODULE }, 'lines.account': { $in: ids }
  }).select(FEE_ENTRY_FIELDS).sort({ date: 1 }).lean();
  const set = new Set(ids.map(String));
  const facts = entries.length ? await loadPaymentFacts() : null;
  const { active } = await handBookedCover(mapping, facts);
  const taken = (mapping.handBooked || []).flatMap((h) => h.paymentIds);
  const linkOf = new Map((mapping.handBooked || []).map((h) => [String(h.journalEntryId), h]));
  return entries
    .filter((e) => !/^REV-/.test(e.reference || ''))
    .map((e) => ({
      _id: e._id, entryNumber: e.entryNumber, date: e.date, description: e.description,
      amount: r2(e.lines.filter((l) => set.has(String(l.account))).reduce((s, l) => s + (l.credit || 0) - (l.debit || 0), 0)),
      linked: active.has(String(e._id)),
      receipts: linkOf.get(String(e._id))?.paymentIds.length || 0,
      match: active.has(String(e._id)) ? null : matchHandEntry(e, set, facts, taken)
    }))
    .filter((e) => e.amount !== 0);
}

const groupTotals = (rows, keyFn) => {
  const m = new Map();
  rows.forEach((r) => {
    const k = keyFn(r);
    const cur = m.get(k) || { key: k, count: 0, amount: 0 };
    cur.count += 1;
    cur.amount = r2(cur.amount + Math.abs(r.amount || 0));
    m.set(k, cur);
  });
  return [...m.values()];
};

/** What "Post to the books" would do, and what is held back. Writes nothing. */
async function previewPosting({ upTo } = {}) {
  const plan = await buildPlan({ upTo });
  const { mapping, problems, desired, existing, actions, later, limitDay, options } = plan;
  const today = dayOf(new Date());
  const [batches, manual, state, schoolOpening] = await Promise.all([
    buildBatches(plan), manualFeeEntries(mapping),
    SchoolErpSyncState.findOne({ source: SOURCE }).lean(),
    SchoolOpeningBalance.find({ source: SOURCE, asOf: cutOff() }).select('balance').lean()
  ]);
  const accountName = new Map(options.accounts.map((a) => [String(a._id), `${a.accountNumber} ${a.name}`]));
  const effect = new Map();
  batches.forEach((b) => journalLines(b, null).forEach((l) => {
    const k = accountName.get(String(l.account)) || String(l.account);
    const cur = effect.get(k) || { account: k, debit: 0, credit: 0 };
    cur.debit = r2(cur.debit + l.debit);
    cur.credit = r2(cur.credit + l.credit);
    effect.set(k, cur);
  }));
  const sum = (rows) => r2(rows.reduce((s, r) => s + r.amount, 0));
  const bookedRows = existing.filter((e) => e.posted);
  const blockers = [];
  if (!mapping.saved) blockers.push('Open Mapping, check it and save it');
  problems.forEach((p) => blockers.push(p));
  if (!postingEnabled()) blockers.push('Posting is switched off on this server (SCHOOL_ERP_POSTING_ENABLED)');

  return {
    cutOff: cutOff(),
    upTo: limitDay,
    blockers,
    ready: blockers.length === 0,
    toPost: KIND_ORDER.map((kind) => {
      const rows = actions.filter((a) => a.kind === kind && a.action === 'new');
      return { kind, count: rows.length, amount: r2(rows.reduce((s, a) => s + Math.abs(a.amount), 0)) };
    }),
    corrections: actions.filter((a) => a.action !== 'new').slice(0, 200).map((a) => ({
      kind: a.kind, action: a.action, label: a.label, studentName: a.studentName, before: a.old.amount, after: a.action === 'remove' ? 0 : a.amount, reason: a.reason || 'Changed in the school system'
    })),
    correctionCount: actions.filter((a) => a.action !== 'new').length,
    entries: batches.length,
    movedToToday: batches.filter((b) => b.day === today && b.items.some((a) => (a.day || a.old?.day) !== today)).reduce((s, b) => s + b.items.length, 0),
    later,
    accounts: [...effect.values()].sort((a, b) => a.account.localeCompare(b.account)),
    opening: { tovus: sum(desired.openingRows), students: desired.openingRows.length, school: r2(schoolOpening.reduce((s, r) => s + r.balance, 0)), schoolStudents: schoolOpening.length },
    held: groupTotals(desired.held, (h) => `${h.kind}|${h.reason}`).map(({ key, ...g }) => ({ kind: key.split('|')[0], reason: key.split('|').slice(1).join('|'), ...g })).sort((a, b) => b.amount - a.amount),
    heldRows: desired.held.sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)).slice(0, 1000),
    notes: groupTotals(desired.notes, (n) => n.type),
    noteRows: desired.notes.slice(0, 500),
    manualEntries: manual.map((m) => (m.match ? {
      ...m,
      match: { ...m.match, lines: m.match.lines.map((l) => {
        const school = mapping.banks.find((b) => l.bankAccountNumber && bankDigits(b.accountNumber) === bankDigits(l.bankAccountNumber))?.account;
        return {
          ...l, bookedIn: accountName.get(String(l.account)) || '',
          // The school says the money reached another bank than the voucher does
          schoolBank: school && String(school) !== String(l.account) ? accountName.get(String(school)) || '' : null
        };
      }) }
    } : m)),
    booked: {
      records: bookedRows.length,
      receivable: r2(bookedRows.reduce((s, e) => s + e.posted.amount, 0)),
      byKind: KIND_ORDER.map((kind) => {
        const rows = bookedRows.filter((e) => e.kind === kind);
        return { kind, count: rows.length, amount: r2(rows.reduce((s, e) => s + Math.abs(e.posted.amount), 0)) };
      })
    },
    run: { running: Boolean(state?.postingRunning), progress: state?.postingProgress || null, last: state?.lastPosting || null }
  };
}

async function getPostingStatus() {
  const state = await SchoolErpSyncState.findOne({ source: SOURCE }).select('postingRunning postingSince postingProgress lastPosting').lean();
  return { running: Boolean(state?.postingRunning), progress: state?.postingProgress || null, last: state?.lastPosting || null };
}

/** Take the lock and check everything; returns the function that does the work (so a request can answer at once). */
async function startPosting({ upTo, userId, manualEntriesChecked = false } = {}) {
  if (!postingEnabled()) throw httpError(400, 'Posting is switched off on this server (SCHOOL_ERP_POSTING_ENABLED)');
  if (!userId) throw httpError(400, 'User is required');
  if (upTo && !/^\d{4}-\d{2}-\d{2}$/.test(upTo)) throw httpError(400, 'Date must be YYYY-MM-DD');
  const { mapping, problems } = await getMapping();
  if (!mapping.saved) throw httpError(400, 'Save the school mapping first');
  if (problems.length) throw httpError(400, `Mapping incomplete: ${problems.join('; ')}`);
  const { problems: handProblems } = await handBookedCover(mapping);
  if (handProblems.length) throw httpError(400, handProblems.join('; '));
  if (!manualEntriesChecked && (await manualFeeEntries(mapping)).some((m) => !m.linked)) {
    throw httpError(409, 'Student fees were already booked by hand. Link those entries to their receipts, reverse them, or confirm they are not part of the school data.');
  }
  const started = new Date();
  const lock = await SchoolErpSyncState.findOneAndUpdate(
    { source: SOURCE, $or: [{ postingRunning: { $ne: true } }, { postingSince: { $lt: new Date(Date.now() - STALE_LOCK_MS) } }] },
    { $set: { postingRunning: true, postingSince: started, postingProgress: { done: 0, total: 0 } } }
  );
  if (!lock) throw httpError(409, 'Posting is already running, or the school data was never synced');

  return async () => {
    const result = { startedAt: started, upTo: upTo || null, userId: String(userId), entries: 0, records: 0, errors: [] };
    try {
      // Anything a crashed run left claimed is settled first
      for (const id of await SchoolPosting.distinct('pending.batchId', { source: SOURCE, pending: { $ne: null } })) if (id) await settleBatch(id);
      const department = await require('./financeHelper').resolveDepartment('Education').catch(() => null);
      const batches = await buildBatches(await buildPlan({ upTo }));
      for (let i = 0; i < batches.length; i += 1) {
        try {
          const je = await postBatch(batches[i], { mapping, userId, department });
          if (je) result.entries += 1;
          result.records += batches[i].items.length;
        } catch (err) {
          result.errors.push(`${KIND_TEXT[batches[i].kind]} ${batches[i].campusCode} ${batches[i].day}: ${err.message}`);
          if (result.errors.length >= 10) { result.errors.push('Stopped after 10 errors'); break; }
        }
        // postingSince moves on, so a long run is not taken for a crashed one
        await SchoolErpSyncState.updateOne({ source: SOURCE }, { $set: { postingSince: new Date(), postingProgress: { done: i + 1, total: batches.length } } });
      }
    } catch (err) {
      result.errors.push(err.message);
    }
    result.finishedAt = new Date();
    result.seconds = Math.round((result.finishedAt - started) / 1000);
    await SchoolErpSyncState.updateOne({ source: SOURCE }, { $set: { postingRunning: false, postingProgress: null, lastPosting: result } });
    return result;
  };
}

/** Booked receivable per student of this company, for the control account check. Empty for other companies. */
async function studentReceivables(companyId) {
  const { SchoolErpMapping } = require('../models/finance/SchoolErp');
  if (!await SchoolErpMapping.exists({ source: SOURCE, companyId })) return [];
  return SchoolPosting.aggregate([
    { $match: { source: SOURCE, posted: { $ne: null } } },
    { $group: { _id: '$studentId', name: { $last: '$studentName' }, amount: { $sum: '$posted.amount' } } }
  ]);
}

/** key → journal of booked records, to show "Booked" on the lists */
async function bookedMap(kinds, keys) {
  const rows = await SchoolPosting.find({ source: SOURCE, kind: { $in: kinds }, key: { $in: keys }, posted: { $ne: null } })
    .select('key posted.journalEntryId posted.entryNumber').lean();
  return new Map(rows.map((r) => [r.key, { journalEntryId: r.posted.journalEntryId, entryNumber: r.posted.entryNumber }]));
}

module.exports = { linkHandEntry, unlinkHandEntry, previewPosting, startPosting, getPostingStatus, studentReceivables, bookedMap, buildDesired, dateProblem, isReversal, dayOf };

/**
 * Taj Utilities money → Taj Residencia's books (Dec 2026, Phase 2).
 *
 *   Bill issued            Dr Accounts Receivable 1100      Cr revenue per charge (own charges only)
 *                          (+ first bill of a property/section/meter: arrears brought forward, Cr Retained Earnings)
 *   Deposit received       Dr bank / cash (Taj bank mapping) Cr Resident Advances
 *     adjustment "bank"    Dr waiver/discount account        Cr Resident Advances   (no money; bill still goes down)
 *   Bill paid from deposit Dr Resident Advances              Cr Accounts Receivable (Cr Late Payment Surcharge for the surcharge part)
 *   Receipt (BankIslami / Receipts screen)  Dr bank          Cr Accounts Receivable
 *   Transfer between residents              Dr Resident Advances (from)  Cr Resident Advances (to)
 *   Deposit restored (invoice deleted: its bill payments are deleted, the deposit given back as a "REV-<payment>"
 *                    deposit). No money moves, never the bank: when the deleted payment was booked, its booking is
 *                    undone (Dr Accounts Receivable + surcharge, Cr Resident Advances); when it never was, nothing.
 *   Edit / delete          reversing entry, then the new posting
 *
 * Posting never blocks Taj work: a problem leaves the record 'pending' (bank not mapped) or 'failed' (reason)
 * and "Post pending" on the Banks screen retries it. Records from before this have no financePosting (Phase 3).
 */
const mongoose = require('mongoose');
const FinanceHelper = require('./financeHelper');
const { getTajResidenciaCompanyId } = require('./tajCompany');
const { NOTE, settleForBill, appliedBy, paymentsWithoutBill } = require('./tajReceivableSettlement');

const MODULE = 'taj_utilities';
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const M = (name) => mongoose.model(name);
const bankKey = (name) => String(name || '').trim().toLowerCase();
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ── Accounts ────────────────────────────────────────────────────────────────

const accountCache = new Map();

/** Find a Taj Residencia account by name (or number), creating it when missing */
const ensureTajAccount = async ({ key, name, match, type, numbers, likeNumber, fallbackCategory }) => {
  const companyId = await getTajResidenciaCompanyId();
  if (!companyId) throw new Error('Taj Residencia company not found');
  const ck = `${companyId}:${key}`;
  if (accountCache.has(ck)) return accountCache.get(ck);
  const Account = M('Account');
  let acc = await Account.findOne({ companyId, type, name: match, isActive: { $ne: false } }).lean();
  if (!acc) {
    const like = likeNumber ? await Account.findOne({ companyId, accountNumber: likeNumber }).lean() : null;
    const taken = new Set((await Account.find({ companyId }).select('accountNumber').lean()).map((a) => a.accountNumber));
    const number = numbers.find((n) => !taken.has(n));
    if (!number) throw new Error(`No free account number for ${name}`);
    acc = (await Account.create({
      companyId,
      accountNumber: number,
      name,
      type,
      category: like?.category || fallbackCategory,
      parentAccount: like?.parentAccount || undefined,
      description: 'Created by Taj Utilities posting',
      isActive: true
    })).toObject();
  }
  accountCache.set(ck, acc);
  return acc;
};

const residentAdvancesAccount = () => ensureTajAccount({
  key: 'advances',
  name: 'Resident Advances (Taj Utilities)',
  match: /^resident advances/i,
  type: 'Liability',
  numbers: ['2010', '2011', '2012', '2013', '2014', '2015', '2020', '2021'],
  likeNumber: '2005',
  fallbackCategory: 'Current Liabilities'
});

const surchargeAccount = () => ensureTajAccount({
  key: 'surcharge',
  name: 'Late Payment Surcharge',
  match: /^late payment surcharge/i,
  type: 'Revenue',
  numbers: ['4040', '4041', '4042', '4050', '4060'],
  likeNumber: '4010',
  fallbackCategory: 'Revenue'
});

const receivableAccount = async () => {
  const companyId = await getTajResidenciaCompanyId();
  const acc = await M('Account').findOne({ companyId, accountNumber: '1100' }).lean();
  if (!acc) throw new Error('Taj Residencia has no Accounts Receivable 1100');
  return acc;
};

const openingBalanceAccount = async () => {
  const companyId = await getTajResidenciaCompanyId();
  const Account = M('Account');
  return (await Account.findOne({ companyId, accountNumber: '3002' }).lean())
    || (await Account.findOne({ companyId, type: 'Equity', name: /retained earnings/i }).lean());
};

// ── Bank mapping ────────────────────────────────────────────────────────────

/**
 * The Finance side of a Taj bank name. Returns { ok, postingType, account, reason }.
 * No bank on a cash payment → the bank mapped as "cash".
 */
const resolveBankMapping = async (bankName, paymentMethod) => {
  const TajBank = M('TajBank');
  let bank = null;
  if (bankKey(bankName)) {
    bank = await TajBank.findOne({ name: { $regex: `^\\s*${escapeRegex(String(bankName).trim())}\\s*$`, $options: 'i' } })
      .populate('financeAccount', 'accountNumber name type companyId isActive')
      .lean();
    if (!bank) return { ok: false, reason: `Bank "${bankName}" is not in the Taj bank list — add it on the Banks screen and set its Finance account` };
  } else if (!paymentMethod || String(paymentMethod).toLowerCase() === 'cash') {
    bank = await TajBank.findOne({ postingType: 'cash' })
      .populate('financeAccount', 'accountNumber name type companyId isActive')
      .lean();
    if (!bank) return { ok: false, reason: 'No bank on this cash deposit and no Taj bank is set as "Cash" — set one on the Banks screen' };
  } else {
    return { ok: false, reason: `No bank on this ${paymentMethod} deposit` };
  }
  if (!bank.postingType) return { ok: false, reason: `Bank "${bank.name}" has no Finance account yet — set it on the Banks screen` };
  if (bank.postingType === 'none') return { ok: true, skip: true, reason: `Bank "${bank.name}" is set to "Not booked"`, bank };
  const tajCompanyId = await getTajResidenciaCompanyId();
  const acc = bank.financeAccount;
  if (!acc || String(acc.companyId) !== String(tajCompanyId) || acc.isActive === false) {
    return { ok: false, reason: `Bank "${bank.name}" points to a missing or inactive account — fix it on the Banks screen` };
  }
  return { ok: true, postingType: bank.postingType, account: acc, bank };
};

// ── Journal helpers ─────────────────────────────────────────────────────────

const post = async ({ date, reference, description, referenceId, referenceType, lines, userId }) => {
  const companyId = await getTajResidenciaCompanyId();
  return FinanceHelper.createAndPostJournalEntry({
    companyId,
    date: date || new Date(),
    reference,
    description,
    department: 'general',
    module: MODULE,
    referenceId,
    referenceType,
    createdBy: userId,
    lines: lines.filter((l) => r2(l.debit) > 0 || r2(l.credit) > 0).map((l) => ({ ...l, debit: r2(l.debit), credit: r2(l.credit) }))
  });
};

const party = (residentId) => (residentId ? { partyType: 'Customer', party: residentId } : {});

/** Reverse a posted entry (swap every line; partyNow: the resident who holds the money today). Returns the reversal entry. */
const reverseEntry = async (journalEntryId, { reason, userId, date, partyNow }) => {
  const je = await M('JournalEntry').findById(journalEntryId).lean();
  if (!je || je.status !== 'posted') return null;
  return post({
    date: date || new Date(),
    reference: `REV-${je.entryNumber || je.reference || ''}`.slice(0, 80),
    description: `Reversal of ${je.entryNumber || ''}: ${reason}`.slice(0, 500),
    referenceId: je.referenceId,
    referenceType: je.referenceType || 'adjustment',
    userId,
    lines: (je.lines || []).map((l) => ({
      account: l.account,
      description: `Reversal — ${l.description || ''}`.slice(0, 300),
      debit: l.credit,
      credit: l.debit,
      ...(l.partyType ? { partyType: l.partyType, party: partyNow || l.party } : {})
    }))
  });
};

// ── Receivable sub-ledger (AccountsReceivable records) ──────────────────────

/** Put the booked payments of this bill's property on its receivables: a problem here is noted, never fails the booking */
const settleSafely = async (invoice, journalEntry) => {
  try {
    const plan = await settleForBill(invoice);
    return { applied: journalEntry ? appliedBy(plan, journalEntry) : [], note: '' };
  } catch (err) {
    console.error('Taj receivable sub-ledger update failed:', err.message);
    return { applied: [], note: `receivable records not updated: ${err.message}`.slice(0, 300) };
  }
};

/** The bills a bill payment or a receipt paid */
const billsPaidBy = async (doc) => {
  const ids = doc.transactionType === 'bill_payment' ? [doc.referenceId] : (doc.allocations || []).map((a) => a.invoice);
  const wanted = ids.filter(Boolean).map((i) => i._id || i);
  return wanted.length ? M('PropertyInvoice').find({ _id: { $in: wanted } }).select('property').lean() : [];
};

// ── Status helpers ──────────────────────────────────────────────────────────

const setPosting = async (Model, id, fp) => {
  await Model.updateOne({ _id: id }, { $set: { financePosting: fp } });
  return fp;
};

const failure = (status, reason, prev) => ({
  status,
  reason: String(reason || '').slice(0, 500),
  journalEntry: null,
  reversalEntry: prev?.reversalEntry || null,
  amount: 0,
  applied: [],
  attempts: (prev?.attempts || 0) + 1,
  postedAt: null
});

const residentName = async (residentId) => {
  if (!residentId) return 'resident';
  const r = await M('TajResident').findById(residentId).select('name residentId').lean();
  return r ? `${r.name || 'resident'}${r.residentId ? ` (${r.residentId})` : ''}` : 'resident';
};

// ── Deposits ────────────────────────────────────────────────────────────────

/** A deposit Taj made when an invoice was deleted ("REV-<bill payment id>"): the deposit given back, not new money */
const isRestoredDeposit = (tx) => tx?.transactionType === 'deposit'
  && (/^REV-/i.test(String(tx.referenceNumberExternal || '')) || /^Reversal: Invoice .* deleted/i.test(String(tx.description || '')));

/** The deleted bill payment's own booking, if it was ever booked (and not already undone) */
const restoredPaymentEntry = async (tx) => {
  const m = /^REV-([a-f0-9]{24})$/i.exec(String(tx.referenceNumberExternal || '').trim());
  if (!m) return null;
  return M('JournalEntry').findOne({
    referenceId: new mongoose.Types.ObjectId(m[1]), referenceType: 'payment', module: MODULE, status: 'posted', isReversed: { $ne: true }
  }).lean();
};

/** For the back-posting dry run: what postDeposit would do with a restored deposit */
const restorePreview = async (tx) => ((await restoredPaymentEntry(tx))
  ? { status: 'posted', reason: '' }
  : { status: 'skipped', reason: RESTORE_NOT_BOOKED });

const RESTORE_NOT_BOOKED = 'Deposit restored after an invoice was deleted; its bill payment was never booked in Finance, so nothing to book';

/**
 * Deposit restored: undo this share of the deleted payment's booking (Dr Accounts Receivable [+ surcharge],
 * Cr Resident Advances) and take the payment off the receivable records. Never touches a bank.
 */
const postRestoredDeposit = async (tx, prev, { userId } = {}) => {
  const TajTransaction = M('TajTransaction');
  const payJe = await restoredPaymentEntry(tx);
  if (!payJe) return setPosting(TajTransaction, tx._id, { ...failure('skipped', RESTORE_NOT_BOOKED, prev) });
  const adv = await residentAdvancesAccount();
  const amount = r2(tx.amount);
  const advUsed = r2((payJe.lines || []).filter((l) => String(l.account) === String(adv._id)).reduce((t, l) => t + (l.debit || 0), 0));
  const ratio = advUsed > 0 ? Math.min(1, amount / advUsed) : 1;
  // Undo the payment's credit lines (receivable, surcharge) in proportion; the last one takes the rounding
  const credits = (payJe.lines || []).filter((l) => r2(l.credit) > 0);
  let left = amount;
  const lines = credits.map((l, i) => {
    const d = i === credits.length - 1 ? left : r2(l.credit * ratio);
    left = r2(left - d);
    return { account: l.account, description: `Restored — ${l.description || ''}`.slice(0, 300), debit: d, credit: 0, ...(l.partyType ? { partyType: l.partyType, party: l.party } : {}) };
  });
  const who = await residentName(tx.resident);
  const je = await post({
    date: tx.createdAt,
    reference: `TAJ-RST-${payJe.entryNumber || String(tx._id).slice(-8)}`.slice(0, 80),
    description: `Taj deposit restored — ${who} — ${tx.description || ''} (undoes ${payJe.entryNumber || 'bill payment'})`.slice(0, 500),
    referenceId: tx._id,
    referenceType: 'adjustment',
    userId: userId || tx.createdBy,
    lines: [...lines, { account: adv._id, description: `Advance given back to ${who}`, debit: 0, credit: amount, ...party(tx.resident) }]
  });
  // Receivable records: the deleted payment no longer pays them (every deposit it used is restored together,
  // so the first restore takes the whole payment off; later ones find nothing left)
  try {
    const ars = await M('AccountsReceivable').find({ 'payments.journalEntry': payJe._id });
    for (const ar of ars) {
      const isMine = (p) => String(p.journalEntry) === String(payJe._id);
      const off = r2((ar.payments || []).filter(isMine).reduce((t, p) => t + (p.amount || 0), 0));
      ar.payments = (ar.payments || []).filter((p) => !isMine(p));
      ar.amountPaid = r2(Math.max(0, (ar.amountPaid || 0) - off));
      if (ar.amountPaid <= 0 && ['paid', 'partial'].includes(ar.status)) ar.status = 'sent';
      await ar.save();
    }
  } catch (err) {
    console.error('Taj restored deposit: receivable records not updated:', err.message);
  }
  return setPosting(TajTransaction, tx._id, {
    status: 'posted', journalEntry: je._id, reversalEntry: null, amount, account: adv._id,
    reason: `undoes ${payJe.entryNumber || 'bill payment'}`, applied: [], postedAt: new Date(), attempts: (prev?.attempts || 0) + 1
  });
};

/** Dr bank/cash/adjustment account, Cr Resident Advances */
const postDeposit = async (txOrId, { userId } = {}) => {
  const TajTransaction = M('TajTransaction');
  const tx = txOrId?._id ? await TajTransaction.findById(txOrId._id).lean() : await TajTransaction.findById(txOrId).lean();
  if (!tx || tx.transactionType !== 'deposit') return null;
  if (tx.financePosting?.status === 'posted') return tx.financePosting;
  const prev = tx.financePosting;
  try {
    if (isRestoredDeposit(tx)) return await postRestoredDeposit(tx, prev, { userId });
    const map = await resolveBankMapping(tx.bank, tx.paymentMethod);
    if (!map.ok) return setPosting(TajTransaction, tx._id, failure('pending', map.reason, prev));
    if (map.skip) return setPosting(TajTransaction, tx._id, { ...failure('skipped', map.reason, prev) });
    const adv = await residentAdvancesAccount();
    const who = await residentName(tx.resident);
    const ref = tx.referenceNumberExternal || String(tx._id).slice(-8);
    const kind = map.postingType === 'adjustment' ? 'Adjustment' : map.postingType === 'refund' ? 'Refund' : 'Deposit';
    const je = await post({
      date: tx.createdAt,
      reference: `TAJ-DEP-${ref}`.slice(0, 80),
      description: `Taj ${kind.toLowerCase()} — ${who} — ${map.bank.name}${tx.referenceNumberExternal ? ` #${tx.referenceNumberExternal}` : ''}${tx.description && tx.description !== 'Deposit' ? ` — ${tx.description}` : ''}`.slice(0, 500),
      referenceId: tx._id,
      referenceType: 'receipt',
      userId: userId || tx.createdBy,
      lines: [
        { account: map.account._id, description: `${kind} from ${who} (${map.bank.name})`, debit: tx.amount, credit: 0 },
        { account: adv._id, description: `Advance held for ${who}`, debit: 0, credit: tx.amount, ...party(tx.resident) }
      ]
    });
    return setPosting(TajTransaction, tx._id, {
      status: 'posted', journalEntry: je._id, reversalEntry: null, amount: r2(tx.amount), account: map.account._id,
      reason: '', applied: [], postedAt: new Date(), attempts: (prev?.attempts || 0) + 1
    });
  } catch (err) {
    console.error('Taj deposit posting failed:', tx._id, err.message);
    return setPosting(TajTransaction, tx._id, failure('failed', err.message, prev));
  }
};

/**
 * Undo a record's booking (deposit, bill payment, transfer leg or receipt). Takes back receivable
 * applications. Safe to call on records that were never booked.
 */
const reversePosting = async (Model, doc, { reason, userId }) => {
  const fp = doc?.financePosting;
  if (!fp || fp.status !== 'posted' || !fp.journalEntry) {
    if (fp && ['pending', 'failed'].includes(fp.status)) {
      await setPosting(Model, doc._id, { ...fp, status: 'skipped', reason: `Cancelled before booking: ${reason}` });
    }
    return null;
  }
  // A suspense deposit given to a resident after booking: the transfer moved the advance, so it comes off that resident
  const partyNow = doc.transactionType === 'deposit' ? (doc.resident?._id || doc.resident) : null;
  const rev = await reverseEntry(fp.journalEntry, { reason, userId, partyNow });
  for (const bill of await billsPaidBy(doc)) await settleSafely(bill);
  await setPosting(Model, doc._id, { ...fp, status: 'reversed', reversalEntry: rev?._id || null, reason });
  return rev;
};

/** After a deposit is edited: re-book it when amount, bank, method or date changed */
const repostDepositAfterEdit = async (txId, before, { userId }) => {
  const TajTransaction = M('TajTransaction');
  const tx = await TajTransaction.findById(txId).lean();
  if (!tx) return null;
  const changed = r2(before.amount) !== r2(tx.amount)
    || bankKey(before.bank) !== bankKey(tx.bank)
    || String(before.paymentMethod || '') !== String(tx.paymentMethod || '')
    || new Date(before.createdAt).getTime() !== new Date(tx.createdAt).getTime();
  const fp = tx.financePosting;
  if (!fp) return null; // booked by Phase 3 back-posting, if at all
  if (fp.status === 'posted' && !changed) return fp;
  if (fp.status === 'posted') {
    await reversePosting(TajTransaction, tx, { reason: 'deposit edited', userId });
    await TajTransaction.updateOne({ _id: tx._id }, { $unset: { financePosting: 1 } });
  }
  return postDeposit(tx._id, { userId });
};

// ── Bill payments (paid from the resident's deposits) ───────────────────────

/** Dr Resident Advances, Cr Accounts Receivable (+ Cr Late Payment Surcharge) */
const postBillPayment = async (txOrId, { userId, invoice: invoiceDoc, surcharge = 0, paymentDate } = {}) => {
  const TajTransaction = M('TajTransaction');
  const tx = await TajTransaction.findById(txOrId?._id || txOrId).lean();
  if (!tx || tx.transactionType !== 'bill_payment') return null;
  if (tx.financePosting?.status === 'posted') return tx.financePosting;
  const prev = tx.financePosting;
  try {
    const invoice = invoiceDoc || (tx.referenceId ? await M('PropertyInvoice').findById(tx.referenceId).lean() : null);
    const amount = r2(tx.amount);
    const found = invoice ? paymentOf(invoice, tx) : null;
    const sur = r2(Math.min(Math.max(Number(found ? found.surcharge : surcharge) || 0, 0), amount));
    const [adv, ar] = await Promise.all([residentAdvancesAccount(), receivableAccount()]);
    const surAcc = sur > 0 ? await surchargeAccount() : null;
    const who = await residentName(tx.resident);
    const invNo = invoice?.invoiceNumber || tx.referenceNumber || '';
    const date = paymentDate || tx.createdAt;
    const je = await post({
      date,
      reference: `TAJ-PAY-${invNo || String(tx._id).slice(-8)}`.slice(0, 80),
      description: `Taj bill paid from deposit — ${who}${invNo ? ` — ${invNo}` : ''}${sur > 0 ? ` (incl. late payment surcharge ${sur})` : ''}`.slice(0, 500),
      referenceId: tx._id,
      referenceType: 'payment',
      userId: userId || tx.createdBy,
      lines: [
        { account: adv._id, description: `Advance used for ${invNo || 'bill'}`, debit: amount, credit: 0, ...party(tx.resident) },
        { account: ar._id, description: `Received from ${who}${invNo ? ` — ${invNo}` : ''}`, debit: 0, credit: r2(amount - sur), ...party(tx.resident) },
        ...(sur > 0 ? [{ account: surAcc._id, description: `Late payment surcharge${invNo ? ` — ${invNo}` : ''}`, debit: 0, credit: sur }] : [])
      ]
    });
    const { applied, note } = invoice
      ? await settleSafely(invoice, je._id)
      : { applied: [], note: '' };
    return setPosting(TajTransaction, tx._id, {
      status: 'posted', journalEntry: je._id, reversalEntry: null, amount, account: ar._id,
      reason: [sur > 0 ? `incl. surcharge ${sur}` : '', note].filter(Boolean).join('; '), applied, postedAt: new Date(), attempts: (prev?.attempts || 0) + 1
    });
  } catch (err) {
    console.error('Taj bill payment posting failed:', tx._id, err.message);
    return setPosting(TajTransaction, tx._id, failure('failed', err.message, prev));
  }
};

// ── Receipts (BankIslami online, Receipts screen): money straight to bills ──

/** Dr bank, Cr Accounts Receivable, applied to the receipt's invoices */
const postReceipt = async (receiptOrId, { userId } = {}) => {
  const PropertyReceipt = M('PropertyReceipt');
  const rc = await PropertyReceipt.findById(receiptOrId?._id || receiptOrId).lean();
  if (!rc) return null;
  if (rc.financePosting?.status === 'posted') return rc.financePosting;
  const prev = rc.financePosting;
  try {
    const map = await resolveBankMapping(rc.bankName, rc.paymentMethod);
    if (!map.ok) return setPosting(PropertyReceipt, rc._id, failure('pending', map.reason, prev));
    if (map.skip) return setPosting(PropertyReceipt, rc._id, failure('skipped', map.reason, prev));
    const ar = await receivableAccount();
    const property = rc.property ? await M('TajProperty').findById(rc.property).select('resident plotNumber address').lean() : null;
    const residentId = property?.resident || null;
    const who = residentId ? await residentName(residentId) : (property?.plotNumber || property?.address || 'property');
    const amount = r2(rc.amount);
    const je = await post({
      date: rc.receiptDate,
      reference: `TAJ-RCPT-${rc.receiptNumber}`.slice(0, 80),
      description: `Taj receipt ${rc.receiptNumber} — ${who} — ${map.bank.name}${rc.bankReference ? ` #${rc.bankReference}` : ''}`.slice(0, 500),
      referenceId: rc._id,
      referenceType: 'receipt',
      userId: userId || rc.createdBy,
      lines: [
        { account: map.account._id, description: `Receipt ${rc.receiptNumber} (${map.bank.name})`, debit: amount, credit: 0 },
        { account: ar._id, description: `Received from ${who} — ${rc.receiptNumber}`, debit: 0, credit: amount, ...party(residentId) }
      ]
    });
    const applied = [];
    const notes = [];
    const settled = new Set();
    for (const bill of await billsPaidBy(rc)) {
      const key = String(bill.property || bill._id);
      if (settled.has(key)) continue;
      settled.add(key);
      const res = await settleSafely(bill, je._id);
      applied.push(...res.applied);
      if (res.note) notes.push(res.note);
    }
    return setPosting(PropertyReceipt, rc._id, {
      status: 'posted', journalEntry: je._id, reversalEntry: null, amount, account: map.account._id,
      reason: notes.join('; '), applied, postedAt: new Date(), attempts: (prev?.attempts || 0) + 1
    });
  } catch (err) {
    console.error('Taj receipt posting failed:', rc._id, err.message);
    return setPosting(PropertyReceipt, rc._id, failure('failed', err.message, prev));
  }
};

// ── Transfers between residents (same Resident Advances account, party changes) ──

const postTransfer = async ({ fromResident, toResident, amount, date, txId, userId, note }) => {
  const TajTransaction = M('TajTransaction');
  const tx = txId ? await TajTransaction.findById(txId).lean() : null;
  if (tx?.financePosting?.status === 'posted') return tx.financePosting;
  try {
    // A suspense deposit not booked yet is booked straight to its new resident: moving it too would count it twice
    const suspenseRef = txId ? '' : (/^suspense deposit (.+)$/.exec(note || '') || [])[1];
    if (suspenseRef) {
      const deposit = await TajTransaction.findOne({
        transactionType: 'deposit', resident: toResident, amount,
        $or: [{ referenceNumberExternal: suspenseRef }, ...(mongoose.Types.ObjectId.isValid(suspenseRef) ? [{ _id: suspenseRef }] : [])]
      }).sort({ updatedAt: -1 }).select('financePosting').lean();
      if (deposit && deposit.financePosting?.status !== 'posted') return null;
    }
    const adv = await residentAdvancesAccount();
    const [from, to] = await Promise.all([residentName(fromResident), residentName(toResident)]);
    const je = await post({
      date: date || new Date(),
      reference: `TAJ-TRF-${String(txId || '').slice(-8)}`,
      description: `Taj advance transfer — ${from} → ${to}${note ? ` — ${note}` : ''}`.slice(0, 500),
      referenceId: txId || undefined,
      referenceType: 'adjustment',
      userId,
      lines: [
        { account: adv._id, description: `Advance moved to ${to}`, debit: amount, credit: 0, ...party(fromResident) },
        { account: adv._id, description: `Advance received from ${from}`, debit: 0, credit: amount, ...party(toResident) }
      ]
    });
    const fp = { status: 'posted', journalEntry: je._id, reversalEntry: null, amount: r2(amount), account: adv._id, reason: '', applied: [], postedAt: new Date(), attempts: 1 };
    if (txId) await setPosting(TajTransaction, txId, fp);
    return fp;
  } catch (err) {
    console.error('Taj transfer posting failed:', txId, err.message);
    if (txId) await setPosting(TajTransaction, txId, failure('failed', err.message, tx?.financePosting));
    return null;
  }
};

// ── Late payment surcharge on a bill's payments ─────────────────────────────

const statedSurcharge = (p) => {
  if (r2(p.latePaymentSurcharge) > 0) return r2(p.latePaymentSurcharge);
  const m = String(p.notes || '').match(/late payment surcharge:?\s*([\d,]+(?:\.\d+)?)/i);
  return m ? r2(m[1].replace(/,/g, '')) : 0;
};

/** Surcharge inside each payment of a bill, in the order paid. A bill has one surcharge, however many part payments it took. */
const paymentSurcharges = (invoice) => {
  const payments = invoice?.payments || [];
  let left = Math.max(0, ...payments.map(statedSurcharge));
  return payments.map((p) => {
    const take = Math.min(left, statedSurcharge(p), r2(p.amount));
    left = r2(left - take);
    return r2(Math.max(0, take));
  });
};

/** The bill's payment a Taj bill_payment transaction made: { surcharge, paymentDate } or null */
const paymentOf = (invoice, tx) => {
  const payments = invoice?.payments || [];
  const same = (p) => r2(p.amount) === r2(tx.amount);
  const apart = (p) => (p.recordedAt ? Math.abs(new Date(p.recordedAt) - new Date(tx.createdAt)) : Infinity);
  // Two equal payments minutes apart: the closest one is this transaction's
  const nearest = Math.min(...payments.filter(same).map(apart));
  const near = (p) => nearest < 5 * 60 * 1000 && apart(p) === nearest;
  const tests = [
    (p) => String(p.notes || '').includes(String(tx._id)),
    (p) => same(p) && near(p),
    (p) => same(p) && p.recordedBy && String(p.recordedBy) === String(tx.createdBy),
    same
  ];
  for (const test of tests) {
    const i = payments.findIndex(test);
    if (i > -1) return { surcharge: paymentSurcharges(invoice)[i], paymentDate: payments[i].paymentDate };
  }
  return null;
};

// ── Bills at own charges ────────────────────────────────────────────────────

const meterOf = (inv) => {
  const m = String(inv.invoiceNumber || '').match(/-M\d+$/);
  return m ? m[0] : '';
};
const sectionOf = (inv) => {
  const t = inv.chargeTypes || [];
  return t.length === 1 && ['CAM', 'ELECTRICITY', 'RENT', 'WATER'].includes(String(t[0]).toUpperCase()) ? String(t[0]).toUpperCase() : 'OTHER';
};
const sortKeyOf = (inv) => new Date(inv.periodFrom || inv.invoiceDate || inv.createdAt || 0).getTime();
const monthOf = (inv) => new Date(inv.periodFrom || inv.invoiceDate || inv.createdAt || 0).toISOString().slice(0, 7);
const cmpInv = (a, b) => (sortKeyOf(a) - sortKeyOf(b))
  || (new Date(a.invoiceDate || 0) - new Date(b.invoiceDate || 0))
  || String(a._id).localeCompare(String(b._id));

/**
 * Ids of the bills whose arrears are balances brought forward from before the system — the same rule as the
 * Taj receivable report: per property + section, each meter series' first bill, when that series starts in the
 * property-section's first billing month. Open invoices (no property) each stand alone.
 */
const broughtForwardIds = (invoices) => {
  const ids = new Set();
  const groups = new Map();
  for (const inv of invoices) {
    if (!inv.property) { ids.add(String(inv._id)); continue; }
    const k = `${inv.property}|${sectionOf(inv)}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(inv);
  }
  for (const list of groups.values()) {
    const series = new Map();
    for (const inv of list) {
      const m = meterOf(inv);
      const cur = series.get(m);
      if (!cur || cmpInv(inv, cur) < 0) series.set(m, inv);
    }
    const firsts = [...series.values()];
    const firstMonth = firsts.map(monthOf).sort()[0];
    firsts.filter((f) => monthOf(f) === firstMonth).forEach((f) => ids.add(String(f._id)));
  }
  return ids;
};

/** Own charges of a bill, split by charge type */
const ownCharges = (invoice) => {
  const charges = (invoice.charges || [])
    .map((c) => ({ type: c.type, description: c.description, amount: r2(c.amount) }))
    .filter((c) => c.amount > 0);
  if (!charges.length && r2(invoice.subtotal) > 0) {
    charges.push({ type: (invoice.chargeTypes || [])[0] || 'OTHER', description: 'Charges', amount: r2(invoice.subtotal) });
  }
  return charges;
};

/**
 * What a bill adds to the receivable: its own charges, plus its arrears only when it brings balances forward
 * from before the system (see broughtForwardIds).
 */
const billReceivableParts = async (invoice, { isBroughtForward } = {}) => {
  const charges = ownCharges(invoice);
  const own = r2(charges.reduce((s, c) => s + c.amount, 0));
  let broughtForward = 0;
  const arrears = r2(invoice.totalArrears);
  if (arrears > 0) {
    let bf = isBroughtForward;
    if (bf === undefined) {
      const group = invoice.property
        ? await M('PropertyInvoice').find({ property: invoice.property })
          .select('property chargeTypes invoiceNumber invoiceDate periodFrom createdAt').lean()
        : [];
      const all = group.some((g) => String(g._id) === String(invoice._id)) ? group : [...group, invoice];
      bf = broughtForwardIds(all.filter((g) => !invoice.property || sectionOf(g) === sectionOf(invoice))).has(String(invoice._id));
    }
    if (bf) broughtForward = arrears;
  }
  return { charges, own, broughtForward, total: r2(own + broughtForward) };
};

/** Book a new Taj bill in Taj Residencia's receivable at its own charges */
const postBill = async (invoice, { userId, isBroughtForward } = {}) => {
  const companyId = await getTajResidenciaCompanyId();
  // Open invoices (no property, e.g. TCM) are receivables too: booked against the invoice's customer
  const property = invoice.property
    ? await M('TajProperty').findById(invoice.property)
      .populate('resident', 'name email')
      .populate('rentalAgreement', 'tenantName tenantContact')
      .lean()
    : null;
  const parts = await billReceivableParts(invoice, { isBroughtForward });
  if (parts.total <= 0) return null;
  const extra = [];
  if (parts.broughtForward > 0) {
    const ob = await openingBalanceAccount();
    if (ob) extra.push({ type: 'OPENING', description: 'Balance brought forward (before the system)', amount: parts.broughtForward, account: ob._id });
  }
  const customerName = property?.resident?.name || property?.tenantName || property?.rentalAgreement?.tenantName || property?.address || property?.plotNumber || invoice.customerName || 'Property Tenant';
  return FinanceHelper.createARFromInvoice({
    companyId,
    customerName,
    customerEmail: property?.resident?.email || property?.tenantEmail || property?.rentalAgreement?.tenantContact || invoice.customerEmail || '',
    customerId: property?.resident?._id || property?._id || null,
    invoiceNumber: invoice.invoiceNumber,
    invoiceDate: invoice.invoiceDate,
    dueDate: invoice.dueDate,
    amount: r2(parts.own + (extra.length ? parts.broughtForward : 0)),
    department: 'general',
    module: MODULE,
    referenceId: invoice._id,
    charges: [...parts.charges, ...extra],
    createdBy: userId
  });
};

// ── Keeping a booked bill right after it is edited, deleted or its number re-used ──

const REVENUE_BY_TYPE = { CAM: '4010', ELECTRICITY: '4020', RENT: '4030', SALES: '4001', SERVICE: '4100' };

/** Receivable, brought-forward and revenue accounts bills are booked to (same choices as createARFromInvoice) */
const billAccounts = async () => {
  const AccountResolver = require('./accountResolver');
  const companyId = await getTajResidenciaCompanyId();
  if (!companyId) throw new Error('Taj Residencia company not found');
  const resolve = (n) => AccountResolver.resolveSystemAccount(companyId, n);
  const ar = await receivableAccount();
  const fallback = (await resolve('4001')) || (await resolve('4010')) || (await resolve('4000'));
  if (!fallback) throw new Error('Taj Residencia has no revenue account');
  const opening = (await openingBalanceAccount()) || fallback;
  const byType = {};
  for (const [type, n] of Object.entries(REVENUE_BY_TYPE)) byType[type] = (await resolve(n)) || fallback;
  return { companyId, ar, opening, revenue: (type) => byType[String(type || '').toUpperCase()] || fallback };
};

/** Journal lines that take a receivable from what is booked (Map account → amount) to the target (null = nothing) */
const billDifference = (booked, target, acc) => {
  const want = new Map();
  const add = (id, v) => want.set(String(id), r2((want.get(String(id)) || 0) + v));
  if (target) {
    add(acc.ar._id, target.total);
    target.charges.forEach((c) => add(acc.revenue(c.type)._id, -c.amount));
    if (target.broughtForward > 0) add(acc.opening._id, -target.broughtForward);
  }
  return [...new Set([...booked.keys(), ...want.keys()])]
    .map((id) => ({ id, d: r2((want.get(id) || 0) - (booked.get(id) || 0)) }))
    .filter((x) => Math.abs(x.d) >= 0.01)
    .map(({ id, d }) => ({ account: id, debit: d > 0 ? d : 0, credit: d < 0 ? -d : 0 }));
};

const bookedOnReceivable = async (arId) => {
  const entries = await M('JournalEntry').find({ referenceId: arId, module: MODULE, referenceType: 'invoice', status: 'posted' })
    .select('date lines.account lines.debit lines.credit').sort({ date: 1 }).lean();
  const booked = new Map();
  entries.forEach((e) => (e.lines || []).forEach((l) => {
    booked.set(String(l.account), r2((booked.get(String(l.account)) || 0) + (l.debit || 0) - (l.credit || 0)));
  }));
  return { booked, date: entries[0]?.date || null };
};

/** A month Finance has closed is never touched: the correction is dated today instead */
const openDate = async (date, companyId) => {
  try {
    await M('FiscalPeriod').validatePostingDate(date, companyId);
    return date;
  } catch (err) {
    return new Date();
  }
};

const withoutTajPayments = (ar) => {
  const payments = (ar.payments || []).filter((p) => p.notes !== NOTE);
  return { payments, amountPaid: r2(payments.reduce((t, p) => t + (p.amount || 0), 0)), aging: { current: 0, days_30: 0, days_60: 0, days_90: 0, days_90_plus: 0 } };
};

const WHY = {
  correct: (n) => `Taj receivable corrected to the bill's own charges — ${n}`,
  gone: (n) => `Taj receivable reversed — bill ${n} no longer exists in Taj`,
  duplicate: (n) => `Taj receivable reversed — duplicate booking of ${n}`
};

/**
 * Bring one receivable record in line with its bill (invoice null = the bill is gone, or a duplicate record).
 * Always works from what is booked now, so running it twice books nothing. Returns true when it changed something.
 */
const correctReceivable = async ({ ar, invoice, isBroughtForward, why = 'correct', userId, accounts }) => {
  const acc = accounts || await billAccounts();
  const target = invoice ? await billReceivableParts(invoice, { isBroughtForward }) : null;
  const { booked, date } = await bookedOnReceivable(ar._id);
  const lines = billDifference(booked, target, acc);
  const number = invoice?.invoiceNumber || ar.invoiceNumber;
  if (lines.length) {
    const customerId = ar.customer?.customerId || null;
    await post({
      date: await openDate(date || invoice?.invoiceDate || ar.invoiceDate || new Date(), acc.companyId),
      reference: `TAJ-FIX-${number}`.slice(0, 80),
      description: WHY[why](number).slice(0, 500),
      referenceId: ar._id,
      referenceType: 'invoice',
      userId,
      lines: lines.map((l) => ({
        ...l,
        description: `${l.account === String(acc.ar._id) ? 'Receivable' : 'Revenue correction'} ${number}`,
        ...(l.account === String(acc.ar._id) && customerId ? { partyType: 'Customer', party: customerId } : {})
      }))
    });
  }
  const total = target ? target.total : 0;
  const reopen = Boolean(invoice) && ar.status === 'cancelled';
  const stale = r2(ar.totalAmount) !== total || (invoice && String(ar.referenceId) !== String(invoice._id))
    || (!invoice && ar.status !== 'cancelled') || reopen;
  if (!lines.length && !stale) return false;
  // The record's total is re-added from its line items on every save, so they change with it
  const lineItems = target ? [
    ...target.charges.map((c) => ({ description: c.description || c.type || 'Charges', quantity: 1, unitPrice: c.amount, amount: c.amount, taxAmount: 0 })),
    ...(target.broughtForward > 0 ? [{ description: 'Balance brought forward (before the system)', quantity: 1, unitPrice: target.broughtForward, amount: target.broughtForward, taxAmount: 0 }] : [])
  ] : [];
  await M('AccountsReceivable').updateOne({ _id: ar._id }, {
    $set: {
      companyId: acc.companyId,
      totalAmount: total,
      subtotal: total,
      lineItems,
      ...(invoice ? { referenceId: invoice._id, invoiceNumber: invoice.invoiceNumber, dueDate: invoice.dueDate || ar.dueDate } : {}),
      // Payments on a record whose bill is gone are settled again on the property's other bills
      ...(!invoice ? { status: 'cancelled', ...withoutTajPayments(ar) } : reopen ? { status: 'sent' } : {})
    }
  });
  return true;
};

/** Book, correct or (deleted) reverse one Taj bill. Returns 'booked' | 'corrected' | 'reversed' | 'same'. */
const syncBill = async (invoice, { deleted = false, isBroughtForward, userId, accounts } = {}) => {
  const AR = M('AccountsReceivable');
  let records = await AR.find({ referenceId: invoice._id, module: MODULE }).sort({ createdAt: 1 }).lean();
  if (deleted) {
    let changed = false;
    for (const ar of records) changed = (await correctReceivable({ ar, why: 'gone', userId, accounts })) || changed;
    return changed ? 'reversed' : 'same';
  }
  if (!records.length) {
    // The number of a deleted bill used again: take its record over
    const old = await AR.findOne({ invoiceNumber: invoice.invoiceNumber, module: MODULE }).lean();
    if (old && !(await M('PropertyInvoice').exists({ _id: old.referenceId }))) records = [old];
  }
  if (!records.length) return (await postBill(invoice, { userId, isBroughtForward })) ? 'booked' : 'same';
  const live = records.filter((r) => r.status !== 'cancelled');
  const primary = live[0] || records[0];
  let changed = await correctReceivable({ ar: primary, invoice, isBroughtForward, userId, accounts });
  for (const ar of live.filter((r) => r !== primary)) changed = (await correctReceivable({ ar, why: 'duplicate', userId, accounts })) || changed;
  return changed ? 'corrected' : 'same';
};

/**
 * After bills were created, edited or deleted: correct Finance for them, and for any other bill of the same
 * property whose "brought forward" arrears started or stopped counting because of it.
 * `before` = the bills as they were (deleted or edited), `after` = as they are now (created or edited).
 */
const syncBillsAfterChange = async ({ before = [], after = [], userId }) => {
  const plain = (i) => (typeof i?.toObject === 'function' ? i.toObject({ depopulate: true }) : i);
  const old = before.map(plain);
  const now = after.map(plain);
  const ids = new Set([...old, ...now].map((i) => String(i._id)));
  const nowIds = new Set(now.map((i) => String(i._id)));
  const properties = [...new Set([...old, ...now].map((i) => i.property && String(i.property._id || i.property)).filter(Boolean))];
  const others = properties.length
    ? (await M('PropertyInvoice').find({ property: { $in: properties } }).lean()).filter((i) => !ids.has(String(i._id)))
    : [];
  const flat = (i) => ({ ...i, property: i.property ? (i.property._id || i.property) : null });
  const was = broughtForwardIds([...others, ...old.map(flat)]);
  const is = broughtForwardIds([...others, ...now.map(flat)]);
  for (const inv of old) if (!nowIds.has(String(inv._id))) await syncBill(inv, { deleted: true, userId });
  for (const inv of now) await syncBill(inv, { isBroughtForward: is.has(String(inv._id)), userId });
  for (const inv of others) {
    const id = String(inv._id);
    if (was.has(id) !== is.has(id) && r2(inv.totalArrears) > 0) await syncBill(inv, { isBroughtForward: is.has(id), userId });
  }
  // The amounts owed changed, so which bill each payment settles may have too
  for (const property of properties) await settleSafely({ property });
  for (const inv of now.filter((i) => !i.property)) await settleSafely(inv);
};

// ── Retry ───────────────────────────────────────────────────────────────────

/** Book everything left pending / failed since Phase 2 went live */
const postPending = async ({ userId } = {}) => {
  const TajTransaction = M('TajTransaction');
  const PropertyReceipt = M('PropertyReceipt');
  const out = { posted: 0, stillPending: 0, failed: 0, skipped: 0, reasons: {} };
  const count = (fp) => {
    if (!fp) return;
    if (fp.status === 'posted') out.posted += 1;
    else if (fp.status === 'pending') out.stillPending += 1;
    else if (fp.status === 'failed') out.failed += 1;
    else out.skipped += 1;
    if (fp.status !== 'posted' && fp.reason) out.reasons[fp.reason] = (out.reasons[fp.reason] || 0) + 1;
  };
  const open = { 'financePosting.status': { $in: ['pending', 'failed'] } };
  // Deposits first: payments draw on them
  for (const tx of await TajTransaction.find({ ...open, transactionType: 'deposit' }).sort({ createdAt: 1 }).select('_id').lean()) {
    count(await postDeposit(tx._id, { userId }));
  }
  for (const tx of await TajTransaction.find({ ...open, transactionType: 'bill_payment' }).sort({ createdAt: 1 }).lean()) {
    const inv = tx.referenceId ? await M('PropertyInvoice').findById(tx.referenceId).lean() : null;
    count(await postBillPayment(tx._id, { userId, invoice: inv, paymentDate: paymentOf(inv, tx)?.paymentDate }));
  }
  for (const tx of await TajTransaction.find({ ...open, transactionType: 'transfer', targetResident: { $ne: null } }).lean()) {
    if (r2(tx.balanceAfter) > r2(tx.balanceBefore)) continue; // book the outgoing leg only
    count(await postTransfer({ fromResident: tx.resident, toResident: tx.targetResident, amount: tx.amount, date: tx.createdAt, txId: tx._id, userId }));
  }
  for (const rc of await PropertyReceipt.find(open).sort({ receiptDate: 1 }).select('_id').lean()) {
    count(await postReceipt(rc._id, { userId }));
  }
  return out;
};

/**
 * Finance vs Taj, for the Banks screen and the back-posting script.
 *   Receivable: Taj Residencia 1100 vs Taj bills at own charges (+ brought forward) − amounts received on them
 *   Resident advances: Resident Advances account vs the residents' deposit balances in Taj
 */
const financeCheck = async () => {
  const companyId = await getTajResidenciaCompanyId();
  const Account = M('Account');
  const ar = await Account.findOne({ companyId, accountNumber: '1100' }).select('balance').lean();
  const adv = await Account.findOne({ companyId, name: /^resident advances/i }).select('balance').lean();
  const invoices = await M('PropertyInvoice').find({})
    .select('property invoiceNumber invoiceDate periodFrom createdAt chargeTypes charges subtotal totalArrears payments.amount payments.latePaymentSurcharge payments.notes')
    .lean();
  const bf = broughtForwardIds(invoices);
  let billed = 0;
  let received = 0;
  for (const inv of invoices) {
    billed += ownCharges(inv).reduce((s, c) => s + c.amount, 0) + (bf.has(String(inv._id)) ? Math.max(0, r2(inv.totalArrears)) : 0);
    const sur = paymentSurcharges(inv);
    (inv.payments || []).forEach((p, i) => { received += r2(p.amount) - sur[i]; });
  }
  const residents = await M('TajResident').aggregate([{ $group: { _id: null, s: { $sum: '$balance' } } }]);
  const TajTransaction = M('TajTransaction');
  const [unlinked, waiting, never] = await Promise.all([
    TajTransaction.aggregate([{ $match: { transactionType: 'bill_payment', referenceId: null } }, { $group: { _id: null, n: { $sum: 1 }, s: { $sum: '$amount' } } }]),
    TajTransaction.aggregate([{ $match: { 'financePosting.status': { $in: ['pending', 'failed'] } } }, { $group: { _id: null, n: { $sum: 1 }, s: { $sum: '$amount' } } }]),
    TajTransaction.aggregate([{ $match: { financePosting: { $exists: false }, transactionType: { $in: ['deposit', 'bill_payment'] } } }, { $group: { _id: null, n: { $sum: 1 }, s: { $sum: '$amount' } } }])
  ]);
  // What explains a difference, so Finance does not have to look for it
  const [records, deposited, paidByBill, gone] = await Promise.all([
    M('AccountsReceivable').aggregate([
      { $match: { module: MODULE, status: { $ne: 'cancelled' } } },
      { $group: { _id: null, s: { $sum: { $subtract: ['$totalAmount', { $ifNull: ['$amountPaid', 0] }] } } } }
    ]),
    TajTransaction.aggregate([
      { $match: { transactionType: { $in: ['deposit', 'bill_payment'] }, 'financePosting.status': { $ne: 'skipped' } } },
      { $group: { _id: null, s: { $sum: { $cond: [{ $eq: ['$transactionType', 'deposit'] }, '$amount', { $multiply: ['$amount', -1] }] } } } }
    ]),
    TajTransaction.aggregate([
      { $match: { transactionType: 'bill_payment', referenceId: { $ne: null } } },
      { $group: { _id: '$referenceId', s: { $sum: '$amount' } } }
    ]),
    paymentsWithoutBill()
  ]);
  const onBill = new Map(paidByBill.map((p) => [String(p._id), p.s]));
  const missing = invoices
    .map((inv) => ({ number: inv.invoiceNumber, amount: r2((onBill.get(String(inv._id)) || 0) - (inv.payments || []).reduce((t, p) => t + (p.amount || 0), 0)) }))
    .filter((x) => x.amount > 0);
  const total = (list) => r2(list.reduce((t, x) => t + x.amount, 0));
  const pk = (n) => r2(n).toLocaleString('en-PK');
  const goneTotal = total(gone);
  const row = (label, finance, taj) => ({ label, finance: r2(finance), taj: r2(taj), difference: r2(finance - taj) });
  const notes = [];
  if (never[0]?.n) notes.push(`${never[0].n} older deposits / bill payments (${r2(never[0].s).toLocaleString('en-PK')}) are not booked yet — use Older records on the Banks screen`);
  if (waiting[0]?.n) notes.push(`${waiting[0].n} items (${r2(waiting[0].s).toLocaleString('en-PK')}) are waiting — map their bank and press Post pending`);
  if (unlinked[0]?.n) notes.push(`${unlinked[0].n} bill payments (${r2(unlinked[0].s).toLocaleString('en-PK')}) are not linked to a bill: they lower Finance's receivable but no Taj bill`);
  if (gone.length) notes.push(`${gone.length} payments (${pk(goneTotal)}) were taken from residents' deposits for bills that no longer exist: ${[...new Set(gone.map((g) => g.billNumber))].join(', ')}. They lower Finance's receivable but no Taj bill`);
  if (missing.length) notes.push(`${missing.length} bills show ${pk(total(missing))} less received than was taken from deposits for them: ${missing.slice(0, 10).map((m) => `${m.number} (${pk(m.amount)})`).join(', ')}`);
  const recordsGap = r2((records[0]?.s || 0) - goneTotal - (ar?.balance || 0));
  if (Math.abs(recordsGap) >= 1) notes.push(`Receivable records and the receivable account differ by ${pk(recordsGap)}`);
  const ownGap = r2((residents[0]?.s || 0) - (deposited[0]?.s || 0));
  if (Math.abs(ownGap) >= 1) notes.push(`Residents' balances in Taj are ${pk(Math.abs(ownGap))} ${ownGap < 0 ? 'below' : 'above'} their own deposits less payments`);
  return {
    rows: [
      row('Receivable', ar?.balance || 0, billed - received),
      row('Resident advances (deposits not yet used)', -(adv?.balance || 0), residents[0]?.s || 0)
    ],
    notes,
    checkedAt: new Date()
  };
};

/** Counts for the Banks screen */
const postingSummary = async () => {
  const TajTransaction = M('TajTransaction');
  const PropertyReceipt = M('PropertyReceipt');
  const agg = async (Model) => Model.aggregate([
    { $match: { 'financePosting.status': { $exists: true } } },
    { $group: { _id: '$financePosting.status', n: { $sum: 1 }, amount: { $sum: '$amount' } } }
  ]);
  const [tx, rc] = await Promise.all([agg(TajTransaction), agg(PropertyReceipt)]);
  const out = {};
  [...tx, ...rc].forEach((g) => {
    out[g._id] = out[g._id] || { count: 0, amount: 0 };
    out[g._id].count += g.n;
    out[g._id].amount = r2(out[g._id].amount + g.amount);
  });
  return out;
};

/** Fire-and-forget wrapper for routes: posting must never fail the Taj action */
const safely = (fn) => (...args) => Promise.resolve()
  .then(() => fn(...args))
  .catch((err) => { console.error('Taj Finance posting error:', err.message); return null; });

module.exports = {
  postDeposit: safely(postDeposit),
  repostDepositAfterEdit: safely(repostDepositAfterEdit),
  postBillPayment: safely(postBillPayment),
  postReceipt: safely(postReceipt),
  postTransfer: safely(postTransfer),
  reversePosting: safely(reversePosting),
  postBill,
  syncBill,
  syncBillsAfterChange: safely(syncBillsAfterChange),
  correctReceivable,
  billDifference,
  billAccounts,
  paymentOf,
  paymentSurcharges,
  billReceivableParts,
  broughtForwardIds,
  ownCharges,
  sectionOf,
  reverseEntry,
  postPending,
  postingSummary,
  financeCheck,
  resolveBankMapping,
  isRestoredDeposit,
  restorePreview,
  residentAdvancesAccount,
  receivableAccount,
  surchargeAccount
};

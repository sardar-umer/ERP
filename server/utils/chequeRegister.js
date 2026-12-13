/**
 * Cheque register (Finance → Cheque Register, month-end checklist).
 *
 * Issued cheques are read from the vouchers themselves: a credit on a bank account whose cheque / reference looks like a
 * cheque number. The voucher's state gives the cheque's state:
 *   draft voucher → in approval · posted → issued, or cleared once the bank line is cleared (bank reconciliation)
 *   posted and uncleared more than 6 months after the cheque date → stale · reversed / cancelled voucher → reversed
 * Cheque books (models/finance/ChequeBook) give the leaf ranges: used, cancelled (spoiled), unused, and missing leaves
 * (unused numbers below the highest one used), plus numbers used on two vouchers.
 */
const mongoose = require('mongoose');

const STALE_MONTHS = 6; // a cheque is valid for six months from its date
const MAX_BOOK_LEAVES = 1000;

const model = (name, path) => {
  try { return mongoose.model(name); } catch (_) { return require(path); }
};
const Account = () => model('Account', '../models/finance/Account');
const JournalEntry = () => model('JournalEntry', '../models/finance/JournalEntry');
const GeneralLedger = () => model('GeneralLedger', '../models/finance/GeneralLedger');
const ChequeBook = () => model('ChequeBook', '../models/finance/ChequeBook');

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const toId = (v) => (v ? new mongoose.Types.ObjectId(String(v._id || v)) : null);

/**
 * The cheque number in a reference, or null when it is not a cheque: "00075110", "Chq 75110", "CHQ#75110", "Cheque No. 75110".
 * "EOBI-2026-11", "BILL-000233", "IBFT 1234" are not cheques.
 */
const chequeNoOf = (ref) => {
  const raw = String(ref || '').trim();
  if (!raw) return null;
  const cleaned = raw.replace(/\b(cheque|cheq|chq|ch)\b\.?|\bno\b\.?|[#:.\-\s]/gi, '');
  return /^\d{4,12}$/.test(cleaned) ? cleaned : null;
};
const chequeNum = (no) => (no == null ? null : Number(String(no).replace(/^0+/, '') || '0'));

const staleBefore = (asOf = new Date()) => {
  const d = new Date(asOf);
  d.setMonth(d.getMonth() - STALE_MONTHS);
  return d;
};

/** Bank accounts of a company (active Asset accounts named / typed as bank, not cash) */
const bankAccountsOf = async (companyId) => Account().find({
  ...(await require('./financeCompanyOwnership').companyMatch(companyId)),
  type: 'Asset',
  isActive: { $ne: false },
  $or: [{ detailType: /bank/i }, { category: /bank/i }, { name: /bank/i }],
  name: { $not: /cash/i }
}).select('name accountNumber companyId').sort({ accountNumber: 1 }).lean();

/**
 * Every cheque written on these bank accounts.
 * → [{ key, account, chequeNo, num, date, amount, payee, voucherId, entryNumber, voucherSeries, voucherStatus,
 *      status: in_approval | issued | stale | cleared | reversed, clearedAt, ageDays }]
 */
const issuedCheques = async ({ accountIds, asOf = new Date() }) => {
  if (!accountIds.length) return [];
  const ids = accountIds.map(toId);
  const rows = await JournalEntry().aggregate([
    { $match: { 'lines.account': { $in: ids }, status: { $in: ['draft', 'posted', 'reversed', 'cancelled'] } } },
    { $unwind: '$lines' },
    { $match: { 'lines.account': { $in: ids }, 'lines.credit': { $gt: 0 } } },
    { $project: {
      date: 1, entryNumber: 1, voucherSeries: 1, status: 1, isReversed: 1, description: 1, reference: 1,
      account: '$lines.account', amount: '$lines.credit', lineRef: '$lines.reference', lineDesc: '$lines.description'
    } }
  ]);
  const cheques = rows
    .map((r) => ({ ...r, chequeNo: chequeNoOf(r.lineRef) || chequeNoOf(r.reference) }))
    .filter((r) => r.chequeNo);

  // Clearance of posted ones from their bank ledger rows
  const postedIds = [...new Set(cheques.filter((c) => c.status === 'posted').map((c) => String(c._id)))].map(toId);
  const gls = postedIds.length ? await GeneralLedger().find({ journalEntry: { $in: postedIds }, account: { $in: ids }, credit: { $gt: 0 } })
    .select('journalEntry account credit reference clearanceStatus clearedAt isReconciled').lean() : [];
  const glFor = (c) => {
    const same = gls.filter((g) => String(g.journalEntry) === String(c._id) && String(g.account) === String(c.account));
    return same.find((g) => chequeNoOf(g.reference) === c.chequeNo)
      || same.find((g) => Math.abs((g.credit || 0) - c.amount) < 0.01)
      || null;
  };

  const stale = staleBefore(asOf);
  return cheques.map((c) => {
    const gl = c.status === 'posted' ? glFor(c) : null;
    const cleared = !!(gl && (gl.clearanceStatus === 'cleared' || gl.isReconciled));
    let status;
    if (c.status === 'draft') status = 'in_approval';
    else if (c.status !== 'posted' || c.isReversed) status = 'reversed';
    else if (cleared) status = 'cleared';
    else status = new Date(c.date) < stale ? 'stale' : 'issued';
    return {
      key: `${c._id}|${c.account}|${c.chequeNo}`,
      account: c.account,
      chequeNo: c.chequeNo,
      num: chequeNum(c.chequeNo),
      date: c.date,
      amount: r2(c.amount),
      payee: (c.lineDesc || c.description || '').slice(0, 140),
      voucherId: c._id,
      entryNumber: c.entryNumber,
      voucherSeries: c.voucherSeries,
      voucherStatus: c.status,
      status,
      clearedAt: cleared ? gl.clearedAt || null : null,
      ageDays: Math.floor((new Date(asOf) - new Date(c.date)) / 86400000)
    };
  }).sort((a, b) => new Date(b.date) - new Date(a.date) || (b.num || 0) - (a.num || 0));
};

/** Numbers used on more than one live voucher of the same bank account */
const duplicateCheques = (cheques) => {
  const map = new Map();
  cheques.filter((c) => c.status !== 'reversed').forEach((c) => {
    const k = `${c.account}|${c.num}`;
    if (!map.has(k)) map.set(k, new Map());
    map.get(k).set(String(c.voucherId), c);
  });
  return [...map.values()].filter((m) => m.size > 1).map((m) => [...m.values()]);
};

/** One cheque book's leaves against the cheques written on its account */
const bookRegister = (book, cheques) => {
  const from = chequeNum(book.fromNo);
  const to = chequeNum(book.toNo);
  const width = String(book.fromNo).length;
  const onAccount = cheques.filter((c) => String(c.account) === String(book.account) && c.num >= from && c.num <= to);
  const byNum = new Map();
  onAccount.forEach((c) => { if (!byNum.has(c.num)) byNum.set(c.num, []); byNum.get(c.num).push(c); });
  const cancelled = new Map((book.cancelledLeaves || []).map((l) => [chequeNum(l.no), l]));
  const live = onAccount.filter((c) => c.status !== 'reversed').map((c) => c.num);
  const highest = live.length ? Math.max(...live) : null;
  const leaves = [];
  for (let n = from; n <= to && leaves.length < MAX_BOOK_LEAVES; n += 1) {
    const used = byNum.get(n) || [];
    const liveUses = used.filter((c) => c.status !== 'reversed');
    const cx = cancelled.get(n);
    let state;
    if (liveUses.length > 1) state = 'duplicate';
    else if (liveUses.length === 1) state = liveUses[0].status;
    else if (cx) state = 'cancelled';
    else if (used.length) state = 'reversed';
    else if (highest != null && n < highest) state = 'missing';
    else state = 'unused';
    leaves.push({
      no: String(n).padStart(width, '0'),
      num: n,
      state,
      cheques: used.map((c) => ({ voucherId: c.voucherId, entryNumber: c.entryNumber, date: c.date, amount: c.amount, payee: c.payee, status: c.status })),
      cancelled: cx ? { reason: cx.reason, at: cx.at } : null
    });
  }
  const count = (s) => leaves.filter((l) => l.state === s).length;
  return {
    _id: book._id,
    account: book.account,
    fromNo: book.fromNo,
    toNo: book.toNo,
    status: book.status,
    receivedOn: book.receivedOn,
    notes: book.notes,
    leafCount: to - from + 1,
    counts: {
      used: leaves.filter((l) => ['in_approval', 'issued', 'stale', 'cleared'].includes(l.state)).length,
      cleared: count('cleared'),
      outstanding: count('issued') + count('stale'),
      stale: count('stale'),
      cancelled: count('cancelled'),
      missing: count('missing'),
      duplicate: count('duplicate'),
      unused: count('unused') + count('reversed')
    },
    nextLeaf: leaves.find((l) => l.state === 'unused' && (highest == null || l.num > highest))?.no || null,
    leaves
  };
};

/** Everything for one company (optionally one account): cheques, books, duplicates, cheques outside any book */
const chequeRegister = async ({ companyId, accountId = null, asOf = new Date() }) => {
  const banks = await bankAccountsOf(companyId);
  const accounts = accountId ? banks.filter((b) => String(b._id) === String(accountId)) : banks;
  const cheques = await issuedCheques({ accountIds: accounts.map((a) => a._id), asOf });
  const books = await ChequeBook().find({ ...(companyId ? { companyId: toId(companyId) } : {}), account: { $in: accounts.map((a) => a._id) } })
    .sort({ status: 1, createdAt: -1 }).lean();
  const registers = books.map((b) => bookRegister(b, cheques));
  const inBook = (c) => books.some((b) => String(b.account) === String(c.account) && c.num >= chequeNum(b.fromNo) && c.num <= chequeNum(b.toNo));
  const accountsWithBooks = new Set(books.map((b) => String(b.account)));
  const outsideBooks = cheques.filter((c) => c.status !== 'reversed' && accountsWithBooks.has(String(c.account)) && !inBook(c));
  return { accounts: banks, cheques, books: registers, duplicates: duplicateCheques(cheques), outsideBooks };
};

module.exports = {
  STALE_MONTHS, chequeNoOf, chequeNum, staleBefore, bankAccountsOf, issuedCheques, duplicateCheques, bookRegister, chequeRegister
};

/**
 * Control-account and inter-company reconciliation (Finance → Ledger Reconciliations, month-end checklist).
 *
 * Control accounts — the ledger balance of a control account against the total of its subledger documents:
 *   Accounts Payable (2001)      open vendor bills whose bill journal is posted: payable − paid − advance applied
 *   Advance to Suppliers (1110)  vendor advances whose voucher is posted: amount − applied
 *   Accounts Receivable (1100)   customer invoices whose invoice journal is posted: total − received
 * Subledger documents carry their current state, so these are "as at today". Journals posted straight to a control
 * account (manual / adjustment vouchers) are listed: they are the usual reason a control account and its subledger part.
 *
 * Inter-company — each company keeps, under "Payable to Related Parties", an account named after every other company
 * it deals with (the paying company debits it, the company paid for credits it; see utils/financePosting.js). For each
 * pair the two accounts must cancel out: A's balance for B + B's balance for A = 0. Also listed: postings on the
 * "Payable to Related Parties" head itself (no company named), and inter-company documents whose two vouchers are not
 * both posted (in transit).
 */
const mongoose = require('mongoose');
const { findExistingRelatedPartyAccount } = require('./financePosting');

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const toId = (v) => (v ? new mongoose.Types.ObjectId(String(v._id || v)) : null);
const TOLERANCE = 1; // rupee

const model = (name, path) => {
  try { return mongoose.model(name); } catch (_) { return require(path); }
};
const Account = () => model('Account', '../models/finance/Account');
const GeneralLedger = () => model('GeneralLedger', '../models/finance/GeneralLedger');
const JournalEntry = () => model('JournalEntry', '../models/finance/JournalEntry');

/** The account with this number on the company plus every account below it */
const accountTree = async (companyId, accountNumber) => {
  const { companyMatch } = require('./financeCompanyOwnership');
  // The company's own account first; the historical company also owns accounts with no company
  const root = await Account().findOne({ companyId: toId(companyId), accountNumber, isActive: { $ne: false } }).select('name accountNumber type').lean()
    || await Account().findOne({ ...(await companyMatch(companyId)), accountNumber, isActive: { $ne: false } }).select('name accountNumber type').lean();
  return root ? accountTreeFrom(root) : null;
};

/** Posted ledger balance (debit − credit) of these accounts, optionally up to asOf */
const glBalance = async (accountIds, asOf = null) => {
  if (!accountIds.length) return 0;
  const match = { account: { $in: accountIds }, status: 'posted' };
  if (asOf) match.date = { $lte: asOf };
  const [row] = await GeneralLedger().aggregate([
    { $match: match },
    { $group: { _id: null, dr: { $sum: '$debit' }, cr: { $sum: '$credit' } } }
  ]);
  return r2((row?.dr || 0) - (row?.cr || 0));
};

/** Manual / adjustment journals that hit these accounts directly (most recent first) */
const directJournals = async (accountIds, companyId, limit = 40) => {
  const rows = await GeneralLedger().aggregate([
    { $match: { account: { $in: accountIds }, status: 'posted' } }, // the accounts belong to one company already
    { $lookup: { from: 'journalentries', localField: 'journalEntry', foreignField: '_id', as: 'je' } },
    { $unwind: { path: '$je', preserveNullAndEmptyArrays: true } },
    // manual / adjustment vouchers, and ledger rows whose voucher no longer exists
    { $match: { $or: [{ je: { $exists: false } }, { 'je.referenceType': { $in: ['manual', 'adjustment', null] } }, { 'je.referenceType': { $exists: false } }] } },
    { $group: {
      _id: '$journalEntry', entryNumber: { $first: { $ifNull: ['$je.entryNumber', '$entryNumber'] } }, date: { $first: { $ifNull: ['$je.date', '$date'] } },
      description: { $first: { $ifNull: ['$je.description', { $concat: ['No voucher found — ', { $ifNull: ['$description', ''] }] }] } }, dr: { $sum: '$debit' }, cr: { $sum: '$credit' }
    } },
    { $sort: { date: -1 } }
  ]);
  const net = r2(rows.reduce((s, r) => s + (r.dr || 0) - (r.cr || 0), 0));
  return {
    count: rows.length,
    net,
    items: rows.slice(0, limit).map((r) => ({
      journalEntryId: r._id, entryNumber: r.entryNumber, date: r.date,
      description: (r.description || '').slice(0, 120), amount: r2((r.dr || 0) - (r.cr || 0))
    }))
  };
};

const TYPE_LABEL = { bill: 'Bills', payment: 'Payments', receipt: 'Receipts', invoice: 'Invoices', manual: 'Manual journals', adjustment: 'Adjustments', grn: 'GRNs', advance: 'Advances', orphan: 'Ledger rows with no voucher' };
/** Ledger movement on these accounts by voucher type — where a balance comes from */
const ledgerByType = async (accountIds, sign) => {
  const rows = await GeneralLedger().aggregate([
    { $match: { account: { $in: accountIds }, status: 'posted' } },
    { $lookup: { from: 'journalentries', localField: 'journalEntry', foreignField: '_id', pipeline: [{ $project: { referenceType: 1 } }], as: 'je' } },
    { $group: { _id: { $cond: [{ $eq: [{ $size: '$je' }, 0] }, 'orphan', { $ifNull: [{ $first: '$je.referenceType' }, 'manual'] }] }, dr: { $sum: '$debit' }, cr: { $sum: '$credit' }, n: { $sum: 1 } } },
    { $sort: { n: -1 } }
  ]);
  return rows.map((r) => ({ type: TYPE_LABEL[r._id] || r._id, lines: r.n, amount: r2(((r.dr || 0) - (r.cr || 0)) * sign) }));
};

/** Group subledger documents by party → [{ name, amount, count }] largest first */
const byParty = (docs) => {
  const map = new Map();
  for (const d of docs) {
    const key = d.party || '—';
    const cur = map.get(key) || { name: key, amount: 0, count: 0 };
    cur.amount = r2(cur.amount + d.amount);
    cur.count += 1;
    map.set(key, cur);
  }
  return [...map.values()].filter((p) => Math.abs(p.amount) >= 0.01).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));
};

/** Posted, not reversed */
const POSTED = { status: 'posted', isReversed: { $ne: true } };

/**
 * The control account the documents' own journals use: the account with the largest total on `side` of those journals
 * (account numbers differ between companies, so a fixed number is only the fallback). Returns { root, ids } or null.
 */
const controlFromJournals = async (companyId, journalIds, side, fallbackNumber) => {
  if (journalIds.length) {
    const top = await GeneralLedger().aggregate([
      { $match: { journalEntry: { $in: journalIds }, ...(await require('./financeCompanyOwnership').companyMatch(companyId)), status: 'posted', [side]: { $gt: 0 } } },
      { $group: { _id: '$account', total: { $sum: `$${side}` } } },
      { $sort: { total: -1 } },
      { $limit: 5 }
    ]);
    // The other side of these vouchers is often a bank or cash account: never take that as the control account
    for (const t of top) {
      const root = await Account().findById(t._id).select('name accountNumber type detailType category').lean();
      if (root && !/bank|cash/i.test(`${root.name} ${root.detailType || ''} ${root.category || ''}`)) return accountTreeFrom(root);
    }
  }
  return fallbackNumber ? accountTree(companyId, fallbackNumber) : null;
};

const accountTreeFrom = async (root) => {
  const ids = [root._id];
  let frontier = [root._id];
  for (let depth = 0; depth < 8 && frontier.length; depth += 1) {
    const kids = await Account().find({ parentAccount: { $in: frontier } }).select('_id').lean();
    frontier = kids.map((k) => k._id).filter((id) => !ids.some((x) => String(x) === String(id)));
    ids.push(...frontier);
  }
  return { root, ids };
};

/** Posted journals of this company (or with no company — older receivable invoices) of a reference type */
const journalsOfType = async (companyId, referenceType) => JournalEntry()
  .find({ ...POSTED, referenceType, companyId: { $in: [toId(companyId), null] } })
  .select('_id referenceId companyId').lean();

const CONTROLS = [
  {
    key: 'accounts_payable',
    label: 'Accounts Payable vs open vendor bills',
    fallbackNumber: '2001',
    side: 'credit',
    sign: -1, // liability: shown as a credit balance
    load: async (companyId) => {
      // Bill journals with no company are the historical company's
      const isHistorical = await require('./financeCompanyOwnership').isHistoricalCompanyId(companyId);
      const jes = (await journalsOfType(companyId, 'bill')).filter((j) => j.companyId || isHistorical);
      const AccountsPayable = model('AccountsPayable', '../models/finance/AccountsPayable');
      const bills = await AccountsPayable.find({ _id: { $in: jes.map((j) => j.referenceId).filter(Boolean) }, voidedAt: { $in: [null, undefined] }, status: { $ne: 'cancelled' } })
        .select('vendor.name totalAmount amountPaid advanceApplied').lean();
      return {
        journalIds: jes.map((j) => j._id),
        docs: bills.map((b) => ({ party: b.vendor?.name || 'Unknown vendor', amount: r2((b.totalAmount || 0) - (b.amountPaid || 0) - (b.advanceApplied || 0)) })),
        note: `${bills.length} posted bill(s): bill amount − paid − advance applied. Drafts, bills in approval and void bills are left out.`
      };
    }
  },
  {
    key: 'vendor_advances',
    label: 'Supplier advances vs open vendor advances',
    fallbackNumber: null,
    side: 'debit',
    sign: 1,
    load: async (companyId) => {
      const VendorAdvance = model('VendorAdvance', '../models/finance/VendorAdvance');
      const advances = await VendorAdvance.find({ ...(await require('./financeCompanyOwnership').companyMatch(companyId)), journalEntryId: { $ne: null } })
        .select('vendor.name amount appliedAmount journalEntryId').lean();
      const posted = new Set((await JournalEntry().find({ ...POSTED, _id: { $in: advances.map((a) => a.journalEntryId) } })
        .select('_id').lean()).map((j) => String(j._id)));
      const live = advances.filter((a) => posted.has(String(a.journalEntryId)));
      return {
        journalIds: live.map((a) => a.journalEntryId),
        docs: live.map((a) => ({ party: a.vendor?.name || 'Unknown vendor', amount: r2((a.amount || 0) - (a.appliedAmount || 0)) })),
        note: `${live.length} advance(s) with a posted voucher: amount − applied to bills. Advances still waiting for signatures are left out.`
      };
    }
  },
  {
    key: 'accounts_receivable',
    label: 'Accounts Receivable vs open customer invoices',
    fallbackNumber: '1100',
    side: 'debit',
    sign: 1,
    load: async (companyId) => {
      const jes = await journalsOfType(companyId, 'invoice');
      // Older invoices' journals carry no company: keep those whose ledger rows are on this company
      const ids = jes.filter((j) => j.companyId).map((j) => j._id);
      const noCo = jes.filter((j) => !j.companyId).map((j) => j._id);
      if (noCo.length) ids.push(...await GeneralLedger().distinct('journalEntry', { journalEntry: { $in: noCo }, ...(await require('./financeCompanyOwnership').companyMatch(companyId)) }));
      const idSet = new Set(ids.map(String));
      const refIds = jes.filter((j) => idSet.has(String(j._id))).map((j) => j.referenceId).filter(Boolean);
      const AccountsReceivable = model('AccountsReceivable', '../models/finance/AccountsReceivable');
      const invoices = await AccountsReceivable.find({ _id: { $in: refIds }, status: { $ne: 'cancelled' } })
        .select('customer.name totalAmount amountPaid').lean();
      // School fees (TIGES) are kept per student, not as invoices
      const students = await require('./schoolErpPosting').studentReceivables(toId(companyId));
      // Taj payments whose bill was deleted lowered this account but have no invoice to sit on
      const tajCompanyId = await require('./tajCompany').getTajResidenciaCompanyId();
      const noBill = tajCompanyId && String(tajCompanyId) === String(companyId)
        ? await require('./tajReceivableSettlement').paymentsWithoutBill()
        : [];
      return {
        journalIds: ids,
        docs: [
          ...invoices.map((i) => ({ party: i.customer?.name || 'Unknown customer', amount: r2((i.totalAmount || 0) - (i.amountPaid || 0)) })),
          ...students.map((s) => ({ party: s.name || s._id, amount: r2(s.amount) })),
          ...noBill.map((p) => ({ party: `${p.resident} (${p.billNumber}, bill deleted in Taj)`, amount: r2(-p.amount) }))
        ],
        note: `${invoices.length} posted invoice(s): invoice amount − received.${students.length ? ` ${students.length} student(s): school fees billed − received.` : ''}${noBill.length ? ` ${noBill.length} Taj payment(s) on deleted bills, taken as credits.` : ''}`
      };
    }
  }
];

/** Control-account checks for one company (as at today) */
const controlAccountChecks = async (companyId) => {
  // Work out each subledger and the account its journals use; subledgers that share an account are checked together
  // (e.g. vendor advances booked against Accounts Payable itself: bills less advances)
  const groups = [];
  for (const c of CONTROLS) {
    const loaded = await c.load(companyId);
    const tree = await controlFromJournals(companyId, loaded.journalIds, c.side, c.fallbackNumber);
    if (!tree) {
      if (!loaded.docs.length) continue;
      groups.push({ key: c.key, label: c.label, controls: [{ c, ...loaded }], tree: null });
      continue;
    }
    const same = groups.find((g) => g.tree && String(g.tree.root._id) === String(tree.root._id));
    if (same) {
      same.controls.push({ c, ...loaded });
      same.label = `${same.label}, less ${c.label.split(' vs ')[1]}`;
    } else groups.push({ key: c.key, label: c.label, controls: [{ c, ...loaded }], tree });
  }

  const out = [];
  for (const g of groups) {
    const lead = g.controls[0].c;
    // Every document in the lead control's sign (an advance is a debit, a bill a credit)
    const docs = g.controls.flatMap(({ c, docs: d }) => d.map((x) => ({ ...x, amount: r2(x.amount * (c.sign / lead.sign)) })));
    const notes = g.controls.map((x) => x.note).join(' ');
    const sub = r2(docs.reduce((s, d) => s + d.amount, 0));
    const parties = byParty(docs);
    if (!g.tree) {
      out.push({
        key: g.key, label: g.label, glBalance: 0, subledgerTotal: sub, difference: r2(-sub), status: 'fail',
        detail: `Subledger ${sub.toLocaleString('en-PK')} but no posted journal found for it on this company`,
        note: notes, parties: parties.slice(0, 100), partyCount: parties.length, directJournals: { count: 0, net: 0, items: [] }
      });
      continue;
    }
    const gl = r2((await glBalance(g.tree.ids)) * lead.sign);
    const difference = r2(gl - sub);
    const direct = await directJournals(g.tree.ids, companyId);
    if (Math.abs(gl) < 0.01 && Math.abs(sub) < 0.01 && !docs.length) continue;
    const { root } = g.tree;
    out.push({
      key: g.key,
      label: g.label,
      accountNumber: root.accountNumber,
      accountName: root.name,
      accountId: root._id,
      glBalance: gl,
      subledgerTotal: sub,
      difference,
      status: Math.abs(difference) <= TOLERANCE ? 'pass' : 'fail',
      detail: `${root.accountNumber} ${root.name}: ledger ${gl.toLocaleString('en-PK')} · subledger ${sub.toLocaleString('en-PK')}${Math.abs(difference) > TOLERANCE ? ` · difference ${difference.toLocaleString('en-PK')}` : ' · agree'}`,
      note: notes,
      parties: parties.slice(0, 100),
      partyCount: parties.length,
      ledgerByType: await ledgerByType(g.tree.ids, lead.sign),
      directJournals: { ...direct, net: r2(direct.net * lead.sign), items: direct.items.map((i) => ({ ...i, amount: r2(i.amount * lead.sign) })) }
    });
  }
  return out;
};

/**
 * Inter-company balances as at asOf (end of that day; default now).
 * companyId given → only pairs involving that company.
 */
const intercompanyReconciliation = async ({ asOf = null, companyId = null } = {}) => {
  const PlacementCompany = model('PlacementCompany', '../models/hr/Company');
  const companies = await PlacementCompany.find({}).select('name').sort({ name: 1 }).lean();
  const heads = await Account().find({ name: /payable\s+to\s+related\s+part(?:y|ies)/i, parentAccount: null, isActive: { $ne: false } })
    .select('companyId name accountNumber').lean();
  // A head with no company belongs to the historical company — when exactly one historical company has no head of its own
  const { isHistoricalCompanyId } = require('./financeCompanyOwnership');
  const headByCo = new Map(heads.filter((h) => h.companyId).map((h) => [String(h.companyId), h]));
  const loneHead = heads.find((h) => !h.companyId);
  if (loneHead) {
    const takers = [];
    for (const c of companies) if (!headByCo.has(String(c._id)) && await isHistoricalCompanyId(c._id)) takers.push(c);
    if (takers.length === 1) headByCo.set(String(takers[0]._id), { ...loneHead, companyId: takers[0]._id });
  }
  const nameOf = (id) => companies.find((c) => String(c._id) === String(id))?.name || 'Unknown company';

  // Each company's account for each other company (only a named sub-account counts; the head is reported apart)
  // Names are matched loosely when posting, so one account can match several similarly named companies
  // ("Sardar Group", "Sardar Group of Companies"): each account is given to the closest name only.
  const norm = (v) => String(v || '').toLowerCase().replace(/\(.*?\)|[^a-z0-9 ]/g, ' ').replace(/\b(private|pvt|limited|ltd|the)\b/g, ' ').replace(/\s+/g, ' ').trim();
  const closeness = (accName, coName) => {
    const a = norm(accName).replace(/^(payable to|due to|due from)\s+/, '');
    const c = norm(coName);
    if (a === c) return 1000;
    if (a.includes(c) || c.includes(a)) return 500 - Math.abs(a.length - c.length);
    return 100 - Math.abs(a.length - c.length);
  };
  const side = new Map(); // `${a}|${b}` → { accounts: [...], balance }
  const unmatchedSubs = [];
  for (const a of companies) {
    const head = headByCo.get(String(a._id));
    if (!head) continue;
    const { ids } = await accountTreeFrom(head);
    const subs = await Account().find({ _id: { $in: ids.filter((id) => String(id) !== String(head._id)) } })
      .select('name accountNumber').lean();
    const assigned = new Map(); // account id → { b, score }
    // 1. The account posting itself would use for each company (utils/financePosting.js)
    for (const b of companies) {
      if (String(a._id) === String(b._id)) continue;
      const acc = await findExistingRelatedPartyAccount(a._id, b.name);
      if (!acc || String(acc._id) === String(head._id)) continue;
      const score = closeness(acc.name, b.name);
      const cur = assigned.get(String(acc._id));
      if (!cur || score > cur.score) assigned.set(String(acc._id), { b, score });
    }
    // 2. Any other sub-account whose name clearly names a company (a second account for the same company counts too)
    for (const acc of subs) {
      if (assigned.has(String(acc._id))) continue;
      let best = null;
      for (const b of companies) {
        if (String(a._id) === String(b._id)) continue;
        const score = closeness(acc.name, b.name);
        if (score >= 400 && (!best || score > best.score)) best = { b, score };
      }
      if (best) assigned.set(String(acc._id), best);
    }
    for (const acc of subs) {
      const balance = await glBalance([acc._id], asOf);
      const hit = assigned.get(String(acc._id));
      if (!hit) {
        if (Math.abs(balance) >= 0.01 && (!companyId || String(a._id) === String(companyId))) {
          unmatchedSubs.push({ company: a.name, accountNumber: acc.accountNumber, name: acc.name, balance, reason: 'sub-account not matched to any company' });
        }
        continue;
      }
      const key = `${a._id}|${hit.b._id}`;
      const cur = side.get(key) || { accounts: [], balance: 0 };
      cur.accounts.push({ _id: acc._id, accountNumber: acc.accountNumber, name: acc.name, balance });
      cur.balance = r2(cur.balance + balance);
      side.set(key, cur);
    }
  }

  const pairs = [];
  const seen = new Set();
  for (const a of companies) {
    for (const b of companies) {
      if (String(a._id) >= String(b._id)) continue;
      const key = `${a._id}|${b._id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const ab = side.get(`${a._id}|${b._id}`);
      const ba = side.get(`${b._id}|${a._id}`);
      if (!ab && !ba) continue;
      if (companyId && ![String(a._id), String(b._id)].includes(String(companyId))) continue;
      const abBal = ab?.balance || 0;
      const baBal = ba?.balance || 0;
      if (Math.abs(abBal) < 0.01 && Math.abs(baBal) < 0.01) continue;
      const difference = r2(abBal + baBal);
      pairs.push({
        companyA: { _id: a._id, name: a.name },
        companyB: { _id: b._id, name: b.name },
        aAccount: ab ? { ...ab.accounts[0], count: ab.accounts.length } : null,
        bAccount: ba ? { ...ba.accounts[0], count: ba.accounts.length } : null,
        aAccounts: ab?.accounts || [],
        bAccounts: ba?.accounts || [],
        // Debit balance = the other company owes us; credit balance = we owe it
        aBalance: abBal,
        bBalance: baBal,
        difference,
        status: Math.abs(difference) <= TOLERANCE ? 'pass' : 'fail',
        missingAccount: !ab ? a.name : (!ba ? b.name : null)
      });
    }
  }
  pairs.sort((x, y) => Math.abs(y.difference) - Math.abs(x.difference));

  // Postings on the "Payable to Related Parties" head itself — no company named, so they cannot be matched
  const unallocated = [];
  for (const h of headByCo.values()) {
    if (companyId && String(h.companyId) !== String(companyId)) continue;
    const bal = await glBalance([h._id], asOf);
    if (Math.abs(bal) >= 0.01) unallocated.push({ company: nameOf(h.companyId), accountNumber: h.accountNumber, name: h.name, balance: bal, reason: 'posted on the head itself (no company named)' });
  }
  unallocated.push(...unmatchedSubs);

  return { asOf, pairs, unallocated, inTransit: await intercompanyInTransit({ asOf, companyId, nameOf }) };
};

/** Inter-company documents where one company's voucher is posted and the other's is not */
const intercompanyInTransit = async ({ asOf, companyId, nameOf }) => {
  const kinds = [
    { kind: 'Vendor bill payment', model: () => model('ApPaymentApplication', '../models/finance/ApPaymentApplication') },
    { kind: 'Vendor advance', model: () => model('VendorAdvance', '../models/finance/VendorAdvance') },
    { kind: 'Payroll payment', model: () => model('PayrollPeriodPaymentApplication', '../models/finance/PayrollPeriodPaymentApplication') },
    { kind: 'Manual salary payment', model: () => model('ManualSalaryPaymentApplication', '../models/finance/ManualSalaryPaymentApplication') }
  ];
  const links = [];
  for (const { kind, model: m } of kinds) {
    const docs = await m().find({ journalEntryId: { $ne: null }, payingJournalEntryId: { $ne: null } })
      .select('journalEntryId payingJournalEntryId').sort({ _id: -1 }).limit(3000).lean();
    docs.forEach((d) => links.push({ kind, own: d.journalEntryId, paying: d.payingJournalEntryId }));
  }
  const ids = [...new Set(links.flatMap((l) => [String(l.own), String(l.paying)]))].map((id) => new mongoose.Types.ObjectId(id));
  const jes = new Map((await JournalEntry().find({ _id: { $in: ids } })
    .select('entryNumber status isReversed date companyId totalDebits').lean()).map((j) => [String(j._id), j]));
  const state = (j) => (!j ? 'missing' : (j.isReversed ? 'reversed' : j.status));
  const out = [];
  for (const l of links) {
    const own = jes.get(String(l.own));
    const paying = jes.get(String(l.paying));
    const so = state(own);
    const sp = state(paying);
    if (so === sp) continue; // both posted, both draft, both reversed…
    if (asOf && ![own, paying].some((j) => j && j.date && new Date(j.date) <= asOf)) continue;
    if (companyId && ![own?.companyId, paying?.companyId].some((c) => c && String(c) === String(companyId))) continue;
    out.push({
      kind: l.kind,
      own: own ? { _id: own._id, entryNumber: own.entryNumber, company: nameOf(own.companyId), status: so, date: own.date } : { status: 'missing' },
      paying: paying ? { _id: paying._id, entryNumber: paying.entryNumber, company: nameOf(paying.companyId), status: sp, date: paying.date } : { status: 'missing' },
      amount: r2(own?.totalDebits || paying?.totalDebits || 0)
    });
  }
  return out.sort((a, b) => new Date(b.own.date || b.paying.date || 0) - new Date(a.own.date || a.paying.date || 0)).slice(0, 200);
};

module.exports = { controlAccountChecks, intercompanyReconciliation, glBalance, accountTree, TOLERANCE };

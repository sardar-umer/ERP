/**
 * Finance → Approvals health check (READ-ONLY): a list for Finance of payments that are stuck, so they can decide
 * on each one. Nothing is changed.
 *
 *   node server/scripts/finance-approvals-check.js --uri=mongodb://localhost:27017 --db=sgc_erp_local --out=FILE.xlsx
 *   (without --uri / --db: MONGODB_URI and MONGODB_DB, default db sgc_erp; add --direct for an SSH tunnel)
 *
 * Sheets:
 *  1. Posted, still waiting   — the voucher was posted directly (before Post was blocked) but the payment is still
 *                                waiting for signatures; approving it in Approvals finishes it (nothing posts twice)
 *  2. Will fail if approved    — the payment's voucher or bills are missing / cancelled
 *  3. Cancelled payrolls inside — payroll payments waiting for approval that include cancelled payrolls
 *  4. Signed, voucher not posted — fully approved payments whose voucher is still draft
 *  5. Cash approvals, no signers — at Pending Finance with no finance authorities assigned (in nobody's Approvals)
 *  Summary: what is waiting, per type, with the oldest date.
 */
const path = require('path');
const mongoose = require('mongoose');
const XLSX = require('xlsx');

const args = process.argv.slice(2);
const opt = (n) => { const a = args.find((x) => x === `--${n}` || x.startsWith(`--${n}=`)); return a ? (a.split('=').slice(1).join('=') || true) : null; };
const today = new Date().toISOString().slice(0, 10);
const OUT = opt('out') || path.resolve(`finance-approvals-check-${today}.xlsx`);
const URI = opt('uri') || process.env.MONGODB_URI;
const DB = opt('db') || process.env.MONGODB_DB || 'sgc_erp';
if (!URI || URI === true) { console.error('Give --uri=… or set MONGODB_URI'); process.exit(1); }

const SLOTS = [
  ['accountsOfficerUser', 'Accounts Officer'],
  ['accountsManagerUser', 'Sr Manager Accounts'],
  ['financeControllerUser', 'GM Finance']
];
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const num = (n) => Math.round(Number(n) || 0);

(async () => {
  await mongoose.connect(URI, { dbName: DB, directConnection: Boolean(opt('direct')) });
  const db = mongoose.connection.db;
  const O = (id) => (id ? new mongoose.Types.ObjectId(String(id)) : null);

  const users = new Map((await db.collection('users').find({}).project({ firstName: 1, lastName: 1, email: 1 }).toArray())
    .map((u) => [String(u._id), [u.firstName, u.lastName].filter(Boolean).join(' ') || u.email || '']));
  const vouchers = new Map();
  const voucher = async (id) => {
    if (!id) return null;
    const k = String(id);
    if (!vouchers.has(k)) vouchers.set(k, await db.collection('journalentries').findOne({ _id: O(id) }, { projection: { entryNumber: 1, status: 1, isReversed: 1, postedBy: 1, updatedAt: 1 } }));
    return vouchers.get(k);
  };
  const signers = (doc) => {
    const a = doc.financeApprovalAuthorities || {};
    const done = new Set((doc.financeAuthorityApprovals || []).filter((x) => x.decision !== 'rejected').map((x) => String(x.authorityKey)));
    const assigned = SLOTS.filter(([k]) => a[k]);
    return {
      signed: assigned.filter(([k]) => done.has(k)).map(([k, l]) => `${l}: ${users.get(String(a[k])) || '?'}`).join('; '),
      waiting: assigned.filter(([k]) => !done.has(k)).map(([k, l]) => `${l}: ${users.get(String(a[k])) || '?'}`).join('; ') || (assigned.length ? '' : 'no signers assigned')
    };
  };
  const voucherText = (je, id) => (!id ? 'no voucher' : !je ? 'voucher missing' : `${je.entryNumber || ''} (${je.status}${je.isReversed ? ', reversed' : ''})`);

  // Payment documents and how to describe them
  const TYPES = [
    {
      type: 'Bill payment', coll: 'appaymentapplications', statusField: 'workflowStatus', page: 'Payables / Vendor Bills',
      describe: async (d) => {
        const ids = [d.accountsPayableId, ...(d.bills || []).map((b) => b.billId)].filter(Boolean).map(O);
        const bills = await db.collection('accountspayables').find({ _id: { $in: ids } }).project({ billNumber: 1, vendor: 1, status: 1, amountPaid: 1 }).toArray();
        return {
          document: bills.map((b) => b.billNumber).join(', ') || '(bills not found)',
          party: [...new Set(bills.map((b) => b.vendor?.name).filter(Boolean))].join(', '),
          note: bills.length ? `bill status: ${[...new Set(bills.map((b) => b.status))].join('/')}, paid so far ${num(bills.reduce((s, b) => s + (b.amountPaid || 0), 0)).toLocaleString('en-PK')}` : 'the bills of this payment no longer exist',
          billsMissing: !bills.length
        };
      }
    },
    {
      type: 'Vendor advance', coll: 'vendoradvances', statusField: 'voucherWorkflowStatus', page: 'Vendor Advance',
      describe: async (d) => ({ document: d.reference || d.poNumber || '', party: d.vendor?.name || '', note: d.status ? `advance status: ${d.status}` : '' })
    },
    {
      type: 'Payroll payment', coll: 'payrollperiodpaymentapplications', statusField: 'workflowStatus', page: 'Payroll (Finance)',
      describe: async (d) => {
        const ps = await db.collection('payrolls').find({ _id: { $in: (d.payrollIds || []).map(O) } }).project({ status: 1 }).toArray();
        const cancelled = ps.filter((p) => p.status === 'Cancelled').length;
        return {
          document: `${d.periodLabel || `${d.month}/${d.year}`}${d.isAdvance ? ' — advance salary' : ''}`,
          party: d.companyName || '',
          note: `${ps.length} payrolls${cancelled ? `, ${cancelled} CANCELLED` : ''}`,
          cancelled
        };
      }
    },
    {
      type: 'Manual salary payment', coll: 'manualsalarypaymentapplications', statusField: 'workflowStatus', page: 'Payroll (Finance)',
      describe: async (d) => ({ document: d.periodLabel || `${d.month}/${d.year}`, party: d.companyName || '', note: '' })
    },
    {
      type: 'EOBI payment', coll: 'eobipaymentapplications', statusField: 'workflowStatus', page: 'EOBI Payments',
      describe: async (d) => ({ document: `EOBI ${d.periodLabel || ''}`, party: d.companyName || '', note: d.payingCompanyName ? `paid by ${d.payingCompanyName}` : '' })
    }
  ];

  const sheets = { posted: [], fail: [], cancelled: [], unposted: [], ca: [] };
  const summary = [];
  const names = new Set((await db.listCollections().toArray()).map((c) => c.name));

  for (const t of TYPES) {
    if (!names.has(t.coll)) continue;
    const docs = await db.collection(t.coll).find({ [t.statusField]: { $in: ['draft', 'pending_authority', 'fully_approved'] } }).toArray();
    const pending = docs.filter((d) => d[t.statusField] === 'pending_authority');
    const oldest = pending.reduce((m, d) => (!m || d.createdAt < m ? d.createdAt : m), null);
    summary.push({ 'Type': t.type, 'Waiting for approval': pending.length, 'Amount waiting': num(pending.reduce((s, d) => s + (d.amount || 0), 0)), 'Oldest': day(oldest) });

    for (const d of docs) {
      const status = d[t.statusField];
      const je = await voucher(d.journalEntryId);
      const payingJe = await voucher(d.payingJournalEntryId);
      const posted = je?.status === 'posted' || payingJe?.status === 'posted';
      const broken = !d.journalEntryId || !je || je.status === 'cancelled' || (d.payingJournalEntryId && (!payingJe || payingJe.status === 'cancelled'));
      const needsLook = (status === 'pending_authority' && (posted || broken))
        || (status === 'draft' && posted)
        || (status === 'fully_approved' && je?.status === 'draft');
      const info = (needsLook || (t.type === 'Payroll payment' && status === 'pending_authority')) ? await t.describe(d) : null;
      if (!info) continue;
      const s = signers(d);
      const base = {
        'Type': t.type,
        'Document': info.document,
        'Vendor / company': info.party,
        'Amount': num(d.amount),
        'Created': day(d.createdAt),
        'Status': status,
        'Voucher': voucherText(je, d.journalEntryId) + (d.payingJournalEntryId ? ` + paying company ${voucherText(payingJe, d.payingJournalEntryId)}` : ''),
        'Signed': s.signed,
        'Waiting on': status === 'pending_authority' ? s.waiting : '',
        'Details': info.note,
        'Record id': String(d._id)
      };
      if (status === 'pending_authority' && (broken || info.billsMissing)) {
        sheets.fail.push({ ...base, 'Suggested action': `Return it in Finance → Approvals (approving fails: ${info.billsMissing ? 'its bills no longer exist' : 'its voucher is missing or cancelled'}); make the payment again from ${t.page} if it is still owed` });
      } else if (status === 'pending_authority' && posted) {
        sheets.posted.push({ ...base, 'Posted by': users.get(String((je?.status === 'posted' ? je : payingJe)?.postedBy || '')) || '', 'Suggested action': 'The money already left the bank in the books. If this payment really was made: approve it in Finance → Approvals to finish it (the voucher is not posted again). If it was not made: reverse the voucher, then return the payment.' });
      } else if (status === 'draft' && posted) {
        sheets.posted.push({ ...base, 'Posted by': users.get(String(je?.postedBy || '')) || '', 'Suggested action': `Posted before it was ever submitted. If the payment was made: submit it from ${t.page} and approve it; if not: reverse the voucher and delete the draft.` });
      } else if (status === 'fully_approved' && je?.status === 'draft') {
        sheets.unposted.push({ ...base, 'Suggested action': 'All signatures are done but the voucher did not post — ask the developer to post it (do not sign again).' });
      }
      if (t.type === 'Payroll payment' && status === 'pending_authority' && info.cancelled) {
        sheets.cancelled.push({ ...base, 'Suggested action': 'Return it to draft in Finance → Approvals and save the payment again in Payroll (Finance), so cancelled payrolls are not paid; check the employee count and amount before submitting.' });
      }
    }
  }

  if (names.has('cashapprovals')) {
    const cas = await db.collection('cashapprovals').find({ status: 'Pending Finance' }).toArray();
    summary.push({ 'Type': 'Cash approval (Pending Finance)', 'Waiting for approval': cas.length, 'Amount waiting': num(cas.reduce((s, c) => s + (c.advanceAmount || c.totalAmount || 0), 0)), 'Oldest': day(cas.reduce((m, c) => (!m || c.createdAt < m ? c.createdAt : m), null)) });
    for (const c of cas) {
      const a = c.financeApprovalAuthorities || {};
      if (SLOTS.some(([k]) => a[k])) continue;
      const vendor = c.vendor ? await db.collection('suppliers').findOne({ _id: O(c.vendor) }, { projection: { name: 1 } }) : null;
      sheets.ca.push({
        'Cash approval': c.caNumber || '',
        'Payee': vendor?.name || c.advanceToName || '',
        'Amount': num(c.advanceAmount || c.totalAmount),
        'Purpose': c.purpose || '',
        'Created': day(c.createdAt),
        'Last change': day(c.updatedAt),
        'Suggested action': 'Assign the finance authorities (Accounts Officer / Sr Manager Accounts / GM Finance) on its Finance step in Cash Approvals, or reject it if no longer needed — until then it is in nobody\'s Approvals.',
        'Record id': String(c._id)
      });
    }
  }

  const wb = XLSX.utils.book_new();
  const add = (name, rows, empty) => {
    const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ Result: empty }]);
    const keys = Object.keys(rows[0] || { Result: '' });
    ws['!cols'] = keys.map((k) => ({ wch: Math.min(70, Math.max(k.length, ...rows.map((r) => String(r[k] ?? '').length)) + 2) }));
    XLSX.utils.book_append_sheet(wb, ws, name);
  };
  add('Summary', [
    ...summary,
    {},
    { 'Type': 'Posted, still waiting', 'Waiting for approval': sheets.posted.length },
    { 'Type': 'Will fail if approved', 'Waiting for approval': sheets.fail.length },
    { 'Type': 'Cancelled payrolls inside', 'Waiting for approval': sheets.cancelled.length },
    { 'Type': 'Signed, voucher not posted', 'Waiting for approval': sheets.unposted.length },
    { 'Type': 'Cash approvals, no signers', 'Waiting for approval': sheets.ca.length },
    {},
    { 'Type': `Checked ${today} on database ${DB}. Read-only: nothing was changed.` }
  ], '');
  add('Posted, still waiting', sheets.posted, 'None');
  add('Will fail if approved', sheets.fail, 'None');
  add('Cancelled payrolls inside', sheets.cancelled, 'None');
  add('Signed, voucher not posted', sheets.unposted, 'None');
  add('Cash approvals, no signers', sheets.ca, 'None');
  XLSX.writeFile(wb, OUT);

  console.log(`Written ${OUT}`);
  console.log(`  Posted, still waiting:      ${sheets.posted.length}`);
  console.log(`  Will fail if approved:      ${sheets.fail.length}`);
  console.log(`  Cancelled payrolls inside:  ${sheets.cancelled.length}`);
  console.log(`  Signed, voucher not posted: ${sheets.unposted.length}`);
  console.log(`  Cash approvals, no signers: ${sheets.ca.length}`);
  await mongoose.disconnect();
})().catch((err) => { console.error(err); process.exit(1); });

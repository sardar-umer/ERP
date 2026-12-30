/**
 * Post CEO-approved Subcontractor IPCs to Finance (Accounts Payable + GL), and mirror
 * Finance payments back onto the IPC.
 *
 *   DR  Work in Progress (construction cost)        gross certified work
 *   CR  Accounts Payable — subcontractor            gross − retention − advance recovery
 *   CR  Retention Payable — Subcontractors          retention held
 *   CR  Advance to Suppliers / Contractors          advance recovered
 *
 * WHT is not booked here: Finance deducts it when paying the AP bill (its normal payment step),
 * so the AP bill carries the WHT rate the project proposed in its notes.
 */

require('../models/finance/FiscalPeriod');
require('../models/finance/FinanceJournal');

const Account = require('../models/finance/Account');
const AccountsPayable = require('../models/finance/AccountsPayable');
const ProjectInvoice = require('../models/projectManagement/ProjectInvoice');
const ConstructionProject = require('../models/projectManagement/ConstructionProject');
const Supplier = require('../models/hr/Supplier');
const User = require('../models/User');
const FinanceHelper = require('./financeHelper');
const { acct, withCompany } = require('./financePosting');
const { createAndEmitNotification } = require('../services/realtimeNotificationService');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const RETENTION_ACCOUNT_NAME = 'Retention Payable - Subcontractors';
const BARTER_ACCOUNT_NAME = 'Barter Payable - Property to Subcontractors';
const BARTER_SALES_ACCOUNT_NAME = 'Property Sales - Barter';

/** Company-scoped account lookup by name pattern (falls back to a known number whose name still matches). */
const findAccount = async (companyId, { type, name, number }) => {
  const base = { companyId, isActive: { $ne: false }, type };
  const byName = await Account.findOne({ ...base, name }).sort({ accountNumber: 1 });
  if (byName) return byName;
  if (number) return Account.findOne({ ...base, accountNumber: number });
  return null;
};

/** Retention is a standard construction liability; create it on the company's chart the first time it is needed. */
const resolveRetentionAccount = async (companyId) => {
  const existing = await findAccount(companyId, { type: 'Liability', name: /retention/i });
  if (existing) return existing;
  for (let n = 2170; n < 2200; n += 1) {
    const taken = await Account.exists({ companyId, accountNumber: String(n) });
    if (taken) continue;
    return Account.create({
      companyId,
      accountNumber: String(n),
      name: RETENTION_ACCOUNT_NAME,
      type: 'Liability',
      category: 'Current Liability',
      description: 'Retention money held from subcontractor IPCs until the defects liability period ends',
      isActive: true
    });
  }
  return null;
};

/**
 * Work earned by barter contractors but settled in property, not cash: owed until the property is
 * handed over. Created on the company's chart the first time a barter IPC posts.
 */
const resolveBarterAccount = async (companyId) => {
  const existing = await findAccount(companyId, { type: 'Liability', name: /barter/i });
  if (existing) return existing;
  for (let n = 2180; n < 2200; n += 1) {
    const taken = await Account.exists({ companyId, accountNumber: String(n) });
    if (taken) continue;
    return Account.create({
      companyId,
      accountNumber: String(n),
      name: BARTER_ACCOUNT_NAME,
      type: 'Liability',
      category: 'Current Liability',
      description: 'Subcontractor work to be settled by handing over property (barter) instead of cash',
      isActive: true
    });
  }
  return null;
};

/** Property handed over in barter is a sale at its agreed value; create the revenue account the first time */
const resolveBarterSalesAccount = async (companyId) => {
  const existing = await findAccount(companyId, { type: 'Revenue', name: /barter/i });
  if (existing) return existing;
  for (let n = 4180; n < 4200; n += 1) {
    const taken = await Account.exists({ companyId, accountNumber: String(n) });
    if (taken) continue;
    return Account.create({
      companyId,
      accountNumber: String(n),
      name: BARTER_SALES_ACCOUNT_NAME,
      type: 'Revenue',
      category: 'Operating Revenue',
      description: 'Plots / villas / units handed over to subcontractors in exchange for work (barter), at the agreed value',
      isActive: true
    });
  }
  return null;
};

/**
 * Work in Progress carries certified construction cost until it is capitalised or expensed. Older company charts
 * were created without it, so add the standard 1210 account (Current Asset) the first time an IPC needs it.
 */
const resolveWipAccount = async (companyId) => {
  const existing = await findAccount(companyId, { type: 'Asset', name: /work\s*in\s*progress|\bwip\b|construction\s*in\s*progress|capital\s*work/i, number: '1210' });
  if (existing) return existing;
  for (let n = 1210; n < 1250; n += 1) {
    const taken = await Account.exists({ companyId, accountNumber: String(n) });
    if (taken) continue;
    return Account.create({
      companyId,
      accountNumber: String(n),
      name: 'Work in Progress',
      type: 'Asset',
      category: 'Current Asset',
      description: 'Construction work certified on subcontractor IPCs, not yet capitalised or expensed',
      isActive: true
    });
  }
  return null;
};

/** Finance company for a project: set on the Main Project, inherited by every level below it */
const resolveProjectCompanyId = async (project) => {
  let current = project;
  for (let depth = 0; current && depth < 10; depth += 1) {
    if (current.companyId) return current.companyId;
    if (!current.parentProject) return null;
    current = await ConstructionProject.findById(current.parentProject).select('companyId parentProject').lean();
  }
  return null;
};

/**
 * Finance company name for each IPC / project invoice (set on its Main Project), for lists and dashboards.
 * @param {Array<{ _id, project }>} invoices project may be an id or a populated doc
 * @returns {Promise<Map<string, string>>} invoice id → company name
 */
const ipcCompanyNames = async (invoices) => {
  const PlacementCompany = require('mongoose').model('PlacementCompany');
  const companyByProject = new Map();
  for (const inv of invoices || []) {
    const pid = String(inv.project?._id || inv.project || '');
    if (!pid || companyByProject.has(pid)) continue;
    const project = await ConstructionProject.findById(pid).select('companyId parentProject').lean();
    companyByProject.set(pid, project ? await resolveProjectCompanyId(project) : null);
  }
  const ids = [...new Set([...companyByProject.values()].filter(Boolean).map(String))];
  const companies = ids.length ? await PlacementCompany.find({ _id: { $in: ids } }).select('name').lean() : [];
  const nameById = new Map(companies.map((c) => [String(c._id), c.name]));
  return new Map((invoices || []).map((inv) => {
    const cid = companyByProject.get(String(inv.project?._id || inv.project || ''));
    return [String(inv._id), cid ? nameById.get(String(cid)) || '' : ''];
  }));
};

/** The top-level (Main) project above this one, for messages that tell the user where to set the company */
const findMainProject = async (project) => {
  let current = project;
  for (let depth = 0; current?.parentProject && depth < 10; depth += 1) {
    current = await ConstructionProject.findById(current.parentProject).select('name projectNumber companyId parentProject').lean();
  }
  return current || null;
};

const financeRecipients = async () => {
  const users = await User.find({ isActive: true, role: { $in: ['finance_manager', 'admin', 'super_admin'] } }).select('_id').lean();
  return users.map((u) => String(u._id));
};

/**
 * Create the AP bill + journal for an approved IPC. Idempotent: an IPC already linked to an AP bill is left alone.
 * Records any failure on the IPC (financePostingError) so Finance can fix the chart and retry.
 * @returns {{ posted: boolean, apId?: string, billNumber?: string, error?: string, skipped?: boolean }}
 */
const postIpcToFinance = async (invoiceId, actorId) => {
  const invoice = await ProjectInvoice.findById(invoiceId);
  if (!invoice) return { posted: false, error: 'IPC not found' };
  if (invoice.invoiceType !== 'Subcontractor_IPC') return { posted: false, skipped: true, error: 'Not a subcontractor IPC' };
  if (invoice.givenBeforeTovus) return { posted: false, skipped: true, error: 'This advance was given before Tovus: Finance does not pay it' };
  if (invoice.approvalStatus !== 'Approved') return { posted: false, skipped: true, error: 'IPC is not CEO-approved yet' };
  if (invoice.financeApBillId || invoice.financePostedAt) {
    return { posted: true, skipped: true, apId: invoice.financeApBillId ? String(invoice.financeApBillId) : '', billNumber: invoice.financeBillNumber };
  }

  const fail = async (error) => {
    invoice.financePostingError = error;
    await invoice.save();
    return { posted: false, error };
  };

  const [project, contractor] = await Promise.all([
    ConstructionProject.findById(invoice.project).populate('parentProject', 'name').lean(),
    Supplier.findById(invoice.contractor).select('name email phone').lean()
  ]);
  if (!contractor) return fail('Subcontractor (supplier) record not found');

  const companyId = await resolveProjectCompanyId(project);
  if (!companyId) return fail('Set the Finance company on the Main Project so this IPC can post to its chart of accounts');

  const kind = invoice.ipcKind || 'Work';
  const isWork = kind === 'Work';
  const gross = round2(invoice.grossAmount || invoice.invoiceAmount);
  // Advances and retention releases pay their full amount; only Work IPCs carry deductions
  const retention = isWork ? round2(invoice.retentionAmount) : 0;
  const advance = isWork ? round2(invoice.advanceRecoveryAmount) : 0;
  // Barter / Mixed: the property part is owed as property, not through Accounts Payable
  const property = kind === 'Advance' ? 0 : round2(invoice.propertySettlementAmount);
  const apAmount = round2(gross - retention - advance - property);
  if (gross <= 0 || apAmount < -0.01) return fail('IPC amounts are not valid for posting');

  const A = acct(companyId);
  const findAdvanceAccount = () => findAccount(companyId, { type: 'Asset', name: /advance.*(supplier|contractor)/i });
  const [debitAcc, ap, retentionAcc, advanceAcc, barterAcc] = await Promise.all([
    kind === 'Advance' ? findAdvanceAccount()
      : kind === 'Retention Release' ? resolveRetentionAccount(companyId)
        : resolveWipAccount(companyId),
    A.resolve(FinanceHelper.ACCOUNTS.PAYABLE),
    retention > 0 ? resolveRetentionAccount(companyId) : null,
    advance > 0 ? findAdvanceAccount() : null,
    property > 0 ? resolveBarterAccount(companyId) : null
  ]);
  if (!debitAcc) {
    return fail(kind === 'Advance'
      ? 'No "Advance to Suppliers / Contractors" asset account on this company\'s chart of accounts'
      : kind === 'Retention Release'
        ? 'Could not find or create a Retention Payable account'
        : 'Could not find or create a "Work in Progress" asset account on this company\'s chart of accounts');
  }
  const wip = debitAcc;
  if (!ap) return fail('No Accounts Payable (2001) account on this company\'s chart of accounts');
  if (retention > 0 && !retentionAcc) return fail('Could not find or create a Retention Payable account');
  if (advance > 0 && !advanceAcc) return fail('No "Advance to Suppliers / Contractors" asset account for the advance recovery');
  if (property > 0 && !barterAcc) return fail('Could not find or create a Barter Payable account');

  let billNumber = `IPC-${invoice.invoiceNumber}`;
  if (await AccountsPayable.exists({ billNumber })) billNumber = `${billNumber}-${Date.now().toString().slice(-5)}`;

  const projectLabel = [project?.parentProject?.name, project?.name].filter(Boolean).join(' / ');
  const oldAdvance = advance > 0 && await ProjectInvoice.exists({
    project: invoice.project?._id || invoice.project, contractor: contractor._id, givenBeforeTovus: true, approvalStatus: 'Approved', status: { $ne: 'Cancelled' }
  });
  const billDate = invoice.ceoApprovedAt || new Date();
  const dueDate = invoice.dueDate && new Date(invoice.dueDate) >= billDate
    ? invoice.dueDate
    : new Date(billDate.getTime() + 30 * 24 * 60 * 60 * 1000);
  const notes = [
    `Subcontractor ${kind === 'Work' ? 'IPC' : kind} #${invoice.ipcNumber} (${invoice.invoiceNumber}) — ${projectLabel}`,
    isWork
      ? `Gross certified ${gross}; retention ${retention} (${invoice.retentionPercentage || 0}%) held; advance recovered ${advance}.`
      : kind === 'Advance'
        ? `Mobilisation advance ${gross}, recovered at ${invoice.advanceRecoveryPercent || 0}% of later IPCs.`
        : `Release of retention money held: ${gross}.`,
    oldAdvance ? 'This subcontractor has an advance given before Tovus: check that it is in the opening balance of the advance account.' : '',
    property > 0 ? `Settled in property (barter, ${invoice.propertyPercent || 0}%): ${property}; cash payable ${apAmount}.` : '',
    invoice.whtPercentage ? `Deduct WHT @ ${invoice.whtPercentage}% when paying (proposed by Project Management).` : '',
    `CEO approved ${billDate.toISOString().slice(0, 10)}.`
  ].filter(Boolean).join(' ');

  let apEntry = null;
  try {
    const companyDoc = await require('mongoose').model('PlacementCompany').findById(companyId).select('name').lean();
    // Fully settled in property: no cash bill, only the journal
    if (apAmount > 0.01) apEntry = await FinanceHelper.createAPFromBill({
      companyId,
      company: companyDoc?.name || '',
      vendorName: contractor.name,
      vendorEmail: contractor.email || '',
      vendorId: contractor._id,
      billNumber,
      vendorInvoiceNumber: invoice.invoiceNumber,
      billDate,
      dueDate,
      amount: apAmount,
      department: 'project_management',
      module: 'project_management',
      referenceId: invoice._id,
      referenceType: 'project_ipc',
      lineItems: [{
        description: `IPC #${invoice.ipcNumber} — ${invoice.description || projectLabel}`.slice(0, 250),
        quantity: 1,
        unitPrice: apAmount
      }],
      notes,
      createdBy: actorId,
      project: projectLabel,
      skipJournal: true
    });

    const lines = [
      {
        account: wip._id,
        description: (kind === 'Advance' ? `Advance to ${contractor.name}` : kind === 'Retention Release' ? `Retention released to ${contractor.name}` : 'Subcontract work certified')
          + ` — ${invoice.invoiceNumber}`,
        debit: gross,
        department: 'project_management'
      },
    ];
    if (apAmount > 0.01) lines.push({ account: ap._id, description: `Payable to ${contractor.name}`, credit: apAmount, department: 'project_management' });
    if (property > 0) lines.push({ account: barterAcc._id, description: `Owed in property (barter) — ${contractor.name}`, credit: property, department: 'project_management' });
    if (retention > 0) lines.push({ account: retentionAcc._id, description: `Retention held — ${contractor.name}`, credit: retention, department: 'project_management' });
    if (advance > 0) lines.push({ account: advanceAcc._id, description: `Advance recovered — ${contractor.name}`, credit: advance, department: 'project_management' });

    await FinanceHelper.createAndPostJournalEntry(withCompany({
      date: billDate,
      reference: billNumber,
      description: `Subcontractor IPC ${invoice.invoiceNumber} — ${contractor.name}`,
      department: 'project_management',
      module: 'project_management',
      referenceId: apEntry ? apEntry._id : invoice._id,
      referenceType: apEntry ? 'bill' : 'adjustment',
      journalCode: 'PURCH',
      voucherSeries: 'BILL',
      createdBy: actorId,
      lines
    }, companyId));
  } catch (err) {
    // Never leave an AP bill without its journal
    if (apEntry?._id) await AccountsPayable.deleteOne({ _id: apEntry._id }).catch(() => {});
    console.error('[projectIpcFinance] posting failed:', err);
    return fail(`Finance posting failed: ${err.message}`);
  }

  invoice.financeApBillId = apEntry ? apEntry._id : null;
  invoice.financeBillNumber = apEntry ? billNumber : '';
  invoice.financePostedAt = new Date();
  invoice.financePostingError = '';
  if (!apEntry) {
    // Nothing to pay in cash — the IPC is settled once posted; the property is handed over separately
    invoice.status = 'Paid';
    invoice.paidDate = new Date();
  }
  invoice.workflowHistory.push({
    fromStatus: 'Approved',
    toStatus: 'Approved',
    changedBy: actorId,
    comments: `Posted to Finance: ${apEntry ? `AP ${billNumber}` : 'journal only (settled in property)'} — DR ${wip.name} ${gross}${apEntry ? ` / CR AP ${apAmount}` : ''}${retention ? ` / CR Retention ${retention}` : ''}${advance ? ` / CR Advance ${advance}` : ''}${property ? ` / CR Barter ${property}` : ''}`,
    module: 'Finance'
  });
  await invoice.save();

  if (!apEntry) return { posted: true, apId: '', billNumber: '' };

  try {
    await createAndEmitNotification({
      recipientIds: await financeRecipients(),
      title: 'Subcontractor IPC ready for payment',
      message: `IPC ${invoice.invoiceNumber} (${contractor.name}) — PKR ${apAmount.toLocaleString()} posted to Accounts Payable as ${billNumber}.`,
      type: 'info',
      category: 'approval',
      priority: 'high',
      actionUrl: '/finance/accounts-payable',
      createdBy: actorId,
      excludeUserId: actorId,
      metadata: { module: 'finance', entityId: apEntry._id, entityType: 'AccountsPayable' }
    });
  } catch (notifyErr) {
    console.error('[projectIpcFinance] notification failed:', notifyErr.message);
  }

  return { posted: true, apId: String(apEntry._id), billNumber };
};


/**
 * A property handed over to a barter contractor settles what they are owed in property:
 *   DR Barter Payable — Property to Subcontractors   agreed value
 *   CR Property Sales — Barter                       agreed value
 * (The property's cost leaves stock through the property / land books, not here.)
 * Returns { posted, journalId, reference } or { error }.
 */
const postBarterHandover = async ({ contract, property, actorId, date = new Date() }) => {
  const project = await ConstructionProject.findById(contract.project).select('name companyId parentProject').lean();
  const companyId = await resolveProjectCompanyId(project);
  if (!companyId) return { error: 'Set the Finance company on the Main Project so the handover can post' };
  const value = round2(property.agreedValue);
  if (!(value > 0)) return { error: 'The property has no agreed value' };

  const [payable, sales] = await Promise.all([resolveBarterAccount(companyId), resolveBarterSalesAccount(companyId)]);
  if (!payable) return { error: 'Could not find or create a Barter Payable account' };
  if (!sales) return { error: 'Could not find or create a Property Sales - Barter account' };

  const contractor = await Supplier.findById(contract.contractor).select('name').lean();
  const reference = `BRT-${contract.contractNumber}-${String(property._id).slice(-5)}`;
  try {
    const entry = await FinanceHelper.createAndPostJournalEntry(withCompany({
      date,
      reference,
      description: `Property handed over in barter — ${property.label} to ${contractor?.name || 'subcontractor'} (${contract.contractNumber})`,
      department: 'project_management',
      module: 'project_management',
      referenceId: contract._id,
      referenceType: 'adjustment',
      createdBy: actorId,
      lines: [
        { account: payable._id, description: `Barter settled — ${contractor?.name || ''}`, debit: value, department: 'project_management' },
        { account: sales._id, description: `${property.label} handed over at agreed value`, credit: value, department: 'project_management' }
      ]
    }, companyId));
    return { posted: true, journalId: entry?._id || null, reference };
  } catch (err) {
    console.error('[projectIpcFinance] barter handover posting failed:', err);
    return { error: `Finance posting failed: ${err.message}` };
  }
};

/**
 * After Finance pays (fully or partly) an AP bill that came from an IPC, mirror it on the IPC.
 * Called from the AP payment application flow.
 */
const syncIpcFromApPayment = async (apBill) => {
  if (!apBill || apBill.referenceType !== 'project_ipc' || !apBill.referenceId) return { synced: 0 };
  const invoice = await ProjectInvoice.findById(apBill.referenceId);
  if (!invoice || invoice.status === 'Cancelled') return { synced: 0 };

  const settled = round2((Number(apBill.amountPaid) || 0) + (Number(apBill.advanceApplied) || 0));
  const payable = round2(FinanceHelper.getAPPayableBase(apBill));
  const isPaid = apBill.status === 'paid' || (payable > 0 && settled >= payable - 0.01);
  if (!isPaid && settled <= 0.01) return { synced: 0 };

  invoice.payments = (apBill.payments || []).map((p) => ({
    amount: round2(p.amount),
    paidDate: p.paymentDate || new Date(),
    paymentMethod: p.paymentMethod || '',
    paymentReference: p.reference || apBill.billNumber,
    recordedBy: p.createdBy || undefined
  })).filter((p) => p.amount > 0);
  invoice.paidAmount = settled;
  invoice.paidDate = invoice.payments.length ? invoice.payments[invoice.payments.length - 1].paidDate : new Date();
  invoice.status = isPaid ? 'Paid' : 'Partially Paid';
  await invoice.save();
  return { synced: 1 };
};

module.exports = {
  postIpcToFinance,
  syncIpcFromApPayment,
  resolveProjectCompanyId,
  findMainProject,
  ipcCompanyNames,
  postBarterHandover,
  RETENTION_ACCOUNT_NAME,
  BARTER_ACCOUNT_NAME,
  BARTER_SALES_ACCOUNT_NAME
};

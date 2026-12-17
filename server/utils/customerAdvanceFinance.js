/**
 * Customer advances: money received from a customer before any sales invoice exists.
 *
 * Receive:  RV  DR Bank/Cash               CR Advance from Customers (tagged to the customer)
 * Cancel:   reversal of that RV (only while nothing has been applied)
 * Apply (Phase 2): DR Advance from Customers, CR Accounts Receivable, invoice marked paid/partial.
 */
const mongoose = require('mongoose');
const Account = require('../models/finance/Account');
const CustomerAdvance = require('../models/finance/CustomerAdvance');
const FinanceHelper = require('./financeHelper');
const AccountResolver = require('./accountResolver');
const { withCompany } = require('./financePosting');
const { withVoucherNarration } = require('./documentNarration');

const ADVANCE_ACCOUNT_NUMBER = '2150';
const ADVANCE_ACCOUNT_NAME = 'Advance from Customers';
// "Advance from Customers" / "Advances from Customer" / "Advance by Customers" — not e.g. "... - land barter"
const ADVANCE_NAME_EXACT = /^\s*advances?\s+(from|by)\s+customers?\s*$/i;

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const httpError = (status, message) => Object.assign(new Error(message), { statusCode: status });

/** The company's "Advance from Customers" liability account; created (2150) when the chart has none. */
const ensureCustomerAdvanceAccount = async (companyId, createdBy) => {
  const cid = new mongoose.Types.ObjectId(String(companyId));
  const liabilities = await Account.find({ companyId: cid, type: 'Liability', isActive: true })
    .select('accountNumber name type allowTransactions')
    .lean();
  const byName = liabilities.find((a) => ADVANCE_NAME_EXACT.test(a.name || ''));
  if (byName) return byName;
  const byNumber = liabilities.find((a) => a.accountNumber === ADVANCE_ACCOUNT_NUMBER && /advance/i.test(a.name || ''));
  if (byNumber) return byNumber;

  // 2150 may already be used for something else in this chart: take the next free number
  let number = ADVANCE_ACCOUNT_NUMBER;
  // eslint-disable-next-line no-await-in-loop
  for (let i = 1; await Account.exists({ companyId: cid, accountNumber: number }); i += 1) {
    number = `${ADVANCE_ACCOUNT_NUMBER}-${String(i).padStart(2, '0')}`;
  }
  const created = await Account.create({
    companyId: cid,
    accountNumber: number,
    name: ADVANCE_ACCOUNT_NAME,
    type: 'Liability',
    category: 'Current Liability',
    detailType: 'Customer Advances',
    description: 'Money received from customers before a sales invoice (created by Customer Advance)',
    department: 'finance',
    module: 'finance',
    metadata: { createdBy }
  });
  return created.toObject();
};

/** CA-2026-0001, numbered per company and year */
const nextAdvanceNumber = async (companyId, date) => {
  const year = new Date(date || Date.now()).getFullYear();
  const prefix = `CA-${year}-`;
  const last = await CustomerAdvance.findOne({ companyId, advanceNumber: new RegExp(`^${prefix}`) })
    .sort({ advanceNumber: -1 })
    .select('advanceNumber')
    .lean();
  const lastSeq = last ? parseInt(String(last.advanceNumber).slice(prefix.length), 10) || 0 : 0;
  return `${prefix}${String(lastSeq + 1).padStart(4, '0')}`;
};

const PAYMENT_METHODS = ['cash', 'cheque', 'bank_transfer', 'online', 'other'];

/**
 * Receive an advance: validates, posts the RV, then saves the advance (never an advance without a voucher).
 * body: { customerId, amount, bankAccountId, receivedDate?, paymentMethod?, reference?, chequeNumber?, narration?, costCenter? }
 */
const receiveCustomerAdvance = async (body = {}, user, companyId) => {
  if (!companyId) throw httpError(400, 'Select one company (not "All Companies") to receive an advance');
  const SalesCustomer = mongoose.model('SalesCustomer');

  const amount = round2(body.amount);
  if (!(amount > 0)) throw httpError(400, 'Amount must be greater than zero');
  if (!body.customerId || !mongoose.Types.ObjectId.isValid(String(body.customerId))) {
    throw httpError(400, 'Select the customer');
  }
  const customer = await SalesCustomer.findById(body.customerId).select('name').lean();
  if (!customer) throw httpError(400, 'Customer not found');
  if (!body.bankAccountId) throw httpError(400, 'Select the bank or cash account the money went into');

  const bankAccount = await AccountResolver.mapAccountToCompany(companyId, body.bankAccountId);
  if (!bankAccount) throw httpError(400, 'Bank / cash account not found in this company');
  if (String(bankAccount.type || '') !== 'Asset') throw httpError(400, 'The received-into account must be a bank or cash account');

  const paymentMethod = PAYMENT_METHODS.includes(body.paymentMethod) ? body.paymentMethod : 'bank_transfer';
  const receivedDate = body.receivedDate ? new Date(body.receivedDate) : new Date();
  if (Number.isNaN(receivedDate.getTime())) throw httpError(400, 'Invalid received date');

  const createdBy = user?._id || user?.id;
  const advanceAccount = await ensureCustomerAdvanceAccount(companyId, createdBy);
  const advanceNumber = await nextAdvanceNumber(companyId, receivedDate);
  const reference = String(body.reference || '').trim();
  const chequeNumber = String(body.chequeNumber || '').trim();
  const refText = [advanceNumber, chequeNumber && `Chq ${chequeNumber}`, reference].filter(Boolean).join(' · ');
  const narration = String(body.narration || '').trim()
    || `Advance received from ${customer.name} (${advanceNumber})${chequeNumber ? ` — cheque ${chequeNumber}` : ''}`;
  const party = { partyType: 'Customer', party: customer._id };
  const costCenter = body.costCenter || null;

  const je = await FinanceHelper.createAndPostJournalEntry(
    withVoucherNarration(withCompany({
      date: receivedDate,
      reference: refText,
      description: narration,
      department: 'finance',
      costCenter,
      vendorOrEmployeeName: customer.name,
      module: 'finance',
      referenceType: 'receipt', // allowed voucher type; referenceId links it to the advance
      journalCode: 'BANK',
      voucherSeries: 'RV',
      createdBy,
      lines: [
        {
          account: bankAccount._id,
          description: `Advance received – ${customer.name} (${advanceNumber})`,
          debit: amount,
          department: 'finance',
          costCenter
        },
        {
          account: advanceAccount._id,
          description: `Advance from customer – ${customer.name} (${advanceNumber})`,
          credit: amount,
          department: 'finance',
          costCenter,
          ...party
        }
      ]
    }, companyId), narration)
  );
  if (!je?._id) throw new Error('Receipt voucher could not be created — nothing was saved');

  try {
    const advance = await CustomerAdvance.create({
      advanceNumber,
      companyId,
      customer: { name: customer.name, customerId: customer._id },
      amount,
      paymentMethod,
      bankAccountId: bankAccount._id,
      advanceAccountId: advanceAccount._id,
      reference,
      chequeNumber,
      receivedDate,
      narration,
      costCenter,
      journalEntryId: je._id,
      voucherNumber: je.entryNumber || '',
      createdBy
    });
    // Link the voucher back to the advance
    await mongoose.model('JournalEntry').updateOne({ _id: je._id }, { $set: { referenceId: advance._id } });
    return advance;
  } catch (saveErr) {
    // Never leave a posted voucher without its advance record
    await FinanceHelper.reverseJournalEntry(je, {
      reason: `Reversal of ${je.entryNumber || ''}: customer advance could not be saved (${saveErr.message})`,
      createdBy
    }).catch((e) => console.error('[customerAdvance] reversal failed:', e.message));
    throw saveErr;
  }
};

const listCustomerAdvances = async ({ companyId, status, customerId } = {}) => {
  const filter = {};
  if (companyId) filter.companyId = companyId;
  if (status === 'unused') filter.status = { $in: ['open', 'partially_applied'] };
  else if (status && status !== 'all') filter.status = status;
  if (customerId && mongoose.Types.ObjectId.isValid(String(customerId))) {
    filter['customer.customerId'] = customerId;
  }
  return CustomerAdvance.find(filter)
    .sort({ receivedDate: -1, createdAt: -1 })
    .populate('bankAccountId', 'accountNumber name')
    .populate('advanceAccountId', 'accountNumber name')
    .populate('createdBy', 'firstName lastName')
    .lean()
    .then((rows) => rows.map((r) => ({
      ...r,
      remainingAmount: r.status === 'cancelled' ? 0 : round2((r.amount || 0) - (r.appliedAmount || 0))
    })));
};

/** Cancel an advance entered by mistake: reverses its RV. Not allowed once any of it is applied. */
const cancelCustomerAdvance = async (id, reason, user, companyId) => {
  const advance = await CustomerAdvance.findById(id);
  if (!advance) throw httpError(404, 'Advance not found');
  if (companyId && String(advance.companyId) !== String(companyId)) throw httpError(403, 'Advance belongs to another company');
  if (advance.status === 'cancelled') throw httpError(400, 'Advance is already cancelled');
  if ((advance.appliedAmount || 0) > 0) throw httpError(400, 'Part of this advance is already used on an invoice; it cannot be cancelled');
  const why = String(reason || '').trim();
  if (!why) throw httpError(400, 'Give a reason for cancelling');

  const createdBy = user?._id || user?.id;
  const reversal = await FinanceHelper.reverseJournalEntry(advance.journalEntryId, {
    reason: `Cancel customer advance ${advance.advanceNumber}: ${why}`,
    createdBy
  });
  advance.status = 'cancelled';
  advance.cancelledAt = new Date();
  advance.cancelledBy = createdBy;
  advance.cancelReason = why;
  advance.reversalJournalEntryId = reversal?._id || null;
  await advance.save();
  return advance;
};

const escapeRegex = (v) => String(v || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Same customer: by Finance customer id, else by exact name (older invoices without a linked id) */
const invoiceBelongsToCustomer = (invoice, advance) => {
  const invCid = invoice.customer?.customerId;
  const advCid = advance.customer?.customerId;
  if (invCid && advCid && String(invCid) === String(advCid)) return true;
  const a = String(invoice.customer?.name || '').trim().toLowerCase();
  const b = String(advance.customer?.name || '').trim().toLowerCase();
  return Boolean(a) && a === b;
};

const invoiceBalance = (invoice) => round2((invoice.totalAmount || 0) - (invoice.amountPaid || 0));
const OPEN_INVOICE_STATUSES = ['sent', 'viewed', 'partial', 'overdue'];

/** The customer's invoices (same company) that still have something to pay */
const openInvoicesForAdvance = async (advanceId, companyId) => {
  const AccountsReceivable = mongoose.model('AccountsReceivable');
  const advance = await CustomerAdvance.findById(advanceId).lean();
  if (!advance) throw httpError(404, 'Advance not found');
  if (companyId && String(advance.companyId) !== String(companyId)) throw httpError(403, 'Advance belongs to another company');
  const invoices = await AccountsReceivable.find({
    companyId: advance.companyId,
    status: { $in: OPEN_INVOICE_STATUSES },
    $or: [
      { 'customer.customerId': advance.customer.customerId },
      { 'customer.name': new RegExp(`^\\s*${escapeRegex(advance.customer.name)}\\s*$`, 'i') }
    ]
  })
    .select('invoiceNumber invoiceDate dueDate totalAmount amountPaid status customer')
    .sort({ invoiceDate: 1 })
    .lean();
  return invoices
    .map((inv) => ({ ...inv, balanceDue: invoiceBalance(inv) }))
    .filter((inv) => inv.balanceDue > 0.009);
};

/** Unused advances of the invoice's customer (same company) */
const advancesForInvoice = async (invoiceId, companyId) => {
  const AccountsReceivable = mongoose.model('AccountsReceivable');
  const invoice = await AccountsReceivable.findById(invoiceId)
    .select('invoiceNumber companyId customer totalAmount amountPaid status')
    .lean();
  if (!invoice) throw httpError(404, 'Invoice not found');
  if (companyId && String(invoice.companyId) !== String(companyId)) throw httpError(403, 'Invoice belongs to another company');
  const or = [];
  if (invoice.customer?.customerId) or.push({ 'customer.customerId': invoice.customer.customerId });
  if (invoice.customer?.name) or.push({ 'customer.name': new RegExp(`^\\s*${escapeRegex(invoice.customer.name)}\\s*$`, 'i') });
  if (!or.length) return { invoice: { ...invoice, balanceDue: invoiceBalance(invoice) }, advances: [] };
  const advances = await CustomerAdvance.find({
    companyId: invoice.companyId,
    status: { $in: ['open', 'partially_applied'] },
    $or: or
  }).sort({ receivedDate: 1 }).lean();
  return {
    invoice: { ...invoice, balanceDue: invoiceBalance(invoice) },
    advances: advances.map((a) => ({ ...a, remainingAmount: round2((a.amount || 0) - (a.appliedAmount || 0)) }))
  };
};

const syncAdvanceStatus = (advance) => {
  advance.appliedAmount = round2((advance.allocations || []).reduce((t, x) => t + (Number(x.amount) || 0), 0));
  const left = round2((advance.amount || 0) - advance.appliedAmount);
  if (advance.appliedAmount <= 0) advance.status = 'open';
  else if (left <= 0.009) advance.status = 'applied';
  else advance.status = 'partially_applied';
};

const syncProjectInvoice = async (invoice) => {
  try {
    await require('./projectClientInvoiceFinance').syncClientInvoiceFromAr(invoice);
  } catch (err) {
    console.error('[customerAdvance] client invoice sync failed:', err.message);
  }
};

/**
 * Use (part of) an advance on a sales invoice.
 * JV: DR Advance from Customers, CR Accounts Receivable (both tagged to the customer);
 * the invoice gets a payment row, so it shows partial / paid like any receipt.
 */
const applyAdvanceToInvoice = async (advanceId, { invoiceId, amount, date } = {}, user, companyId) => {
  const AccountsReceivable = mongoose.model('AccountsReceivable');
  const createdBy = user?._id || user?.id;

  const advance = await CustomerAdvance.findById(advanceId);
  if (!advance) throw httpError(404, 'Advance not found');
  if (companyId && String(advance.companyId) !== String(companyId)) throw httpError(403, 'Advance belongs to another company');
  if (!['open', 'partially_applied'].includes(advance.status)) throw httpError(400, `${advance.advanceNumber} has nothing left to use`);

  if (!invoiceId || !mongoose.Types.ObjectId.isValid(String(invoiceId))) throw httpError(400, 'Select the invoice');
  const invoice = await AccountsReceivable.findById(invoiceId);
  if (!invoice) throw httpError(404, 'Invoice not found');
  if (String(invoice.companyId || '') !== String(advance.companyId)) throw httpError(400, 'Invoice and advance belong to different companies');
  if (!invoiceBelongsToCustomer(invoice, advance)) throw httpError(400, `Invoice ${invoice.invoiceNumber} is not for ${advance.customer.name}`);
  if (!OPEN_INVOICE_STATUSES.includes(invoice.status)) {
    throw httpError(400, `Invoice ${invoice.invoiceNumber} is ${invoice.status}; only an open invoice can take an advance`);
  }

  const remaining = round2((advance.amount || 0) - (advance.appliedAmount || 0));
  const balance = invoiceBalance(invoice);
  const value = amount === undefined || amount === null || amount === '' ? Math.min(remaining, balance) : round2(amount);
  if (!(value > 0)) throw httpError(400, 'Amount must be greater than zero');
  if (value > remaining + 0.009) throw httpError(400, `Only PKR ${remaining.toLocaleString()} of ${advance.advanceNumber} is left`);
  if (value > balance + 0.009) throw httpError(400, `Invoice ${invoice.invoiceNumber} has only PKR ${balance.toLocaleString()} to pay`);

  const arAccount = await AccountResolver.resolveSystemAccount(advance.companyId, FinanceHelper.ACCOUNTS.RECEIVABLE);
  if (!arAccount) throw httpError(400, 'Accounts Receivable account not found in this company');
  const appliedDate = date ? new Date(date) : new Date();
  if (Number.isNaN(appliedDate.getTime())) throw httpError(400, 'Invalid date');

  const party = { partyType: 'Customer', party: advance.customer.customerId };
  const arParty = invoice.customer?.customerId ? { partyType: 'Customer', party: invoice.customer.customerId } : party;
  const narration = `Advance ${advance.advanceNumber} applied to invoice ${invoice.invoiceNumber} — ${advance.customer.name}`;

  const je = await FinanceHelper.createAndPostJournalEntry(
    withVoucherNarration(withCompany({
      date: appliedDate,
      reference: `${advance.advanceNumber} → ${invoice.invoiceNumber}`,
      description: narration,
      department: invoice.department || 'finance',
      costCenter: invoice.costCenter || advance.costCenter || null,
      vendorOrEmployeeName: advance.customer.name,
      module: invoice.module || 'finance',
      referenceId: invoice._id,
      referenceType: 'receipt',
      journalCode: 'GEN',
      voucherSeries: 'JV',
      createdBy,
      lines: [
        {
          account: advance.advanceAccountId,
          description: `Advance ${advance.advanceNumber} used on ${invoice.invoiceNumber}`,
          debit: value,
          department: invoice.department || 'finance',
          ...party
        },
        {
          account: arAccount._id,
          description: `Clear AR – ${invoice.invoiceNumber} (from advance ${advance.advanceNumber})`,
          credit: value,
          department: invoice.department || 'finance',
          ...arParty
        }
      ]
    }, advance.companyId), narration)
  );
  if (!je?._id) throw new Error('Voucher could not be created — nothing was changed');

  try {
    invoice.payments.push({
      amount: value,
      paymentDate: appliedDate,
      paymentMethod: 'other',
      reference: `Advance ${advance.advanceNumber}`,
      notes: `Customer advance ${advance.advanceNumber} applied`,
      journalEntry: je._id,
      createdBy
    });
    FinanceHelper._syncARAmountPaid(invoice);
    await invoice.save();

    advance.allocations.push({
      invoiceId: invoice._id,
      invoiceNumber: invoice.invoiceNumber,
      amount: value,
      journalEntryId: je._id,
      appliedAt: appliedDate,
      appliedBy: createdBy
    });
    syncAdvanceStatus(advance);
    await advance.save();
  } catch (saveErr) {
    // Undo whatever was saved, then the voucher
    await AccountsReceivable.updateOne({ _id: invoice._id }, { $pull: { payments: { journalEntry: je._id } } }).catch(() => {});
    const fresh = await AccountsReceivable.findById(invoice._id).catch(() => null);
    if (fresh) { FinanceHelper._syncARAmountPaid(fresh); await fresh.save().catch(() => {}); }
    await FinanceHelper.reverseJournalEntry(je, {
      reason: `Reversal of ${je.entryNumber || ''}: advance could not be applied (${saveErr.message})`,
      createdBy
    }).catch((e) => console.error('[customerAdvance] reversal failed:', e.message));
    throw saveErr;
  }

  await syncProjectInvoice(invoice);
  return { advance, invoice, voucherNumber: je.entryNumber || '', amount: value };
};

/** Take an applied amount back off the invoice: reverses its JV, removes the invoice payment row. */
const unapplyAdvance = async (advanceId, allocationId, reason, user, companyId) => {
  const AccountsReceivable = mongoose.model('AccountsReceivable');
  const createdBy = user?._id || user?.id;
  const advance = await CustomerAdvance.findById(advanceId);
  if (!advance) throw httpError(404, 'Advance not found');
  if (companyId && String(advance.companyId) !== String(companyId)) throw httpError(403, 'Advance belongs to another company');
  const alloc = advance.allocations.id(allocationId);
  if (!alloc) throw httpError(404, 'That use of the advance was not found');
  const why = String(reason || '').trim();
  if (!why) throw httpError(400, 'Give a reason');

  if (alloc.journalEntryId) {
    await FinanceHelper.reverseJournalEntry(alloc.journalEntryId, {
      reason: `Undo advance ${advance.advanceNumber} on ${alloc.invoiceNumber}: ${why}`,
      createdBy
    });
  }
  const invoice = await AccountsReceivable.findById(alloc.invoiceId);
  if (invoice) {
    invoice.payments = (invoice.payments || []).filter((p) => String(p.journalEntry || '') !== String(alloc.journalEntryId || 'none'));
    FinanceHelper._syncARAmountPaid(invoice);
    await invoice.save();
    await syncProjectInvoice(invoice);
  }
  const invoiceNumber = alloc.invoiceNumber;
  alloc.deleteOne();
  syncAdvanceStatus(advance);
  await advance.save();
  return { advance, invoiceNumber };
};

module.exports = {
  ensureCustomerAdvanceAccount,
  receiveCustomerAdvance,
  listCustomerAdvances,
  cancelCustomerAdvance,
  openInvoicesForAdvance,
  advancesForInvoice,
  applyAdvanceToInvoice,
  unapplyAdvance
};

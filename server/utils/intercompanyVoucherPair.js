/**
 * Intercompany transactions post two vouchers — one in each company (e.g. the bill company's JV and the paying
 * company's BPV). The pair is linked on the document that created it; this finds the other voucher of a pair.
 *
 *   Vendor bill payment  ApPaymentApplication             journalEntryId  ↔ payingJournalEntryId
 *   Vendor advance       VendorAdvance                    journalEntryId  ↔ payingJournalEntryId
 *   Payroll payment      PayrollPeriodPaymentApplication  journalEntryId  ↔ payingJournalEntryId
 *   Manual salary        ManualSalaryPaymentApplication   journalEntryId  ↔ payingJournalEntryId
 *   Land payment         LandPaymentApplication           journalEntryId  ↔ payingJournalEntryId
 *   Customer receipt     AccountsReceivable.payments[]    journalEntry    ↔ receivingJournalEntry
 */
const mongoose = require('mongoose');

const idStr = (v) => String((v && typeof v === 'object' ? v._id : v) || '');

const PAIRED_DOCS = [
  { kind: 'Vendor bill payment', model: () => require('../models/finance/ApPaymentApplication') },
  { kind: 'Vendor advance', model: () => require('../models/finance/VendorAdvance') },
  { kind: 'Payroll payment', model: () => require('../models/finance/PayrollPeriodPaymentApplication') },
  { kind: 'Manual salary payment', model: () => require('../models/finance/ManualSalaryPaymentApplication') },
  { kind: 'Land payment', model: () => require('../models/finance/LandPaymentApplication') }
];

/** { partnerId, kind, side } — side: 'own' (this is the owning company's voucher) or 'paying' */
const findPartnerLink = async (entryId) => {
  const id = new mongoose.Types.ObjectId(String(entryId));
  for (const { kind, model } of PAIRED_DOCS) {
    const doc = await model().findOne({
      $or: [{ journalEntryId: id, payingJournalEntryId: { $ne: null } }, { payingJournalEntryId: id }]
    }).select('journalEntryId payingJournalEntryId').lean();
    if (doc?.payingJournalEntryId && doc.journalEntryId) {
      const own = idStr(doc.journalEntryId) === String(id);
      return { partnerId: own ? doc.payingJournalEntryId : doc.journalEntryId, kind, side: own ? 'own' : 'paying' };
    }
  }
  const AccountsReceivable = require('../models/finance/AccountsReceivable');
  const inv = await AccountsReceivable.findOne({
    payments: { $elemMatch: { receivingJournalEntry: { $ne: null }, $or: [{ journalEntry: id }, { receivingJournalEntry: id }] } }
  }).select('payments.journalEntry payments.receivingJournalEntry').lean();
  const pay = (inv?.payments || []).find((p) => p.receivingJournalEntry
    && (idStr(p.journalEntry) === String(id) || idStr(p.receivingJournalEntry) === String(id)));
  if (pay?.journalEntry) {
    const own = idStr(pay.journalEntry) === String(id);
    return { partnerId: own ? pay.receivingJournalEntry : pay.journalEntry, kind: 'Customer receipt', side: own ? 'own' : 'paying' };
  }
  return null;
};

/** The other voucher of an intercompany pair, or null */
const findIntercompanyPartnerVoucher = async (entryId) => {
  if (!mongoose.Types.ObjectId.isValid(String(entryId))) return null;
  const link = await findPartnerLink(entryId);
  if (!link || idStr(link.partnerId) === String(entryId)) return null;
  const JournalEntry = mongoose.model('JournalEntry');
  const partner = await JournalEntry.findById(link.partnerId)
    .select('entryNumber voucherSeries companyId status isReversed date totalDebits')
    .populate('companyId', 'name')
    .lean();
  if (!partner) return null;
  return {
    _id: partner._id,
    entryNumber: partner.entryNumber,
    voucherSeries: partner.voucherSeries || '',
    companyName: partner.companyId?.name || '',
    status: partner.isReversed ? 'reversed' : partner.status,
    date: partner.date,
    amount: partner.totalDebits || 0,
    kind: link.kind,
    // This voucher's role: the owning (bill / payroll / invoice) company's, or the paying / receiving company's
    thisSide: link.side
  };
};

module.exports = { findIntercompanyPartnerVoucher };

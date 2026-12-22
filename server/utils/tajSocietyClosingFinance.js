/**
 * A completed buyback, cancellation or merger → one voucher in Taj Residencia, on the day it was completed:
 *   buyback       Dr advances (paid, less what is kept for another plot), Dr premium    Cr refunds payable   (discount: Cr income)
 *   cancellation  Dr advances                                                           Cr penalty income, Cr refunds payable
 *   merger        Dr advances                                                           Cr merger fee income (the rest stays in advances)
 * The cheque is a payment voucher against refunds payable: tajSocietyFinanceDesk.js.
 * Same switch and rules as the receipts (tajSocietyReceiptFinance.js): off by default, and a problem never stops the request.
 */
const mongoose = require('mongoose');
const Request = require('../models/tajResidencia/TajSocietyOrderRequest');
const Merger = require('../models/tajResidencia/TajSocietyMerger');
const Setup = require('../models/tajResidencia/TajSocietyFinanceSetup');
const FinanceHelper = require('./financeHelper');
const receiptFinance = require('./tajSocietyReceiptFinance');
const { getTajResidenciaCompanyId } = require('./tajCompany');

const MODULE = 'taj_society';
const STUCK_MS = 2 * 60 * 1000;
const BOOKABLE = ['pending', 'failed', 'off'];
const money = (v) => Math.round((Number(v) || 0) * 100) / 100;
const modelOf = (kind) => (kind === 'merger' ? Merger : Request);

/** [account in the setup, amount]: above 0 = debit, below 0 = credit */
const linesOf = (kind, r) => {
  if (kind === 'merger') return [['advancesAccount', r.fee], ['feesAccount', -r.fee]];
  const kept = (r.kept || []).reduce((s, k) => s + k.amount, 0);
  if (kind === 'buyback') {
    return [
      ['advancesAccount', r.paid - kept], [r.premiumAmount > 0 ? 'premiumAccount' : 'feesAccount', r.premiumAmount], ['refundsAccount', kept - r.paid - r.premiumAmount]
    ];
  }
  const stays = r.refund ? r.penalty : r.paid;
  return [['advancesAccount', r.paid - kept], ['feesAccount', -stays], ['refundsAccount', stays + kept - r.paid]];
};

const amountOn = (key, sign) => (kind, r) => money(linesOf(kind, r).filter(([k]) => k === key).reduce((s, [, v]) => s + sign * v, 0));
const advancesOf = amountOn('advancesAccount', 1); // taken out of customer advances
const payableOf = amountOn('refundsAccount', -1); // owed to the customer
const whyNot = async (kind, r) => (await plan(kind, r)).reason || '';

const plan = async (kind, r) => {
  const rows = linesOf(kind, r).map(([key, v]) => [key, money(v)]).filter(([, v]) => v);
  const no = (status, reason) => ({ status, reason });
  if (!rows.length) return no('none', 'No money to book');
  const [setup, companyId] = await Promise.all([Setup.findOne({ key: 'main' }).lean(), getTajResidenciaCompanyId()]);
  if (!companyId) return no('pending', 'The company Taj Residencia was not found');
  if (!setup?.startDate) return no('pending', 'Finance has not set the start date yet');
  const date = r.closedAt || r.decidedAt;
  if (date < setup.startDate) return no('none', 'Completed before the start date: booked by hand');
  const NAMES = { advancesAccount: 'customer advances', refundsAccount: 'refunds payable', premiumAccount: 'buyback premium', feesAccount: 'penalties and merger fees' };
  const accounts = await mongoose.model('Account').find({ _id: { $in: rows.map(([key]) => setup[key]).filter(Boolean) }, isActive: { $ne: false } }).select('_id').lean();
  const missing = rows.find(([key]) => !accounts.some((a) => String(a._id) === String(setup[key])));
  if (missing) return no('pending', `The account for ${NAMES[missing[0]]} is not set`);
  return { companyId, date, lines: rows.map(([key, v]) => ({ account: setup[key], debit: Math.max(0, v), credit: Math.max(0, -v) })) };
};

const book = async (kind, id, user) => {
  const Model = modelOf(kind);
  try {
    if (!receiptFinance.isOn()) {
      await Model.updateOne({ _id: id, 'finance.status': { $exists: false } }, { $set: { finance: { status: 'off', reason: 'The link with Finance is switched off', at: new Date() } } }, { timestamps: false });
      return null;
    }
    const r = await Model.findOneAndUpdate(
      { _id: id, state: kind === 'merger' ? 'approved' : 'completed', $or: [{ 'finance.status': { $in: [null, ...BOOKABLE] } }, { 'finance.status': 'posting', 'finance.at': { $lt: new Date(Date.now() - STUCK_MS) } }] },
      { $set: { 'finance.status': 'posting', 'finance.at': new Date() } }, { new: true, timestamps: false }
    ).lean();
    if (!r) return null;
    let done;
    try {
      const { status, reason, companyId, date, lines } = await plan(kind, r);
      if (!lines) done = { status, reason };
      else {
        const label = kind === 'merger' ? `TM-${r.requestNumber}` : `${kind === 'buyback' ? 'BB' : 'CN'}-${r.orderCode}`;
        const text = `Society ${kind} ${label}, ${kind === 'merger' ? r.client.name : r.customerName}`;
        // Found when the first try stopped after it: never booked twice
        let entry = await mongoose.model('JournalEntry').findOne({ module: MODULE, referenceId: r._id, referenceType: 'adjustment', companyId, status: 'posted', isReversed: { $ne: true } }).select('_id').lean();
        if (entry) await FinanceHelper.postToGeneralLedger(entry._id);
        else {
          entry = await FinanceHelper.createAndPostJournalEntry({
            companyId, date, reference: `SOC-${label}`, description: text, department: 'general', module: MODULE, referenceId: r._id, referenceType: 'adjustment', createdBy: user._id,
            lines: lines.map((l) => ({ ...l, description: text.slice(0, 200) }))
          });
        }
        done = { status: 'posted', reason: '', entry: entry._id };
      }
    } catch (err) {
      console.error('Society request not booked:', String(id), err.message);
      done = { status: 'failed', reason: String(err.message).slice(0, 300) };
    }
    await Model.updateOne({ _id: id }, { $set: { finance: { ...done, at: new Date() } } }, { timestamps: false });
    return done.status;
  } catch (err) {
    console.error('Society request not booked:', String(id), err.message);
    return null;
  }
};

const WAITING = { 'finance.status': { $in: [...BOOKABLE, 'posting'] } };
const waiting = async () => (await Promise.all([Request.countDocuments(WAITING), Merger.countDocuments(WAITING)])).reduce((a, b) => a + b, 0);
const bookWaiting = async (user) => {
  const rows = [
    ...(await Request.find(WAITING).select('kind').sort({ 'finance.at': 1 }).limit(100).lean()), ...(await Merger.find(WAITING).select('_id').sort({ 'finance.at': 1 }).limit(100).lean()).map((m) => ({ ...m, kind: 'merger' }))
  ];
  let booked = 0;
  for (const r of rows) if (await book(r.kind, r._id, user) === 'posted') booked += 1;
  return { tried: rows.length, booked };
};

module.exports = { WAITING, advancesOf, payableOf, whyNot, book, waiting, bookWaiting };

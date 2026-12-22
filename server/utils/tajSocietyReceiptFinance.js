/**
 * Society receipts → Finance vouchers. A receipt is booked once Finance has verified it, on its credit date:
 *   bank of Taj Residencia        Dr bank                          Cr advances from customers
 *   bank of another company       Dr bank                          Cr Taj Residencia           (in that company)
 *   (BankIslami 100206)           Dr that company                  Cr advances from customers  (in Taj Residencia)
 * Everything received is a customer advance until possession, as in Taj's own books. Moving money between customers stays
 * inside advances: no voucher. Not bank money, entered in Tovus:
 *   Buy Back (money owed for a buyback used on another plot)   Dr refunds payable       Cr advances from customers
 *   Rebate, Credit Notes                                       Dr rebates and commission Cr advances from customers
 *   Merged                                                     no voucher: the first receipt is in advances already
 *
 * Off unless SOCIETY_FINANCE_POSTING=true: Finance still books this money by hand, and both together would count it twice.
 * A problem never blocks the verification: the receipt waits as 'pending' or 'failed' and can be booked again.
 */
const mongoose = require('mongoose');
const Receipt = require('../models/tajResidencia/TajSocietyReceipt');
const Bank = require('../models/tajResidencia/TajSocietyBank');
const Setup = require('../models/tajResidencia/TajSocietyFinanceSetup');
const FinanceHelper = require('./financeHelper');
const { getTajResidenciaCompanyId } = require('./tajCompany');
const { paymentsInTovus } = require('./tajSocietyMaster');
const change = require('./tajSocietyChange');

const MODULE = 'taj_society';
const STUCK_MS = 2 * 60 * 1000;
/** Banks that are no bank, but change what a customer has with the society */
const DEBITS = { 19: ['refundsAccount', 'refunds payable'], 9: ['rebatesAccount', 'rebates and commission'], 20: ['rebatesAccount', 'rebates and commission'] };
const NOT_CASH = Object.keys(DEBITS).map(Number);
const refuse = (statusCode, message) => Object.assign(new Error(message), { statusCode });
const M = (name) => mongoose.model(name);
const same = (a, b) => String(a || '') === String(b || '');
const isOn = () => paymentsInTovus() && String(process.env.SOCIETY_FINANCE_POSTING || '').trim().toLowerCase() === 'true';

const ACCOUNT_FIELDS = 'accountNumber name type companyId isActive';
const readSetup = () => Setup.findOne({ key: 'main' })
  .populate('advancesAccount', ACCOUNT_FIELDS).populate('banks.account', ACCOUNT_FIELDS)
  .populate('refundsAccount', ACCOUNT_FIELDS).populate('rebatesAccount', ACCOUNT_FIELDS)
  .populate('banks.theirAccount', ACCOUNT_FIELDS).populate('banks.ourAccount', ACCOUNT_FIELDS).lean();
const usable = (a) => a && a.isActive !== false;

/** The vouchers of this receipt: { vouchers } or { status, reason } when it is not to be booked (yet) */
const plan = async (receipt) => {
  const [bank, setup, residencia] = await Promise.all([
    Bank.findOne({ tajId: receipt.bankId }).lean(), readSetup(), getTajResidenciaCompanyId()
  ]);
  const no = (status, reason) => ({ status, reason });
  const debit = bank?.noMoney && receipt.number && !receipt.isLocked ? DEBITS[bank.tajId] : null;
  if (!bank || (bank.noMoney && !debit)) return no('none', 'Not bank money');
  if (!(receipt.amount > 0)) return no('none', 'All of it was moved to other customers');
  if (!receipt.creditDate) return no('pending', 'No credit date');
  if (!residencia) return no('pending', 'The company Taj Residencia was not found');
  if (!setup?.startDate) return no('pending', 'Finance has not set the start date yet');
  if (receipt.creditDate < setup.startDate) return no('none', 'Credited before the start date: booked by hand');
  if (!usable(setup.advancesAccount)) return no('pending', 'The account for customer advances is not set');
  if (debit && !usable(setup[debit[0]])) return no('pending', `The account for ${debit[1]} is not set`);
  const map = debit ? { account: setup[debit[0]] } : setup.banks.find((b) => b.bankId === bank.tajId);
  if (!usable(map?.account)) return no('pending', `No Finance account is set for ${bank.name}`);
  const text = `${receipt.customerName || 'Customer'} (code ${receipt.customerCode}), ${receipt.instrument}`;
  const voucher = (companyId, debit, credit) => ({ companyId, debit, credit, amount: receipt.amount, text });
  if (same(map.account.companyId, residencia)) return { vouchers: [voucher(residencia, map.account, setup.advancesAccount)] };
  if (!usable(map.theirAccount) || !usable(map.ourAccount)) return no('pending', `${bank.name} belongs to another company: its two accounts with Taj Residencia are not set`);
  return { vouchers: [voucher(map.account.companyId, map.account, map.theirAccount), voucher(residencia, map.ourAccount, setup.advancesAccount)] };
};

const findEntry = (receipt, companyId) => M('JournalEntry').findOne({
  module: MODULE, referenceId: receipt._id, referenceType: 'receipt', companyId, status: 'posted', isReversed: { $ne: true }
}).select('_id').lean();

const BOOKABLE = ['waiting', 'pending', 'failed', 'off'];
const canBook = (f) => !f?.status || BOOKABLE.includes(f.status) || (f?.status === 'posting' && Date.now() - new Date(f.at).getTime() > STUCK_MS);

/** Verified, and its voucher is still to be made; also those the Taj ERP verified. Older than the start date: booked by hand */
const waitingFilter = async (setup) => {
  const noVoucher = (await Bank.distinct('tajId', { noMoney: true })).filter((b) => !NOT_CASH.includes(b));
  return {
    deletedAt: null, verifiedByFinance: true, amount: { $gt: 0 }, 'finance.status': { $in: [null, ...BOOKABLE, 'posting'] }, bankId: { $nin: noVoucher },
    $or: [{ bankId: { $nin: NOT_CASH } }, { number: { $exists: true }, isLocked: { $ne: true } }],
    // Without a start date the whole past would be here
    ...(setup?.startDate ? { creditDate: { $gte: setup.startDate } } : { number: { $exists: true } })
  };
};

/** Book a verified receipt. Safe to call again: what is booked already is found, never booked twice. */
const book = async (id, user) => {
  if (!isOn()) return Receipt.findById(id).lean();
  let mine = false;
  const receipt = await change(Receipt, { _id: id, deletedAt: null }, (r) => {
    mine = r.verifiedByFinance && canBook(r.finance);
    return mine ? { finance: { ...r.finance, status: 'posting', at: new Date() } } : null;
  });
  if (!mine) return receipt;
  let finance;
  const entries = [];
  try {
    const { vouchers, status, reason } = await plan(receipt);
    if (!vouchers) finance = { status, reason };
    else {
      for (const v of vouchers) {
        const there = await findEntry(receipt, v.companyId);
        if (there) {
          await FinanceHelper.postToGeneralLedger(there._id); // its ledger rows, if the first try stopped before them
          entries.push(there._id);
          continue;
        }
        const entry = await FinanceHelper.createAndPostJournalEntry({
          companyId: v.companyId, date: receipt.creditDate, reference: `SOC-${receipt.number ? `T${receipt.number}` : receipt.tajId}`,
          description: `Society receipt: ${v.text}`.slice(0, 500), department: 'general', module: MODULE, referenceId: receipt._id, referenceType: 'receipt', createdBy: user._id,
          lines: [
            { account: v.debit._id, description: `${receipt.bank}: ${v.text}`.slice(0, 200), debit: v.amount, credit: 0 },
            { account: v.credit._id, description: `Advance: ${v.text}`.slice(0, 200), debit: 0, credit: v.amount }
          ]
        });
        entries.push(entry._id);
      }
      finance = { status: 'posted', reason: '', amount: receipt.amount };
    }
  } catch (err) {
    console.error('Society receipt not booked:', String(id), err.message);
    finance = { status: 'failed', reason: String(err.message).slice(0, 300) };
  }
  return change(Receipt, { _id: id }, () => ({ finance: { ...finance, entries, at: new Date() } }));
};

/** Reverse the vouchers of a receipt whose verification was taken back or changed */
const unbook = async (receipt, reason, user) => {
  for (const id of receipt.finance?.entries || []) {
    const entry = await M('JournalEntry').findById(id).select('status isReversed').lean();
    if (entry?.status === 'posted' && !entry.isReversed) await FinanceHelper.reverseJournalEntry(id, { reason: `Society receipt ${receipt.instrument}: ${reason}`.slice(0, 300), createdBy: user._id });
  }
};

/** What Finance gets, in words, for the receipt's page */
const preview = async (receipt) => {
  const { vouchers, reason } = await plan(receipt);
  const names = new Map((await M('PlacementCompany').find({ _id: { $in: (vouchers || []).map((v) => v.companyId) } }).select('name').lean()).map((c) => [String(c._id), c.name]));
  const account = (a) => `${a.accountNumber} ${a.name}`;
  return { reason: reason || '', vouchers: (vouchers || []).map((v) => ({ company: names.get(String(v.companyId)) || '', debit: account(v.debit), credit: account(v.credit), amount: v.amount })) };
};

/** The setup window: chosen accounts, and the ones that can be chosen */
const getSetup = async () => {
  const residencia = await getTajResidenciaCompanyId();
  const [setup, banks, companies] = await Promise.all([
    Setup.findOne({ key: 'main' }).select('-_id startDate advancesAccount refundsAccount premiumAccount feesAccount rebatesAccount transferFeesAccount surchargeAccount banks updatedByName updatedAt').lean(),
    Bank.find({ isActive: true, noMoney: false }).select('-_id tajId name accountNumber').sort({ name: 1 }).lean(),
    M('PlacementCompany').find({ name: /taj/i }).select('name').lean()
  ]);
  const accounts = await M('Account').find({ companyId: { $in: companies.map((c) => c._id) }, isActive: { $ne: false } }).select('accountNumber name type companyId').sort({ accountNumber: 1 }).lean();
  const waiting = await Receipt.countDocuments(await waitingFilter(setup)) + await require('./tajSocietyClosingFinance').waiting();
  return { isOn: isOn(), residencia, setup, banks, companies, accounts, waiting };
};

const saveSetup = async (body, nameOfUser) => {
  const residencia = await getTajResidenciaCompanyId();
  if (!residencia) throw refuse(409, 'The company Taj Residencia was not found');
  const id = (v) => (typeof v === 'string' && /^[a-f\d]{24}$/i.test(v) ? v : null);
  const banks = (Array.isArray(body?.banks) ? body.banks : []).slice(0, 100)
    .map((b) => ({ bankId: Number(b?.bankId), account: id(b?.account), theirAccount: id(b?.theirAccount), ourAccount: id(b?.ourAccount) }))
    .filter((b) => Number.isInteger(b.bankId) && b.account);
  const advancesAccount = id(body?.advancesAccount);
  const t = typeof body?.startDate === 'string' ? body.startDate : '';
  if (t && !/^\d{4}-\d{2}-\d{2}$/.test(t)) throw refuse(400, 'Enter the start date');
  const others = {
    refundsAccount: ['Liability', 'Refunds payable'], premiumAccount: ['Expense', 'Buyback premium'], feesAccount: ['Revenue', 'Penalties and merger fees'],
    rebatesAccount: ['Expense', 'Rebates and commission'], transferFeesAccount: ['Revenue', 'Transfer and file opening fees'], surchargeAccount: ['Revenue', 'Surcharge']
  };
  const chosen = Object.fromEntries(Object.keys(others).map((k) => [k, id(body?.[k])]));
  const ids = [advancesAccount, ...Object.values(chosen), ...banks.flatMap((b) => [b.account, b.theirAccount, b.ourAccount])].filter(Boolean);
  const accounts = new Map((await M('Account').find({ _id: { $in: ids }, isActive: { $ne: false } }).select('type companyId').lean()).map((a) => [String(a._id), a]));
  if (ids.some((i) => !accounts.has(i))) throw refuse(400, 'One of the accounts no longer exists');
  const of = (i) => accounts.get(String(i));
  if (advancesAccount && (!same(of(advancesAccount).companyId, residencia) || of(advancesAccount).type !== 'Liability')) throw refuse(400, 'Customer advances must be a liability account of Taj Residencia');
  Object.entries(others).forEach(([k, [type, label]]) => {
    if (chosen[k] && (!same(of(chosen[k]).companyId, residencia) || of(chosen[k]).type !== type)) throw refuse(400, `${label} must be ${type === 'Expense' ? 'an' : 'a'} ${type.toLowerCase()} account of Taj Residencia`);
  });
  if (new Set(banks.map((b) => b.bankId)).size !== banks.length) throw refuse(400, 'A bank is there twice');
  banks.forEach((b) => {
    if (of(b.account).type !== 'Asset') throw refuse(400, 'A bank must be an asset account');
    if (same(of(b.account).companyId, residencia)) { b.theirAccount = null; b.ourAccount = null; return; }
    if (b.theirAccount && !same(of(b.theirAccount).companyId, of(b.account).companyId)) throw refuse(400, "The bank company's account with Taj Residencia must be in the bank's company");
    if (b.ourAccount && !same(of(b.ourAccount).companyId, residencia)) throw refuse(400, "Taj Residencia's account with the bank's company must be in Taj Residencia");
  });
  await Setup.updateOne({ key: 'main' }, { $set: { startDate: t ? new Date(`${t}T00:00:00.000Z`) : null, advancesAccount, ...chosen, banks, updatedByName: nameOfUser } }, { upsert: true });
};

/** Try again what could not be booked, 200 at a time: those not tried for the longest time first */
const bookWaiting = async (user) => {
  if (!isOn()) throw refuse(409, 'The link with Finance is switched off');
  const rows = await Receipt.find(await waitingFilter(await Setup.findOne({ key: 'main' }).lean())).select('_id').sort({ 'finance.at': 1, creditDate: 1 }).limit(200).lean();
  let booked = 0;
  for (const { _id } of rows) if ((await book(_id, user))?.finance?.status === 'posted') booked += 1;
  const closings = await require('./tajSocietyClosingFinance').bookWaiting(user);
  return { tried: rows.length + closings.tried, booked: booked + closings.booked };
};

module.exports = { NOT_CASH, waitingFilter, isOn, book, unbook, preview, getSetup, saveSetup, bookWaiting };

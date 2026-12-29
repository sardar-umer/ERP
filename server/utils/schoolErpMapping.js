/**
 * School ERP (TIGES) Phase 2: where each school campus, bank account, fee head and cash receipt lands in Tovus.
 * The first load suggests links (by cost center / account name and account number); Finance reviews and saves.
 * New campuses, banks or fee heads that appear in the school system later are added unmapped.
 */
const mongoose = require('mongoose');
const Account = require('../models/finance/Account');
const FinanceCostCenter = require('../models/finance/CostCenter');
const { SchoolErpMapping, SchoolErpSyncState } = require('../models/finance/SchoolErp');

const SOURCE = 'TIGES';
const COMPANY_NAME = () => process.env.SCHOOL_ERP_COMPANY_NAME || 'The Integrity Global Education System';

/** Cost centers agreed with Finance on 2026-12-14 (used only to suggest the first mapping). */
const SUGGESTED_CAMPUS_CC = { '001': 'CC-026', '002': 'CC-043', '003': 'CC-044' };
/** Fee heads that are never income (old unpaid fees already counted once). */
const SKIP_HEADS = /^arrears?$/i;
/** Refundable when the student leaves (Finance, 2026-12-14): a liability, not income. */
const DEPOSIT_HEADS = /security|deposit/i;
const DEPOSIT_ACCOUNT = /security\s*deposit|deposits?\s*payable|refundable/i;

const httpError = (status, message) => Object.assign(new Error(message), { statusCode: status });
const idOf = (v) => (v && v._id ? String(v._id) : v ? String(v) : null);
/** Last 10 digits: the school sends IBANs (PK03BKIP0310000223490674), Tovus names carry the account number. */
const bankDigits = (v) => {
  const d = String(v || '').replace(/\D/g, '');
  return d.length >= 10 ? d.slice(-10) : d || null;
};
const normName = (s) => String(s || '').toLowerCase().replace(/[^a-z]/g, '').replace(/(charges?|fees?)$/, '');

async function getCompany() {
  const db = mongoose.connection.db;
  const company = await db.collection('placementcompanies').findOne({ name: COMPANY_NAME() });
  if (!company) throw httpError(400, `Company "${COMPANY_NAME()}" not found`);
  return company;
}

/** Accounts and cost centers of the school's company, for the mapping dropdowns. */
async function getMappingOptions() {
  const company = await getCompany();
  try {
    require('../models/procurement/CostCenter'); // store model, used by costCenterLink
    const { ensureFinanceCopiesForCompany } = require('./costCenterLink');
    await ensureFinanceCopiesForCompany(company._id);
  } catch (err) {
    console.error('School mapping: could not refresh cost center copies:', err.message);
  }
  const [accounts, costCenters] = await Promise.all([
    Account.find({ companyId: company._id, isActive: { $ne: false } })
      .select('accountNumber name type category detailType allowTransactions parentAccount').sort({ accountNumber: 1 }).lean(),
    FinanceCostCenter.find({ companyId: company._id, isActive: { $ne: false } }).select('code name').sort({ code: 1 }).lean()
  ]);
  return {
    company: { _id: company._id, name: company.name },
    accounts: accounts.filter((a) => a.allowTransactions !== false),
    costCenters
  };
}

function suggest(state, options, existing) {
  const { accounts, costCenters } = options;
  const byCode = new Map(costCenters.map((c) => [String(c.code || '').toUpperCase(), c]));
  const banks = accounts.filter((a) => a.type === 'Asset' && /bank/i.test(`${a.detailType} ${a.category}`));
  // A saved row wins over the suggestion; a school entry with no saved row gets the suggestion
  const pick = (savedRows, key, fallback) => {
    const old = (savedRows || []).find((x) => x[key] === fallback[key]);
    return old ? { ...fallback, ...old, name: fallback.name ?? old.name } : fallback;
  };

  const campuses = (state?.campuses || []).map((c) => {
    const cc = byCode.get(SUGGESTED_CAMPUS_CC[c.code])
      || costCenters.find((x) => normName(x.name) === normName(c.name));
    return pick(existing?.campuses, 'code', { code: c.code, name: c.name, costCenter: cc ? cc._id : null });
  });

  const bankRows = (state?.banks || []).map((b) => {
    const d = bankDigits(b.accountNumber);
    const acc = d ? banks.find((a) => bankDigits(a.name) === d) : null;
    return pick(existing?.banks, 'accountNumber', {
      accountNumber: b.accountNumber, bankName: b.bankName, accountTitle: b.accountTitle || '', account: acc ? acc._id : null
    });
  });

  const income = accounts.filter((a) => a.type === 'Revenue');
  const depositAccount = accounts.find((a) => a.type === 'Liability' && DEPOSIT_ACCOUNT.test(a.name));
  const feeHeads = (state?.feeHeads || []).map((h) => {
    let row;
    if (SKIP_HEADS.test(String(h.name || '').trim())) {
      row = { code: h.code, name: h.name, treatment: 'skip', account: null };
    } else if (DEPOSIT_HEADS.test(String(h.name || ''))) {
      row = { code: h.code, name: h.name, treatment: 'liability', account: depositAccount ? depositAccount._id : null };
    } else {
      const acc = income.find((a) => normName(a.name) === normName(h.name));
      row = { code: h.code, name: h.name, treatment: acc ? 'income' : null, account: acc ? acc._id : null };
    }
    return pick(existing?.feeHeads, 'code', row);
  });

  return { campuses, banks: bankRows, feeHeads };
}

/** The saved mapping, with any campus / bank / fee head the school added since filled in (unmapped or suggested). */
async function getMapping() {
  const [state, options, saved] = await Promise.all([
    SchoolErpSyncState.findOne({ source: SOURCE }).lean(),
    getMappingOptions(),
    SchoolErpMapping.findOne({ source: SOURCE }).lean()
  ]);
  const lists = suggest(state, options, saved);
  const accountByNumber = (n) => options.accounts.find((a) => a.accountNumber === n);
  const mapping = {
    source: SOURCE,
    saved: Boolean(saved),
    updatedAt: saved?.updatedAt || null,
    companyId: options.company._id,
    receivableAccount: saved?.receivableAccount || accountByNumber('1100')?._id || null,
    openingAccount: saved?.openingAccount
      || options.accounts.find((a) => a.type === 'Equity' && /retained earnings/i.test(a.name))?._id || null,
    oldFeeMonths: saved?.oldFeeMonths || 'opening',
    cashMode: saved?.cashMode || 'single',
    cashAccount: saved?.cashAccount || accountByNumber('1001')?._id || null,
    cashByCampus: lists.campuses.map((c) => ({
      code: c.code,
      account: (saved?.cashByCampus || []).find((x) => x.code === c.code)?.account || null
    })),
    handBooked: saved?.handBooked || [],
    ...lists
  };
  return { mapping, options, problems: mappingProblems(mapping) };
}

/** What still blocks posting. Empty list = ready. */
function mappingProblems(m) {
  const out = [];
  if (!m.receivableAccount) out.push('Choose the fee receivable account');
  if (!m.openingAccount) out.push('Choose the opening balance account');
  m.campuses.forEach((c) => { if (!c.costCenter) out.push(`Campus ${c.code} ${c.name}: no cost center`); });
  m.banks.forEach((b) => { if (!b.account) out.push(`Bank ${b.bankName} …${String(b.accountNumber).slice(-4)}: no Tovus bank account`); });
  m.feeHeads.forEach((h) => {
    if (!h.treatment) out.push(`Fee head ${h.name}: choose income, liability or skip`);
    else if (h.treatment !== 'skip' && !h.account) out.push(`Fee head ${h.name}: no account`);
  });
  if (m.cashMode === 'single' && !m.cashAccount) out.push('Choose the cash account');
  if (m.cashMode === 'per_campus') {
    m.cashByCampus.forEach((c) => { if (!c.account) out.push(`Campus ${c.code}: no cash account`); });
  }
  return out;
}

async function saveMapping(body, userId) {
  const { mapping: current, options } = await getMapping();
  const accounts = new Map(options.accounts.map((a) => [String(a._id), a]));
  const ccs = new Set(options.costCenters.map((c) => String(c._id)));
  const acc = (id, label, types) => {
    if (!id) return null;
    const a = accounts.get(String(id));
    if (!a) throw httpError(400, `${label}: account is not a postable account of ${options.company.name}`);
    if (types && !types.includes(a.type)) throw httpError(400, `${label}: ${a.accountNumber} ${a.name} is ${a.type}, expected ${types.join(' or ')}`);
    return a._id;
  };
  const byKey = (rows, key) => new Map((Array.isArray(rows) ? rows : []).map((r) => [String(r[key]), r]));

  const inCampus = byKey(body.campuses, 'code');
  const inBank = byKey(body.banks, 'accountNumber');
  const inHead = byKey(body.feeHeads, 'code');
  const inCash = byKey(body.cashByCampus, 'code');

  const doc = {
    source: SOURCE,
    companyId: options.company._id,
    receivableAccount: acc(body.receivableAccount, 'Fee receivable', ['Asset']),
    openingAccount: acc(body.openingAccount, 'Opening balances', ['Equity']),
    oldFeeMonths: body.oldFeeMonths === 'income' ? 'income' : 'opening',
    cashMode: body.cashMode === 'per_campus' ? 'per_campus' : 'single',
    cashAccount: acc(body.cashAccount, 'Cash', ['Asset']),
    campuses: current.campuses.map((c) => {
      const cc = idOf(inCampus.get(c.code)?.costCenter);
      if (cc && !ccs.has(cc)) throw httpError(400, `Campus ${c.code}: cost center is not under ${options.company.name}`);
      return { code: c.code, name: c.name, costCenter: cc || null };
    }),
    banks: current.banks.map((b) => ({
      accountNumber: b.accountNumber,
      bankName: b.bankName,
      accountTitle: b.accountTitle,
      account: acc(idOf(inBank.get(b.accountNumber)?.account), `Bank …${String(b.accountNumber).slice(-4)}`, ['Asset'])
    })),
    feeHeads: current.feeHeads.map((h) => {
      const row = inHead.get(h.code) || {};
      const treatment = ['income', 'liability', 'skip'].includes(row.treatment) ? row.treatment : null;
      const types = treatment === 'income' ? ['Revenue'] : treatment === 'liability' ? ['Liability'] : null;
      return {
        code: h.code,
        name: h.name,
        treatment,
        account: treatment && treatment !== 'skip' ? acc(idOf(row.account), `Fee head ${h.name}`, types) : null
      };
    }),
    cashByCampus: current.campuses.map((c) => ({
      code: c.code, account: acc(idOf(inCash.get(c.code)?.account), `Cash for campus ${c.code}`, ['Asset'])
    })),
    updatedBy: userId || null
  };
  await SchoolErpMapping.findOneAndUpdate({ source: SOURCE }, { $set: doc }, { upsert: true, new: true });
  return getMapping();
}

/**
 * Lookups for the review screen and, in Phase 3, for posting.
 * Falls back to the suggestion when Finance has not saved a mapping yet.
 */
async function getMappingLookup() {
  const { mapping, options } = await getMapping();
  const accountNo = new Map(options.accounts.map((a) => [String(a._id), a.accountNumber]));
  const ccCode = new Map(options.costCenters.map((c) => [String(c._id), c.code]));
  const banks = new Map(mapping.banks.filter((b) => b.account).map((b) => [bankDigits(b.accountNumber), accountNo.get(String(b.account))]));
  return {
    mapping,
    campusCodes: mapping.campuses.filter((c) => c.costCenter).map((c) => c.code),
    campusCostCenter: (code) => {
      const c = mapping.campuses.find((x) => x.code === code);
      return c?.costCenter ? ccCode.get(String(c.costCenter)) || null : null;
    },
    bankAccountFor: (accountNumber) => banks.get(bankDigits(accountNumber)) || null,
    mappedBankDigits: [...banks.keys()],
    mappedFeeHeadCodes: mapping.feeHeads.filter((h) => h.treatment === 'skip' || (h.treatment && h.account)).map((h) => h.code)
  };
}

module.exports = { getMapping, saveMapping, getMappingOptions, getMappingLookup, bankDigits, mappingProblems };

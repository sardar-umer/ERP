/**
 * The account head a store item or store bill row must use in one company's books.
 * Every company has its own chart of accounts, so a head of another company is replaced by the company's own
 * matching head. When the company has none, nothing is guessed: the caller asks for a head instead.
 * Heads with no company are the old common chart: it belongs to the group company, and other companies
 * may keep using it where they have no matching head of their own.
 */
const Account = require('../models/finance/Account');
const PlacementCompany = require('../models/hr/Company');
const { isHistoricalCompany } = require('./financeCompanyContext');

const FIELDS = 'accountNumber name type companyId isActive';
const idOf = (v) => String(v?._id || v || '');

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// Words that say nothing about what the head is for
const GENERAL_WORDS = new Set(['expense', 'charge', 'cost', 'general', 'other', 'misc', 'and', 'the', 'of', 'to', 'for', 'on', 'a']);
const wordsOf = (name) => [...new Set(norm(name).split(' ')
  .map((w) => (w.length > 3 ? w.replace(/s$/, '') : w))
  .filter((w) => w && !GENERAL_WORDS.has(w)))];
const within = (a, b) => a.length > 0 && a.every((w) => b.includes(w));

const headLabel = (acc) => (acc ? `${acc.accountNumber || ''} ${acc.name || ''}`.trim() : 'an account that no longer exists');

/** The matching head in `pool`: same name, else same number with a shared word, else (loose) the only one about the same thing */
const matchHead = (account, pool, { loose }) => {
  const sameType = pool.filter((a) => a.type === account.type);
  const sameName = sameType.filter((a) => norm(a.name) === norm(account.name));
  if (sameName.length) return sameName.find((a) => a.accountNumber === account.accountNumber) || sameName[0];

  const words = wordsOf(account.name);
  const sameNumber = sameType.find((a) => a.accountNumber === account.accountNumber
    && wordsOf(a.name).some((w) => words.includes(w)));
  if (sameNumber) return sameNumber;
  if (!loose) return null;

  const close = sameType.filter((a) => {
    const other = wordsOf(a.name);
    return within(words, other) || within(other, words);
  });
  return close.length === 1 ? close[0] : null;
};

/**
 * Mapper for one company: await map(accountOrId, accountNumber?) → { head } or { missing: true, account }.
 * The company's chart is read once and kept for the life of the mapper.
 */
const companyHeadMapper = (companyId) => {
  let chart = null;
  const loadChart = async () => {
    if (!chart) {
      const company = await PlacementCompany.findById(companyId).select('name').lean();
      const isGroup = isHistoricalCompany(company);
      const [own, common] = await Promise.all([
        Account.find({ companyId, isActive: { $ne: false } }).select(FIELDS).sort({ accountNumber: 1 }).lean(),
        Account.find({ companyId: null, isActive: { $ne: false } }).select(FIELDS).sort({ accountNumber: 1 }).lean()
      ]);
      chart = { isGroup, own, common, companyName: company?.name || 'this company' };
    }
    return chart;
  };

  /** A deleted head is known by its number only: the common account of that number, unless the company uses the number for something else */
  const replacementForDeleted = ({ own, common }, number) => {
    const wanted = String(number || '').trim();
    const account = wanted ? common.find((a) => a.accountNumber === wanted) : null;
    if (!account) return null;
    const words = wordsOf(account.name);
    const clash = own.some((a) => a.accountNumber === wanted && !wordsOf(a.name).some((w) => words.includes(w)));
    return clash ? null : account;
  };

  const map = async (accountOrId, accountNumber = '') => {
    const id = idOf(accountOrId);
    if (!id) return { head: null };
    let account = await Account.findById(id).select(FIELDS).lean();
    if (!companyId) return { head: account };
    if (account && idOf(account.companyId) === idOf(companyId)) return { head: account };

    const { isGroup, own, common, companyName } = await loadChart();
    if (!account) account = replacementForDeleted({ own, common }, accountNumber);
    if (!account) return { missing: true, account: null, companyName };
    if (!account.companyId) {
      if (isGroup) return { head: account };
      return { head: matchHead(account, own, { loose: false }) || account };
    }
    const head = matchHead(account, own, { loose: true })
      || (isGroup ? matchHead(account, common, { loose: true }) : null);
    return head ? { head } : { missing: true, account, companyName };
  };
  return map;
};

const missingHeadMessage = ({ account, companyName }, what) => (
  `${what} uses the head "${headLabel(account)}"${account ? ' of another company' : ''}, and ${companyName} has no matching head. `
  + `Ask Finance to add it in ${companyName}'s chart of accounts, or choose another head on the item in the Centralized Store.`
);

/**
 * Put the bill company's own heads on the rows of a store bill (not saved here).
 * Returns the message to show when a row has no head in that company, else null.
 */
const applyCompanyHeadsToBill = async (bill, companyId) => {
  const rows = Array.isArray(bill?.billLines) ? bill.billLines : [];
  if (!companyId || !rows.some((row) => row.expenseAccount)) return null;
  const map = companyHeadMapper(companyId);
  const done = new Map();
  const problems = [];
  for (const row of rows) {
    const current = idOf(row.expenseAccount);
    if (!current) continue;
    if (!done.has(current)) done.set(current, await map(current, row.expenseAccountNumber));
    const result = done.get(current);
    if (result.missing) {
      const what = `Item "${row.itemLabel || row.itemName || row.description || row.itemCode || 'row'}"`;
      if (!result.reported) problems.push(missingHeadMessage(result, what));
      result.reported = true;
    } else if (idOf(result.head) !== current) {
      row.expenseAccount = result.head._id;
      row.expenseAccountNumber = result.head.accountNumber || '';
    }
  }
  return problems.length ? problems.join(' ') : null;
};

module.exports = { companyHeadMapper, applyCompanyHeadsToBill, missingHeadMessage, headLabel };

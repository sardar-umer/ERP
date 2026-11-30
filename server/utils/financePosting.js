const AccountResolver = require('./accountResolver');

/** Extract companyId from an options/doc object or raw id. */
const co = (source) => {
  if (source == null) return null;
  if (typeof source === 'object') {
    if ('companyId' in source && source.companyId !== undefined) {
      return source.companyId;
    }
    if (source._bsontype === 'ObjectId' || (source.constructor && source.constructor.name === 'ObjectId') || typeof source.toHexString === 'function') {
      return source;
    }
    return null; // source is an object without companyId
  }
  return source;
};

/** Company-scoped account helpers — reuse instead of ad-hoc lookups. */
const acct = (companyId) => ({
  resolve: (num) => AccountResolver.resolveSystemAccount(companyId, num),
  map: (idOrDoc) => AccountResolver.mapAccountToCompany(companyId, idOrDoc),
  async bank(bankAccountId, fallbackNum) {
    if (bankAccountId) {
      const mapped = await AccountResolver.mapAccountToCompany(companyId, bankAccountId);
      if (mapped) return mapped;
    }
    return fallbackNum ? AccountResolver.resolveSystemAccount(companyId, fallbackNum) : null;
  }
});
const withCompany = (payload, companyId) => (companyId ? { ...payload, companyId } : payload);

const mongoose = require('mongoose');

const RELATED_PARTY_NAME = /payable\s+to\s+related\s+part(?:y|ies)/i;

const isRelatedPartyLiability = (account) => {
  if (!account || account.isActive === false) return false;
  if (String(account.type || '').toLowerCase() !== 'liability') return false;
  if (RELATED_PARTY_NAME.test(account.name || '')) return true;
  const detail = String(account.detailType || '').toLowerCase();
  return detail.includes('related part');
};

/**
 * True when the account is under (or is) "Payable to Related Parties" on its company.
 */
const isRelatedPartyPayFromAccount = async (account) => {
  if (!account) return false;
  if (RELATED_PARTY_NAME.test(account.name || '')) return true;
  if (String(account.type || '').toLowerCase() !== 'liability') return false;

  const Account = mongoose.model('Account');
  let parentId = account.parentAccount?._id || account.parentAccount || null;
  let guard = 0;
  while (parentId && guard < 12) {
    const parent = await Account.findById(parentId).select('name type parentAccount').lean();
    if (!parent) break;
    if (RELATED_PARTY_NAME.test(parent.name || '')) return true;
    parentId = parent.parentAccount || null;
    guard += 1;
  }
  return isRelatedPartyLiability(account);
};

const normalizeName = (value) => String(value || '')
  .toLowerCase()
  .replace(/\bprivate\b/g, 'pvt')
  .replace(/\blimited\b/g, 'ltd')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim();

const NAME_STOPWORDS = new Set(['pvt', 'ltd', 'the', 'of', 'and', 'co']);
const coreTokens = (value) => normalizeName(value).split(' ').filter((t) => t && !NAME_STOPWORDS.has(t));

/** Shared meaningful words between two company names, e.g. "CICON - Country Health" ~ "Country Health Complex ..." */
const nameOverlap = (a, b) => {
  const ta = new Set(coreTokens(a));
  const tb = new Set(coreTokens(b));
  if (!ta.size || !tb.size) return { shared: 0, ratio: 0 };
  const shared = [...ta].filter((t) => tb.has(t)).length;
  return { shared, ratio: shared / new Set([...ta, ...tb]).size };
};

/**
 * Find an existing Payable to Related Parties subaccount (or parent) on companyId
 * whose name matches counterpartyName. Never creates accounts.
 */
const findExistingRelatedPartyAccount = async (companyId, counterpartyName) => {
  if (!companyId) return null;
  const Account = mongoose.model('Account');
  const parent = await Account.findOne({
    companyId,
    isActive: { $ne: false },
    type: 'Liability',
    name: RELATED_PARTY_NAME
  }).lean();
  if (!parent) return null;

  const children = await Account.find({
    companyId,
    parentAccount: parent._id,
    isActive: { $ne: false }
  }).lean();

  const targetNorm = normalizeName(counterpartyName);
  if (targetNorm) {
    const exact = children.find((c) => normalizeName(c.name) === targetNorm);
    if (exact) return exact;
    const partial = children.find((c) => {
      const n = normalizeName(c.name);
      return n.includes(targetNorm) || targetNorm.includes(n);
    });
    if (partial) return partial;
    // Word overlap: two shared words, or every word of the shorter name (e.g. "TAJ Projects" ~ "Taj Projects (Private) Limited")
    const scored = children
      .map((c) => ({ c, ...nameOverlap(c.name, counterpartyName), size: Math.min(coreTokens(c.name).length, coreTokens(counterpartyName).length) }))
      .filter((x) => x.shared >= 2 || (x.shared >= 1 && x.shared === x.size && x.size >= 2))
      .sort((x, y) => y.shared - x.shared || y.ratio - x.ratio);
    if (scored.length) return scored[0].c;
  }

  // Fall back to parent head if no named child matches
  return parent;
};

/**
 * Intercompany accounts for a payment one company makes on behalf of another, on the same basis as AP intercompany
 * payments: each company's "Payable to Related Parties" sub-account named after the other company (else the head).
 *  - target company (whose expense / bill it is): CR its account for the paying company (amount due to it)
 *  - paying company: DR its account for the target company (amount due from it)
 * Account numbers such as 1130 / 2301 are not used: they mean different things in different charts (1130 is Advances
 * to Employees). Nothing is auto-created; a missing account is an error the user fixes in Chart of Accounts.
 * `createIfMissing` is kept for older callers and ignored.
 */
// eslint-disable-next-line no-unused-vars
const resolveIntercompanyAccounts = async ({ targetCompanyId, payingCompanyId, createdBy, createIfMissing = false }) => {
  const PlacementCompany = mongoose.model('PlacementCompany');
  const [targetCo, payingCo] = await Promise.all([
    PlacementCompany.findById(targetCompanyId).select('name').lean(),
    PlacementCompany.findById(payingCompanyId).select('name').lean()
  ]);
  const targetName = targetCo?.name || 'the original company';
  const payingName = payingCo?.name || 'the paying company';
  const [icTargetAcc, icPayingAcc] = await Promise.all([
    findExistingRelatedPartyAccount(targetCompanyId, payingCo?.name),
    findExistingRelatedPartyAccount(payingCompanyId, targetCo?.name)
  ]);
  const missing = [
    !icTargetAcc && `${targetName} needs a Payable to Related Parties account for ${payingName}`,
    !icPayingAcc && `${payingName} needs a Payable to Related Parties account for ${targetName}`
  ].filter(Boolean);
  if (missing.length) {
    const err = new Error(`${missing.join('; ')}. Set it up in Chart of Accounts — nothing is auto-created.`);
    err.statusCode = 400;
    throw err;
  }
  return { icTargetAcc, icPayingAcc };
};

module.exports = {
  co,
  acct,
  withCompany,
  resolveIntercompanyAccounts,
  isRelatedPartyPayFromAccount,
  isRelatedPartyLiability,
  findExistingRelatedPartyAccount
};

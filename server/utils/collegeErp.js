/**
 * Colleges' fee system → Tovus: the campus fee recovery report (vouchers with their receipts, per campus).
 * Read only: figures are passed on exactly as the college sends them, and nothing is posted to the books.
 *
 * API: COLLEGE_ERP_BASE_URL (…/api/v1/erp) with header x-api-key = COLLEGE_ERP_API_KEY.
 * It always answers with the whole report (its month, date and page filters are ignored), so Tovus keeps one copy.
 */
const axios = require('axios');
const CollegeFeeReport = require('../models/finance/CollegeFeeReport');
const PlacementCompany = require('../models/hr/Company');

const SOURCE = 'COLLEGES';
const FRESH_MS = 10 * 60 * 1000; // opening the page again within 10 minutes uses the copy
const DASHBOARD_FRESH_MS = 60 * 60 * 1000;
const DASHBOARD_WAIT_MS = 5000; // the Finance Dashboard never waits longer than this for the college system

/** Tovus company of each college, by name. A campus that matches none counts only under All Companies. */
const CAMPUS_COMPANY = [
  { campus: /tenacious/i, company: /^\s*the tenacious\s*$/i },
  { campus: /country international college/i, company: /^\s*country health complex international/i } // project CHIC - CICON
];

const isConfigured = () => Boolean(process.env.COLLEGE_ERP_BASE_URL && process.env.COLLEGE_ERP_API_KEY);

const toDate = (v) => {
  const d = v ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
};
const num = (v) => Number(v) || 0;
const receiptsTotal = (v) => (v.payments || []).reduce((s, p) => s + num(p.amount), 0);

/** Rows whose own figures do not agree, for Finance to raise with the college. No figure is changed. */
function voucherChecks(voucher) {
  const checks = [];
  const receipts = receiptsTotal(voucher);
  if (num(voucher.paid_amount) > 0 && !(voucher.payments || []).length) checks.push('no-receipt');
  else if (Math.abs(receipts - num(voucher.paid_amount)) >= 1) checks.push('receipts-differ');
  if (Math.abs(num(voucher.receivable_amount) - num(voucher.paid_amount) - num(voucher.balance_amount)) >= 1) checks.push('balance-differs');
  return checks;
}

async function fetchReport() {
  const base = String(process.env.COLLEGE_ERP_BASE_URL).replace(/\/+$/, '');
  const res = await axios.get(`${base}/campus-fee-recovery`, {
    timeout: 60000,
    headers: { 'x-api-key': process.env.COLLEGE_ERP_API_KEY }
  });
  const data = res.data?.data;
  if (res.data?.success === false || !Array.isArray(data?.campuses) || !data.campuses.length) {
    throw new Error(res.data?.message || 'unexpected answer');
  }
  return { summary: data.summary || {}, campuses: data.campuses, reportedAt: toDate(data.timestamp), fetchedAt: new Date() };
}

const present = (report, stale) => ({
  summary: report.summary || {},
  campuses: report.campuses.map((c) => ({
    ...c,
    vouchers: (c.vouchers || []).map((v) => ({ ...v, checks: voucherChecks(v) }))
  })),
  reportedAt: report.reportedAt,
  fetchedAt: report.fetchedAt,
  stale
});

let reading = null; // one read at a time, shared by everyone who asks meanwhile
function readAndSave() {
  if (!reading) {
    reading = (async () => {
      const report = await fetchReport();
      await CollegeFeeReport.updateOne({ source: SOURCE }, { $set: report }, { upsert: true });
      return report;
    })().finally(() => { reading = null; });
  }
  return reading;
}

async function getCollegeReport({ refresh = false } = {}) {
  if (!isConfigured()) {
    throw Object.assign(new Error('The colleges API is not set up on this server (COLLEGE_ERP_BASE_URL / COLLEGE_ERP_API_KEY).'), { statusCode: 400 });
  }
  const last = await CollegeFeeReport.findOne({ source: SOURCE }).lean();
  if (!refresh && last?.fetchedAt && Date.now() - new Date(last.fetchedAt).getTime() < FRESH_MS) return present(last, false);

  try {
    return present(await readAndSave(), false);
  } catch (err) {
    console.error('Colleges fee report failed:', err.response?.status || '', err.message);
    if (last) return present(last, true);
    const refused = [401, 403].includes(err.response?.status);
    throw Object.assign(
      new Error(refused ? 'The colleges system refused the API key.' : 'The colleges system did not answer. Try again in a minute.'),
      { statusCode: 502 }
    );
  }
}

/**
 * College fees owed (the balances the college sends), for the Finance Dashboard. None of them are in the books.
 * Uses the saved copy; one older than an hour is read again in the background for the next visit.
 * companyId: the finance company, or null for all. Returns null when no college belongs to it.
 */
async function getCollegeReceivable(companyId = null) {
  if (!isConfigured()) return null;
  let report = await CollegeFeeReport.findOne({ source: SOURCE }).lean();
  if (!report || Date.now() - new Date(report.fetchedAt).getTime() > DASHBOARD_FRESH_MS) {
    const read = readAndSave().catch((err) => { console.error('Colleges fee report failed:', err.response?.status || '', err.message); return null; });
    if (!report) report = await Promise.race([read, new Promise((r) => { setTimeout(() => r(null), DASHBOARD_WAIT_MS); })]);
  }
  if (!report) return null;

  let campuses = report.campuses;
  if (companyId) {
    const company = await PlacementCompany.findById(companyId).select('name').lean();
    const rules = CAMPUS_COMPANY.filter((r) => r.company.test(company?.name || ''));
    campuses = campuses.filter((c) => rules.some((r) => r.campus.test(c.campus_name || '')));
    if (!campuses.length) return null;
  }
  const owing = new Set();
  campuses.forEach((c) => (c.vouchers || []).forEach((v) => { if (num(v.balance_amount) > 0) owing.add(`${c.campus_id}|${v.student_id}`); }));
  return { total: campuses.reduce((s, c) => s + num(c.balance), 0), students: owing.size, asOf: report.fetchedAt };
}

module.exports = { getCollegeReport, getCollegeReceivable, voucherChecks, isConfigured };

const axios = require('axios');

/**
 * Taj ERP (legacy Taj Residencia system) database API: runs its stored procedures.
 * The key stays on the server; set TAJ_ERP_API_KEY in .env.local to replace the built-in one.
 * Per the Taj ERP developer: never send a 'db' field, their server routes each procedure itself.
 */
const TAJ_ERP_BASE_URL = process.env.TAJ_ERP_BASE_URL || 'https://erp.taj-residencia.com';
const TAJ_ERP_API_KEY = process.env.TAJ_ERP_API_KEY || 'tovus_sec_key_2026_dfdsalsdfjhf23423h324h234kj234lkjhH434';

const cache = new Map();

/** Rows of a procedure (read only). cacheMs > 0 keeps the answer that long. */
const callTajProcedure = async (procedure, parameters = {}, { cacheMs = 0, timeout = 60000 } = {}) => {
  const key = `${procedure}|${JSON.stringify(parameters)}`;
  const hit = cacheMs ? cache.get(key) : null;
  if (hit && Date.now() - hit.at < cacheMs) return { rows: hit.rows, fetchedAt: hit.fetchedAt, cached: true };

  let response;
  try {
    response = await axios.post(
      `${TAJ_ERP_BASE_URL}/api/v1/db/default.aspx`,
      { procedure, parameters },
      { headers: { 'X-API-Key': TAJ_ERP_API_KEY, 'Content-Type': 'application/json' }, timeout }
    );
  } catch (err) {
    const e = new Error(err.response
      ? `Taj ERP could not answer ${procedure} (HTTP ${err.response.status})`
      : `Taj ERP is not reachable (${err.code || err.message})`);
    e.statusCode = 502;
    throw e;
  }
  const body = response.data || {};
  if (body.Status === false || body.status === false) {
    const e = new Error(`Taj ERP: ${body.Message || body.message || `${procedure} failed`}`);
    e.statusCode = 502;
    throw e;
  }
  const rows = Array.isArray(body.Data) ? body.Data : (Array.isArray(body.data) ? body.data : []);
  const fetchedAt = new Date();
  if (cacheMs) cache.set(key, { rows, fetchedAt, at: Date.now() });
  return { rows, fetchedAt, cached: false };
};

module.exports = { TAJ_ERP_BASE_URL, TAJ_ERP_API_KEY, callTajProcedure };

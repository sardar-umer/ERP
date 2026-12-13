import api from '../../../services/api';

/**
 * Workshop section passwords + the Personal Squad scope, for every /workshop request:
 *  - the unlock pass of each section (Tracking, Personal Squad) is kept for this browser tab only
 *    (sessionStorage) and sent as x-workshop-unlock-<section>; it is renewed while the user keeps working
 *  - inside Personal Squad every request carries ?squad=1, so the server returns squad records only
 *    (and outside it, never)
 *  - a "locked" answer (423) drops the pass and raises a 'workshop-locked' event: WorkshopGate asks for the password
 */
export const LOCK_SECTIONS = ['tracking', 'squad'];
const PASS_KEY = (s) => `workshop.unlock.${s}`;
const SQUAD_KEY = 'workshop.squadScope';
const RENEW_AFTER = 5 * 60000;

export function getPass(section) {
  try { return JSON.parse(sessionStorage.getItem(PASS_KEY(section)) || 'null'); } catch (e) { return null; }
}
export function setPass(section, token) {
  if (token) sessionStorage.setItem(PASS_KEY(section), JSON.stringify({ token, at: Date.now() }));
  else sessionStorage.removeItem(PASS_KEY(section));
}
export const clearPass = (section) => sessionStorage.removeItem(PASS_KEY(section));

const SQUAD_HOME = '/admin/workshop/personal-squad';
const DETAIL_RX = /^\/admin\/workshop\/(vehicles|work-orders)\/[^/]+\/?$/;

/**
 * Decide (and remember) whether this Workshop page is inside Personal Squad: the Personal Squad page and any
 * page opened with ?squad=1 are; a vehicle / work order page keeps the scope it was opened from; others are not.
 */
export function squadScopeFor(location) {
  const sp = new URLSearchParams(location.search);
  let on;
  if (location.pathname === SQUAD_HOME || sp.get('squad') === '1') on = true;
  else if (DETAIL_RX.test(location.pathname)) on = sessionStorage.getItem(SQUAD_KEY) === '1';
  else on = false;
  sessionStorage.setItem(SQUAD_KEY, on ? '1' : '0');
  return on;
}
export const inSquadScope = () => sessionStorage.getItem(SQUAD_KEY) === '1';

/** A Workshop link that stays inside Personal Squad when the user is in it */
export function scopedPath(to) {
  if (typeof to !== 'string' || !inSquadScope() || !to.startsWith('/admin/workshop') || to.startsWith(SQUAD_HOME) || DETAIL_RX.test(to.split('?')[0])) return to;
  if (/[?&]squad=1\b/.test(to)) return to;
  return `${to}${to.includes('?') ? '&' : '?'}squad=1`;
}

const renewing = {};
function maybeRenew(section) {
  const p = getPass(section);
  if (!p || renewing[section] || Date.now() - p.at < RENEW_AFTER) return;
  renewing[section] = true;
  api.post(`/workshop/locks/${section}/renew`)
    .then((r) => { if (r.data?.data?.token) setPass(section, r.data.data.token); })
    .catch(() => clearPass(section))
    .finally(() => { renewing[section] = false; });
}

let installed = false;
export function installWorkshopInterceptors() {
  if (installed) return;
  installed = true;
  api.interceptors.request.use((config) => {
    const url = String(config.url || '');
    if (!url.startsWith('/workshop')) return config;
    LOCK_SECTIONS.forEach((s) => {
      const p = getPass(s);
      if (p?.token) config.headers[`x-workshop-unlock-${s}`] = p.token;
    });
    if (!url.startsWith('/workshop/locks')) {
      if (inSquadScope()) config.params = { squad: '1', ...(config.params || {}) };
      LOCK_SECTIONS.forEach(maybeRenew);
    }
    return config;
  });
  api.interceptors.response.use((r) => r, (err) => {
    const d = err?.response?.data;
    if (err?.response?.status === 423 && d?.code === 'WORKSHOP_LOCKED') {
      clearPass(d.section);
      // A failed renew only forgets the pass; a page that needed the section asks for the password
      if (!String(err.config?.url || '').startsWith('/workshop/locks')) window.dispatchEvent(new CustomEvent('workshop-locked', { detail: { section: d.section } }));
    }
    return Promise.reject(err);
  });
}
installWorkshopInterceptors();

const d = (p) => p.then((r) => r.data);
export const locksApi = {
  status: () => d(api.get('/workshop/locks')),
  unlock: (section, password) => d(api.post(`/workshop/locks/${section}/unlock`, { password })),
  setPassword: (section, body) => d(api.put(`/workshop/locks/${section}/password`, body)),
  removePassword: (section, body) => d(api.delete(`/workshop/locks/${section}/password`, { data: body }))
};

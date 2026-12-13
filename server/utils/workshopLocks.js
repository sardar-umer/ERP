/**
 * Workshop section passwords (Tracking, Personal Squad).
 *
 * Unlocking a section gives the user a short-lived unlock pass (signed, 30 minutes) that the browser sends
 * back in the x-workshop-unlock-<section> header. The pass is renewed while the user keeps working, so the
 * section locks itself again after 30 idle minutes, on "Lock now", on logout of the tab, or when the
 * password changes. A section with no password is open to everyone who has the role permission.
 */
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const WorkshopSectionLock = require('../models/workshop/WorkshopSectionLock');

const SECTIONS = { tracking: 'Tracking', squad: 'Personal Squad' };
const PASS_MINUTES = 30;
const MANAGER_ROLES = ['super_admin', 'developer', 'admin']; // may set / change / remove a section password
const RESET_ROLES = ['super_admin', 'developer']; // may do so without knowing the current one (forgotten password)
const MAX_TRIES = 5;
const BLOCK_MINUTES = 5;

const secret = () => `${process.env.JWT_SECRET || 'workshop'}:workshop-section-lock`;
const uidOf = (user) => String(user?.id || user?._id || '');

// Locks change rarely: a short cache keeps every Workshop request from reading them
let cache = null;
let cacheAt = 0;
async function locks() {
  if (cache && Date.now() - cacheAt < 15000) return cache;
  const rows = await WorkshopSectionLock.find({}).lean();
  cache = Object.fromEntries(rows.map((r) => [r.section, r]));
  cacheAt = Date.now();
  return cache;
}
const clearCache = () => { cache = null; };

const hasPassword = async (section) => Boolean((await locks())[section]?.passwordHash);

function readPass(req, section) {
  const token = req.get(`x-workshop-unlock-${section}`);
  if (!token) return null;
  try {
    const p = jwt.verify(token, secret());
    return p.s === section && p.uid === uidOf(req.user) ? p : null;
  } catch (e) {
    return null;
  }
}

/** True when the section has no password, or the request carries a valid unlock pass for it */
async function isUnlocked(req, section) {
  const lock = (await locks())[section];
  if (!lock?.passwordHash) return true;
  const p = readPass(req, section);
  return Boolean(p && p.v === lock.version);
}

const issuePass = (user, section, version) => jwt.sign({ uid: uidOf(user), s: section, v: version }, secret(), { expiresIn: `${PASS_MINUTES}m` });

class LockedError extends Error {
  constructor(section) {
    super(`${SECTIONS[section] || 'This section'} is locked — enter its password`);
    this.status = 423;
    this.code = 'WORKSHOP_LOCKED';
    this.section = section;
  }
}

// Wrong-password throttle, per user + section (in memory: resets on server restart, which is fine)
const tries = new Map();
function blockedFor(key) {
  const t = tries.get(key);
  if (!t || !t.until) return 0;
  const left = t.until - Date.now();
  if (left <= 0) { tries.delete(key); return 0; }
  return Math.ceil(left / 60000);
}
function noteWrong(key) {
  const t = tries.get(key) || { n: 0 };
  t.n += 1;
  if (t.n >= MAX_TRIES) { t.until = Date.now() + BLOCK_MINUTES * 60000; t.n = 0; }
  tries.set(key, t);
  return MAX_TRIES - t.n;
}

const canManage = (user) => MANAGER_ROLES.includes(user?.role);
const canReset = (user) => RESET_ROLES.includes(user?.role);

/** Routes: GET /locks, POST /locks/:section/unlock | renew, PUT | DELETE /locks/:section/password */
function registerLockRoutes(router, { access, ah, bad, userId, extra }) {
  const sectionOf = (req, res) => {
    if (SECTIONS[req.params.section]) return req.params.section;
    bad(res, 'Unknown section', 404);
    return null;
  };

  router.get('/locks', access('read'), ah(async (req, res) => {
    const all = await locks();
    const data = {};
    for (const s of Object.keys(SECTIONS)) {
      data[s] = { label: SECTIONS[s], hasPassword: Boolean(all[s]?.passwordHash), unlocked: await isUnlocked(req, s), setAt: all[s]?.setAt || null };
    }
    res.json({ success: true, data: { sections: data, canManage: canManage(req.user), canReset: canReset(req.user), minutes: PASS_MINUTES, ...(extra ? await extra(req) : {}) } });
  }));

  router.post('/locks/:section/unlock', access('read'), ah(async (req, res) => {
    const section = sectionOf(req, res); if (!section) return;
    const lock = (await locks())[section];
    if (!lock?.passwordHash) return res.json({ success: true, data: { token: null, minutes: PASS_MINUTES } });
    const key = `${uidOf(req.user)}:${section}`;
    const wait = blockedFor(key);
    if (wait) return bad(res, `Too many wrong passwords — try again in ${wait} minute(s)`, 429);
    const ok = await bcrypt.compare(String(req.body.password || ''), lock.passwordHash);
    if (!ok) {
      const left = noteWrong(key);
      return bad(res, left > 0 && left < MAX_TRIES ? `Wrong password — ${left} more try(s) before a ${BLOCK_MINUTES}-minute wait` : `Wrong password — try again in ${BLOCK_MINUTES} minutes`, 401);
    }
    tries.delete(key);
    res.json({ success: true, data: { token: issuePass(req.user, section, lock.version), minutes: PASS_MINUTES } });
  }));

  router.post('/locks/:section/renew', access('read'), ah(async (req, res) => {
    const section = sectionOf(req, res); if (!section) return;
    const lock = (await locks())[section];
    if (!lock?.passwordHash) return res.json({ success: true, data: { token: null } });
    const p = readPass(req, section);
    if (!p || p.v !== lock.version) throw new LockedError(section);
    res.json({ success: true, data: { token: issuePass(req.user, section, lock.version), minutes: PASS_MINUTES } });
  }));

  const checkCurrent = async (req, res, lock) => {
    if (!lock?.passwordHash || canReset(req.user)) return true;
    if (await bcrypt.compare(String(req.body.currentPassword || ''), lock.passwordHash)) return true;
    bad(res, 'The current password is wrong', 401);
    return false;
  };

  router.put('/locks/:section/password', access('read'), ah(async (req, res) => {
    const section = sectionOf(req, res); if (!section) return;
    if (!canManage(req.user)) return bad(res, 'Only an administrator can set this password', 403);
    const pw = String(req.body.newPassword || '');
    if (pw.length < 6) return bad(res, 'Use at least 6 characters');
    const lock = await WorkshopSectionLock.findOne({ section });
    if (!(await checkCurrent(req, res, lock))) return;
    const hash = await bcrypt.hash(pw, 12);
    await WorkshopSectionLock.updateOne(
      { section },
      { $set: { passwordHash: hash, setBy: userId(req), setAt: new Date() }, $inc: { version: 1 } },
      { upsert: true }
    );
    clearCache();
    const fresh = await WorkshopSectionLock.findOne({ section }).lean();
    res.json({ success: true, message: `${SECTIONS[section]} password ${lock?.passwordHash ? 'changed' : 'set'} — everyone else must enter it again`, data: { token: issuePass(req.user, section, fresh.version), minutes: PASS_MINUTES } });
  }));

  router.delete('/locks/:section/password', access('read'), ah(async (req, res) => {
    const section = sectionOf(req, res); if (!section) return;
    if (!canManage(req.user)) return bad(res, 'Only an administrator can remove this password', 403);
    const lock = await WorkshopSectionLock.findOne({ section });
    if (!lock?.passwordHash) return res.json({ success: true, message: 'No password was set' });
    if (!(await checkCurrent(req, res, lock))) return;
    await WorkshopSectionLock.updateOne({ section }, { $set: { passwordHash: '', setBy: userId(req), setAt: new Date() }, $inc: { version: 1 } });
    clearCache();
    res.json({ success: true, message: `${SECTIONS[section]} password removed` });
  }));
}

/** Express middleware: the section must be unlocked */
const requireUnlocked = (section, ah) => ah(async (req, res, next) => {
  if (await isUnlocked(req, section)) return next();
  throw new LockedError(section);
});

/** Router-level error handler: locked → 423 with the section, so the page can ask for the password */
function lockErrorHandler(err, req, res, next) {
  if (err && err.code === 'WORKSHOP_LOCKED') return res.status(423).json({ success: false, code: err.code, section: err.section, message: err.message });
  return next(err);
}

module.exports = { SECTIONS, isUnlocked, hasPassword, LockedError, registerLockRoutes, requireUnlocked, lockErrorHandler };

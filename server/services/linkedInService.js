/**
 * LinkedIn: connect one member's own profile (OAuth) and post published jobs on it.
 *
 * Uses LinkedIn's self-serve products "Sign In with LinkedIn using OpenID Connect" and "Share on LinkedIn".
 * Access lasts about 60 days, then the person connects again (LinkedIn gives refresh tokens to partners only).
 * Settings: LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET (and FRONTEND_URL, which makes the redirect address).
 */
const axios = require('axios');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const LinkedInConnection = require('../models/hr/LinkedInConnection');

const AUTH_URL = 'https://www.linkedin.com/oauth/v2/authorization';
const TOKEN_URL = 'https://www.linkedin.com/oauth/v2/accessToken';
const API_URL = 'https://api.linkedin.com/v2';
const SCOPES = 'openid profile w_member_social';
const TIMEOUT = 20000;
const MAX_POST_LENGTH = 2900; // LinkedIn allows 3000 characters
const DAY = 24 * 60 * 60 * 1000;

const problem = (message) => Object.assign(new Error(message), { statusCode: 400 });

const isConfigured = () => Boolean(process.env.LINKEDIN_CLIENT_ID && process.env.LINKEDIN_CLIENT_SECRET);

const redirectUri = () => process.env.LINKEDIN_REDIRECT_URI
  || `${(process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '')}/hr/talent-acquisition/job-postings`;

/* ── token encryption ── */
const encryptionKey = () => crypto.scryptSync(process.env.JWT_SECRET, 'linkedin-token', 32);

const encrypt = (text) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
};

const decrypt = (value) => {
  const [iv, tag, data] = value.split('.').map((p) => Buffer.from(p, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
};

/* ── connection ── */
const isExpired = (connection) => connection.refused || !connection.expiresAt || connection.expiresAt <= new Date();

/** Only the person who connected the profile, or an administrator, may replace or remove it */
const canManage = (connection, user) => !connection
  || String(connection.connectedBy) === String(user._id)
  || ['super_admin', 'developer'].includes(user.role);

const getStatus = async (user) => {
  const connection = await LinkedInConnection.findOne({ key: 'main' }).lean();
  return {
    configured: isConfigured(),
    redirectUri: redirectUri(),
    connected: Boolean(connection),
    canManage: canManage(connection, user),
    ...(connection ? {
      name: connection.name,
      expired: isExpired(connection),
      expiresAt: connection.expiresAt,
      daysLeft: Math.max(0, Math.ceil((connection.expiresAt - Date.now()) / DAY))
    } : {})
  };
};

const assertCanManage = async (user) => {
  const connection = await LinkedInConnection.findOne({ key: 'main' }).lean();
  if (!canManage(connection, user)) {
    throw problem(`LinkedIn is connected to ${connection.name}. Only the person who connected it can change it.`);
  }
};

/** LinkedIn's login page. `state` ties the answer to this user, for 15 minutes. */
const getAuthorizationUrl = async (user) => {
  if (!isConfigured()) throw problem('LinkedIn is not set up yet: the Client ID and Client Secret are missing on the server');
  await assertCanManage(user);
  const state = jwt.sign({ purpose: 'linkedin-connect', user: String(user._id) }, process.env.JWT_SECRET, { expiresIn: '15m' });
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: process.env.LINKEDIN_CLIENT_ID,
    redirect_uri: redirectUri(),
    state,
    scope: SCOPES
  });
  return `${AUTH_URL}?${params}`;
};

const connect = async ({ code, state, user }) => {
  if (!isConfigured()) throw problem('LinkedIn is not set up yet');
  let claims = {};
  try {
    claims = jwt.verify(String(state || ''), process.env.JWT_SECRET);
  } catch { /* checked below */ }
  if (!code || claims.purpose !== 'linkedin-connect' || claims.user !== String(user._id)) {
    throw problem('This LinkedIn login is no longer valid. Click Connect LinkedIn again.');
  }
  await assertCanManage(user);

  let token;
  let profile;
  try {
    ({ data: token } = await axios.post(TOKEN_URL, new URLSearchParams({
      grant_type: 'authorization_code',
      code: String(code),
      client_id: process.env.LINKEDIN_CLIENT_ID,
      client_secret: process.env.LINKEDIN_CLIENT_SECRET,
      redirect_uri: redirectUri()
    }).toString(), { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: TIMEOUT }));
    ({ data: profile } = await axios.get(`${API_URL}/userinfo`, {
      headers: { Authorization: `Bearer ${token.access_token}` }, timeout: TIMEOUT
    }));
  } catch (error) {
    // Never log the error itself: its request holds the client secret
    console.error('LinkedIn connect failed:', error.response?.status || error.code, error.response?.data?.error_description || error.response?.data?.message || '');
    throw problem('LinkedIn did not accept the connection. Try again; if it repeats, check the Client ID, Client Secret and redirect address.');
  }
  if (token.scope && !/w_member_social/.test(token.scope)) {
    throw problem('LinkedIn did not give permission to post. Add the "Share on LinkedIn" product to the LinkedIn app, then connect again.');
  }

  await LinkedInConnection.findOneAndUpdate({ key: 'main' }, {
    $set: {
      personId: profile.sub,
      name: profile.name || 'LinkedIn profile',
      token: encrypt(token.access_token),
      expiresAt: new Date(Date.now() + (Number(token.expires_in) || 0) * 1000),
      refused: false,
      connectedBy: user._id,
      connectedAt: new Date()
    }
  }, { upsert: true });
};

const disconnect = async (user) => {
  await assertCanManage(user);
  await LinkedInConnection.deleteOne({ key: 'main' });
};

/* ── posting ── */
const isPublicLink = (link) => /^https?:\/\//i.test(link || '') && !/^https?:\/\/(localhost|127\.|\[::1\])/i.test(link);

const buildPost = (job) => {
  const title = job.position?.title || 'New position';
  const link = isPublicLink(job.applicationLink) ? job.applicationLink : ''; // a localhost link opens for nobody else
  const deadline = job.applicationDeadline
    ? new Date(job.applicationDeadline).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Karachi' })
    : '';
  const head = [
    `We're hiring: ${title}`,
    '',
    job.department?.name && `Department: ${job.department.name}`,
    job.location?.name && `Location: ${job.location.name}`,
    `Type: ${job.employmentTypeLabel}`,
    `Experience: ${job.experienceLevelLabel}`,
    job.positionsAvailable > 1 && `Positions: ${job.positionsAvailable}`,
    deadline && `Apply by: ${deadline}`
  ].filter((l) => l === '' || l).join('\n');
  const foot = link ? `\n\nApply here: ${link}` : '';
  const room = MAX_POST_LENGTH - head.length - foot.length - 2;
  const about = String(job.description || '').replace(/<[^>]+>/g, ' ').replace(/[ \t]+/g, ' ').trim();
  const body = about.length > room ? `${about.slice(0, room - 1).trimEnd()}…` : about;
  return { title, link, text: `${head}${body ? `\n\n${body}` : ''}${foot}` };
};

/** Post a job on the connected profile. Never throws: returns { success, message, postId, postUrl }. */
const postJob = async (job) => {
  const fail = (message) => ({ success: false, message });
  try {
    const connection = await LinkedInConnection.findOne({ key: 'main' }).select('+token');
    if (!connection) return { ...fail('LinkedIn is not connected'), notConnected: true };
    if (isExpired(connection)) return fail('the LinkedIn connection has expired; connect it again, then use Post again');

    const { title, link, text } = buildPost(job);
    const response = await axios.post(`${API_URL}/ugcPosts`, {
      author: `urn:li:person:${connection.personId}`,
      lifecycleState: 'PUBLISHED',
      specificContent: {
        'com.linkedin.ugc.ShareContent': {
          shareCommentary: { text },
          shareMediaCategory: link ? 'ARTICLE' : 'NONE',
          ...(link ? { media: [{ status: 'READY', originalUrl: link, title: { text: `${title} - Apply now` } }] } : {})
        }
      },
      visibility: { 'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC' }
    }, {
      headers: { Authorization: `Bearer ${decrypt(connection.token)}`, 'X-Restli-Protocol-Version': '2.0.0' },
      timeout: TIMEOUT
    });
    const postId = response.headers['x-restli-id'] || response.data?.id;
    return { success: true, postId: postId || 'posted', postUrl: postId ? `https://www.linkedin.com/feed/update/${postId}/` : '' };
  } catch (error) {
    // Never log the error itself: its request holds the access token
    const status = error.response?.status;
    const reason = String(error.response?.data?.message || '');
    console.error('LinkedIn post failed:', status || error.code || error.message, reason);
    if (status === 401) {
      await LinkedInConnection.updateOne({ key: 'main' }, { $set: { refused: true } }).catch(() => {});
      return fail('LinkedIn no longer accepts this connection; connect it again, then use Post again');
    }
    if (status === 403) return fail('LinkedIn did not allow posting; check that the LinkedIn app has the "Share on LinkedIn" product');
    if (status === 429) return fail('LinkedIn\'s daily limit is reached; use Post again tomorrow');
    if (/duplicate/i.test(reason)) return fail('LinkedIn says the same post is already on the profile');
    if (status) return fail('LinkedIn refused the post; try Post again later');
    return fail('LinkedIn did not answer; check the profile first, and use Post again only if the job is not there');
  }
};

module.exports = { getStatus, getAuthorizationUrl, connect, disconnect, postJob, buildPost };

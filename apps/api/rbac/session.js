/**
 * Login sessions for the plant API.
 *
 * A signed, HttpOnly cookie records who logged in and until when. Nothing else in a request
 * counts as identity: attachUser deletes the x-user-* headers a client sends and fills them
 * from the users table, so the controllers that read those headers cannot be lied to.
 *
 * The role is read again on every request. Removing a user or changing a role therefore works
 * immediately; a password change does not end sessions that are already open.
 */
const crypto = require('crypto');
const db = global.pool || require('../db');

const COOKIE = 'iems_session';
const LIFETIME_MS = 12 * 60 * 60 * 1000;
const IDENTITY_HEADERS = ['x-user-id', 'x-user-name', 'x-user-role'];

const secret = process.env.AUTH_SESSION_SECRET || crypto.randomBytes(32).toString('hex');
if (!process.env.AUTH_SESSION_SECRET) {
  console.warn('[auth] AUTH_SESSION_SECRET is not set: every restart logs all users out');
}

function sign(value) {
  return crypto.createHmac('sha256', secret).update(value).digest('base64url');
}

function createToken(userId, now = Date.now()) {
  const value = `${userId}.${now + LIFETIME_MS}`;
  return `${value}.${sign(value)}`;
}

function readToken(token, now = Date.now()) {
  const match = /^(\d+)\.(\d+)\.([\w-]+)$/.exec(token || '');
  if (!match) return null;
  const [, userId, expiresAt, signature] = match;
  const given = Buffer.from(signature);
  const expected = Buffer.from(sign(`${userId}.${expiresAt}`));
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  return Number(expiresAt) > now ? Number(userId) : null;
}

function cookieOptions(req) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: req.secure || req.headers['x-forwarded-proto'] === 'https',
    path: '/',
  };
}

// No Max-Age: the browser drops the cookie when it closes, the API refuses it after 12 hours.
function startSession(req, res, userId) {
  res.cookie(COOKIE, createToken(userId), cookieOptions(req));
}

function endSession(req, res) {
  res.clearCookie(COOKIE, cookieOptions(req));
}

async function attachUser(req, res, next) {
  for (const name of IDENTITY_HEADERS) delete req.headers[name];
  req.user = null;

  const cookie = new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]*)`).exec(req.headers.cookie || '');
  const userId = readToken(cookie?.[1]);
  if (userId === null) return next();

  try {
    const { rows } = await db.query(
      `SELECT id, username, name, COALESCE(NULLIF(roles, ''), role) AS roles
       FROM public.users
       WHERE id = $1`,
      [userId]
    );
    if (rows[0]) {
      req.user = rows[0];
      req.headers['x-user-id'] = String(rows[0].id);
      req.headers['x-user-name'] = rows[0].name || rows[0].username;
      req.headers['x-user-role'] = rows[0].roles || '';
    }
  } catch (err) {
    console.error('[auth] could not load the session user:', err.message);
  }
  return next();
}

module.exports = { COOKIE, LIFETIME_MS, createToken, readToken, startSession, endSession, attachUser };

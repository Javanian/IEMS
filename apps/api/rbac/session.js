/**
 * Login sessions for the plant API.
 *
 * A signed, HttpOnly cookie records who logged in, until when, and with which password. Nothing
 * else in a request counts as identity: attachUser deletes the x-user-* headers a client sends and
 * fills them from the users table, so the controllers that read those headers cannot be lied to.
 *
 * The user is read again on every request, so removing a user, changing a role or setting a new
 * password works immediately. Logging out only clears the cookie in that browser: a copy of it
 * stays valid until it expires or the password changes.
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

// Part of the token. A new password gives another mark, which ends the sessions opened before it.
function passwordMark(user) {
  return sign(`password:${user.password_hash}`).slice(0, 16);
}

function createToken(user, now = Date.now()) {
  const value = `${user.id}.${now + LIFETIME_MS}.${passwordMark(user)}`;
  return `${value}.${sign(value)}`;
}

function readToken(token, now = Date.now()) {
  const match = /^((\d+)\.(\d+)\.([\w-]+))\.([\w-]+)$/.exec(token || '');
  if (!match) return null;
  const [, value, userId, expiresAt, mark, signature] = match;
  const given = Buffer.from(signature);
  const expected = Buffer.from(sign(value));
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  return Number(expiresAt) > now ? { userId: Number(userId), mark } : null;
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
function startSession(req, res, user) {
  res.cookie(COOKIE, createToken(user), cookieOptions(req));
}

function endSession(req, res) {
  res.clearCookie(COOKIE, cookieOptions(req));
}

async function attachUser(req, res, next) {
  for (const name of IDENTITY_HEADERS) delete req.headers[name];
  req.user = null;

  const cookie = new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]*)`).exec(req.headers.cookie || '');
  const session = readToken(cookie?.[1]);
  if (!session) return next();

  try {
    const { rows } = await db.query(
      `SELECT id, username, name, COALESCE(NULLIF(roles, ''), role) AS roles, password_hash
       FROM public.users
       WHERE id = $1`,
      [session.userId]
    );
    if (rows[0] && passwordMark(rows[0]) === session.mark) {
      const { id, username, name, roles } = rows[0];
      req.user = { id, username, name, roles };
      req.headers['x-user-id'] = String(id);
      req.headers['x-user-name'] = name || username;
      req.headers['x-user-role'] = roles || '';
    }
  } catch (err) {
    console.error('[auth] could not load the session user:', err.message);
    req.sessionUnchecked = true;
  }
  return next();
}

module.exports = { COOKIE, LIFETIME_MS, createToken, readToken, startSession, endSession, attachUser };

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

// Fixed before the modules load: the secret and the enforce switch are read once.
process.env.AUTH_SESSION_SECRET = 'test-secret';
process.env.RBAC_ENFORCE = '1';

const PASSWORD = 'correct horse';
const hash = `sha256$${crypto.createHash('sha256').update(PASSWORD).digest('hex')}`;
const users = new Map();

function resetUsers() {
  users.clear();
  users.set(1, { id: 1, username: 'admin', name: 'Admin', roles: 'administrator', password_hash: hash });
  users.set(2, { id: 2, username: 'viewer', name: 'Viewer', roles: 'user', password_hash: hash });
}

// Stands in for PostgreSQL. It answers only the statements these requests need.
const db = {
  async query(sql, params = []) {
    if (/INSERT INTO public\.users/i.test(sql)) {
      const user = { id: users.size + 1, username: params[0], name: params[0], roles: 'administrator' };
      users.set(user.id, user);
      return { rows: [user], rowCount: 1 };
    }
    if (/FROM public\.users/i.test(sql) && /WHERE id = \$1/i.test(sql)) {
      const user = users.get(Number(params[0]));
      return { rows: user ? [user] : [] };
    }
    if (/FROM public\.users/i.test(sql) && params.length) {
      return { rows: [...users.values()].filter((user) => user.username === params[0]) };
    }
    if (/FROM public\.users/i.test(sql)) return { rows: [...users.values()] };
    if (/UPDATE public\.sow_overtime_request/i.test(sql)) {
      return { rows: [{ approved_by_user_id: params[1], approved_by_name: params[2] }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  },
};
const dbPath = require.resolve('../db');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: db };

const express = require('express');
const { COOKIE, LIFETIME_MS, createToken, readToken, attachUser } = require('./session');
const rbacGuard = require('./rbacGuard');
const authRoutes = require('../routes/auth');
const sowScheduleRoutes = require('../routes/sowSchedule');

/** Starts the real middleware and routes on a free port. Without the guard this is log-only mode. */
async function start(t, { guard }) {
  resetUsers();
  const app = express();
  app.use(express.json());
  app.use(attachUser);
  if (guard) app.use(rbacGuard);
  app.use('/auth', authRoutes);
  app.use('/sow-schedule', sowScheduleRoutes);
  app.post('/dashboard/sap-staging-exclusion', (req, res) => res.json({ by: req.user.username }));
  app.post('/headers', (req, res) => res.json(req.headers));
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  t.after(() => server.close());

  return async (method, path, { body, headers = {}, cookie } = {}) => {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json(), setCookie: res.headers.get('set-cookie') };
  };
}

const NEW_ADMIN = { username: 'intruder', password: '12345', roles: 'administrator' };
const FORGED = { 'x-user-id': '1', 'x-user-name': 'Admin', 'x-user-role': 'administrator' };

async function login(call, username) {
  const res = await call('POST', '/auth/login', { body: { username, password: PASSWORD } });
  assert.equal(res.status, 200);
  return res.setCookie.split(';')[0];
}

test('a token names its user until it expires', () => {
  const now = Date.now();
  const token = createToken(7, now);
  assert.equal(readToken(token, now), 7);
  assert.equal(readToken(token, now + LIFETIME_MS - 1), 7);
  assert.equal(readToken(token, now + LIFETIME_MS), null);
});

test('a changed or unsigned token is refused', () => {
  const [, expires, signature] = createToken(7).split('.');
  assert.equal(readToken(`1.${expires}.${signature}`), null);
  assert.equal(readToken(`7.${Number(expires) + 1}.${signature}`), null);
  assert.equal(readToken(`7.${expires}.`), null);
  assert.equal(readToken(`7.${expires}`), null);
  assert.equal(readToken(''), null);
  assert.equal(readToken(undefined), null);
});

test('forged headers and a role in the body do not make an administrator', async (t) => {
  const call = await start(t, { guard: false });
  const attempts = [
    { headers: FORGED, body: NEW_ADMIN },
    { body: { ...NEW_ADMIN, requesterRole: 'administrator' } },
    { headers: FORGED, body: NEW_ADMIN, cookie: `${COOKIE}=1.9999999999999.forged` },
  ];
  for (const attempt of attempts) {
    const res = await call('POST', '/auth/users', attempt);
    assert.equal(res.status, 401);
  }
  assert.equal((await call('GET', '/auth/users', { headers: FORGED })).status, 401);
  assert.equal(users.size, 2);
});

test('an ordinary user cannot raise their own role with a header', async (t) => {
  const call = await start(t, { guard: false });
  const cookie = await login(call, 'viewer');
  const res = await call('POST', '/auth/users', { cookie, headers: FORGED, body: NEW_ADMIN });
  assert.equal(res.status, 403);
  assert.equal(users.size, 2);
});

test('an administrator who logged in can manage users', async (t) => {
  const call = await start(t, { guard: true });
  const cookie = await login(call, 'admin');
  assert.equal((await call('POST', '/auth/users', { cookie, body: NEW_ADMIN })).status, 201);
  assert.equal(users.size, 3);
});

test('the login cookie is out of reach of page scripts and other sites', async (t) => {
  const call = await start(t, { guard: false });
  const credentials = { username: 'admin', password: PASSWORD };
  const plain = await call('POST', '/auth/login', { body: credentials });
  assert.match(plain.setCookie, /HttpOnly/);
  assert.match(plain.setCookie, /SameSite=Lax/);
  assert.doesNotMatch(plain.setCookie, /Secure/);

  const https = await call('POST', '/auth/login', {
    body: credentials,
    headers: { 'x-forwarded-proto': 'https' },
  });
  assert.match(https.setCookie, /Secure/);

  const wrong = await call('POST', '/auth/login', { body: { ...credentials, password: 'no' } });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.setCookie, null);
});

test('logout clears the cookie', async (t) => {
  const call = await start(t, { guard: true });
  const cookie = await login(call, 'admin');
  const res = await call('POST', '/auth/logout', { cookie });
  assert.equal(res.status, 200);
  assert.match(res.setCookie, new RegExp(`^${COOKIE}=;.*Expires=Thu, 01 Jan 1970`));
});

test('a changed role or a deleted user takes effect on the next request', async (t) => {
  const call = await start(t, { guard: false });
  const cookie = await login(call, 'admin');
  assert.equal((await call('GET', '/auth/users', { cookie })).status, 200);
  users.get(1).roles = 'user';
  assert.equal((await call('GET', '/auth/users', { cookie })).status, 403);
  users.delete(1);
  assert.equal((await call('GET', '/auth/users', { cookie })).status, 401);
});

test('controllers that read the x-user headers see the session user, not the client', async (t) => {
  const call = await start(t, { guard: false });
  const anonymous = (await call('POST', '/headers', { headers: FORGED, body: {} })).body;
  assert.deepEqual(
    [anonymous['x-user-id'], anonymous['x-user-name'], anonymous['x-user-role']],
    [undefined, undefined, undefined]
  );

  const cookie = await login(call, 'viewer');
  const viewer = (await call('POST', '/headers', { cookie, headers: FORGED, body: {} })).body;
  assert.deepEqual(
    [viewer['x-user-id'], viewer['x-user-name'], viewer['x-user-role']],
    ['2', 'Viewer', 'user']
  );
});

test('overtime is approved by the supervisor who logged in, whatever the body says', async (t) => {
  const call = await start(t, { guard: false });
  const path = '/sow-schedule/overtime/5/approve';
  const forged = {
    headers: FORGED,
    body: { currentUser: { id: 1, name: 'Admin', roles: 'administrator' }, requesterRole: 'administrator' },
  };
  assert.equal((await call('POST', path, forged)).status, 403);
  assert.equal((await call('POST', path, { ...forged, cookie: await login(call, 'viewer') })).status, 403);

  users.get(2).roles = 'supervisor';
  const approved = await call('POST', path, { ...forged, cookie: await login(call, 'viewer') });
  assert.equal(approved.status, 200);
  assert.deepEqual(approved.body.data, { approved_by_user_id: 2, approved_by_name: 'Viewer' });
});

test('enforce mode refuses writes without a login and writes the role does not allow', async (t) => {
  const call = await start(t, { guard: true });
  const path = '/dashboard/sap-staging-exclusion';

  const anonymous = await call('POST', path, { headers: FORGED, body: {} });
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.body.reason, 'login_required');

  const viewer = await call('POST', path, { cookie: await login(call, 'viewer'), headers: FORGED, body: {} });
  assert.equal(viewer.status, 403);

  const admin = await call('POST', path, { cookie: await login(call, 'admin'), body: {} });
  assert.deepEqual([admin.status, admin.body], [200, { by: 'admin' }]);
});

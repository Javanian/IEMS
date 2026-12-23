'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const overrides = new Map(); // user id -> { feature: level }
let databaseDown = false;

const dbPath = require.resolve('../db');
require.cache[dbPath] = {
  id: dbPath,
  filename: dbPath,
  loaded: true,
  exports: {
    async query(sql, [userId]) {
      if (databaseDown) throw new Error('connection refused');
      const levels = overrides.get(userId) || {};
      return { rows: Object.entries(levels).map(([feature_id, level]) => ({ feature_id, level })) };
    },
  },
};

const FOREMAN = { id: 3, roles: 'foreman' };
const WAREHOUSE = { id: 4, roles: 'warehouse' };
const ADMIN = { id: 1, roles: 'administrator' };

/** The guard as the server loads it with this RBAC_ENFORCE value. */
function loadGuard(value) {
  if (value === undefined) delete process.env.RBAC_ENFORCE;
  else process.env.RBAC_ENFORCE = value;
  delete require.cache[require.resolve('./rbacGuard')];
  return require('./rbacGuard');
}

/** Resolves to 'passed', or to the refusal as { status, reason, error }. */
async function ask(guard, call, { user = null, body = {} } = {}) {
  const [method, path] = call.split(' ');
  let answer;
  const res = {
    status: (status) => ({ json: ({ reason, error }) => (answer = { status, reason, error }) }),
  };
  await guard({ method, path, user, body }, res, () => (answer = 'passed'));
  return answer;
}

test('writes need a login unless RBAC_ENFORCE is 0', async (t) => {
  t.mock.method(console, 'warn', () => {});
  for (const value of [undefined, '', '1', 'false']) {
    const answer = await ask(loadGuard(value), 'PUT /timesheet/validation');
    assert.equal(answer.status, 401, `RBAC_ENFORCE=${value}`);
    assert.equal(answer.reason, 'login_required');
  }
});

test('RBAC_ENFORCE=0 lets writes through and logs what it would have refused', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const guard = loadGuard('0');
  assert.equal(await ask(guard, 'PUT /timesheet/validation'), 'passed');
  assert.equal(await ask(guard, 'PUT /timesheet/validation', { user: WAREHOUSE }), 'passed');
  const lines = warn.mock.calls.map((c) => c.arguments[0]);
  assert.match(lines[0], /would-deny PUT \/timesheet\/validation .*no login/);
  assert.match(lines[1], /would-deny PUT \/timesheet\/validation .*role=warehouse user=4/);
});

test('a role can write what its row in the role table allows, and nothing else', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const guard = loadGuard();
  assert.equal(await ask(guard, 'PUT /timesheet/validation', { user: FOREMAN }), 'passed');
  assert.equal(await ask(guard, 'PUT /config/rules', { user: ADMIN }), 'passed');

  const refused = await ask(guard, 'PUT /timesheet/validation', { user: WAREHOUSE });
  assert.equal(refused.status, 403);
  assert.equal(refused.reason, 'insufficient_permission');
  assert.match(refused.error, /Timesheet Validation/);
  assert.equal((await ask(guard, 'PUT /config/rules', { user: FOREMAN })).status, 403);
});

test('a permission set for one user wins over the role', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const guard = loadGuard();
  overrides.set(3, { timesheet_validation: 'read_only', bay_scheduling: 'full_access' });
  t.after(() => overrides.clear());
  assert.equal((await ask(guard, 'PUT /timesheet/validation', { user: FOREMAN })).status, 403);
  assert.equal(await ask(guard, 'POST /ms-project/bay-schedules', { user: FOREMAN }), 'passed');
});

test('terminals and wall screens write without a login', async () => {
  const guard = loadGuard();
  const open = [
    'POST /auth/login',
    'POST /timesheet',
    'POST /timesheet/',
    'PUT /timesheet/checkoutid',
    'PUT /usernfc/update',
    'PUT /usernfc/mode/1001',
    'PUT /sow/finish',
    'POST /process-control',
    'POST /process-control/items',
    'PUT /process-control/items/9',
    'PATCH /process-control/validate/9',
    'POST /consumable/request',
    'POST /tools/reservations',
    'POST /tools/handovers',
    'PATCH /tools/handovers/9/accept',
    'PATCH /tools/handovers/9/reject',
    'POST /dashboard/refresh-order-matviews',
    'POST /ews/notifications/9/played',
    'POST /kanban/refresh',
    'POST /device-heartbeat',
  ];
  for (const call of open) assert.equal(await ask(guard, call), 'passed', call);
});

test('a terminal can add a note to a timesheet but not change its hours', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const guard = loadGuard();
  const patch = (body, user) => ask(guard, 'PATCH /timesheet/12', { body, user });
  assert.equal(await patch({ note: 'waiting for the crane' }), 'passed');
  assert.equal((await patch({ note: 'x', hour_checkout: '17:00' })).status, 401);
  assert.equal((await patch({ state_flag: 5 })).status, 401);
  assert.equal(await patch({ hour_checkout: '17:00' }, FOREMAN), 'passed');
});

test('a write route without a rule is refused, even for an administrator', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const answer = await ask(loadGuard(), 'POST /something/new', { user: ADMIN });
  assert.deepEqual([answer.status, answer.reason], [403, 'unmapped_write']);
});

test('a write is refused when the permissions cannot be read', async (t) => {
  const error = t.mock.method(console, 'error', () => {});
  databaseDown = true;
  t.after(() => (databaseDown = false));
  const answer = await ask(loadGuard(), 'PUT /timesheet/validation', { user: ADMIN });
  assert.equal(answer.status, 503);
  assert.match(error.mock.calls[0].arguments.join(' '), /connection refused/);
});

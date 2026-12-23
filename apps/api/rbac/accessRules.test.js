'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// The routes are only listed here, never called, so no database is needed.
const dbPath = require.resolve('../db');
require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: {} };
global.pool = {};

const { MANIFEST, ALLOWLIST } = require('./manifest');
const { FEATURE_IDS } = require('./features');
const { ROLES, resolveLevel } = require('./permissionMatrix');
const { _test } = require('./rbacGuard');

const WRITES = new Set(['post', 'put', 'patch', 'delete']);

/** Every write route that server.js mounts, as { method, path }. */
function mountedWrites() {
  const server = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
  const mounts = [...server.matchAll(/app\.use\('([^']+)', require\('(\.\/routes\/[^']+)'\)\)/g)];
  return mounts.flatMap(([, prefix, file]) =>
    require(path.join(__dirname, '..', file))
      .stack.filter((layer) => layer.route)
      .flatMap(({ route }) =>
        Object.keys(route.methods)
          .filter((method) => WRITES.has(method))
          .map((method) => ({
            method: method.toUpperCase(),
            path: `${prefix}${route.path}`.replace(/\/$/, '').replace(/:\w+/g, 'x'),
          }))
      )
  );
}

const isOpen = ({ method, path: url }) => _test.allowHit(method, url, { anyField: 1 });
const ruleFor = ({ method, path: url }) => _test.manifestHit(method, url);

test('every write route is open on purpose or belongs to a feature', () => {
  const writes = mountedWrites();
  assert.ok(writes.length > 150, `found only ${writes.length} write routes`);
  const missing = writes.filter((write) => !isOpen(write) && !ruleFor(write));
  assert.deepEqual(missing, []);
});

test('no rule is left over from a route that is gone or open to everyone', () => {
  const writes = mountedWrites();
  const name = (rule) => `${rule.m} ${rule.p}`;
  const used = new Set(writes.filter((write) => !isOpen(write)).map((write) => name(ruleFor(write))));
  assert.deepEqual(MANIFEST.map(name).filter((rule) => !used.has(rule)), []);

  const mounted = new Set(writes.map((write) => `${write.method} ${write.path}`));
  const open = ALLOWLIST.map((rule) => name(rule).replace(/:\w+/g, 'x'));
  assert.deepEqual(open.filter((rule) => !mounted.has(rule)), []);
});

test('the API and the web app know the same features and give each role the same level', async () => {
  const web = await import('../../web/src/rbac/permissionMatrix.js');
  const { FEATURES } = await import('../../web/src/rbac/featureRegistry.js');
  assert.deepEqual([...FEATURE_IDS].sort(), Object.keys(FEATURES).sort());
  assert.deepEqual([...new Set(MANIFEST.map((rule) => rule.f))].filter((f) => !FEATURE_IDS.includes(f)), []);
  assert.deepEqual(ROLES, web.ROLES);
  const levels = (resolve) => ROLES.flatMap((r) => FEATURE_IDS.map((f) => `${r} ${f} ${resolve(r, f)}`));
  assert.deepEqual(levels(resolveLevel), levels(web.resolveLevel));
});

test('a foreman may approve a consumable request, the first step the controller expects', () => {
  assert.equal(resolveLevel('foreman', 'consumable_control'), 'full_access');
  assert.equal(resolveLevel('warehouse', 'consumable_control'), 'full_access');
});

test('only an administrator reaches the rules that decide which hours go to SAP', () => {
  const others = ROLES.filter((role) => role !== 'administrator');
  assert.deepEqual(others.map((role) => resolveLevel(role, 'config_rules')), others.map(() => 'no_access'));
});

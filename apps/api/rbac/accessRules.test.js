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

test('every write route has one rule: a feature that needs a login, or a place on the open list', () => {
  const writes = mountedWrites();
  assert.ok(writes.length > 150, `found only ${writes.length} write routes`);
  for (const { method, path: url } of writes) {
    const open = _test.allowHit(method, url, {});
    const conditional = open && !_test.allowHit(method, url, { anything: 1 });
    const mapped = Boolean(_test.manifestHit(method, url));
    assert.equal(mapped, !open || conditional, `${method} ${url}: open=${open} mapped=${mapped}`);
  }
});

test('no rule is left over from a route that no longer exists', () => {
  const writes = mountedWrites();
  const used = new Set(writes.map(({ method, path: url }) => _test.manifestHit(method, url)?.p));
  assert.deepEqual(MANIFEST.filter((rule) => !used.has(rule.p)).map((rule) => `${rule.m} ${rule.p}`), []);
  const unused = ALLOWLIST.filter(
    (rule) => !writes.some((w) => w.method === rule.m && w.path === rule.p.replace(/:\w+/g, 'x'))
  );
  assert.deepEqual(unused.map((rule) => `${rule.m} ${rule.p}`), []);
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

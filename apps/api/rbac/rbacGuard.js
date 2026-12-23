/**
 * Refuses a write unless it is on the open list, or the user who logged in has the feature.
 * RBAC_ENFORCE=0 lets everything through and only logs what would have been refused.
 */
const { MANIFEST, ALLOWLIST } = require('./manifest');
const { FEATURES } = require('./features');
const { isAllowed } = require('./effective');

const ENFORCE = process.env.RBAC_ENFORCE !== '0';
const LABELS = Object.fromEntries(FEATURES.map((f) => [f.id, f.label]));

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function compile(entry) {
  const parts = String(entry.p).split('/').filter(Boolean);
  const staticCount = parts.filter((s) => !s.startsWith(':')).length;
  const body = parts.map((s) => (s.startsWith(':') ? '[^/]+' : escapeRegex(s))).join('/');
  return { ...entry, re: new RegExp(`^/${body}/?$`), staticCount, segs: parts.length };
}

function bySpecificity(a, b) {
  return b.staticCount - a.staticCount || b.segs - a.segs || b.p.length - a.p.length;
}

const MANIFEST_C = MANIFEST.map(compile).sort(bySpecificity);
const ALLOW_C = ALLOWLIST.map(compile).sort(bySpecificity);

function allowHit(method, path, body) {
  return ALLOW_C.some(
    (e) =>
      e.m === method &&
      e.re.test(path) &&
      (!e.only || Object.keys(body || {}).every((field) => e.only.includes(field)))
  );
}
function manifestHit(method, path) {
  return MANIFEST_C.find((e) => e.m === method && e.re.test(path)) || null;
}

function warn(msg) {
  console.warn(`[RBAC]${ENFORCE ? '' : ' would-deny'} ${msg}`);
}
function decide(res, next, status, info) {
  return ENFORCE ? res.status(status).json(info) : next();
}

module.exports = async function rbacGuard(req, res, next) {
  const method = String(req.method || '').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return next();

  const path = req.path;
  if (allowHit(method, path, req.body)) return next();

  const hit = manifestHit(method, path);
  if (!hit) {
    warn(`UNMAPPED ${method} ${path}`);
    return decide(res, next, 403, {
      error: 'This route has no access rule yet.',
      reason: 'unmapped_write',
    });
  }

  if (req.sessionUnchecked) {
    return decide(res, next, 503, { error: 'Could not check who is logged in. Try again.' });
  }

  if (!req.user) {
    warn(`${method} ${path} feature=${hit.f} action=${hit.a} no login`);
    return decide(res, next, 401, {
      error: 'Log in to make this change.',
      reason: 'login_required',
      feature: hit.f,
    });
  }

  try {
    const { id: userId, roles: role } = req.user;
    if (await isAllowed(userId, role, hit.f, hit.a)) return next();
    warn(
      `${method} ${path} feature=${hit.f} action=${hit.a} role=${role || '-'} user=${userId || '-'}`
    );
    return decide(res, next, 403, {
      error: `Your account cannot change ${LABELS[hit.f]}. Ask an administrator for access.`,
      reason: 'insufficient_permission',
      feature: hit.f,
    });
  } catch (err) {
    console.error('[RBAC] check error:', err.message);
    return decide(res, next, 503, { error: 'Could not check your access. Try again.' });
  }
};

module.exports.ENFORCE = ENFORCE;
module.exports._test = { manifestHit, allowHit };

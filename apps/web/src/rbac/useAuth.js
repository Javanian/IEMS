import { normalizeRole } from './permissionMatrix';

const API_BASE = import.meta.env.VITE_API_URL || '/api';

/**
 * Makes this tab follow the login that the API knows. All tabs share the login cookie and it stays
 * after a tab is closed. Without this, a tab can look logged out while the API saves changes under
 * the name of whoever used the browser before.
 */
export async function syncLogin() {
  let login;
  try {
    const signal = AbortSignal.timeout(5000); // The page is not drawn before this is done.
    const response = await fetch(`${API_BASE}/auth/me/permissions`, { signal });
    if (!response.ok) return;
    login = await response.json();
  } catch {
    return; // The API cannot tell: leave the tab as it is.
  }

  const { user, permissions } = login;
  if (user) {
    sessionStorage.setItem('isVerified', 'true');
    sessionStorage.setItem('authUser', JSON.stringify(user));
    sessionStorage.setItem('authPermissions', JSON.stringify(permissions));
  } else {
    for (const key of ['isVerified', 'authUser', 'authPermissions']) sessionStorage.removeItem(key);
  }
}

export function readAuthUser() {
  try {
    return JSON.parse(sessionStorage.getItem('authUser') || 'null');
  } catch {
    return null;
  }
}

export function getRole() {
  return normalizeRole(readAuthUser()?.roles);
}

export function readAuthPermissions() {
  try {
    return JSON.parse(sessionStorage.getItem('authPermissions') || 'null');
  } catch {
    return null;
  }
}

export function isAuthenticated() {
  return sessionStorage.getItem('isVerified') === 'true';
}

export function authHeaders() {
  const user = readAuthUser();
  if (!user) return {};
  return {
    'x-user-id': user.id != null ? String(user.id) : '',
    'x-user-name': user.name || user.username || '',
    'x-user-role': user.roles || user.role || '',
  };
}

export function useAuth() {
  const user = readAuthUser();
  return {
    user,
    role: normalizeRole(user?.roles),
    isAuthenticated: isAuthenticated(),
  };
}

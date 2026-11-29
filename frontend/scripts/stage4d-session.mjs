// Main acceptance guard. Never inspect request bodies, headers, cookies or login responses.
const reads = /^\/api\/(?:auth\/me|health(?:\/db)?|tickets(?:\/(?:\d+|assignees))?|knowledge(?:\/\d+)?|users|notifications)$/;
const posts = new Set(['/api/auth/login', '/api/rag/ask']);
const roles = new Set(['EMPLOYEE', 'IT', 'ADMIN']);

export function allowedApi(method, url, apiOrigin) {
  const u = new URL(url);
  if (u.origin !== apiOrigin || u.username || u.password) return false;
  if (method === 'OPTIONS') return reads.test(u.pathname) || posts.has(u.pathname);
  if (['GET', 'HEAD'].includes(method)) return reads.test(u.pathname);
  return method === 'POST' && posts.has(u.pathname);
}

export function observeSession(context, apiOrigin, changed = () => {}) {
  const state = { phase: 'WAITING_LOGIN', role: null, requests: [] };
  const pending = new WeakMap();
  const record = request => {
    const u = new URL(request.url());
    if (u.origin !== apiOrigin || !u.pathname.startsWith('/api/')) return null;
    // Path only: no query strings, headers, bodies, error messages or response payloads.
    const item = { method: request.method(), path: u.pathname, status: null, role: null };
    pending.set(request, item); state.requests.push(item);
    if (item.method === 'POST' && item.path === '/api/auth/login') {
      state.phase = 'AUTHENTICATING'; state.role = null;
    }
    changed(state); return item;
  };
  context.on('request', record);
  context.on('requestfailed', request => {
    const item = pending.get(request);
    if (item && ['/api/auth/login', '/api/auth/me'].includes(item.path)) {
      state.phase = 'AUTH_TRANSPORT_FAILED'; state.role = null;
    }
    if (item) changed(state);
  });
  context.on('response', async response => {
    const item = pending.get(response.request());
    if (!item) return;
    item.status = response.status();
    if (item.method === 'POST' && item.path === '/api/auth/login') {
      // The login body contains a JWT. Deliberately never read it here.
      state.phase = item.status === 200 ? 'WAITING_AUTH_ME' : 'LOGIN_REJECTED';
    }
    if (item.method === 'GET' && item.path === '/api/auth/me') {
      let role = null;
      if (item.status === 200) {
        try { const body = await response.json(); if (roles.has(body?.user?.role)) role = body.user.role; } catch {}
      }
      item.role = role; state.role = role;
      state.phase = role ? 'SESSION_VERIFIED' : 'SESSION_NOT_VERIFIED';
    }
    changed(state);
  });
  return state;
}

export async function guardContext(context, { webOrigin, apiOrigin, blocked = () => {} }) {
  await context.route('**/*', route => {
    const request = route.request(), u = new URL(request.url()), method = request.method();
    if (allowedApi(method, u.href, apiOrigin)) return route.continue();
    if (u.origin === webOrigin && !u.pathname.startsWith('/api/') && ['GET', 'HEAD'].includes(method)) return route.continue();
    blocked({ method, path: u.pathname, status: null, role: null });
    return route.abort('blockedbyclient');
  });
}

export async function readApi(page, apiOrigin, endpoint) {
  const url = apiOrigin + '/api' + endpoint;
  if (!allowedApi('GET', url, apiOrigin)) throw new Error('READ_ENDPOINT_NOT_APPROVED');
  return page.evaluate(async url => {
    const value = sessionStorage.getItem('it_support_token');
    if (!value) return { status: 0 };
    const response = await fetch(url, { headers: { Authorization: 'Bearer ' + value }, signal: AbortSignal.timeout(20000) });
    return { status: response.status, body: await response.json() };
  }, url);
}

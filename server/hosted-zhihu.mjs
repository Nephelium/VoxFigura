import http from 'node:http';
import { handleContestRequest } from './contest-routes.mjs';
import { sendJson } from './proxy.mjs';
import { hasAuthorizedOAuthSession } from './zhihu-oauth.mjs';

// Public website surface. The desktop engine, file access, encoding and local
// credentials belong to the local application, outside of this HTTP service.
process.env.VOCALCUT_DISABLE_LOCAL_ZHIHU_CLI = '1';
const DEFAULT_ORIGINS = 'https://www.phonetictoolbox.com,https://phonetictoolbox.com';
const allowedOrigins = new Set(
  (process.env.HOSTED_ORIGINS || DEFAULT_ORIGINS)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);
const defaultOrigin = allowedOrigins.values().next().value || 'https://www.phonetictoolbox.com';
const routes = new Map([
  ['search', ['GET']], ['profile', ['GET']], ['random', ['GET', 'POST']],
  ['hot', ['GET']], ['recommendations', ['GET']], ['answers', ['GET']],
  ['content-detail', ['GET']], ['zhida', ['POST']], ['quota', ['GET']],
  ['oauth/status', ['GET']], ['oauth/login', ['GET']], ['oauth/callback', ['GET']],
  ['oauth/logout', ['POST']], ['oauth/user-data', ['GET']],
]);
// Explicit allowlist of routes that may use the hosted server Access Secret for an OAuth-authenticated user.
// Excludes `quota` (server secret telemetry) and `zhida` (requires caller's personal BYOK Access Secret).
const oauthServerEligibleRoutes = new Set([
  'search', 'random', 'hot', 'recommendations', 'answers', 'content-detail',
]);

function extractZhihuRouteName(pathname) {
  for (const prefix of ['/voxfigura/app/api/zhihu/', '/api/zhihu/']) {
    if (pathname.startsWith(prefix)) return pathname.slice(prefix.length);
  }
  return null;
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (!req.url || !req.url.startsWith('/') || req.url.startsWith('//')) {
      return sendJson(res, 400, { ok: false, code: 'BAD_REQUEST' });
    }
    const url = new URL(req.url, defaultOrigin);
    if (req.method === 'GET' && (url.pathname === '/healthz' || url.pathname === '/api/zhihu/health' || url.pathname === '/voxfigura/app/api/zhihu/health')) {
      return sendJson(res, 200, { ok: true, service: 'voxfigura-hosted-zhihu' });
    }
    const name = extractZhihuRouteName(url.pathname);
    if (name === null || !routes.get(name)?.includes(req.method)) {
      return sendJson(res, 404, { ok: false, code: 'NOT_FOUND' });
    }
    const reqOrigin = req.headers.origin;
    const fetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
    const fetchMode = String(req.headers['sec-fetch-mode'] || '').trim().toLowerCase();
    const fetchDest = String(req.headers['sec-fetch-dest'] || '').trim().toLowerCase();
    const isTopLevelNav = (!fetchMode || fetchMode === 'navigate') && (!fetchDest || fetchDest === 'document');
    let trustedCrossSiteLoginReferer = false;
    if (name === 'oauth/login' && fetchSite === 'cross-site') {
      const rawRef = String(req.headers.referer || '').trim();
      if (rawRef) {
        try {
          const refOrigin = new URL(rawRef).origin;
          const refHost = new URL(rawRef).hostname.toLowerCase();
          trustedCrossSiteLoginReferer =
            allowedOrigins.has(refOrigin) ||
            refHost.endsWith('.github.io') ||
            refHost === 'localhost' ||
            refHost === '127.0.0.1';
        } catch {
          trustedCrossSiteLoginReferer = false;
        }
      }
    }
    // Exempt OAuth top-level document navigations: callback from Zhihu, and login only from trusted frontend referers when cross-site.
    const isOAuthNavigation =
      req.method === 'GET' &&
      isTopLevelNav &&
      (name === 'oauth/callback' || (name === 'oauth/login' && (fetchSite !== 'cross-site' || trustedCrossSiteLoginReferer)));
    const isOAuthRoute = name.startsWith('oauth/');
    if (
      (reqOrigin && !allowedOrigins.has(reqOrigin)) ||
      (!isOAuthNavigation && fetchSite === 'cross-site')
    ) {
      return sendJson(res, 403, { ok: false, code: 'ORIGIN_DENIED' });
    }
    if (req.method === 'POST') {
      const ct = (req.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase();
      if (ct !== 'application/json') {
        return sendJson(res, 415, { ok: false, code: 'UNSUPPORTED_MEDIA_TYPE' });
      }
    }
    const hasOAuthWithServerSecret = hasAuthorizedOAuthSession(req) && Boolean(String(process.env.ZHIHU_ACCESS_SECRET || '').trim());
    const allowServerSecretViaOAuth = hasOAuthWithServerSecret && oauthServerEligibleRoutes.has(name);
    if (name !== 'profile' && !isOAuthRoute && !allowServerSecretViaOAuth && !req.headers['x-zhihu-byok-secret']?.trim()) {
      return sendJson(res, name === 'zhida' ? 401 : 200, { ok: false, code: 'NO_SECRET', hint: '请先填写本人的知乎 Access Secret。' });
    }
    if (url.pathname.startsWith('/voxfigura/app/api/zhihu/')) {
      url.pathname = '/api/zhihu/' + name;
    }
    const handled = await handleContestRequest(req, res, url);
    if (handled === false && !res.headersSent) {
      return sendJson(res, 404, { ok: false, code: 'NOT_FOUND' });
    }
  } catch {
    if (!res.headersSent) sendJson(res, 502, { ok: false, code: 'UPSTREAM_UNAVAILABLE' });
    else res.end();
  }
});
server.requestTimeout = 100000;
server.listen(26763, '127.0.0.1');

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
  });
}

import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { handleContestRequest } from './contest-routes.mjs';
import { handleAiChat, handleAiStatus, sendJson } from './proxy.mjs';
import { hasAuthorizedOAuthSession } from './zhihu-oauth.mjs';

// Public website surface. The desktop engine, file access, encoding and local
// credentials belong to the local application, outside of this HTTP service.
process.env.VOCALCUT_DISABLE_LOCAL_ZHIHU_CLI = '1';
const DEFAULT_ORIGINS = 'https://www.phonetictoolbox.com,https://phonetictoolbox.com';

const zhihuRoutes = new Map([
  ['search', ['GET']], ['profile', ['GET']], ['random', ['GET', 'POST']],
  ['hot', ['GET']], ['recommendations', ['GET']], ['answers', ['GET']],
  ['content-detail', ['GET']], ['zhida', ['POST']], ['quota', ['GET']],
  ['oauth/status', ['GET']], ['oauth/login', ['GET']], ['oauth/callback', ['GET']],
  ['oauth/logout', ['POST']], ['oauth/user-data', ['GET']],
  ['ai-status', ['GET']], ['ai-chat', ['POST']],
]);

// Public read/chat routes that may directly use the hosted server Access Secret without login,
// guarded by per-IP daily quotas (default: 50 searches/day, 5 Zhida chats/day).
const publicServerEligibleRoutes = new Set([
  'search', 'random', 'hot', 'answers', 'zhida',
]);

// User-scoped routes that require an OAuth-authenticated visitor session (or personal BYOK secret)
// so anonymous traffic can never read the server owner's private Zhihu data.
const oauthServerEligibleRoutes = new Set([
  'recommendations', 'content-detail',
]);

function readAllowedOrigins() {
  return new Set(
    (process.env.HOSTED_ORIGINS || DEFAULT_ORIGINS)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

function extractZhihuRouteName(pathname) {
  for (const prefix of ['/voxfigura/app/api/zhihu/', '/api/zhihu/']) {
    if (pathname.startsWith(prefix)) return pathname.slice(prefix.length);
  }
  return null;
}

function extractAiRouteName(pathname) {
  for (const prefix of ['/voxfigura/app/api/ai/', '/api/ai/']) {
    if (pathname.startsWith(prefix)) return pathname.slice(prefix.length);
  }
  return null;
}

export function createHostedServer() {
  const server = http.createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!req.url || !req.url.startsWith('/') || req.url.startsWith('//')) {
        return sendJson(res, 400, { ok: false, code: 'BAD_REQUEST' });
      }
      const allowedOrigins = readAllowedOrigins();
      const defaultOrigin = allowedOrigins.values().next().value || 'https://www.phonetictoolbox.com';
      const url = new URL(req.url, defaultOrigin);
      if (
        req.method === 'GET' &&
        (url.pathname === '/healthz' ||
          url.pathname === '/api/zhihu/health' ||
          url.pathname === '/voxfigura/app/api/zhihu/health' ||
          url.pathname === '/api/ai/health' ||
          url.pathname === '/voxfigura/app/api/ai/health')
      ) {
        return sendJson(res, 200, { ok: true, service: 'voxfigura-hosted-zhihu' });
      }

      const aiName = extractAiRouteName(url.pathname);
      const zhihuName = aiName === null ? extractZhihuRouteName(url.pathname) : null;

      let routeKind = null;
      let routeName = null;
      if (aiName !== null && ((aiName === 'status' && req.method === 'GET') || (aiName === 'chat' && req.method === 'POST'))) {
        routeKind = 'ai';
        routeName = aiName;
      } else if (zhihuName !== null && zhihuRoutes.get(zhihuName)?.includes(req.method)) {
        if (zhihuName === 'ai-status') {
          routeKind = 'ai';
          routeName = 'status';
        } else if (zhihuName === 'ai-chat') {
          routeKind = 'ai';
          routeName = 'chat';
        } else {
          routeKind = 'zhihu';
          routeName = zhihuName;
        }
      } else {
        return sendJson(res, 404, { ok: false, code: 'NOT_FOUND' });
      }

      const reqOrigin = req.headers.origin;
      const fetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
      const fetchMode = String(req.headers['sec-fetch-mode'] || '').trim().toLowerCase();
      const fetchDest = String(req.headers['sec-fetch-dest'] || '').trim().toLowerCase();
      const isTopLevelNav = (!fetchMode || fetchMode === 'navigate') && (!fetchDest || fetchDest === 'document');
      let trustedCrossSiteLoginReferer = false;
      if (routeKind === 'zhihu' && routeName === 'oauth/login' && fetchSite === 'cross-site') {
        const rawRef = String(req.headers.referer || '').trim();
        if (rawRef) {
          try {
            const refOrigin = new URL(rawRef).origin;
            const refHost = new URL(rawRef).hostname.toLowerCase();
            trustedCrossSiteLoginReferer =
              allowedOrigins.has(refOrigin) ||
              refOrigin === 'https://nephelium.github.io' ||
              refHost === 'localhost' ||
              refHost === '127.0.0.1';
          } catch {
            trustedCrossSiteLoginReferer = false;
          }
        }
      }
      // Exempt OAuth top-level document navigations: callback from Zhihu, and login only from trusted frontend referers when cross-site.
      const isOAuthNavigation =
        routeKind === 'zhihu' &&
        req.method === 'GET' &&
        isTopLevelNav &&
        (routeName === 'oauth/callback' ||
          (routeName === 'oauth/login' && (fetchSite !== 'cross-site' || trustedCrossSiteLoginReferer)));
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

      if (routeKind === 'ai') {
        if (routeName === 'status') {
          return await handleAiStatus(req, res, { trustProxy: true });
        }
        return await handleAiChat(req, res, { trustProxy: true, allowLocalEndpoint: false });
      }

      const isOAuthRoute = routeName.startsWith('oauth/');
      const hasServerSecret = Boolean(String(process.env.ZHIHU_ACCESS_SECRET || '').trim());
      const allowServerSecretPublic = hasServerSecret && publicServerEligibleRoutes.has(routeName);
      const allowServerSecretViaOAuth =
        hasServerSecret && hasAuthorizedOAuthSession(req) && oauthServerEligibleRoutes.has(routeName);
      if (
        routeName !== 'profile' &&
        !isOAuthRoute &&
        !allowServerSecretPublic &&
        !allowServerSecretViaOAuth &&
        !req.headers['x-zhihu-byok-secret']?.trim()
      ) {
        return sendJson(res, routeName === 'zhida' ? 401 : 200, {
          ok: false,
          code: 'NO_SECRET',
          hint: '请先填写本人的知乎 Access Secret。',
        });
      }
      if (url.pathname.startsWith('/voxfigura/app/api/zhihu/')) {
        url.pathname = '/api/zhihu/' + routeName;
      }
      const handled = await handleContestRequest(req, res, url, { trustProxy: true });
      if (handled === false && !res.headersSent) {
        return sendJson(res, 404, { ok: false, code: 'NOT_FOUND' });
      }
    } catch {
      if (!res.headersSent) sendJson(res, 502, { ok: false, code: 'UPSTREAM_UNAVAILABLE' });
      else res.end();
    }
  });
  server.requestTimeout = 100000;
  return server;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const server = createHostedServer();
  const listenPort = Number(process.env.PORT || 26763);
  server.listen(listenPort, '127.0.0.1');
  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.on(sig, () => {
      server.close(() => process.exit(0));
    });
  }
}

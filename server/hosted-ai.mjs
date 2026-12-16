import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { handleAiChat, handleAiStatus, sendJson } from './proxy.mjs';

// Public website AI relay surface. The desktop engine, file access, and encoding
// belong to the local application, outside of this HTTP service.
const DEFAULT_ORIGINS = 'https://www.phonetictoolbox.com,https://phonetictoolbox.com';

function readAllowedOrigins() {
  return new Set(
    (process.env.HOSTED_ORIGINS || DEFAULT_ORIGINS)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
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
          url.pathname === '/api/ai/health' ||
          url.pathname === '/voxfigura/app/api/ai/health')
      ) {
        return sendJson(res, 200, { ok: true, service: 'voxfigura-hosted-ai' });
      }

      const aiName = extractAiRouteName(url.pathname);
      if (aiName === null || !((aiName === 'status' && req.method === 'GET') || (aiName === 'chat' && req.method === 'POST'))) {
        return sendJson(res, 404, { ok: false, code: 'NOT_FOUND' });
      }

      const reqOrigin = req.headers.origin;
      const fetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
      if (
        (reqOrigin && !allowedOrigins.has(reqOrigin)) ||
        fetchSite === 'cross-site'
      ) {
        return sendJson(res, 403, { ok: false, code: 'ORIGIN_DENIED' });
      }
      if (req.method === 'POST') {
        const ct = (req.headers['content-type'] || '').split(';', 1)[0].trim().toLowerCase();
        if (ct !== 'application/json') {
          return sendJson(res, 415, { ok: false, code: 'UNSUPPORTED_MEDIA_TYPE' });
        }
      }

      if (aiName === 'status') {
        return await handleAiStatus(req, res, { trustProxy: true });
      }
      return await handleAiChat(req, res, { trustProxy: true, allowLocalEndpoint: false });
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

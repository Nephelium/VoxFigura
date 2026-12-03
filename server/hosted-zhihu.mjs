import http from 'node:http';
import { handleContestRequest } from './contest-routes.mjs';
import { sendJson } from './proxy.mjs';

// Public website surface. The desktop engine, file access, encoding and local
// credentials belong to the local application, outside of this HTTP service.
const origin = 'https://www.phonetictoolbox.com';
const routes = new Map([
  ['search', ['GET']], ['profile', ['GET']], ['random', ['GET', 'POST']],
  ['hot', ['GET']], ['recommendations', ['GET']], ['answers', ['GET']],
  ['content-detail', ['GET']], ['zhida', ['POST']], ['quota', ['GET']],
]);

const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const url = new URL(req.url, origin);
    const name = url.pathname.slice('/api/zhihu/'.length);
    if (!url.pathname.startsWith('/api/zhihu/') || !routes.get(name)?.includes(req.method)) {
      return sendJson(res, 404, { ok: false, code: 'NOT_FOUND' });
    }
    if ((req.headers.origin && req.headers.origin !== origin) || req.headers['sec-fetch-site'] === 'cross-site') {
      return sendJson(res, 403, { ok: false, code: 'ORIGIN_DENIED' });
    }
    if (name !== 'profile' && !req.headers['x-zhihu-byok-secret']?.trim()) {
      return sendJson(res, name === 'zhida' ? 401 : 200, { ok: false, code: 'NO_SECRET', hint: '请先填写本人的知乎 Access Secret。' });
    }
    await handleContestRequest(req, res, url);
  } catch {
    if (!res.headersSent) sendJson(res, 502, { ok: false, code: 'UPSTREAM_UNAVAILABLE' });
    else res.end();
  }
});
server.requestTimeout = 100000;
server.listen(26763, '127.0.0.1');

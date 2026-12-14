import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error The Node server modules ship as untyped ESM.
import { createProxyServer } from '../server/proxy.mjs';
// @ts-expect-error The Node server modules ship as untyped ESM.
import { handleContestRequest } from '../server/contest-routes.mjs';

const activeServers: http.Server[] = [];
const originalEnv = { ...process.env };
const originalFetch = globalThis.fetch;

async function startOAuthTestServer(): Promise<{ port: number }> {
  const server = createProxyServer(handleContestRequest);
  activeServers.push(server);
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind ephemeral test port');
  return { port: addr.port };
}

function rawHttp(
  port: number,
  {
    method = 'GET',
    path,
    headers = {},
    body,
  }: {
    method?: string;
    path: string;
    headers?: Record<string, string>;
    body?: string;
  },
): Promise<{ status: number; headers: http.IncomingHttpHeaders; json: any; text: string }> {
  return new Promise((resolveReq, rejectReq) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path,
        headers: { Host: `127.0.0.1:${port}`, ...headers },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json: any = null;
          try {
            json = JSON.parse(text);
          } catch {
            // Non-JSON (e.g., 302 redirect)
          }
          resolveReq({ status: res.statusCode ?? 0, headers: res.headers, json, text });
        });
      },
    );
    req.on('error', rejectReq);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function extractCookiePair(setCookie: string | string[] | undefined, name = 'voxfigura_zhihu_sid'): string {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const match = list.find((item) => item.startsWith(`${name}=`));
  return match ? match.split(';', 1)[0] : '';
}

afterEach(async () => {
  vi.restoreAllMocks();
  globalThis.fetch = originalFetch;
  for (const key of [
    'ZHIHU_OAUTH_APP_ID',
    'ZHIHU_OAUTH_APP_KEY',
    'ZHIHU_OAUTH_REDIRECT_URI',
    'ZHIHU_OAUTH_POST_LOGIN_URL',
    'ZHIHU_OAUTH_COOKIE_PATH',
    'ZHIHU_OAUTH_REQUIRE_STATE',
    'ZHIHU_ACCESS_SECRET',
  ]) {
    if (originalEnv[key] === undefined) delete process.env[key];
    else process.env[key] = originalEnv[key];
  }
  while (activeServers.length) {
    const srv = activeServers.pop()!;
    await new Promise<void>((resolveClose) => srv.close(() => resolveClose()));
  }
});

describe('Zhihu Hackathon OAuth routes', () => {
  it('reports configured: false on /api/zhihu/oauth/status when env vars are unset', async () => {
    delete process.env.ZHIHU_OAUTH_APP_ID;
    delete process.env.ZHIHU_OAUTH_APP_KEY;
    delete process.env.ZHIHU_OAUTH_REDIRECT_URI;
    const { port } = await startOAuthTestServer();

    const status = await rawHttp(port, { path: '/api/zhihu/oauth/status' });
    expect(status.status).toBe(200);
    expect(status.json).toMatchObject({
      ok: true,
      configured: false,
      authorized: false,
    });

    const loginJson = await rawHttp(port, { path: '/api/zhihu/oauth/login?format=json' });
    expect(loginJson.status).toBe(503);
    expect(loginJson.json?.code).toBe('OAUTH_NOT_CONFIGURED');
  });

  it('completes login -> callback -> user-data -> logout lifecycle and keeps app_key server-side', async () => {
    process.env.ZHIHU_OAUTH_APP_ID = '1143';
    process.env.ZHIHU_OAUTH_APP_KEY = 'example_oauth_app_key_value';
    process.env.ZHIHU_OAUTH_REDIRECT_URI = 'https://www.phonetictoolbox.com/voxfigura/app/api/zhihu/oauth/callback';
    process.env.ZHIHU_OAUTH_POST_LOGIN_URL = 'https://www.phonetictoolbox.com/voxfigura/app/';
    const { port } = await startOAuthTestServer();

    // 1) Status before login
    const before = await rawHttp(port, { path: '/api/zhihu/oauth/status' });
    expect(before.status).toBe(200);
    expect(before.json).toMatchObject({
      ok: true,
      configured: true,
      authorized: false,
      appId: '1143',
      redirectUri: 'https://www.phonetictoolbox.com/voxfigura/app/api/zhihu/oauth/callback',
    });

    // 2) Login starts session cookie + redirects to openapi.zhihu.com/authorize
    const login = await rawHttp(port, { path: '/api/zhihu/oauth/login' });
    expect(login.status).toBe(302);
    const location = new URL(String(login.headers.location));
    expect(location.origin + location.pathname).toBe('https://openapi.zhihu.com/authorize');
    expect(location.searchParams.get('app_id')).toBe('1143');
    expect(location.searchParams.get('response_type')).toBe('code');
    expect(location.searchParams.get('redirect_uri')).toBe(
      'https://www.phonetictoolbox.com/voxfigura/app/api/zhihu/oauth/callback',
    );
    const issuedState = location.searchParams.get('state') || '';
    expect(issuedState.length).toBeGreaterThan(10);
    const cookie = extractCookiePair(login.headers['set-cookie'], 'voxfigura_zhihu_oauth_pending');
    expect(cookie).toMatch(/^voxfigura_zhihu_oauth_pending=/);
    expect(login.headers['x-frame-options']).toBe('DENY');
    expect(login.headers['content-security-policy']).toContain("frame-ancestors 'none'");

    // 3) Rejects mismatched state (which invalidates that attempt's state)
    const badState = await rawHttp(port, {
      path: '/api/zhihu/oauth/callback?authorization_code=code_123&state=wrong_state',
      headers: { Cookie: cookie, 'Sec-Fetch-Site': 'cross-site' },
    });
    expect(badState.status).toBe(302);
    expect(badState.headers.location).toContain('zhihu_oauth=error');
    expect(badState.headers.location).toContain('reason=STATE_MISMATCH');

    // Re-issue a fresh OAuth state after mismatch before completing valid callback
    const retryLogin = await rawHttp(port, {
      path: '/api/zhihu/oauth/login',
      headers: { Cookie: cookie },
    });
    expect(retryLogin.status).toBe(302);
    const freshState = new URL(String(retryLogin.headers.location)).searchParams.get('state') || '';
    expect(freshState).not.toBe('');
    const retryCookie = extractCookiePair(retryLogin.headers['set-cookie'], 'voxfigura_zhihu_oauth_pending');
    expect(retryCookie).toMatch(/^voxfigura_zhihu_oauth_pending=/);
    expect(retryCookie).not.toBe(cookie);

    // 4) Stub upstream token + user endpoints and complete valid callback
    const fetchCalls: Array<{ url: string; headers?: Record<string, string>; body?: string }> = [];
    globalThis.fetch = (async (input: any, init?: RequestInit) => {
      const url = String(input);
      fetchCalls.push({
        url,
        headers: init?.headers as Record<string, string>,
        body: typeof init?.body === 'string' ? init.body : undefined,
      });
      if (url === 'https://openapi.zhihu.com/access_token') {
        return new Response(
          JSON.stringify({
            access_token: 'oauth_tok_abc',
            expires_in: 3600,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === 'https://openapi.zhihu.com/user') {
        return new Response(
          JSON.stringify({
            Data: {
              name: '语音研究者',
              avatar_url: 'https://picx.zhimg.com/avatar.jpg',
              headline: '实验语音学',
              url: 'https://www.zhihu.com/people/phonetician',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.startsWith('https://developer.zhihu.com/api/v1/user/contents')) {
        return new Response(
          JSON.stringify({
            Code: 0,
            Data: {
              Items: [
                {
                  Title: '圆唇元音测试文章',
                  Url: 'https://zhuanlan.zhihu.com/p/123456',
                  ContentText: '讨论 [y] 与 [u] 的唇形。',
                  LikeCount: 42,
                  Author: {
                    Name: '语音研究者',
                    UrlToken: 'phonetician',
                    Url: 'https://www.zhihu.com/people/phonetician',
                  },
                },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected upstream fetch URL: ${url}`);
    }) as typeof fetch;

    const cb = await rawHttp(port, {
      path: `/api/zhihu/oauth/callback?authorization_code=code_ok&state=${encodeURIComponent(freshState)}`,
      headers: { Cookie: retryCookie, 'Sec-Fetch-Site': 'cross-site' },
    });
    expect(cb.status).toBe(302);
    expect(cb.headers.location).toBe('https://www.phonetictoolbox.com/voxfigura/app/?zhihu_oauth=ok');
    expect(fetchCalls[0]?.body).toContain('app_id=1143');
    expect(fetchCalls[0]?.body).toContain('code=code_ok');
    expect(fetchCalls[0]?.body).toContain('app_key=example_oauth_app_key_value');

    // Callback must rotate session cookie to prevent session fixation
    const authCookie = extractCookiePair(cb.headers['set-cookie']);
    expect(authCookie).toMatch(/^voxfigura_zhihu_sid=/);
    expect(authCookie).not.toBe(retryCookie);

    // 5) Status now shows authorized + profile and never leaks app_key or token
    const after = await rawHttp(port, {
      path: '/api/zhihu/oauth/status',
      headers: { Cookie: authCookie },
    });
    expect(after.status).toBe(200);
    expect(after.json).toMatchObject({
      ok: true,
      authorized: true,
      stateVerified: true,
      profile: {
        name: '语音研究者',
        avatarUrl: 'https://picx.zhimg.com/avatar.jpg',
      },
    });
    expect(after.text).not.toContain('example_oauth_app_key_value');
    expect(after.text).not.toContain('oauth_tok_abc');

    // Old pre-auth cookie must not hold an authorized session
    const oldStatus = await rawHttp(port, {
      path: '/api/zhihu/oauth/status',
      headers: { Cookie: retryCookie },
    });
    expect(oldStatus.json?.authorized).toBe(false);

    // 6) user-data without Access Secret asks for Access Secret cleanly
    const noSecret = await rawHttp(port, {
      path: '/api/zhihu/oauth/user-data?kind=contents',
      headers: { Cookie: authCookie },
    });
    expect(noSecret.status).toBe(200);
    expect(noSecret.json).toMatchObject({ ok: false, code: 'ACCESS_SECRET_REQUIRED' });

    // 7) user-data with BYOK Access Secret sends both Bearer and X-OAuth-Token
    const contents = await rawHttp(port, {
      path: '/api/zhihu/oauth/user-data?kind=contents',
      headers: {
        Cookie: authCookie,
        'X-Zhihu-BYOK-Secret': 'example_access_secret',
      },
    });
    expect(contents.status).toBe(200);
    expect(contents.json?.ok).toBe(true);
    expect(contents.json?.items).toHaveLength(1);
    expect(contents.json?.items[0]).toMatchObject({
      LikeCount: 42,
      VoteUpCount: 42,
      AuthorName: '语音研究者',
      AuthorUrlToken: 'phonetician',
      AuthorUrl: 'https://www.zhihu.com/people/phonetician',
    });
    const userCall = fetchCalls.find((c) => c.url.includes('/api/v1/user/contents'));
    expect(userCall?.headers?.Authorization).toBe('Bearer example_access_secret');
    expect(userCall?.headers?.['X-OAuth-Token']).toBe('oauth_tok_abc');

    // 7b) Starting & abandoning a new login attempt must NOT overwrite the existing authorized session cookie
    const abandonedLogin = await rawHttp(port, {
      path: '/api/zhihu/oauth/login',
      headers: { Cookie: authCookie },
    });
    expect(abandonedLogin.status).toBe(302);
    expect(extractCookiePair(abandonedLogin.headers['set-cookie'], 'voxfigura_zhihu_sid')).toBe('');
    expect(extractCookiePair(abandonedLogin.headers['set-cookie'], 'voxfigura_zhihu_oauth_pending')).toMatch(
      /^voxfigura_zhihu_oauth_pending=/,
    );
    const stillAuthed = await rawHttp(port, {
      path: '/api/zhihu/oauth/status',
      headers: { Cookie: authCookie },
    });
    expect(stillAuthed.json?.authorized).toBe(true);
    expect(stillAuthed.json?.error).toBeNull();

    // 8) Logout clears session
    const logout = await rawHttp(port, {
      method: 'POST',
      path: '/api/zhihu/oauth/logout',
      headers: { Cookie: authCookie, 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(logout.status).toBe(200);
    expect(logout.json).toEqual({ ok: true });

    const finalStatus = await rawHttp(port, {
      path: '/api/zhihu/oauth/status',
      headers: { Cookie: authCookie },
    });
    expect(finalStatus.json?.authorized).toBe(false);
  });

  it('rejects callback without pending login cookie (login CSRF) and derives subpath Cookie Path on public proxy headers', async () => {
    process.env.ZHIHU_OAUTH_APP_ID = '1143';
    process.env.ZHIHU_OAUTH_APP_KEY = 'example_oauth_app_key_value';
    process.env.ZHIHU_OAUTH_REDIRECT_URI = 'https://www.phonetictoolbox.com/voxfigura/app/api/zhihu/oauth/callback';
    process.env.ZHIHU_OAUTH_POST_LOGIN_URL = 'https://www.phonetictoolbox.com/voxfigura/app/';
    const { port } = await startOAuthTestServer();

    const csrfCb = await rawHttp(port, {
      path: '/api/zhihu/oauth/callback?authorization_code=forged_code',
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    expect(csrfCb.status).toBe(302);
    expect(csrfCb.headers.location).toContain('reason=SESSION_MISSING');
    expect(csrfCb.headers['set-cookie']).toBeUndefined();

    // Verify subpath cookie derivation & Secure flag even when X-Forwarded-Proto is missing (host matches https redirectUri)
    const proxiedLogin = await rawHttp(port, {
      path: '/api/zhihu/oauth/login',
      headers: {
        'X-Forwarded-Host': 'www.phonetictoolbox.com',
        'X-Forwarded-Prefix': '/voxfigura/app',
      },
    });
    expect(proxiedLogin.status).toBe(302);
    const setCookieHeader = String(proxiedLogin.headers['set-cookie']?.[0] || proxiedLogin.headers['set-cookie'] || '');
    expect(setCookieHeader).toContain('voxfigura_zhihu_oauth_pending=');
    expect(setCookieHeader).toContain('Path=/voxfigura/app/api/zhihu/');
    expect(setCookieHeader).toContain('Secure');

    // Recommendations must require BYOK or OAuth + secret and never return cached anonymous data
    const recNoSecret = await rawHttp(port, {
      path: '/api/zhihu/recommendations?q=%E8%AF%AD%E9%9F%B3%E5%AD%A6',
    });
    expect(recNoSecret.status).toBe(200);
    expect(recNoSecret.json).toMatchObject({ ok: false, code: 'NO_SECRET' });

    // Non-navigate Sec-Fetch-Mode cross-site request to OAuth login must be rejected
    const subresourceLogin = await rawHttp(port, {
      path: '/api/zhihu/oauth/login',
      headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'no-cors' },
    });
    expect(subresourceLogin.status).toBe(403);
  });

  it('supports limit up to 50, answer_article merged scope, favlists listing, and favlist_contents paging', async () => {
    process.env.ZHIHU_OAUTH_APP_ID = '1143';
    process.env.ZHIHU_OAUTH_APP_KEY = 'example_oauth_app_key_value';
    process.env.ZHIHU_OAUTH_REDIRECT_URI = 'https://www.phonetictoolbox.com/voxfigura/app/api/zhihu/oauth/callback';
    process.env.ZHIHU_OAUTH_POST_LOGIN_URL = 'https://www.phonetictoolbox.com/voxfigura/app/';
    const { port } = await startOAuthTestServer();

    const upstreamCalls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        upstreamCalls.push(url);
        if (url === 'https://openapi.zhihu.com/access_token') {
          return new Response(JSON.stringify({ access_token: 'oauth_tok_50', expires_in: 3600 }), { status: 200 });
        }
        if (url === 'https://openapi.zhihu.com/user') {
          return new Response(JSON.stringify({ data: { name: '语音研究者' } }), { status: 200 });
        }
        if (url.includes('/api/v1/user/contents') && url.includes('ContentType=answer')) {
          return new Response(
            JSON.stringify({
              Code: 0,
              Data: {
                Items: [
                  {
                    ContentType: 'answer',
                    Title: '回答一',
                    Url: 'https://www.zhihu.com/question/1/answer/10',
                    CreatedAt: 1700000100,
                    Summary: '回答摘要',
                  },
                ],
                Paging: { IsEnd: false, NextOffset: 50 },
              },
            }),
            { status: 200 },
          );
        }
        if (url.includes('/api/v1/user/contents') && url.includes('ContentType=article')) {
          return new Response(
            JSON.stringify({
              Code: 0,
              Data: {
                Items: [
                  {
                    ContentType: 'article',
                    Title: '文章一',
                    Url: 'https://zhuanlan.zhihu.com/p/20',
                    CreatedAt: 1700000200,
                    Summary: '文章摘要',
                  },
                ],
                Paging: { IsEnd: true, NextOffset: 0 },
              },
            }),
            { status: 200 },
          );
        }
        if (url.includes('/api/v1/user/favlists')) {
          return new Response(
            JSON.stringify({
              Code: 0,
              Data: {
                Items: [{ UrlToken: 987654321, Title: '语音学资料', Description: '实验语音学收藏', IsPublic: true }],
              },
            }),
            { status: 200 },
          );
        }
        if (url.includes('/api/v1/user/favlist_contents')) {
          return new Response(
            JSON.stringify({
              Code: 0,
              Data: {
                Items: [
                  {
                    ContentType: 'answer',
                    Title: '收藏夹内回答',
                    Url: 'https://www.zhihu.com/question/2/answer/30',
                    Summary: '声道共振峰',
                  },
                ],
                Paging: { IsEnd: false, NextOffset: 50 },
              },
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ error: 'unexpected' }), { status: 500 });
      }),
    );

    const login = await rawHttp(port, { path: '/api/zhihu/oauth/login' });
    const pendingCookie = extractCookiePair(login.headers['set-cookie'], 'voxfigura_zhihu_oauth_pending');
    const state = new URL(String(login.headers.location)).searchParams.get('state') || '';
    const cb = await rawHttp(port, {
      path: `/api/zhihu/oauth/callback?authorization_code=code_50&state=${encodeURIComponent(state)}`,
      headers: { Cookie: pendingCookie },
    });
    const authCookie = extractCookiePair(cb.headers['set-cookie'], 'voxfigura_zhihu_sid');

    const merged = await rawHttp(port, {
      path: '/api/zhihu/oauth/user-data?kind=contents&contentType=answer_article&limit=50',
      headers: { Cookie: authCookie, 'X-Zhihu-Byok-Secret': 'sec_50' },
    });
    expect(merged.status).toBe(200);
    expect(merged.json?.ok).toBe(true);
    expect(merged.json?.items).toHaveLength(2);
    expect(merged.json?.items[0]?.Title).toBe('文章一');
    expect(merged.json?.items[1]?.Title).toBe('回答一');
    expect(merged.json?.paging).toEqual({ isEnd: false, nextOffset: 50 });
    expect(upstreamCalls.some((u) => u.includes('ContentType=answer') && u.includes('Limit=50'))).toBe(true);
    expect(upstreamCalls.some((u) => u.includes('ContentType=article') && u.includes('Limit=50'))).toBe(true);

    const favlists = await rawHttp(port, {
      path: '/api/zhihu/oauth/user-data?kind=favlists&limit=50',
      headers: { Cookie: authCookie, 'X-Zhihu-Byok-Secret': 'sec_50' },
    });
    expect(favlists.status).toBe(200);
    expect(favlists.json?.items[0]).toMatchObject({ UrlToken: '987654321', Title: '语音学资料' });

    const favItems = await rawHttp(port, {
      path: '/api/zhihu/oauth/user-data?kind=favlist_contents&favlistToken=987654321&limit=50',
      headers: { Cookie: authCookie, 'X-Zhihu-Byok-Secret': 'sec_50' },
    });
    expect(favItems.status).toBe(200);
    expect(favItems.json?.items).toHaveLength(1);
    expect(favItems.json?.paging).toEqual({ isEnd: false, nextOffset: 50 });
    expect(upstreamCalls.some((u) => u.includes('FavlistUrlToken=987654321') && u.includes('Limit=50'))).toBe(true);
  });
});

import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error The Node server modules ship as untyped ESM.
import { createHostedServer } from '../server/hosted-zhihu.mjs';
// @ts-expect-error The Node server modules ship as untyped ESM.
import { resetHostedQuotasForTest } from '../server/hosted-quota.mjs';
import {
  getHostedAiChatEndpoint,
  HOSTED_AI_LIMIT_EXCEEDED,
  hostedAiStatus,
  refreshHostedAiStatus,
  resetHostedAiStatusForTest,
} from '@/data/hosted-ai';
import { KanshanApiError, runKanshanChatTurn, type KanshanExploreSnapshot } from '@/editions/hackathon/kanshan-ai';
import { resetHostedZhihuQuotaForTest } from '@/editions/hackathon/session';

const activeServers: http.Server[] = [];
const originalEnv = { ...process.env };
const originalFetch = globalThis.fetch;

async function startHostedTestServer(): Promise<{ port: number }> {
  const server = createHostedServer();
  activeServers.push(server);
  await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const addr = server.address();
  if (!addr || typeof addr === 'string') throw new Error('Failed to bind ephemeral hosted port');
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
        headers: {
          Host: 'www.phonetictoolbox.com',
          Origin: 'https://www.phonetictoolbox.com',
          'Sec-Fetch-Site': 'same-origin',
          ...headers,
        },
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
            // non-JSON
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

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  globalThis.fetch = originalFetch;
  resetHostedQuotasForTest();
  resetHostedAiStatusForTest();
  resetHostedZhihuQuotaForTest();
  for (const key of [
    'DEEPSEEK_API_KEY',
    'HOSTED_LLM_API_KEY',
    'LLM_API_KEY',
    'HOSTED_LLM_BASE_URL',
    'HOSTED_LLM_MODEL',
    'HOSTED_AI_DAILY_LIMIT',
    'HOSTED_ZHIHU_SEARCH_DAILY_LIMIT',
    'HOSTED_ZHIHU_ZHIDA_DAILY_LIMIT',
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

describe('Hosted DeepSeek default AI & per-IP daily limits', () => {
  it('serves default DeepSeek up to 10 turns/IP/day, keeps tool continuations within 1 turn, and unlocks via BYOK after exhaustion', async () => {
    process.env.DEEPSEEK_API_KEY = 'example_deepseek_server_token_001';
    delete process.env.HOSTED_AI_DAILY_LIMIT;
    const { port } = await startHostedTestServer();

    const upstreamCalls: Array<{ url: string; auth: string; model: string }> = [];
    let forceToolNext = false;
    let forceFailNext = false;
    globalThis.fetch = (async (input: any, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      upstreamCalls.push({ url, auth: headers.Authorization || '', model: parsedBody.model });
      if (forceFailNext) {
        forceFailNext = false;
        return new Response(
          JSON.stringify({ error: { message: 'upstream error with example_deepseek_server_token_001' } }),
          { status: 500, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (forceToolNext) {
        forceToolNext = false;
        return Response.json({
          choices: [{
            message: {
              content: null,
              tool_calls: [{ id: 'tc_1', type: 'function', function: { name: 'get_explore_live_state', arguments: '{}' } }],
            },
          }],
        });
      }
      return Response.json({
        choices: [{ message: { content: 'DeepSeek 回复' } }],
      });
    }) as typeof fetch;

    // 1) Status reports default DeepSeek with 10/10 remaining and never leaks key
    const st0 = await rawHttp(port, {
      path: '/voxfigura/app/api/ai/status',
      headers: { 'X-Real-IP': '203.0.113.10' },
    });
    expect(st0.status).toBe(200);
    expect(st0.json?.hosted).toMatchObject({
      available: true,
      providerName: 'DeepSeek',
      model: 'deepseek-flash',
      limit: 10,
      used: 0,
      remaining: 10,
    });
    expect(st0.text).not.toContain('example_deepseek_server_token_001');

    // 2) Upstream error does NOT deduct quota and redacts server key from hint
    forceFailNext = true;
    const failed = await rawHttp(port, {
      method: 'POST',
      path: '/api/ai/chat',
      headers: { 'Content-Type': 'application/json', 'X-Real-IP': '203.0.113.10' },
      body: JSON.stringify({ model: 'evil-expensive-model', messages: [{ role: 'user', content: 'hi' }] }),
    });
    expect(failed.status).toBe(500);
    expect(failed.text).not.toContain('example_deepseek_server_token_001');
    expect(upstreamCalls[0]).toMatchObject({
      url: 'https://api.deepseek.com/chat/completions',
      model: 'deepseek-flash',
    });

    const stAfterFail = await rawHttp(port, {
      path: '/api/zhihu/ai-status',
      headers: { 'X-Real-IP': '203.0.113.10' },
    });
    expect(stAfterFail.json?.hosted?.used).toBe(0);
    expect(stAfterFail.json?.hosted?.remaining).toBe(10);

    // 3) Turn 1 with tool call continuation only consumes 1 daily turn
    forceToolNext = true;
    const turn1a = await rawHttp(port, {
      method: 'POST',
      path: '/api/zhihu/ai-chat',
      headers: { 'Content-Type': 'application/json', 'X-Real-IP': '203.0.113.10' },
      body: JSON.stringify({ messages: [{ role: 'user', content: '查声道' }] }),
    });
    expect(turn1a.status).toBe(200);
    expect(turn1a.json?._hosted).toMatchObject({ used: 1, remaining: 9 });
    const turnToken = turn1a.json?._hosted?.turnToken;
    expect(typeof turnToken).toBe('string');

    const turn1b = await rawHttp(port, {
      method: 'POST',
      path: '/api/zhihu/ai-chat',
      headers: {
        'Content-Type': 'application/json',
        'X-Real-IP': '203.0.113.10',
        'X-Hosted-Turn-Token': turnToken,
      },
      body: JSON.stringify({
        messages: [
          { role: 'user', content: '查声道' },
          { role: 'tool', tool_call_id: 'tc_1', content: '{"ok":true}' },
        ],
      }),
    });
    expect(turn1b.status).toBe(200);
    expect(turn1b.json?._hosted).toMatchObject({ used: 1, remaining: 9 });

    // 4) Exhaust turns 2..10
    for (let i = 2; i <= 10; i++) {
      const res = await rawHttp(port, {
        method: 'POST',
        path: '/api/ai/chat',
        headers: { 'Content-Type': 'application/json', 'X-Real-IP': '203.0.113.10' },
        body: JSON.stringify({ messages: [{ role: 'user', content: `turn ${i}` }] }),
      });
      expect(res.status).toBe(200);
      expect(res.json?._hosted?.used).toBe(i);
      expect(res.json?._hosted?.remaining).toBe(10 - i);
    }

    // 5) 11th request from same IP is rejected with HOSTED_AI_LIMIT_EXCEEDED
    const eleventh = await rawHttp(port, {
      method: 'POST',
      path: '/api/ai/chat',
      headers: { 'Content-Type': 'application/json', 'X-Real-IP': '203.0.113.10' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'turn 11' }] }),
    });
    expect(eleventh.status).toBe(429);
    expect(eleventh.json?.code).toBe(HOSTED_AI_LIMIT_EXCEEDED);
    expect(eleventh.json?.hosted?.remaining).toBe(0);

    // 6) Different IP still has full 10 turns
    const otherIp = await rawHttp(port, {
      method: 'POST',
      path: '/api/ai/chat',
      headers: { 'Content-Type': 'application/json', 'X-Real-IP': '203.0.113.99' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'other user' }] }),
    });
    expect(otherIp.status).toBe(200);
    expect(otherIp.json?._hosted).toMatchObject({ used: 1, remaining: 9 });

    // 7) Exhausted IP supplying personal BYOK key succeeds immediately and bypasses server quota
    const byokOk = await rawHttp(port, {
      method: 'POST',
      path: '/api/ai/chat',
      headers: {
        'Content-Type': 'application/json',
        'X-Real-IP': '203.0.113.10',
        'X-LLM-BYOK-Key': 'user_personal_key',
        'X-LLM-BYOK-Base-Url': 'https://api.openai.com/v1',
      },
      body: JSON.stringify({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'with my own key' }] }),
    });
    expect(byokOk.status).toBe(200);
    expect(upstreamCalls.at(-1)).toMatchObject({
      url: 'https://api.openai.com/v1/chat/completions',
      auth: 'Bearer user_personal_key',
      model: 'gpt-4o-mini',
    });

    // 8) Hosted relay blocks loopback / private IP SSRF on BYOK base URL
    for (const badUrl of ['http://127.0.0.1:8765/v1', 'https://169.254.169.254/v1', 'https://localhost/v1']) {
      const ssrf = await rawHttp(port, {
        method: 'POST',
        path: '/api/ai/chat',
        headers: {
          'Content-Type': 'application/json',
          'X-Real-IP': '203.0.113.10',
          'X-LLM-BYOK-Key': 'user_personal_key',
          'X-LLM-BYOK-Base-Url': badUrl,
        },
        body: JSON.stringify({ model: 'test', messages: [{ role: 'user', content: 'probe' }] }),
      });
      expect(ssrf.status).toBe(400);
    }
  });
});

describe('Hosted Zhihu anonymous search (50/IP/day) & Zhida (5/IP/day) with privacy isolation', () => {
  it('enforces per-IP search and Zhida limits without login, allows personal secret bypass, and keeps /user/* & /quota protected', async () => {
    process.env.ZHIHU_ACCESS_SECRET = 'example_zhihu_server_secret_001';
    process.env.HOSTED_ZHIHU_SEARCH_DAILY_LIMIT = '3';
    process.env.HOSTED_ZHIHU_ZHIDA_DAILY_LIMIT = '5';
    const { port } = await startHostedTestServer();

    globalThis.fetch = (async (input: any) => {
      const url = String(input);
      if (url.includes('/api/v1/content/zhihu_search')) {
        return Response.json({
          Code: 0,
          Data: {
            Items: [{ Title: '元音共振峰', Url: 'https://www.zhihu.com/question/1/answer/1', ContentText: '测试 [a]' }],
          },
        });
      }
      if (url.includes('/v1/chat/completions')) {
        return Response.json({
          choices: [{ message: { content: '知乎直答测试回复' } }],
        });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as typeof fetch;

    // 1) Status exposes per-IP hosted quota without leaking server secret
    const oauthSt = await rawHttp(port, {
      path: '/voxfigura/app/api/zhihu/oauth/status',
      headers: { 'X-Real-IP': '198.51.100.5' },
    });
    expect(oauthSt.status).toBe(200);
    expect(oauthSt.json?.hosted).toMatchObject({
      searchAvailable: true,
      searchLimit: 3,
      searchUsed: 0,
      searchRemaining: 3,
      zhidaAvailable: true,
      zhidaLimit: 5,
      zhidaUsed: 0,
      zhidaRemaining: 5,
    });
    expect(oauthSt.text).not.toContain('example_zhihu_server_secret_001');

    // 2) Anonymous search works up to limit (3), then returns HOSTED_ZHIHU_SEARCH_LIMIT
    for (let i = 1; i <= 3; i++) {
      const r = await rawHttp(port, {
        path: `/voxfigura/app/api/zhihu/search?q=${encodeURIComponent(`共振峰${i}`)}`,
        headers: { 'X-Real-IP': '198.51.100.5' },
      });
      expect(r.status).toBe(200);
      expect(r.json?.ok).toBe(true);
      expect(r.json?._hostedQuota).toMatchObject({ kind: 'zhihu_search', used: i, remaining: 3 - i });
    }
    const overSearch = await rawHttp(port, {
      path: '/voxfigura/app/api/zhihu/search?q=%E5%85%B1%E6%8C%AF%E5%B3%B04',
      headers: { 'X-Real-IP': '198.51.100.5' },
    });
    expect(overSearch.status).toBe(200);
    expect(overSearch.json?.ok).toBe(false);
    expect(overSearch.json?.code).toBe('HOSTED_ZHIHU_SEARCH_LIMIT');

    // Personal BYOK secret still succeeds after hosted search cap
    const byokSearch = await rawHttp(port, {
      path: '/voxfigura/app/api/zhihu/search?q=%E5%85%B1%E6%8C%AF%E5%B3%B04',
      headers: { 'X-Real-IP': '198.51.100.5', 'X-Zhihu-BYOK-Secret': 'visitor_own_secret' },
    });
    expect(byokSearch.status).toBe(200);
    expect(byokSearch.json?.ok).toBe(true);

    // 3) Anonymous Zhida works 5 times, 6th returns 429 HOSTED_ZHIHU_ZHIDA_LIMIT
    for (let i = 1; i <= 5; i++) {
      const z = await rawHttp(port, {
        method: 'POST',
        path: '/voxfigura/app/api/zhihu/zhida',
        headers: { 'Content-Type': 'application/json', 'X-Real-IP': '198.51.100.5' },
        body: JSON.stringify({ messages: [{ role: 'user', content: `问题 ${i}` }] }),
      });
      expect(z.status).toBe(200);
      expect(z.json?.reply).toBe('知乎直答测试回复');
      expect(z.json?._hostedQuota).toMatchObject({ kind: 'zhihu_zhida', used: i, remaining: 5 - i });
    }
    const overZhida = await rawHttp(port, {
      method: 'POST',
      path: '/voxfigura/app/api/zhihu/zhida',
      headers: { 'Content-Type': 'application/json', 'X-Real-IP': '198.51.100.5' },
      body: JSON.stringify({ messages: [{ role: 'user', content: '问题 6' }] }),
    });
    expect(overZhida.status).toBe(429);
    expect(overZhida.json?.code).toBe('HOSTED_ZHIHU_ZHIDA_LIMIT');

    // 4) Privacy routes & server quota remain strictly blocked for anonymous callers
    for (const privPath of [
      '/voxfigura/app/api/zhihu/recommendations?q=%E8%AF%AD%E9%9F%B3',
      '/voxfigura/app/api/zhihu/content-detail?contentUrl=https%3A%2F%2Fzhuanlan.zhihu.com%2Fp%2F1',
      '/voxfigura/app/api/zhihu/quota',
    ]) {
      const privRes = await rawHttp(port, {
        path: privPath,
        headers: { 'X-Real-IP': '198.51.100.5' },
      });
      expect(privRes.json?.ok).toBe(false);
      expect(privRes.json?.code).toBe('NO_SECRET');
    }
  });
});

describe('Frontend hosted-ai fallback probe and Kanshan hosted turn integration', () => {
  it('falls back to /api/zhihu/ai-status when /api/ai/status is 404 and forwards X-Hosted-Turn-Token in Kanshan turns', async () => {
    const calls: Array<{ url: string; headers?: Record<string, string> }> = [];
    let chatStep = 0;
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, headers: init?.headers as Record<string, string> });
      if (url === '/api/ai/status') {
        return new Response('not found', { status: 404, headers: { 'Content-Type': 'text/plain' } });
      }
      if (url === '/api/zhihu/ai-status') {
        return Response.json({
          ok: true,
          hosted: { available: true, providerName: 'DeepSeek', model: 'deepseek-flash', limit: 10, used: 2, remaining: 8 },
        });
      }
      if (url === '/api/zhihu/ai-chat') {
        chatStep += 1;
        if (chatStep === 1) {
          return Response.json({
            choices: [{
              message: {
                content: null,
                tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_explore_live_state', arguments: '{}' } }],
              },
            }],
            _hosted: { usedDefault: true, providerName: 'DeepSeek', model: 'deepseek-flash', limit: 10, used: 3, remaining: 7, turnToken: 'tok_turn_1' },
          });
        }
        return Response.json({
          choices: [{ message: { content: '托管回答完成' } }],
          _hosted: { usedDefault: true, providerName: 'DeepSeek', model: 'deepseek-flash', limit: 10, used: 3, remaining: 7 },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const st = await refreshHostedAiStatus(true, {
      status: '/api/zhihu/ai-status',
      chat: '/api/zhihu/ai-chat',
    });
    expect(st.available).toBe(true);
    expect(st.remaining).toBe(8);
    expect(getHostedAiChatEndpoint()).toBe('/api/zhihu/ai-chat');

    const snapshot: KanshanExploreSnapshot = {
      mode: 'single', compareLayout: 'side', overlayFocusSide: 'A',
      wordLabel: '算', ipaLabel: '[swan]', compareLabelB: '', compareIpaB: '', morphPct: 0,
      metricsA: null, metricsB: null, tractParams: null, glottisParams: null,
      activeZhihuTitle: '', activeZhihuUrl: '', activeZhihuExcerpt: '', activeProjectLyrics: '', activeProjectIpa: '',
    };
    const turn = await runKanshanChatTurn({
      history: [],
      userText: '讲讲当前音',
      apiKey: '',
      baseUrl: '',
      model: '',
      useHostedDefault: true,
      getSnapshot: () => snapshot,
      getZhihuHeaders: () => ({}),
      signal: new AbortController().signal,
    });
    expect(turn.reply).toBe('托管回答完成');
    expect(hostedAiStatus.value.remaining).toBe(7);
    const chatCalls = calls.filter((c) => c.url === '/api/zhihu/ai-chat');
    expect(chatCalls).toHaveLength(2);
    expect(chatCalls[0].headers?.['X-LLM-BYOK-Key']).toBeUndefined();
    expect(chatCalls[1].headers?.['X-Hosted-Turn-Token']).toBe('tok_turn_1');

    // Limit exceeded surfaces KanshanApiError with HOSTED_AI_LIMIT_EXCEEDED and zeros remaining count
    vi.stubGlobal('fetch', async () =>
      Response.json(
        { ok: false, code: HOSTED_AI_LIMIT_EXCEEDED, hosted: { limit: 10, used: 10, remaining: 0 }, hint: '今日额度已用完' },
        { status: 429 },
      ),
    );
    await expect(
      runKanshanChatTurn({
        history: [],
        userText: '再来一句',
        apiKey: '',
        baseUrl: '',
        model: '',
        useHostedDefault: true,
        getSnapshot: () => snapshot,
        getZhihuHeaders: () => ({}),
        signal: new AbortController().signal,
      }),
    ).rejects.toSatisfy((err: unknown) => err instanceof KanshanApiError && err.code === HOSTED_AI_LIMIT_EXCEEDED);
    expect(hostedAiStatus.value.remaining).toBe(0);
  });
});

import dns from 'node:dns/promises';
import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error The Node server modules ship as untyped ESM.
import { createHostedServer } from '../server/hosted-ai.mjs';
// @ts-expect-error The Node server modules ship as untyped ESM.
import { resetHostedQuotasForTest } from '../server/hosted-quota.mjs';
import {
  getHostedAiChatEndpoint,
  HOSTED_AI_LIMIT_EXCEEDED,
  hostedAiStatus,
  refreshHostedAiStatus,
  resetHostedAiStatusForTest,
} from '@/data/hosted-ai';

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
  for (const key of [
    'DEEPSEEK_API_KEY',
    'HOSTED_LLM_API_KEY',
    'LLM_API_KEY',
    'HOSTED_LLM_BASE_URL',
    'HOSTED_LLM_MODEL',
    'HOSTED_AI_DAILY_LIMIT',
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
      path: '/api/ai/status',
      headers: { 'X-Real-IP': '203.0.113.10' },
    });
    expect(stAfterFail.json?.hosted?.used).toBe(0);
    expect(stAfterFail.json?.hosted?.remaining).toBe(10);

    forceToolNext = true;
    const turn1a = await rawHttp(port, {
      method: 'POST',
      path: '/voxfigura/app/api/ai/chat',
      headers: { 'Content-Type': 'application/json', 'X-Real-IP': '203.0.113.10' },
      body: JSON.stringify({ messages: [{ role: 'user', content: '查声道' }] }),
    });
    expect(turn1a.status).toBe(200);
    expect(turn1a.json?._hosted).toMatchObject({ used: 1, remaining: 9 });
    const turnToken = turn1a.json?._hosted?.turnToken;
    expect(typeof turnToken).toBe('string');

    const turn1b = await rawHttp(port, {
      method: 'POST',
      path: '/voxfigura/app/api/ai/chat',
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

    const eleventh = await rawHttp(port, {
      method: 'POST',
      path: '/api/ai/chat',
      headers: { 'Content-Type': 'application/json', 'X-Real-IP': '203.0.113.10' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'turn 11' }] }),
    });
    expect(eleventh.status).toBe(429);
    expect(eleventh.json?.code).toBe(HOSTED_AI_LIMIT_EXCEEDED);
    expect(eleventh.json?.hosted?.remaining).toBe(0);

    const otherIp = await rawHttp(port, {
      method: 'POST',
      path: '/api/ai/chat',
      headers: { 'Content-Type': 'application/json', 'X-Real-IP': '203.0.113.99' },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'other user' }] }),
    });
    expect(otherIp.status).toBe(200);
    expect(otherIp.json?._hosted).toMatchObject({ used: 1, remaining: 9 });

    vi.spyOn(dns, 'lookup').mockResolvedValue([{ address: '93.184.216.34', family: 4 }] as any);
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

    // Legacy Zhihu routes must not be served by hosted-ai
    const legacyRoute = await rawHttp(port, {
      path: '/voxfigura/app/api/zhihu/search?q=test',
      headers: { 'X-Real-IP': '203.0.113.10' },
    });
    expect(legacyRoute.status).toBe(404);
  });
});

describe('Frontend hosted-ai status probe', () => {
  it('probes /api/ai/status and resolves /api/ai/chat', async () => {
    vi.stubGlobal('fetch', async (input: string) => {
      const url = String(input);
      if (url === '/api/ai/status') {
        return Response.json({
          ok: true,
          hosted: { available: true, providerName: 'DeepSeek', model: 'deepseek-flash', limit: 10, used: 2, remaining: 8 },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const st = await refreshHostedAiStatus(true);
    expect(st.available).toBe(true);
    expect(st.remaining).toBe(8);
    expect(hostedAiStatus.value.used).toBe(2);
    expect(getHostedAiChatEndpoint()).toBe('/api/ai/chat');
  });
});

describe('Security regressions: turnToken limit and BYOK SSRF/OOM/concurrency', () => {
  it('prevents turnToken infinite quota bypass after 5 continuations and enforces inflight limit on continuations', async () => {
    process.env.DEEPSEEK_API_KEY = 'example_deepseek_server_token_001';
    process.env.HOSTED_AI_DAILY_LIMIT = '1';
    const { port } = await startHostedTestServer();

    let holdGate = () => {};
    let holdPromise: Promise<void> | null = null;

    globalThis.fetch = (async () => {
      if (holdPromise) await holdPromise;
      return Response.json({
        choices: [{
          message: {
            content: null,
            tool_calls: [{ id: 'tc_loop', type: 'function', function: { name: 'get_explore_live_state', arguments: '{}' } }],
          },
        }],
      });
    }) as typeof fetch;

    const ip = '203.0.113.55';
    const initTurn = await rawHttp(port, {
      method: 'POST',
      path: '/api/ai/chat',
      headers: { 'Content-Type': 'application/json', 'X-Real-IP': ip },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'start' }] }),
    });
    expect(initTurn.status).toBe(200);
    expect(initTurn.json?._hosted?.used).toBe(1);
    const turnToken = initTurn.json?._hosted?.turnToken;
    expect(typeof turnToken).toBe('string');

    for (let c = 1; c <= 4; c++) {
      const cont = await rawHttp(port, {
        method: 'POST',
        path: '/api/ai/chat',
        headers: {
          'Content-Type': 'application/json',
          'X-Real-IP': ip,
          'X-Hosted-Turn-Token': turnToken,
        },
        body: JSON.stringify({ messages: [{ role: 'user', content: `cont ${c}` }] }),
      });
      expect(cont.status).toBe(200);
      expect(cont.json?._hosted?.used).toBe(1);
      expect(cont.json?._hosted?.turnToken).toBe(turnToken);
    }

    const cont5 = await rawHttp(port, {
      method: 'POST',
      path: '/api/ai/chat',
      headers: {
        'Content-Type': 'application/json',
        'X-Real-IP': ip,
        'X-Hosted-Turn-Token': turnToken,
      },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'cont 5' }] }),
    });
    expect(cont5.status).toBe(200);
    expect(cont5.json?._hosted?.used).toBe(1);
    expect(cont5.json?._hosted?.turnToken).toBeUndefined();

    const cont6 = await rawHttp(port, {
      method: 'POST',
      path: '/api/ai/chat',
      headers: {
        'Content-Type': 'application/json',
        'X-Real-IP': ip,
        'X-Hosted-Turn-Token': turnToken,
      },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'cont 6' }] }),
    });
    expect(cont6.status).toBe(429);
    expect(cont6.json?.code).toBe(HOSTED_AI_LIMIT_EXCEEDED);

    const ip2 = '203.0.113.56';
    const t2 = await rawHttp(port, {
      method: 'POST',
      path: '/api/ai/chat',
      headers: { 'Content-Type': 'application/json', 'X-Real-IP': ip2 },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'start 2' }] }),
    });
    const tok2 = t2.json?._hosted?.turnToken;
    expect(typeof tok2).toBe('string');

    holdPromise = new Promise<void>((r) => { holdGate = r; });
    const inflightReqs = [1, 2, 3].map(() =>
      rawHttp(port, {
        method: 'POST',
        path: '/api/ai/chat',
        headers: {
          'Content-Type': 'application/json',
          'X-Real-IP': ip2,
          'X-Hosted-Turn-Token': tok2,
        },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'parallel' }] }),
      }),
    );
    await new Promise((r) => setTimeout(r, 30));
    const busyCont = await rawHttp(port, {
      method: 'POST',
      path: '/api/ai/chat',
      headers: {
        'Content-Type': 'application/json',
        'X-Real-IP': ip2,
        'X-Hosted-Turn-Token': tok2,
      },
      body: JSON.stringify({ messages: [{ role: 'user', content: '4th parallel' }] }),
    });
    expect(busyCont.status).toBe(429);
    expect(busyCont.json?.code).toBe('HOSTED_AI_BUSY');
    holdGate();
    holdPromise = null;
    await Promise.all(inflightReqs);
  });

  it('blocks BYOK non-443 ports, private DNS resolutions, enforces BYOK concurrency cap, and aborts >4 MiB upstream AI bodies', async () => {
    const { port } = await startHostedTestServer();

    const badPort = await rawHttp(port, {
      method: 'POST',
      path: '/api/ai/chat',
      headers: {
        'Content-Type': 'application/json',
        'X-Real-IP': '203.0.113.70',
        'X-LLM-BYOK-Key': 'user_key',
        'X-LLM-BYOK-Base-Url': 'https://api.openai.com:8443/v1',
      },
      body: JSON.stringify({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'hi' }] }),
    });
    expect(badPort.status).toBe(400);

    const lookupSpy = vi.spyOn(dns, 'lookup');
    for (const forbiddenIp of ['127.0.0.1', '198.18.0.13', '::ffff:127.0.0.1', '64:ff9b::127.0.0.1', 'fc00::1']) {
      lookupSpy.mockResolvedValueOnce([{ address: forbiddenIp, family: forbiddenIp.includes(':') ? 6 : 4 }] as any);
      const res = await rawHttp(port, {
        method: 'POST',
        path: '/api/ai/chat',
        headers: {
          'Content-Type': 'application/json',
          'X-Real-IP': '203.0.113.70',
          'X-LLM-BYOK-Key': 'user_key',
          'X-LLM-BYOK-Base-Url': 'https://rebind.example.com/v1',
        },
        body: JSON.stringify({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'hi' }] }),
      });
      expect(res.status).toBe(400);
    }

    lookupSpy.mockResolvedValue([{ address: '93.184.216.34', family: 4 }] as any);
    let releaseByok = () => {};
    const byokHold = new Promise<void>((r) => { releaseByok = r; });
    globalThis.fetch = (async () => {
      await byokHold;
      return Response.json({ choices: [{ message: { content: 'ok' } }] });
    }) as typeof fetch;

    const inflight = [1, 2, 3, 4].map(() =>
      rawHttp(port, {
        method: 'POST',
        path: '/api/ai/chat',
        headers: {
          'Content-Type': 'application/json',
          'X-Real-IP': '203.0.113.71',
          'X-LLM-BYOK-Key': 'user_key',
          'X-LLM-BYOK-Base-Url': 'https://api.openai.com/v1',
        },
        body: JSON.stringify({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'hi' }] }),
      }),
    );
    await new Promise((r) => setTimeout(r, 30));
    const fifth = await rawHttp(port, {
      method: 'POST',
      path: '/api/ai/chat',
      headers: {
        'Content-Type': 'application/json',
        'X-Real-IP': '203.0.113.71',
        'X-LLM-BYOK-Key': 'user_key',
        'X-LLM-BYOK-Base-Url': 'https://api.openai.com/v1',
      },
      body: JSON.stringify({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: '5th' }] }),
    });
    expect(fifth.status).toBe(429);
    expect(fifth.json?.code).toBe('BYOK_AI_BUSY');
    releaseByok();
    await Promise.all(inflight);

    let streamCancelled = false;
    globalThis.fetch = (async () => {
      const stream = new ReadableStream({
        pull(controller) {
          controller.enqueue(new Uint8Array(1024 * 1024));
        },
        cancel() {
          streamCancelled = true;
        },
      });
      return new Response(stream, { status: 200, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;

    const oomRes = await rawHttp(port, {
      method: 'POST',
      path: '/api/ai/chat',
      headers: {
        'Content-Type': 'application/json',
        'X-Real-IP': '203.0.113.72',
        'X-LLM-BYOK-Key': 'user_key',
        'X-LLM-BYOK-Base-Url': 'https://api.openai.com/v1',
      },
      body: JSON.stringify({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'big' }] }),
    });
    expect(oomRes.status).toBe(502);
    expect(streamCancelled).toBe(true);
  });
});

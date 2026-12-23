import http from 'node:http';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { studioEncoding } from './studio-encoding.mjs';
import { handlePortableCacheRequest, isJsonContentType } from './portable-cache.mjs';
import { handleUserDataRequest } from './user-data-store.mjs';
import { fetchPublicExplorePage, pinnedFetch, verifyPublicHostDns } from './explore-fetch.mjs';
import {
  consumeHostedTurnToken,
  issueHostedTurnToken,
  peekHostedQuota,
  readHostedLlmConfig,
  reserveHostedInflight,
  reserveHostedQuota,
  resolveClientIp,
} from './hosted-quota.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const DEV_ENGINE_TOKEN_PATH = join(REPO_ROOT, '.cache', 'local-engine.token');

function getEngineBaseUrl() {
  return (process.env.TENSORTRACT_API_URL || 'http://127.0.0.1:8765').replace(/\/+$/, '');
}
const MAX_BODY_BYTES = 64 * 1024 * 1024;
const MAX_MOUNT_BINARY_BYTES = 256 * 1024 * 1024;
const MAX_AI_CHAT_BYTES = 20 * 1024 * 1024;
const MAX_AI_UPSTREAM_BYTES = 4 * 1024 * 1024;
const MAX_BYOK_INFLIGHT_PER_IP = 4;
const MAX_EXPLORE_FETCH_INFLIGHT_PER_IP = 4;
const MAX_EXPLORE_FETCH_INFLIGHT_GLOBAL = 16;
let exploreFetchInflightGlobal = 0;
const MAX_DEEPSEEK_AUDIO_BYTES = 8 * 1024 * 1024;
const DEEPSEEK_ASR_ENDPOINT = 'https://api.deepseek.com/v1/tools/asr';
const ENGINE_TIMEOUT_MS = 120_000;
const ENGINE_ROUTE_TIMEOUTS_MS = Object.freeze({
  '/api/m27/reconstruct': 185_000,
  '/api/lexicons/mcpdict/mount': 60_000,
  '/api/lexicons/mcpdict/lookup': 60_000,
  '/api/lexicons/mcpdict/export-dialect': 120_000,
});
const UPDATE_TIMEOUT_MS = 8_000;
const ANNOUNCEMENTS_TIMEOUT_MS = 5_000;
const MAX_ANNOUNCEMENTS_BYTES = 65_536;
const REGION_DETECT_TIMEOUT_MS = 2_500;
const REGION_TRACE_URL = 'https://www.cloudflare.com/cdn-cgi/trace';
export const GITHUB_RELEASE_API_URL = 'https://api.github.com/repos/Nephelium/VoxFigura/releases/latest';
export const GITHUB_RELEASES_PAGE_URL = 'https://github.com/Nephelium/VoxFigura/releases';
export const DEFAULT_UPDATE_MANIFEST_URLS = Object.freeze([
  'https://www.phonetictoolbox.com/voxfigura/updates/latest.json',
]);
export const DEFAULT_ANNOUNCEMENTS_URL =
  'https://www.phonetictoolbox.com/voxfigura/updates/announcements.json';
export const ALLOWED_UPDATE_HOSTS = Object.freeze([
  'phonetictoolbox.com',
  'www.phonetictoolbox.com',
  'github.com',
  'gitee.com',
]);
const DEV_ALLOWED_ORIGIN_PORTS = new Set([5173, 5174, 5175, 4173, 4174, 4175]);
const SIMPLE_FORM_MEDIA_TYPES = new Set([
  'text/plain',
  'application/x-www-form-urlencoded',
  'multipart/form-data',
]);
const BINARY_ENGINE_ROUTES = new Set([
  '/api/models/audio-decode',
  '/api/models/dpdfnet',
  '/api/models/local/mount-binary',
]);
const VISION_UNSUPPORTED_HINT =
  '当前所选模型不支持图片多模态输入，请切换支持视觉的模型（如 GPT-4o / Gemini / Claude / Qwen-VL）或移除图片后重试';
const VISION_UNSUPPORTED_RE =
  /image_url|image\s*input|vision|multimodal|multi-modal|does\s+not\s+support\s+image|not\s+support.*image|unsupported.*(?:image|content|media|modality)|expected\s+(?:a\s+)?string|must\s+be\s+a\s+string|str\s+type\s+expected|unknown\s+variant|不支持.*(?:图|视觉|多模态)/i;

export class BodyTooLargeError extends Error {
  constructor() {
    super('Request body exceeds 64 MiB limit');
  }
}

export function getEngineTimeoutMs(pathname) {
  return ENGINE_ROUTE_TIMEOUTS_MS[pathname] ?? ENGINE_TIMEOUT_MS;
}

export function resolveEngineToken() {
  const envToken = (process.env.VOCALCUT_ENGINE_TOKEN || '').trim();
  if (envToken) return envToken;
  try {
    const fileToken = readFileSync(DEV_ENGINE_TOKEN_PATH, 'utf8').trim();
    if (fileToken) return fileToken;
  } catch {
    // Dev token file may not exist if engine is not started via start-engine.mjs
  }
  return '';
}

function isLoopbackHostname(hostname) {
  const lower = String(hostname || '').toLowerCase();
  return lower === '127.0.0.1' || lower === 'localhost' || lower === '[::1]' || lower === '::1';
}

function parseHostHeader(rawHost) {
  if (typeof rawHost !== 'string') return null;
  const trimmed = rawHost.trim();
  if (!trimmed || /[\s/\\@#?]/.test(trimmed)) return null;
  try {
    const u = new URL('http://' + trimmed);
    const port = u.port ? Number(u.port) : 80;
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
    return { hostname: u.hostname.toLowerCase(), port, raw: trimmed.toLowerCase() };
  } catch {
    return null;
  }
}

function isAllowedDevOrigin(originStr, listenPort) {
  if (typeof originStr !== 'string' || !originStr.trim()) return false;
  let parsed;
  try {
    parsed = new URL(originStr.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:') return false;
  if (!isLoopbackHostname(parsed.hostname)) return false;
  if (parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) {
    return false;
  }
  const port = parsed.port ? Number(parsed.port) : 80;
  if (listenPort && port === listenPort) return true;
  return DEV_ALLOWED_ORIGIN_PORTS.has(port);
}

function isJsonWriteRoute(method, pathname) {
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return false;
  if (pathname === '/api/portable/locale' || pathname.startsWith('/api/portable/cache/')) return true;
  if (pathname === '/api/ai/chat' || pathname === '/api/explore/fetch-url') return true;
  if (pathname.startsWith('/api/user-data/')) return true;
  if (/^\/api\/(vtl|m27|models|lexicons)\//.test(pathname)) {
    return !BINARY_ENGINE_ROUTES.has(pathname);
  }
  return false;
}

export function validateProxyRequest(req, pathname, { expectedOrigin, listenPort } = {}) {
  if (!req.url || !req.url.startsWith('/') || req.url.startsWith('//')) {
    return { ok: false, status: 403, code: 'forbidden_url', hint: '请求路径无效' };
  }

  const hostHeader = req.headers.host;
  const origin = req.headers.origin;
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  const secFetchMode = String(req.headers['sec-fetch-mode'] || '').trim().toLowerCase();
  const secFetchDest = String(req.headers['sec-fetch-dest'] || '').trim().toLowerCase();
  const method = String(req.method || 'GET').toUpperCase();
  const isApi = pathname.startsWith('/api/');
  const isStateChanging = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';

  if (expectedOrigin) {
    if ('http://' + hostHeader !== expectedOrigin ||
        (origin && origin !== expectedOrigin) ||
        (isApi && secFetchSite === 'cross-site')) {
      return { ok: false, status: 403, code: 'forbidden_origin', hint: '请求须来自本机工作台' };
    }
  } else {
    // Development proxy: enforce loopback Host allowlist against DNS rebinding.
    const parsedHost = parseHostHeader(hostHeader);
    const effectivePort = Number(listenPort || req.socket?.localPort || 0);
    if (!parsedHost || !isLoopbackHostname(parsedHost.hostname) ||
        (effectivePort > 0 && parsedHost.port !== effectivePort)) {
      return { ok: false, status: 403, code: 'forbidden_host', hint: '请求 Host 不在本地允许白名单内' };
    }
    if (isApi) {
      if (secFetchSite === 'cross-site') {
        return { ok: false, status: 403, code: 'forbidden_cross_site', hint: '禁止跨站访问本地工作台接口' };
      }
      if (origin !== undefined && !isAllowedDevOrigin(origin, effectivePort)) {
        return { ok: false, status: 403, code: 'forbidden_origin', hint: '请求 Origin 不在本地允许白名单内' };
      }
      if (isStateChanging && origin === undefined && typeof req.headers.referer === 'string' && req.headers.referer.trim()) {
        let refOrigin = '';
        try {
          refOrigin = new URL(req.headers.referer.trim()).origin;
        } catch {
          return { ok: false, status: 403, code: 'forbidden_origin', hint: '请求 Referer 无效' };
        }
        if (!isAllowedDevOrigin(refOrigin, effectivePort)) {
          return { ok: false, status: 403, code: 'forbidden_origin', hint: '请求 Referer 不在本地允许白名单内' };
        }
      }
    }
  }

  if (isApi && isStateChanging) {
    const rawCt = typeof req.headers['content-type'] === 'string' ? req.headers['content-type'] : '';
    const mediaType = rawCt.split(';', 1)[0].trim().toLowerCase();
    if (mediaType && SIMPLE_FORM_MEDIA_TYPES.has(mediaType)) {
      return {
        ok: false,
        status: 415,
        code: 'unsupported_media_type',
        hint: '不支持简单表单或纯文本 Content-Type，请使用 application/json 或受支持的二进制接口格式',
      };
    }
    if (isJsonWriteRoute(method, pathname) && !isJsonContentType(rawCt)) {
      return {
        ok: false,
        status: 415,
        code: 'unsupported_media_type',
        hint: '该接口须使用 Content-Type: application/json',
      };
    }
  }

  return { ok: true };
}

export function isAllowedUpdateHost(hostname) {
  const host = String(hostname || '').trim().toLowerCase();
  if (!host) return false;
  return ALLOWED_UPDATE_HOSTS.some((allowed) => host === allowed || host.endsWith('.' + allowed));
}

export function isAllowedUpdateUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    return isAllowedUpdateHost(parsed.hostname);
  } catch {
    return false;
  }
}

export function sanitizeUpdateManifest(manifest) {
  if (!manifest || typeof manifest !== 'object') return null;
  if (manifest.schema !== 'voxfigura/update-manifest' || !manifest.channels || typeof manifest.channels !== 'object') {
    return null;
  }
  const cleanChannels = {};
  for (const [channelKey, rawInfo] of Object.entries(manifest.channels)) {
    if (!rawInfo || typeof rawInfo !== 'object') continue;
    const info = { ...rawInfo };
    if (typeof info.download_url === 'string' && info.download_url.trim()) {
      info.download_url = isAllowedUpdateUrl(info.download_url) ? new URL(info.download_url.trim()).toString() : '';
    } else {
      delete info.download_url;
    }
    if (typeof info.page_url === 'string' && info.page_url.trim()) {
      info.page_url = isAllowedUpdateUrl(info.page_url) ? new URL(info.page_url.trim()).toString() : '';
    } else {
      delete info.page_url;
    }
    if (typeof info.github_download_url === 'string' && info.github_download_url.trim()) {
      info.github_download_url = isAllowedUpdateUrl(info.github_download_url)
        ? new URL(info.github_download_url.trim()).toString()
        : '';
    } else {
      delete info.github_download_url;
    }
    if (typeof info.github_page_url === 'string' && info.github_page_url.trim()) {
      info.github_page_url = isAllowedUpdateUrl(info.github_page_url)
        ? new URL(info.github_page_url.trim()).toString()
        : '';
    } else {
      delete info.github_page_url;
    }
    if (typeof info.sha256 === 'string' && !/^[0-9a-f]{64}$/i.test(info.sha256.trim())) {
      delete info.sha256;
    }
    if (Array.isArray(info.notes)) {
      info.notes = info.notes.filter((n) => typeof n === 'string');
    }
    if (typeof info.notes_markdown === 'string') {
      info.notes_markdown = info.notes_markdown.trim().slice(0, 65_536);
    } else {
      delete info.notes_markdown;
    }
    cleanChannels[channelKey] = info;
  }
  return { ...manifest, channels: cleanChannels };
}

export function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

export async function readBody(req, maxBytes = MAX_BODY_BYTES) {
  const declared = Number(req.headers['content-length'] || 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    req.resume();
    throw new BodyTooLargeError();
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > maxBytes) {
      req.resume();
      throw new BodyTooLargeError();
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, total);
}

function sanitizeUpstreamMessage(raw, secretKey) {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  let text = raw;
  if (typeof secretKey === 'string' && secretKey.trim().length >= 4) {
    text = text.split(secretKey.trim()).join('[REDACTED]');
  }
  text = text
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:sk|rk|pk|ak|key)-[A-Za-z0-9_-]{6,}\b/gi, '[REDACTED]')
    .replace(/\b(?:api[_-]?key|apikey|token|secret|authorization)\s*[:=]\s*['"]?[^\s'",;]+/gi, '[REDACTED]')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return text.length > 180 ? text.slice(0, 180) + '…' : text;
}

async function readUpstreamPreviewText(upstream, maxBytes = 16 * 1024) {
  if (!upstream.body) return '';
  const chunks = [];
  let total = 0;
  try {
    for await (const chunk of upstream.body) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      const remain = maxBytes - total;
      if (remain <= 0) break;
      chunks.push(buf.length > remain ? buf.subarray(0, remain) : buf);
      total += Math.min(buf.length, remain);
      if (total >= maxBytes) break;
    }
  } catch {
    // Ignore stream truncation errors when reading brief error summary
  } finally {
    try { await upstream.body.cancel(); } catch { /* noop */ }
  }
  return Buffer.concat(chunks, total).toString('utf8');
}

async function readUpstreamJsonWithLimit(upstream, maxBytes = MAX_AI_UPSTREAM_BYTES) {
  const declared = Number(upstream.headers.get('content-length') || 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    await upstream.body?.cancel?.().catch(() => {});
    throw new Error('AI_UPSTREAM_TOO_LARGE');
  }
  if (!upstream.body) {
    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw new Error('AI_UPSTREAM_TOO_LARGE');
    }
    return JSON.parse(buf.toString('utf8'));
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of upstream.body) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      await upstream.body.cancel().catch(() => {});
      throw new Error('AI_UPSTREAM_TOO_LARGE');
    }
    chunks.push(buf);
  }
  return JSON.parse(Buffer.concat(chunks, total).toString('utf8'));
}

function extractUpstreamErrorSummary(rawText) {
  if (!rawText) return '';
  try {
    const parsed = JSON.parse(rawText);
    const err = parsed?.error;
    if (typeof err === 'string') return err;
    if (err && typeof err === 'object') {
      const parts = [err.code, err.type, err.message].filter(v => typeof v === 'string' && v.trim());
      if (parts.length) return parts.join(' - ');
    }
    if (typeof parsed?.message === 'string') return parsed.message;
    if (typeof parsed?.detail === 'string') return parsed.detail;
  } catch {
    // Non-JSON error body
  }
  return '';
}

function responseHasToolFollowup(data) {
  const msg = data?.choices?.[0]?.message;
  if (!msg || typeof msg !== 'object') return false;
  if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) return true;
  if (typeof msg.content === 'string' && /(?:[|｜]\s*){2}DSML/u.test(msg.content)) return true;
  return false;
}

export async function handleAiStatus(req, res, { trustProxy = false } = {}) {
  const cfg = readHostedLlmConfig();
  const clientIp = resolveClientIp(req, { trustProxy });
  const quota = peekHostedQuota('ai', clientIp, cfg.dailyLimit);
  return sendJson(res, 200, {
    ok: true,
    hosted: {
      available: cfg.available,
      providerName: cfg.providerName,
      model: cfg.model,
      limit: quota.limit,
      used: quota.used,
      remaining: cfg.available ? quota.remaining : 0,
      day: quota.day,
    },
  });
}

function isPublicHttpsByokHost(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/\.$/, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return false;
  }
  // Reject bare IPv4 / IPv6 literals on public hosted relays to prevent SSRF against loopback/private/metadata IPs.
  if (host.startsWith('[') || host.includes(':') || /^\d+(?:\.\d+){1,3}$/.test(host) || /^0x[0-9a-f]+$/i.test(host) || /^\d+$/.test(host)) {
    return false;
  }
  return host.includes('.');
}

function validateHostedPayloadBounds(payload) {
  if (!Array.isArray(payload?.messages) || payload.messages.length === 0) return '缺少对话内容';
  if (payload.messages.length > 48) return '单次免费体验对话消息条数过多，请清空对话或填写个人 API Key 后继续';
  let textChars = 0;
  let imageCount = 0;
  for (const msg of payload.messages) {
    if (typeof msg?.content === 'string') {
      textChars += msg.content.length;
    } else if (Array.isArray(msg?.content)) {
      for (const part of msg.content) {
        if (part?.type === 'text' && typeof part.text === 'string') textChars += part.text.length;
        else if (part?.type === 'image_url') imageCount += 1;
      }
    }
  }
  if (textChars > 64_000) return '单次免费体验对话文本过长，请精简上下文或填写个人 API Key';
  if (imageCount > 4) return '单次免费体验对话最多附带 4 张图片';
  return '';
}

export async function handleAiChat(req, res, { trustProxy = false, allowLocalEndpoint = true } = {}) {
  const byokKeyHeader = typeof req.headers['x-llm-byok-key'] === 'string' ? req.headers['x-llm-byok-key'].trim() : '';
  const bodyLimitBytes = byokKeyHeader ? MAX_AI_CHAT_BYTES : Math.min(MAX_AI_CHAT_BYTES, 6 * 1024 * 1024);
  let payload;
  try {
    payload = JSON.parse((await readBody(req, bodyLimitBytes)).toString('utf8'));
  } catch (err) {
    if (err instanceof BodyTooLargeError) {
      res.setHeader('Connection', 'close');
      const hint = byokKeyHeader
        ? '对话请求体过大（超过 20 MB），请减少附加图片数量或缩短内容'
        : '免费体验单次请求体过大（超过 6 MB），请减少图片或填写个人 API Key';
      return sendJson(res, 413, { ok: false, hint, error: { code: 'payload_too_large', hint } });
    }
    return sendJson(res, 400, { hint: '对话请求格式无效' });
  }
  const byokKey = byokKeyHeader;
  const byokBaseUrl = typeof req.headers['x-llm-byok-base-url'] === 'string' ? req.headers['x-llm-byok-base-url'].trim() : '';
  const usingHostedDefault = !byokKey;
  const hostedCfg = usingHostedDefault ? readHostedLlmConfig() : null;

  let apiKey = byokKey;
  let baseUrl = byokBaseUrl;
  let model = typeof payload?.model === 'string' ? payload.model.trim() : '';

  if (usingHostedDefault) {
    if (!hostedCfg?.available) {
      return sendJson(res, 400, { hint: '请填写服务地址、模型名称和 API Key' });
    }
    // Hosted mode locks both upstream base URL and model to prevent SSRF or switching to pricier models.
    apiKey = hostedCfg.apiKey;
    baseUrl = hostedCfg.baseUrl;
    model = hostedCfg.model;
  } else if (!baseUrl || !model) {
    return sendJson(res, 400, { hint: '请填写服务地址、模型名称和 API Key' });
  }

  let endpoint;
  try {
    endpoint = new URL(baseUrl);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname);
    if (!usingHostedDefault && !allowLocalEndpoint) {
      if (endpoint.protocol !== 'https:' || (endpoint.port && endpoint.port !== '443') ||
          !isPublicHttpsByokHost(endpoint.hostname) ||
          endpoint.username || endpoint.password || endpoint.search || endpoint.hash) throw new Error();
    } else if (!(endpoint.protocol === 'https:' || local && endpoint.protocol === 'http:') ||
        endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
      throw new Error();
    }
    endpoint.pathname = endpoint.pathname.replace(/\/+$/, '');
    if (!endpoint.pathname.endsWith('/chat/completions')) endpoint.pathname += (endpoint.pathname.endsWith('/') ? '' : '/') + 'chat/completions';
  } catch {
    return sendJson(res, 400, {
      hint: allowLocalEndpoint ? '需要 HTTPS 接口地址，本机服务也支持 HTTP' : '在线托管代理仅支持公网 HTTPS 模型接口地址',
    });
  }
  if (!Array.isArray(payload.messages) || !payload.messages.length) {
    return sendJson(res, 400, { hint: '缺少对话内容' });
  }
  if (usingHostedDefault) {
    const boundErr = validateHostedPayloadBounds(payload);
    if (boundErr) return sendJson(res, 400, { hint: boundErr });
  }

  const clientIp = resolveClientIp(req, { trustProxy });
  let reservation = null;
  let byokInflight = null;
  let verifiedByokDns = null;
  let continuedToken = null;
  let usedTurnToken = false;
  if (usingHostedDefault && hostedCfg) {
    const rawTurnToken = req.headers['x-hosted-turn-token'];
    const inflightGuard = rawTurnToken ? reserveHostedInflight('ai', clientIp) : null;
    if (inflightGuard && !inflightGuard.allowed) {
      return sendJson(res, 429, {
        ok: false,
        code: 'HOSTED_AI_BUSY',
        hint: '当前已有对话正在处理，请等待本轮完成后再发送。',
      });
    }
    const turnMatch = rawTurnToken ? consumeHostedTurnToken(rawTurnToken, clientIp) : null;
    usedTurnToken = Boolean(turnMatch);
    if (usedTurnToken) {
      continuedToken = turnMatch.token;
      reservation = inflightGuard;
    } else {
      inflightGuard?.release();
      reservation = reserveHostedQuota('ai', clientIp, hostedCfg.dailyLimit);
      if (!reservation.allowed) {
        if (reservation.busy) {
          return sendJson(res, 429, {
            ok: false,
            code: 'HOSTED_AI_BUSY',
            hint: '当前已有对话正在处理，请等待本轮完成后再发送。',
          });
        }
        return sendJson(res, 429, {
          ok: false,
          code: 'HOSTED_AI_LIMIT_EXCEEDED',
          hosted: {
            available: true,
            providerName: hostedCfg.providerName,
            model: hostedCfg.model,
            limit: reservation.limit,
            used: reservation.used,
            remaining: 0,
            day: reservation.day,
          },
          hint: `今日免登录免费 AI 对话额度（${hostedCfg.dailyLimit} 次/日）已用完，请点击右上角填写您自己的 API Key 继续使用。`,
        });
      }
    }
  } else if (!usingHostedDefault) {
    byokInflight = reserveHostedInflight('ai_byok', clientIp, Date.now(), MAX_BYOK_INFLIGHT_PER_IP);
    if (!byokInflight.allowed) {
      return sendJson(res, 429, {
        ok: false,
        code: 'BYOK_AI_BUSY',
        hint: '当前并发对话请求过多，请等待上一条完成后再试。',
      });
    }
    if (!allowLocalEndpoint) {
      try {
        verifiedByokDns = await verifyPublicHostDns(endpoint.hostname);
      } catch (err) {
        byokInflight.release();
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('内网') || msg.includes('保留') || msg.includes('受限') || msg.includes('拦截')) {
          return sendJson(res, 400, { hint: '在线托管代理仅支持公网 HTTPS 模型接口地址' });
        }
        return sendJson(res, 502, { hint: '模型服务域名解析失败，请检查地址后重试' });
      }
    }
  }

  const hasImageInput = payload.messages.some(
    msg => Array.isArray(msg?.content) && msg.content.some(part => part && part.type === 'image_url'),
  );
  const cancel = new AbortController();
  res.on('close', () => cancel.abort());
  const timeout = setTimeout(() => cancel.abort(), 90000);
  try {
    const fetchInit = {
      method: 'POST', redirect: 'error', signal: cancel.signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + apiKey },
      body: JSON.stringify({ model, messages: payload.messages,
        ...(Array.isArray(payload.tools) && payload.tools.length ? { tools: payload.tools } : {}), stream: false }),
    };
    const upstream = !usingHostedDefault && !allowLocalEndpoint
      ? await pinnedFetch(endpoint.href, fetchInit, verifiedByokDns)
      : await fetch(endpoint, fetchInit);
    if (!upstream.ok) {
      reservation?.release();
      const rawErrText = await readUpstreamPreviewText(upstream);
      const extracted = extractUpstreamErrorSummary(rawErrText);
      const safeReason = sanitizeUpstreamMessage(extracted, apiKey);
      const probeText = `${extracted} ${rawErrText.slice(0, 600)}`;
      if (hasImageInput && ![401, 403, 429].includes(upstream.status) && VISION_UNSUPPORTED_RE.test(probeText)) {
        return sendJson(res, upstream.status, { code: 'VISION_UNSUPPORTED', hint: VISION_UNSUPPORTED_HINT });
      }
      const hint = safeReason
        ? `模型服务返回 HTTP ${upstream.status}：${safeReason}`
        : `模型服务返回 HTTP ${upstream.status}，请检查模型、权限与额度`;
      return sendJson(res, upstream.status, { hint });
    }
    const data = await readUpstreamJsonWithLimit(upstream, MAX_AI_UPSTREAM_BYTES);
    if (usingHostedDefault && hostedCfg) {
      const quota = usedTurnToken
        ? (reservation?.release(), peekHostedQuota('ai', clientIp, hostedCfg.dailyLimit))
        : (reservation ? reservation.commit() : peekHostedQuota('ai', clientIp, hostedCfg.dailyLimit));
      const needsToolFollowup = responseHasToolFollowup(data);
      const nextTurnToken = needsToolFollowup
        ? (usedTurnToken ? continuedToken : issueHostedTurnToken(clientIp))
        : undefined;
      return sendJson(res, 200, {
        ...data,
        _hosted: {
          usedDefault: true,
          providerName: hostedCfg.providerName,
          model: hostedCfg.model,
          limit: quota.limit,
          used: quota.used,
          remaining: quota.remaining,
          day: quota.day,
          ...(nextTurnToken ? { turnToken: nextTurnToken } : {}),
        },
      });
    }
    return sendJson(res, 200, data);
  } catch {
    reservation?.release();
    if (!res.destroyed) return sendJson(res, 502, { hint: '模型服务未返回有效响应，请检查地址和网络后重试' });
  } finally {
    reservation?.release();
    byokInflight?.release();
    clearTimeout(timeout);
  }
}

const deepSeekAsrErrorHints = {
  400: 'DeepSeek 无法读取这段录音，请更换音频后重试',
  401: 'DeepSeek API Key 无效，请在 AI 助手设置中检查',
  402: 'DeepSeek 账户余额不足',
  403: 'DeepSeek 拒绝访问，请检查 API Key 权限',
  413: '录音超过 DeepSeek 的 8 MiB 上限，请分段处理',
  429: 'DeepSeek 请求过于频繁，请稍后重试',
  503: 'DeepSeek 语音识别服务繁忙，请稍后重试',
  504: 'DeepSeek 语音识别超时，请缩短录音后重试',
};

async function handleDeepSeekAsr(req, res) {
  const key = req.headers['x-llm-byok-key'];
  const fail = (status, hint) => sendJson(res, status, { ok: false, hint });
  if (typeof key !== 'string' || !key.trim()) return fail(400, '请先填写 DeepSeek API Key');
  if (req.headers['content-type'] !== 'audio/wav') return fail(415, '请提供 WAV 录音');
  let wav;
  try {
    wav = await readBody(req, MAX_DEEPSEEK_AUDIO_BYTES);
  } catch (error) {
    if (res.destroyed) return;
    if (error instanceof BodyTooLargeError) {
      res.setHeader('Connection', 'close');
      return fail(413, deepSeekAsrErrorHints[413]);
    }
    return fail(400, '录音上传未完成，请重试');
  }
  if (wav.length <= 44 || wav.toString('ascii', 0, 4) !== 'RIFF' || wav.toString('ascii', 8, 12) !== 'WAVE') {
    return fail(400, '请提供有效的 WAV 录音');
  }

  const form = new FormData();
  form.append('file', new Blob([wav], { type: 'audio/wav' }), 'speech.wav');
  const cancel = new AbortController();
  res.once('close', () => cancel.abort());
  const timeout = AbortSignal.timeout(120_000);
  try {
    const upstream = await fetch(DEEPSEEK_ASR_ENDPOINT, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key.trim() },
      body: form,
      redirect: 'error',
      signal: AbortSignal.any([cancel.signal, timeout]),
    });
    if (!upstream.ok) {
      await upstream.body?.cancel();
      return fail(upstream.status, deepSeekAsrErrorHints[upstream.status] ??
        `DeepSeek 语音识别返回 HTTP ${upstream.status}，请稍后重试`);
    }
    const result = await upstream.json();
    const transcript = typeof result?.text === 'string' ? result.text.trim() : '';
    if (!transcript) return fail(422, 'DeepSeek 未识别到可用的语音文本');
    if (transcript.length > 4000) return fail(422, '转写文本超过 4000 字符，请分段识别');
    return sendJson(res, 200, { ok: true, text: transcript });
  } catch {
    if (res.destroyed) return;
    if (timeout.aborted) return fail(504, deepSeekAsrErrorHints[504]);
    return fail(502, 'DeepSeek 语音识别服务未返回有效响应，请检查网络后重试');
  }
}

let activePickMcpFileChild = null;

async function handlePickMcpDictFile(req, res) {
  if (process.platform !== 'win32') {
    return sendJson(res, 200, { ok: false, unsupported: true, hint: '当前平台请手动输入本机 MCPDict.APK 或 mcpdict.db 绝对路径' });
  }
  if (activePickMcpFileChild) {
    return sendJson(res, 409, { ok: false, hint: '文件选择器已打开，请先完成或取消当前窗口' });
  }
  try {
    await readBody(req, 8 * 1024);
  } catch {
    // ignore empty body
  }
  const psScript = [
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    'Add-Type -AssemblyName System.Windows.Forms',
    '$owner = New-Object System.Windows.Forms.Form',
    '$owner.TopMost = $true',
    '$owner.ShowInTaskbar = $false',
    '$owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::FixedToolWindow',
    '$owner.Opacity = 0',
    '$owner.Size = New-Object System.Drawing.Size(1, 1)',
    '$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen',
    '$dlg = New-Object System.Windows.Forms.OpenFileDialog',
    "$dlg.Title = '选择本地汉字音典 APK 或 mcpdict.db 数据库'",
    "$dlg.Filter = '汉字音典 APK 或 SQLite 数据库 (*.apk;*.db;*.sqlite;*.sqlite3)|*.apk;*.db;*.sqlite;*.sqlite3|所有文件 (*.*)|*.*'",
    '$dlg.CheckFileExists = $true',
    'try { $res = $dlg.ShowDialog($owner); if ($res -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dlg.FileName) } } finally { $owner.Dispose() }',
  ].join('; ');
  const psExe = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((resolveDone) => {
    let settled = false;
    const child = execFile(
      psExe,
      ['-NoProfile', '-STA', '-Command', psScript],
      { windowsHide: true, timeout: 120_000 },
      (err, stdout) => {
        if (activePickMcpFileChild === child) activePickMcpFileChild = null;
        if (settled) return;
        settled = true;
        if (res.destroyed || res.headersSent) {
          resolveDone();
          return;
        }
        if (err) {
          sendJson(res, 500, { ok: false, hint: '打开本机文件选择器失败，请手动填写绝对路径' });
          resolveDone();
          return;
        }
        const chosen = String(stdout || '').replace(/^\uFEFF/, '').trim();
        if (!chosen) {
          sendJson(res, 200, { ok: true, cancelled: true, path: '' });
        } else {
          sendJson(res, 200, { ok: true, cancelled: false, path: chosen });
        }
        resolveDone();
      },
    );
    activePickMcpFileChild = child;
    res.once('close', () => {
      if (!settled && activePickMcpFileChild === child) {
        try { child.kill(); } catch { /* ignore */ }
        activePickMcpFileChild = null;
      }
    });
  });
}

async function handleEngineProxy(req, res, urlObj) {
  const streamArchive = urlObj.pathname === '/api/models/ipa-references/library-bundle/download';
  const timeoutMs = getEngineTimeoutMs(urlObj.pathname);
  const cancel = new AbortController();
  let timedOut = false;
  res.once('close', () => cancel.abort());
  const timeout = streamArchive ? null : setTimeout(() => {
    timedOut = true;
    cancel.abort(new Error('Upstream engine timeout'));
  }, timeoutMs);
  const targetPath = urlObj.pathname.replace(/^\/api/, '') + urlObj.search;
  const engineBaseUrl = getEngineBaseUrl();
  const targetUrl = `${engineBaseUrl}${targetPath}`;
  const maxBodyBytes = urlObj.pathname === '/api/models/local/mount-binary' ? MAX_MOUNT_BINARY_BYTES : MAX_BODY_BYTES;
  try {
    const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req, maxBodyBytes);
    const headers = {};
    if (body) headers['Content-Type'] = req.headers['content-type'] || 'application/json';
    const engineToken = resolveEngineToken();
    if (engineToken) headers['X-VoxFigura-Engine-Token'] = engineToken;
    const upstream = await fetch(targetUrl, {
      method: req.method,
      headers,
      body,
      signal: cancel.signal,
    });
    const isNdjsonStream = (upstream.headers.get('content-type') || '').includes('application/x-ndjson');
    if ((streamArchive || isNdjsonStream) && upstream.ok && upstream.body) {
      const respHeaders = { 'Cache-Control': 'no-store' };
      if (isNdjsonStream) respHeaders['X-Accel-Buffering'] = 'no';
      for (const name of ['content-type', 'content-length', 'content-disposition']) {
        const value = upstream.headers.get(name);
        if (value !== null) respHeaders[name] = value;
      }
      res.writeHead(upstream.status, respHeaders);
      await pipeline(Readable.fromWeb(upstream.body), res);
      return;
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.writeHead(upstream.status, {
      'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
      'Content-Length': buf.length,
      ...(upstream.headers.get('cache-control') === 'no-store' ? { 'Cache-Control': 'no-store' } : {}),
    });
    return res.end(buf);
  } catch (err) {
    if (res.destroyed || res.headersSent) {
      if (!res.destroyed) res.destroy();
      return;
    }
    if (err instanceof BodyTooLargeError) {
      res.setHeader('Connection', 'close');
      const limitMiB = Math.round(maxBodyBytes / (1024 * 1024));
      return sendJson(res, 413, {
        ok: false,
        error: { code: 'payload_too_large', hint: `请求体超过 ${limitMiB} MiB 上限，请缩减片段长度或分段处理` },
      });
    }
    if (timedOut) {
      const secs = Math.round(timeoutMs / 1000);
      return sendJson(res, 504, {
        ok: false,
        error: { code: 'engine_timeout', hint: `本地引擎处理超时（超过 ${secs} 秒），请缩短片段或切换设备` },
      });
    }
    return sendJson(res, 503, {
      ok: false,
      code: 'ENGINE_OFFLINE',
      hint: `本地 Python VTL/M27 引擎 (${engineBaseUrl}) 未启动: ${err instanceof Error ? err.message : 'unreachable'}`,
    });
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

export async function detectIpRegion(signal) {
  try {
    const signals = signal
      ? [signal, AbortSignal.timeout(REGION_DETECT_TIMEOUT_MS)]
      : [AbortSignal.timeout(REGION_DETECT_TIMEOUT_MS)];
    const resp = await fetch(REGION_TRACE_URL, {
      method: 'GET',
      redirect: 'error',
      headers: { Accept: 'text/plain', 'Cache-Control': 'no-cache' },
      signal: AbortSignal.any(signals),
    });
    if (!resp.ok) {
      await resp.body?.cancel();
      return 'unknown';
    }
    const text = await resp.text();
    const match = text.match(/^loc=([A-Z]{2})$/m);
    if (!match) return 'unknown';
    return match[1] === 'CN' ? 'cn' : 'global';
  } catch {
    return 'unknown';
  }
}

export function pickGithubReleaseAssetUrl(assets, channelKey) {
  if (!Array.isArray(assets) || assets.length === 0) return '';
  const installers = assets.filter((item) => {
    const name = typeof item?.name === 'string' ? item.name.trim().toLowerCase() : '';
    const url = typeof item?.browser_download_url === 'string' ? item.browser_download_url.trim() : '';
    if (!name || !url || !isAllowedUpdateUrl(url)) return false;
    return /\.(exe|zip|msi|7z)$/i.test(name);
  });
  if (installers.length === 0) return '';

  const pickByMatcher = (pred) => {
    const found = installers.find((item) => pred(String(item.name).toLowerCase()));
    return found ? new URL(found.browser_download_url.trim()).toString() : '';
  };

  return pickByMatcher((n) => n.includes('public') || n.includes('公开'))
    || pickByMatcher((n) => !n.includes('friends') && !n.includes('群友') && !n.includes('hackathon') && !n.includes('参赛'));
}

export function githubReleaseToManifest(release) {
  if (!release || typeof release !== 'object') return null;
  const tag = typeof release.tag_name === 'string' ? release.tag_name.trim() : '';
  const versionMatch = tag.match(/^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/);
  if (!versionMatch) return null;
  const version = versionMatch[1];
  const releasedAt = typeof release.published_at === 'string' ? release.published_at.slice(0, 10) : undefined;
  const title = typeof release.name === 'string' && release.name.trim()
    ? release.name.trim()
    : `VoxFigura ${tag}`;
  const notesMarkdown = typeof release.body === 'string' ? release.body.trim().slice(0, 65_536) : '';
  const notes = notesMarkdown
    ? notesMarkdown
      .split(/\r?\n/)
      .map((line) => line.replace(/^[-*•#\s]+/, '').trim())
      .filter(Boolean)
      .slice(0, 8)
    : undefined;
  const pageUrl = isAllowedUpdateUrl(release.html_url)
    ? new URL(release.html_url.trim()).toString()
    : GITHUB_RELEASES_PAGE_URL;
  const assets = Array.isArray(release.assets) ? release.assets : [];

  const buildChannel = (key) => {
    const downloadUrl = pickGithubReleaseAssetUrl(assets, key);
    return {
      version,
      ...(releasedAt ? { released_at: releasedAt } : {}),
      title,
      ...(notes && notes.length ? { notes } : {}),
      ...(notesMarkdown ? { notes_markdown: notesMarkdown } : {}),
      download_url: downloadUrl || pageUrl,
      page_url: pageUrl,
      github_download_url: downloadUrl || pageUrl,
      github_page_url: pageUrl,
    };
  };

  return sanitizeUpdateManifest({
    schema: 'voxfigura/update-manifest',
    updated_at: typeof release.published_at === 'string' ? release.published_at : undefined,
    channels: {
      public: buildChannel('public'),
    },
  });
}

async function fetchServerUpdateManifest(urls, signal) {
  for (const target of urls) {
    try {
      const upstream = await fetch(target, {
        method: 'GET',
        redirect: 'error',
        headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
        signal: AbortSignal.any([signal, AbortSignal.timeout(UPDATE_TIMEOUT_MS)]),
      });
      if (!upstream.ok) {
        await upstream.body?.cancel();
        continue;
      }
      const rawManifest = await upstream.json();
      const manifest = sanitizeUpdateManifest(rawManifest);
      if (manifest) {
        return { source: target, channelSource: 'server', manifest };
      }
    } catch {
      if (signal.aborted) return null;
    }
  }
  return null;
}

async function fetchGithubUpdateManifest(signal) {
  try {
    const upstream = await fetch(GITHUB_RELEASE_API_URL, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'VoxFigura-Updater/1.0',
        'Cache-Control': 'no-cache',
      },
      signal: AbortSignal.any([signal, AbortSignal.timeout(UPDATE_TIMEOUT_MS)]),
    });
    if (!upstream.ok) {
      await upstream.body?.cancel();
      return null;
    }
    const rawRelease = await upstream.json();
    const manifest = githubReleaseToManifest(rawRelease);
    if (!manifest) return null;
    return {
      source: GITHUB_RELEASES_PAGE_URL,
      channelSource: 'github',
      manifest,
    };
  } catch {
    return null;
  }
}

function parseManifestSemver(version) {
  const m = String(version || '').trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] || '' };
}

function compareManifestSemver(a, b) {
  const pa = parseManifestSemver(a);
  const pb = parseManifestSemver(b);
  if (!pa && !pb) return 0;
  if (pa && !pb) return 1;
  if (!pa && pb) return -1;
  for (const key of ['major', 'minor', 'patch']) {
    if (pa[key] > pb[key]) return 1;
    if (pa[key] < pb[key]) return -1;
  }
  if (!pa.pre && !pb.pre) return 0;
  if (!pa.pre && pb.pre) return 1;
  if (pa.pre && !pb.pre) return -1;
  return pa.pre === pb.pre ? 0 : pa.pre > pb.pre ? 1 : -1;
}

function manifestTargetVersion(manifest, edition) {
  const ch = manifest?.channels?.[edition] || manifest?.channels?.public || Object.values(manifest?.channels || {})[0];
  return typeof ch?.version === 'string' ? ch.version : '';
}

async function waitWithGrace(promise, graceMs) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), graceMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function handleUpdateCheck(req, res, url) {
  const override = typeof process.env.VOXFIGURA_UPDATE_URL === 'string' ? process.env.VOXFIGURA_UPDATE_URL.trim() : '';
  const cancel = new AbortController();
  res.once('close', () => cancel.abort());

  if (override) {
    if (!isAllowedUpdateUrl(override)) {
      return sendJson(res, 400, { ok: false, hint: '更新清单地址须为受信任域名的 HTTPS 链接' });
    }
    const direct = await fetchServerUpdateManifest([override], cancel.signal);
    if (res.destroyed || cancel.signal.aborted) return;
    if (direct) {
      return sendJson(res, 200, {
        ok: true,
        source: direct.source,
        channel_source: 'server',
        region: 'unknown',
        source_mode: 'server',
        manifest: direct.manifest,
      });
    }
    return sendJson(res, 502, { ok: false, hint: '暂时无法连接更新服务器，请检查网络后重试' });
  }

  const rawMode = (url?.searchParams?.get('source') || 'auto').trim().toLowerCase();
  const sourceMode = rawMode === 'server' || rawMode === 'github' ? rawMode : 'auto';
  const edition = 'public';
  let region = 'unknown';

  if (sourceMode === 'server' || sourceMode === 'github') {
    const result = sourceMode === 'github'
      ? await fetchGithubUpdateManifest(cancel.signal)
      : await fetchServerUpdateManifest(DEFAULT_UPDATE_MANIFEST_URLS, cancel.signal);
    if (res.destroyed || cancel.signal.aborted) return;
    if (result) {
      return sendJson(res, 200, {
        ok: true,
        source: result.source,
        channel_source: result.channelSource,
        region,
        source_mode: sourceMode,
        manifest: result.manifest,
      });
    }
  } else {
    region = await detectIpRegion(cancel.signal);
    if (res.destroyed || cancel.signal.aborted) return;
    const primaryKind = region === 'global' ? 'github' : 'server';
    const serverPromise = fetchServerUpdateManifest(DEFAULT_UPDATE_MANIFEST_URLS, cancel.signal);
    const githubPromise = fetchGithubUpdateManifest(cancel.signal);

    const primaryResult = await (primaryKind === 'github' ? githubPromise : serverPromise);
    if (res.destroyed || cancel.signal.aborted) return;
    const secondaryResult = primaryResult
      ? await waitWithGrace(primaryKind === 'github' ? serverPromise : githubPromise, 1200)
      : await (primaryKind === 'github' ? serverPromise : githubPromise);
    if (res.destroyed || cancel.signal.aborted) return;

    let chosen = primaryResult || secondaryResult;
    if (primaryResult && secondaryResult) {
      const cmp = compareManifestSemver(
        manifestTargetVersion(secondaryResult.manifest, edition),
        manifestTargetVersion(primaryResult.manifest, edition),
      );
      if (cmp > 0) {
        chosen = secondaryResult;
      }
    }
    if (chosen) {
      const serverItem = primaryKind === 'server' ? primaryResult : secondaryResult;
      const githubItem = primaryKind === 'github' ? primaryResult : secondaryResult;
      return sendJson(res, 200, {
        ok: true,
        source: chosen.source,
        channel_source: chosen.channelSource,
        region,
        source_mode: 'auto',
        manifest: chosen.manifest,
        ...(serverItem || githubItem
          ? {
            alternates: {
              ...(serverItem ? { server: serverItem } : {}),
              ...(githubItem ? { github: githubItem } : {}),
            },
          }
          : {}),
      });
    }
  }

  const hint = sourceMode === 'github'
    ? '暂时无法连接 GitHub Releases，请检查网络或切换为官方服务器'
    : sourceMode === 'server'
      ? '暂时无法连接官方更新服务器，请检查网络或切换为 GitHub Releases'
      : '暂时无法连接更新服务器与 GitHub Releases，请检查网络后重试';
  return sendJson(res, 502, { ok: false, hint, region, source_mode: sourceMode });
}

async function handleAnnouncementsCheck(req, res) {
  const override = typeof process.env.VOXFIGURA_ANNOUNCEMENTS_URL === 'string'
    ? process.env.VOXFIGURA_ANNOUNCEMENTS_URL.trim()
    : '';
  const targetUrl = override || DEFAULT_ANNOUNCEMENTS_URL;
  if (override && !isAllowedUpdateUrl(override)) {
    return sendJson(res, 400, { ok: false, hint: '公告清单地址须为受信任域名的 HTTPS 链接' });
  }
  const cancel = new AbortController();
  res.once('close', () => cancel.abort());
  try {
    const resp = await fetch(targetUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(ANNOUNCEMENTS_TIMEOUT_MS)]),
    });
    if (res.destroyed || cancel.signal.aborted) return;
    if (!resp.ok) {
      return sendJson(res, 502, { ok: false, hint: '暂时无法获取公告列表' });
    }
    const contentLength = resp.headers.get('content-length');
    if (contentLength !== null && (!/^\d+$/.test(contentLength) || Number(contentLength) > MAX_ANNOUNCEMENTS_BYTES)) {
      return sendJson(res, 502, { ok: false, hint: '公告清单体积超出限制' });
    }
    const text = await resp.text();
    if (Buffer.byteLength(text, 'utf8') > MAX_ANNOUNCEMENTS_BYTES) {
      return sendJson(res, 502, { ok: false, hint: '公告清单体积超出限制' });
    }
    const manifest = JSON.parse(text);
    if (!manifest || manifest.schema !== 'voxfigura-announcements/1' || !Array.isArray(manifest.items)) {
      return sendJson(res, 502, { ok: false, hint: '公告清单格式无效' });
    }
    return sendJson(res, 200, { ok: true, source: targetUrl, manifest });
  } catch {
    if (!res.destroyed && !cancel.signal.aborted) {
      return sendJson(res, 502, { ok: false, hint: '暂时无法连接公告服务器' });
    }
  }
}

let cachedDownloadsDirPromise = null;

export function resolveUserDownloadsDir() {
  if (!cachedDownloadsDirPromise) {
    cachedDownloadsDirPromise = new Promise((resolve) => {
      const fallback = join(homedir(), 'Downloads');
      if (process.platform !== 'win32') {
        resolve(fallback);
        return;
      }
      execFile(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; (New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path",
        ],
        { windowsHide: true, timeout: 3000, encoding: 'utf8' },
        (err, stdout) => {
          const detected = !err && typeof stdout === 'string' ? stdout.trim() : '';
          if (detected && existsSync(detected)) {
            resolve(detected);
            return;
          }
          resolve(fallback);
        },
      );
    });
  }
  return cachedDownloadsDirPromise;
}

export function createProxyServer(extension, { expectedOrigin, serveStatic, listenPort } = {}) {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const path = url.pathname;
      const check = validateProxyRequest(req, path, { expectedOrigin, listenPort });
      if (!check.ok) {
        req.resume();
        return sendJson(res, check.status, {
          ok: false,
          error: { code: check.code, hint: check.hint },
          hint: check.hint,
        });
      }
      if (serveStatic && !path.startsWith('/api/')) return await serveStatic(req, res, url);
      if (path === '/api/health') return sendJson(res, 200, { ok: true, service: 'vocalcut-node-proxy', engine_url: getEngineBaseUrl() });
      if (req.method === 'GET' && path === '/api/system/downloads-dir') {
        const downloadsDir = await resolveUserDownloadsDir();
        return sendJson(res, 200, { ok: true, downloadsDir });
      }
      if (req.method === 'GET' && path === '/api/app/update-check') return await handleUpdateCheck(req, res, url);
      if (req.method === 'GET' && path === '/api/app/announcements') return await handleAnnouncementsCheck(req, res);
      if ((path === '/api/portable/locale' || path.startsWith('/api/portable/cache')) && await handlePortableCacheRequest(req, res, url)) return;
      if (path.startsWith('/api/studio/')) return await studioEncoding(req, res, url);
      if (path.startsWith('/api/user-data/') && await handleUserDataRequest(req, res, url)) return;
      if (req.method === 'GET' && path === '/api/ai/status') return await handleAiStatus(req, res);
      if (req.method === 'POST' && path === '/api/ai/chat') return await handleAiChat(req, res);
      if (req.method === 'POST' && path === '/api/explore/fetch-url') {
        let body;
        try {
          body = await readBody(req, 32 * 1024);
        } catch (err) {
          if (err instanceof BodyTooLargeError) {
            res.setHeader('Connection', 'close');
            return sendJson(res, 413, { ok: false, blocked: false, message: '请求体过大（超过 32 KiB 上限）' });
          }
          throw err;
        }
        let parsed = null;
        try {
          parsed = JSON.parse(body.toString('utf8'));
        } catch {
          return sendJson(res, 400, { ok: false, blocked: false, message: '请求 JSON 格式无效' });
        }
        const clientIp = resolveClientIp(req);
        if (exploreFetchInflightGlobal >= MAX_EXPLORE_FETCH_INFLIGHT_GLOBAL) {
          return sendJson(res, 429, { ok: false, blocked: false, code: 'EXPLORE_FETCH_BUSY', message: '网页抓取并发请求过多，请稍后再试' });
        }
        const inflight = reserveHostedInflight('explore_fetch', clientIp, Date.now(), MAX_EXPLORE_FETCH_INFLIGHT_PER_IP);
        if (!inflight.allowed) {
          return sendJson(res, 429, { ok: false, blocked: false, code: 'EXPLORE_FETCH_BUSY', message: '当前网页抓取请求过多，请稍后再试' });
        }
        exploreFetchInflightGlobal += 1;
        const cancel = new AbortController();
        res.once('close', () => cancel.abort());
        try {
          const result = await fetchPublicExplorePage(parsed?.url, { signal: cancel.signal });
          if (res.destroyed || cancel.signal.aborted) return;
          return sendJson(res, result.ok ? 200 : (result.status || 400), result);
        } finally {
          exploreFetchInflightGlobal = Math.max(0, exploreFetchInflightGlobal - 1);
          inflight.release();
        }
      }
      if (req.method === 'POST' && path === '/api/ai/deepseek-asr') return await handleDeepSeekAsr(req, res);
      if (req.method === 'POST' && path === '/api/lexicons/mcpdict/pick-file') return await handlePickMcpDictFile(req, res);
      if (/^\/api\/(vtl|m27|models|lexicons)\//.test(path)) return await handleEngineProxy(req, res, url);
      if (extension && await extension(req, res, url) !== false) return;
      return sendJson(res, 404, { ok: false, hint: '未找到该接口' });
    } catch {
      if (!res.headersSent && !res.destroyed) sendJson(res, 500, { hint: '本地服务未完成请求' });
      else res.end();
    }
  });
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 70_000;
  server.requestTimeout = 0;
  return server;
}

export function startProxy(extension, defaultPort = 3001) {
  const requestedHost = (process.env.HOST || '127.0.0.1').trim();
  const host = isLoopbackHostname(requestedHost) || process.env.VOCALCUT_ALLOW_NON_LOOPBACK === '1'
    ? requestedHost
    : '127.0.0.1';
  const port = Number(process.env.PORT || defaultPort);
  createProxyServer(extension, { listenPort: port }).listen(port, host, () => {
    console.log('VoxFigura proxy listening on http://' + host + ':' + port);
  });
}

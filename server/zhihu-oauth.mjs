import { randomBytes, timingSafeEqual } from 'node:crypto';
import { sendJson } from './proxy.mjs';
import { peekHostedQuota, readHostedZhihuLimits, resolveClientIp } from './hosted-quota.mjs';

const ZHIHU_OAUTH_AUTHORIZE_URL = 'https://openapi.zhihu.com/authorize';
const ZHIHU_OAUTH_TOKEN_URL = 'https://openapi.zhihu.com/access_token';
const ZHIHU_OAUTH_USER_URL = 'https://openapi.zhihu.com/user';
const ZHIHU_API_ROOT = 'https://developer.zhihu.com';

const SESSION_COOKIE_NAME = 'voxfigura_zhihu_sid';
const PENDING_COOKIE_NAME = 'voxfigura_zhihu_oauth_pending';
const DEFAULT_SESSION_COOKIE_PATH = '/api/zhihu/';
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const SESSION_TTL_SEC = 8 * 60 * 60;
const PENDING_LOGIN_TTL_MS = 10 * 60 * 1000;
const PENDING_LOGIN_TTL_SEC = 10 * 60;
const MAX_SESSIONS = 2000;
const MAX_PENDING_LOGINS = 4000;

export const ZHIHU_OAUTH_USER_INTERFACES = Object.freeze([
  { id: 'contents', name: '我的创作', endpoint: '/api/v1/user/contents' },
  { id: 'followees', name: '我的关注', endpoint: '/api/v1/user/followees' },
  { id: 'favlists', name: '收藏夹', endpoint: '/api/v1/user/favlists' },
  { id: 'favlist_contents', name: '收藏内容', endpoint: '/api/v1/user/favlist_contents' },
  { id: 'collections', name: '近期收藏', endpoint: '/api/v1/user/collections' },
]);

const INTERFACE_BY_ID = new Map(ZHIHU_OAUTH_USER_INTERFACES.map((item) => [item.id, item]));

// In-memory session stores scoped to this Node process (no DB or disk persistence).
// Pending OAuth attempts are isolated from authorized sessions so unauthenticated traffic cannot evict logged-in users.
const sessions = new Map();
const pendingLogins = new Map();

function sanitizeRedirectUrl(rawValue) {
  const value = String(rawValue || '').trim();
  if (!value) return '';
  if (value.startsWith('/') && !value.startsWith('//') && !/[\r\n]/.test(value)) {
    return value;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    return '';
  }
  return '';
}

function derivePostLoginUrl(redirectUri) {
  const explicit = sanitizeRedirectUrl(process.env.ZHIHU_OAUTH_POST_LOGIN_URL);
  if (explicit) return explicit;
  const cleanRedirect = sanitizeRedirectUrl(redirectUri);
  if (!cleanRedirect || cleanRedirect.startsWith('/')) return '/';
  try {
    const parsed = new URL(cleanRedirect);
    const trimmedPath = parsed.pathname.replace(/\/api\/zhihu\/oauth\/callback\/?$/i, '/');
    parsed.pathname = trimmedPath.endsWith('/') ? trimmedPath : `${trimmedPath}/`;
    parsed.search = '';
    parsed.hash = '';
    return parsed.href;
  } catch {
    return '/';
  }
}

function readOAuthConfig() {
  const appId = String(process.env.ZHIHU_OAUTH_APP_ID || '').trim();
  const appKey = String(process.env.ZHIHU_OAUTH_APP_KEY || '').trim();
  const redirectUri = sanitizeRedirectUrl(process.env.ZHIHU_OAUTH_REDIRECT_URI);
  const postLoginUrl = derivePostLoginUrl(redirectUri);
  return {
    appId,
    appKey,
    redirectUri,
    postLoginUrl,
    configured: Boolean(appId && appKey && redirectUri),
  };
}

function resolveAccessSecret(req) {
  const byok = req.headers?.['x-zhihu-byok-secret'];
  if (typeof byok === 'string' && byok.trim().length > 0) {
    return byok.trim();
  }
  return String(process.env.ZHIHU_ACCESS_SECRET || '').trim();
}

function isHttpsRequest(req) {
  const protoHeader = String(req.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return protoHeader === 'https' || Boolean(req.socket?.encrypted);
}

function extractRequestHostname(req) {
  const rawHost = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (!rawHost) return '';
  if (rawHost.startsWith('[')) {
    const closeIdx = rawHost.indexOf(']');
    return closeIdx > 0 ? rawHost.slice(1, closeIdx) : rawHost;
  }
  return rawHost.split(':', 1)[0];
}

function normalizeBareHost(hostname) {
  return String(hostname || '').trim().toLowerCase().replace(/^www\./, '');
}

function resolveCookieOptions(req, cfg = readOAuthConfig()) {
  const httpsReq = isHttpsRequest(req);
  let redirectParsed = null;
  let hostMatchesRedirect = false;
  if (cfg.redirectUri && !cfg.redirectUri.startsWith('/')) {
    try {
      redirectParsed = new URL(cfg.redirectUri);
      const reqHost = extractRequestHostname(req);
      hostMatchesRedirect = Boolean(reqHost) && normalizeBareHost(reqHost) === normalizeBareHost(redirectParsed.hostname);
    } catch {
      redirectParsed = null;
    }
  }
  const secure = httpsReq || (hostMatchesRedirect && redirectParsed?.protocol === 'https:');

  const explicit = String(process.env.ZHIHU_OAUTH_COOKIE_PATH || '').trim();
  if (explicit && /^\/[^\s;\r\n]*\/$/.test(explicit) && !explicit.includes('//')) {
    return { path: explicit, secure };
  }

  const rawUrl = String(req.url || '');
  const fwdPrefix = String(req.headers?.['x-forwarded-prefix'] || '').split(',')[0].trim();
  if (rawUrl.startsWith('/voxfigura/app/api/zhihu/') || fwdPrefix.startsWith('/voxfigura/app')) {
    return { path: '/voxfigura/app/api/zhihu/', secure };
  }

  if (redirectParsed && (hostMatchesRedirect || httpsReq)) {
    const derived = redirectParsed.pathname.replace(/\/oauth\/callback\/?$/i, '/');
    if (/^\/[^\s;\r\n]*\/$/.test(derived) && !derived.includes('//')) {
      return { path: derived, secure };
    }
  }

  return { path: DEFAULT_SESSION_COOKIE_PATH, secure };
}

function buildCookieHeader(cookieName, value, req, maxAgeSec, cfg = readOAuthConfig()) {
  const { path, secure } = resolveCookieOptions(req, cfg);
  const parts = [
    `${cookieName}=${value}`,
    'HttpOnly',
    'SameSite=Lax',
    `Path=${path}`,
    `Max-Age=${maxAgeSec}`,
  ];
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function readCookieToken(req, cookieName) {
  const raw = String(req.headers?.cookie || '');
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(`${cookieName}=`)) continue;
    const val = trimmed.slice(cookieName.length + 1).trim();
    if (!val || !/^[A-Za-z0-9_-]{8,128}$/.test(val)) return null;
    return val;
  }
  return null;
}

function readSessionId(req) {
  return readCookieToken(req, SESSION_COOKIE_NAME);
}

function readPendingLoginId(req) {
  return readCookieToken(req, PENDING_COOKIE_NAME);
}

function purgeExpiredSessions(now = Date.now()) {
  for (const [id, entry] of sessions) {
    if (entry.sessionExpiresAt <= now) {
      sessions.delete(id);
    }
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldest = sessions.keys().next().value;
    if (oldest === undefined) break;
    sessions.delete(oldest);
  }
}

function purgeExpiredPendingLogins(now = Date.now()) {
  for (const [id, pending] of pendingLogins) {
    if (pending.expiresAt <= now) {
      pendingLogins.delete(id);
    }
  }
  while (pendingLogins.size >= MAX_PENDING_LOGINS) {
    const oldest = pendingLogins.keys().next().value;
    if (oldest === undefined) break;
    pendingLogins.delete(oldest);
  }
}

function findSession(req) {
  const id = readSessionId(req);
  if (!id) return null;
  const entry = sessions.get(id) || null;
  if (!entry) return null;
  if (entry.sessionExpiresAt <= Date.now()) {
    sessions.delete(id);
    return null;
  }
  // True LRU touch on read
  sessions.delete(id);
  sessions.set(id, entry);
  return entry;
}

function createPendingLogin(req, res, cfg) {
  const now = Date.now();
  purgeExpiredPendingLogins(now);
  const existingPendingId = readPendingLoginId(req);
  if (existingPendingId) {
    pendingLogins.delete(existingPendingId);
  }
  const id = randomBytes(24).toString('base64url');
  const state = randomBytes(24).toString('base64url');
  const pending = {
    id,
    state,
    expiresAt: now + PENDING_LOGIN_TTL_MS,
  };
  pendingLogins.set(id, pending);
  // Use a dedicated short-lived pending cookie so starting/abandoning login never overwrites an active session cookie.
  res.setHeader('Set-Cookie', buildCookieHeader(PENDING_COOKIE_NAME, id, req, PENDING_LOGIN_TTL_SEC, cfg));
  return pending;
}

function consumePendingLogin(req) {
  const id = readPendingLoginId(req);
  if (!id) return null;
  const pending = pendingLogins.get(id) || null;
  pendingLogins.delete(id);
  if (!pending || pending.expiresAt <= Date.now()) {
    return null;
  }
  return pending;
}

function expireTokenIfNeeded(entry) {
  if (!entry) return;
  if (entry.token && entry.expiresAt && entry.expiresAt <= Date.now()) {
    entry.token = null;
    entry.expiresAt = null;
    entry.stateVerified = null;
    entry.profile = null;
    entry.error = { code: 'TOKEN_EXPIRED', message: '知乎账号授权已过期，请重新登录。' };
  }
}

function safeStringEqual(left, right) {
  const a = Buffer.from(String(left || ''), 'utf8');
  const b = Buffer.from(String(right || ''), 'utf8');
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

function sanitizeAvatarUrl(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  try {
    const parsed = new URL(text);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch {
    return null;
  }
}

function sanitizeProfileUrl(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  try {
    const parsed = new URL(text);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.hostname === 'zhihu.com' || parsed.hostname.endsWith('.zhihu.com')) {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

function extractProfile(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const source = payload.user || payload.profile || payload.data || payload.Data || payload;
  if (!source || typeof source !== 'object') return null;
  const name = source.name || source.fullname || source.Fullname || source.nickname || source.Nickname || null;
  const avatarUrl = sanitizeAvatarUrl(source.avatar_url || source.AvatarUrl || source.avatar);
  const headline = source.headline || source.Headline || null;
  const url = sanitizeProfileUrl(source.url || source.Url || source.profile_url);
  if (!name && !avatarUrl && !url) return null;
  return {
    name: name ? String(name).slice(0, 80) : null,
    avatarUrl,
    headline: headline ? String(headline).slice(0, 160) : null,
    url,
  };
}

async function fetchOAuthProfile(oauthToken, accessSecret) {
  if (!oauthToken) return null;
  const headers = {
    'X-OAuth-Token': oauthToken,
    'X-Request-Timestamp': String(Math.floor(Date.now() / 1000)),
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  if (accessSecret) {
    headers.Authorization = `Bearer ${accessSecret}`;
  }
  try {
    const upstream = await fetch(ZHIHU_OAUTH_USER_URL, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers,
    });
    const text = await upstream.text();
    let payload = null;
    try {
      payload = JSON.parse(text);
    } catch {
      return null;
    }
    if (!upstream.ok && !payload?.data && !payload?.Data && !payload?.user) {
      return null;
    }
    return extractProfile(payload);
  } catch {
    return null;
  }
}

function sendRedirect(res, location) {
  res.writeHead(302, {
    Location: location,
    'Cache-Control': 'no-store',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "frame-ancestors 'none'",
  });
  res.end();
}

function appendQuery(baseUrl, params) {
  const isRelative = baseUrl.startsWith('/');
  const parsed = new URL(baseUrl, 'https://voxfigura.invalid');
  for (const [key, val] of Object.entries(params)) {
    if (val !== undefined && val !== null && val !== '') {
      parsed.searchParams.set(key, String(val));
    }
  }
  return isRelative ? `${parsed.pathname}${parsed.search}${parsed.hash}` : parsed.href;
}

export function getOAuthToken(req) {
  const entry = findSession(req);
  expireTokenIfNeeded(entry);
  return entry?.token || '';
}

export function hasAuthorizedOAuthSession(req) {
  return Boolean(getOAuthToken(req));
}

async function handleOAuthStatus(req, res, opts = {}) {
  const cfg = readOAuthConfig();
  const entry = findSession(req);
  expireTokenIfNeeded(entry);
  const accessSecret = resolveAccessSecret(req);
  const hasServerAccessSecret = Boolean(String(process.env.ZHIHU_ACCESS_SECRET || '').trim());
  const clientIp = resolveClientIp(req, opts);
  const zhihuLimits = readHostedZhihuLimits();
  const searchQuota = peekHostedQuota('zhihu_search', clientIp, zhihuLimits.searchDailyLimit);
  const zhidaQuota = peekHostedQuota('zhihu_zhida', clientIp, zhihuLimits.zhidaDailyLimit);

  if (entry?.token && !entry.profile && accessSecret) {
    const fetched = await fetchOAuthProfile(entry.token, accessSecret);
    if (fetched) entry.profile = fetched;
  }

  return sendJson(res, 200, {
    ok: true,
    configured: cfg.configured,
    callbackConfigured: Boolean(cfg.redirectUri),
    authorized: Boolean(entry?.token),
    appId: cfg.appId || null,
    redirectUri: cfg.redirectUri || null,
    hasServerAccessSecret,
    hosted: {
      searchAvailable: hasServerAccessSecret,
      searchLimit: searchQuota.limit,
      searchUsed: searchQuota.used,
      searchRemaining: hasServerAccessSecret ? searchQuota.remaining : 0,
      zhidaAvailable: hasServerAccessSecret,
      zhidaLimit: zhidaQuota.limit,
      zhidaUsed: zhidaQuota.used,
      zhidaRemaining: hasServerAccessSecret ? zhidaQuota.remaining : 0,
      day: searchQuota.day,
    },
    profile: entry?.profile ?? null,
    stateVerified: entry?.stateVerified ?? null,
    expiresAt: entry?.expiresAt ? new Date(entry.expiresAt).toISOString() : null,
    error: entry?.error ?? null,
    interfaces: ZHIHU_OAUTH_USER_INTERFACES,
  });
}

function handleOAuthLogin(req, res, urlObj) {
  const cfg = readOAuthConfig();
  const wantsJson = urlObj.searchParams.get('format') === 'json';
  if (!cfg.configured) {
    if (wantsJson) {
      return sendJson(res, 503, {
        ok: false,
        code: 'OAUTH_NOT_CONFIGURED',
        message: '知乎 OAuth 登录尚未配置公网回调参数。',
      });
    }
    return sendRedirect(res, appendQuery(cfg.postLoginUrl, { zhihu_oauth: 'error', reason: 'OAUTH_NOT_CONFIGURED' }));
  }

  const pending = createPendingLogin(req, res, cfg);

  const target = new URL(ZHIHU_OAUTH_AUTHORIZE_URL);
  target.searchParams.set('redirect_uri', cfg.redirectUri);
  target.searchParams.set('app_id', cfg.appId);
  target.searchParams.set('response_type', 'code');
  target.searchParams.set('state', pending.state);
  return sendRedirect(res, target.toString());
}

async function handleOAuthCallback(req, res, urlObj) {
  const cfg = readOAuthConfig();
  const prevSid = readSessionId(req);
  const existingSession = prevSid ? sessions.get(prevSid) || null : null;
  const hadPendingCookie = Boolean(readPendingLoginId(req));
  // Consume the single-use pending login synchronously before any await to prevent replay or login CSRF.
  const pending = consumePendingLogin(req);

  const fail = (code, message) => {
    if (hadPendingCookie) {
      res.setHeader('Set-Cookie', buildCookieHeader(PENDING_COOKIE_NAME, '', req, 0, cfg));
    }
    // Never pollute an already-authorized session when an unsolicited callback arrives without a valid pending attempt.
    if (existingSession && pending && !existingSession.token) {
      existingSession.error = { code, message };
    }
    return sendRedirect(res, appendQuery(cfg.postLoginUrl, { zhihu_oauth: 'error', reason: code }));
  };

  if (!cfg.configured) {
    return fail('OAUTH_NOT_CONFIGURED', '知乎 OAuth 服务端配置不完整。');
  }
  if (!pending) {
    return fail('SESSION_MISSING', '未找到有效的知乎登录会话，请重新发起知乎登录。');
  }

  const code = (urlObj.searchParams.get('authorization_code') || urlObj.searchParams.get('code') || '').trim();
  const returnedState = (urlObj.searchParams.get('state') || '').trim();

  if (!code) {
    return fail('CODE_MISSING', '知乎回调缺少授权码。');
  }
  if (returnedState) {
    if (!safeStringEqual(returnedState, pending.state)) {
      return fail('STATE_MISMATCH', '登录状态校验未通过，请重新发起知乎登录。');
    }
  } else if (process.env.ZHIHU_OAUTH_ALLOW_STATELESS !== '1') {
    return fail('STATE_MISSING', '知乎回调缺少状态校验参数，请重新发起知乎登录。');
  }

  let payload = null;
  try {
    const formBody = new URLSearchParams({
      app_id: cfg.appId,
      app_key: cfg.appKey,
      grant_type: 'authorization_code',
      redirect_uri: cfg.redirectUri,
      code,
    }).toString();
    const upstream = await fetch(ZHIHU_OAUTH_TOKEN_URL, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: formBody,
    });
    const text = await upstream.text();
    payload = JSON.parse(text);
  } catch {
    return fail('TOKEN_EXCHANGE_FAILED', '与知乎开放平台交换访问令牌失败，请稍后重试。');
  }

  const token = String(
    payload?.access_token || payload?.data?.access_token || payload?.Data?.access_token || '',
  ).trim();
  if (!token) {
    return fail('TOKEN_EXCHANGE_FAILED', '知乎开放平台未返回有效的访问令牌。');
  }

  const rawExpires = Number(payload?.expires_in ?? payload?.data?.expires_in ?? payload?.Data?.expires_in);
  const accessSecret = resolveAccessSecret(req);
  const inlineProfile = extractProfile(payload);
  const remoteProfile = await fetchOAuthProfile(token, accessSecret);

  // Rotate session ID upon successful OAuth authentication to defeat session fixation.
  if (prevSid) {
    sessions.delete(prevSid);
  }
  purgeExpiredSessions();
  const newId = randomBytes(24).toString('base64url');
  const now = Date.now();
  const entry = {
    id: newId,
    token,
    expiresAt: Number.isFinite(rawExpires) && rawExpires > 0 ? now + rawExpires * 1000 : now + SESSION_TTL_MS,
    profile: remoteProfile || inlineProfile || null,
    stateVerified: Boolean(returnedState),
    error: null,
    sessionExpiresAt: now + SESSION_TTL_MS,
  };
  sessions.set(newId, entry);
  res.setHeader('Set-Cookie', [
    buildCookieHeader(SESSION_COOKIE_NAME, newId, req, SESSION_TTL_SEC, cfg),
    buildCookieHeader(PENDING_COOKIE_NAME, '', req, 0, cfg),
  ]);

  return sendRedirect(res, appendQuery(cfg.postLoginUrl, { zhihu_oauth: 'ok' }));
}

function handleOAuthLogout(req, res) {
  req.resume();
  const cfg = readOAuthConfig();
  const sid = readSessionId(req);
  const pendingId = readPendingLoginId(req);
  if (sid) {
    sessions.delete(sid);
  }
  if (pendingId) {
    pendingLogins.delete(pendingId);
  }
  res.setHeader('Set-Cookie', [
    buildCookieHeader(SESSION_COOKIE_NAME, '', req, 0, cfg),
    buildCookieHeader(PENDING_COOKIE_NAME, '', req, 0, cfg),
  ]);
  return sendJson(res, 200, { ok: true });
}

async function fetchZhihuUserEndpoint(endpoint, query, accessSecret, oauthToken, signal) {
  const ts = String(Math.floor(Date.now() / 1000));
  const reqSignal = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(18000)])
    : AbortSignal.timeout(18000);
  const qs = new URLSearchParams(query).toString();
  const upstream = await fetch(`${ZHIHU_API_ROOT}${endpoint}${qs ? `?${qs}` : ''}`, {
    method: 'GET',
    redirect: 'error',
    signal: reqSignal,
    headers: {
      Authorization: `Bearer ${accessSecret}`,
      'X-OAuth-Token': oauthToken,
      'X-Request-Timestamp': ts,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
  });
  const text = await upstream.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, code: 'INVALID_RESPONSE', message: '知乎开放平台返回了无法解析的响应' };
  }
  const apiCode = json?.Code ?? json?.code ?? json?.error?.code;
  if (upstream.status === 429 || String(apiCode) === '30001' || String(apiCode) === '30002') {
    const numericCode = String(apiCode) === '30002' ? 30002 : 30001;
    return { ok: false, code: numericCode, message: '知乎开放平台接口达到频率或当日配额限制' };
  }
  if (!upstream.ok || (apiCode !== undefined && apiCode !== null && Number(apiCode) !== 0)) {
    return {
      ok: false,
      code: apiCode ?? upstream.status,
      message: `知乎开放平台接口未完成请求 (${apiCode ?? upstream.status})`,
    };
  }
  return { ok: true, data: json };
}

const ALLOWED_CONTENT_TYPES = new Set(['all', 'answer', 'article', 'question', 'answer_article']);

function normalizeUserDataItem(raw, kind, entryProfile) {
  if (!raw || typeof raw !== 'object') return raw;
  const item = { ...raw };
  if (kind === 'favlists') {
    if (item.UrlToken !== undefined && item.UrlToken !== null) {
      item.UrlToken = String(item.UrlToken).trim();
    }
    if (typeof item.Title === 'string') {
      item.Title = item.Title.trim();
    }
    if (typeof item.Description === 'string') {
      item.Description = item.Description.trim();
    }
    return item;
  }
  if (item.VoteUpCount === undefined && typeof item.LikeCount === 'number' && Number.isFinite(item.LikeCount)) {
    item.VoteUpCount = item.LikeCount;
  }
  const authorObj = item.Author && typeof item.Author === 'object' ? item.Author : null;
  if (authorObj) {
    if (!item.AuthorName && typeof authorObj.Name === 'string' && authorObj.Name.trim()) {
      item.AuthorName = authorObj.Name.trim().slice(0, 80);
    }
    if (!item.AuthorUrlToken && typeof authorObj.UrlToken === 'string' && authorObj.UrlToken.trim()) {
      item.AuthorUrlToken = authorObj.UrlToken.trim().slice(0, 120);
    }
    if (!item.AuthorUrl && typeof authorObj.Url === 'string') {
      const safeAuthorUrl = sanitizeProfileUrl(authorObj.Url);
      if (safeAuthorUrl) item.AuthorUrl = safeAuthorUrl;
    }
  } else if (kind === 'contents' && entryProfile) {
    if (!item.AuthorName && entryProfile.name) {
      item.AuthorName = entryProfile.name;
    }
    if (!item.AuthorUrl && entryProfile.url) {
      item.AuthorUrl = entryProfile.url;
    }
  }
  return item;
}

function extractPaging(data, offset, limit, itemCount) {
  const pagingObj = data?.Data?.Paging && typeof data.Data.Paging === 'object' ? data.Data.Paging : null;
  const isEnd = pagingObj && typeof pagingObj.IsEnd === 'boolean' ? pagingObj.IsEnd : itemCount < limit;
  const rawNext = Number(pagingObj?.NextOffset);
  const nextOffset = isEnd
    ? null
    : Number.isSafeInteger(rawNext) && rawNext > offset
      ? rawNext
      : offset + Math.max(itemCount, limit);
  return { isEnd, nextOffset };
}

async function handleOAuthUserData(req, res, urlObj) {
  const kind = String(urlObj.searchParams.get('kind') || '').trim();
  const def = INTERFACE_BY_ID.get(kind);
  if (!def) {
    return sendJson(res, 400, { ok: false, code: 'INVALID_USER_INTERFACE', message: '不支持的知乎个人数据类型。' });
  }

  const oauthToken = getOAuthToken(req);
  if (!oauthToken) {
    return sendJson(res, 401, { ok: false, code: 'LOGIN_REQUIRED', message: '请先使用知乎账号登录。' });
  }

  const accessSecret = resolveAccessSecret(req);
  if (!accessSecret) {
    return sendJson(res, 200, {
      ok: false,
      code: 'ACCESS_SECRET_REQUIRED',
      message: '已完成知乎账号登录；读取个人创作与收藏夹还需开放平台 Access Secret（可在「连接配置」中临时填入，或由服务端配置 ZHIHU_ACCESS_SECRET）。',
    });
  }

  const limit = Math.min(50, Math.max(1, Math.trunc(Number(urlObj.searchParams.get('limit'))) || 50));
  const rawOffset = Number(urlObj.searchParams.get('offset') || 0);
  const offset = Number.isSafeInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;
  const rawContentType = String(urlObj.searchParams.get('contentType') || 'all').trim().toLowerCase();
  if (kind === 'contents' && !ALLOWED_CONTENT_TYPES.has(rawContentType)) {
    return sendJson(res, 400, { ok: false, code: 'INVALID_CONTENT_TYPE', message: '不支持的创作内容筛选类型。' });
  }

  const controller = new AbortController();
  res.once('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  try {
    const entryProfile = findSession(req)?.profile ?? null;

    if (kind === 'contents' && rawContentType === 'answer_article') {
      const [ansRes, artRes] = await Promise.all([
        fetchZhihuUserEndpoint(
          def.endpoint,
          { Limit: String(limit), Offset: String(offset), ContentType: 'answer', SortField: 'ts', SortOrder: 'desc' },
          accessSecret,
          oauthToken,
          controller.signal,
        ),
        fetchZhihuUserEndpoint(
          def.endpoint,
          { Limit: String(limit), Offset: String(offset), ContentType: 'article', SortField: 'ts', SortOrder: 'desc' },
          accessSecret,
          oauthToken,
          controller.signal,
        ),
      ]);
      if (controller.signal.aborted || res.destroyed) return;
      if (!ansRes.ok && !artRes.ok) {
        return sendJson(res, 200, ansRes);
      }
      const ansItems = ansRes.ok && Array.isArray(ansRes.data?.Data?.Items) ? ansRes.data.Data.Items : [];
      const artItems = artRes.ok && Array.isArray(artRes.data?.Data?.Items) ? artRes.data.Data.Items : [];
      const seenUrls = new Set();
      const merged = [];
      for (const raw of [...ansItems, ...artItems]) {
        if (!raw || typeof raw !== 'object') continue;
        const key = typeof raw.Url === 'string' && raw.Url.trim() ? raw.Url.trim() : '';
        if (key && seenUrls.has(key)) continue;
        if (key) seenUrls.add(key);
        merged.push(raw);
      }
      merged.sort((a, b) => (Number(b.CreatedAt) || 0) - (Number(a.CreatedAt) || 0));
      const items = merged.map((raw) => normalizeUserDataItem(raw, kind, entryProfile));
      const ansPaging = ansRes.ok ? extractPaging(ansRes.data, offset, limit, ansItems.length) : { isEnd: true, nextOffset: null };
      const artPaging = artRes.ok ? extractPaging(artRes.data, offset, limit, artItems.length) : { isEnd: true, nextOffset: null };
      const isEnd = ansPaging.isEnd && artPaging.isEnd;
      const paging = { isEnd, nextOffset: isEnd ? null : offset + limit };
      return sendJson(res, 200, {
        ok: true,
        kind,
        contentType: rawContentType,
        source: 'zhihu-oauth',
        items,
        paging,
        data: { Data: { Items: merged, Paging: { IsEnd: paging.isEnd, NextOffset: paging.nextOffset ?? 0 } } },
      });
    }

    let query = { Limit: String(limit), Offset: String(offset) };
    if (kind === 'contents') {
      query = { ...query, ContentType: rawContentType, SortField: 'ts', SortOrder: 'desc' };
    } else if (kind === 'favlists' || kind === 'collections') {
      query = { Limit: String(limit) };
    } else if (kind === 'favlist_contents') {
      let tokenParam = String(urlObj.searchParams.get('favlistToken') || '').trim();
      if (tokenParam && !/^[A-Za-z0-9_-]{1,128}$/.test(tokenParam)) {
        return sendJson(res, 400, { ok: false, code: 'INVALID_FAVLIST_TOKEN', message: '收藏夹标识无效。' });
      }
      if (!tokenParam) {
        const listRes = await fetchZhihuUserEndpoint('/api/v1/user/favlists', { Limit: '1' }, accessSecret, oauthToken, controller.signal);
        if (!listRes.ok) return sendJson(res, 200, listRes);
        const first = Array.isArray(listRes.data?.Data?.Items) ? listRes.data.Data.Items[0] : null;
        tokenParam = String(first?.UrlToken || '').trim();
        if (!tokenParam) {
          return sendJson(res, 200, {
            ok: true,
            kind,
            source: 'zhihu-oauth',
            items: [],
            paging: { isEnd: true, nextOffset: null },
            data: { Data: { Items: [] } },
          });
        }
      }
      query = { Limit: String(limit), Offset: String(offset), FavlistUrlToken: tokenParam };
    }

    const result = await fetchZhihuUserEndpoint(def.endpoint, query, accessSecret, oauthToken, controller.signal);
    if (controller.signal.aborted || res.destroyed) return;
    if (!result.ok) {
      return sendJson(res, 200, result);
    }
    const rawItems = Array.isArray(result.data?.Data?.Items) ? result.data.Data.Items : [];
    const items = rawItems.map((raw) => normalizeUserDataItem(raw, kind, entryProfile));
    const paging =
      kind === 'collections' || kind === 'favlists'
        ? { isEnd: true, nextOffset: null }
        : extractPaging(result.data, offset, limit, rawItems.length);
    return sendJson(res, 200, {
      ok: true,
      kind,
      ...(kind === 'contents' ? { contentType: rawContentType } : {}),
      source: 'zhihu-oauth',
      items,
      paging,
      data: result.data,
    });
  } catch {
    if (!controller.signal.aborted && !res.destroyed) {
      return sendJson(res, 200, { ok: false, code: 'NETWORK_ERROR', message: '知乎个人数据接口请求失败，请稍后重试。' });
    }
  }
}

export async function handleZhihuOAuthRequest(req, res, urlObj, opts = {}) {
  const pathname = urlObj.pathname;
  const idx = pathname.indexOf('/oauth/');
  if (idx === -1) return false;
  const sub = pathname.slice(idx + '/oauth/'.length);

  if (req.method === 'GET' && sub === 'status') return handleOAuthStatus(req, res, opts);
  if (req.method === 'GET' && sub === 'login') return handleOAuthLogin(req, res, urlObj);
  if (req.method === 'GET' && sub === 'callback') return handleOAuthCallback(req, res, urlObj);
  if (req.method === 'POST' && sub === 'logout') return handleOAuthLogout(req, res);
  if (req.method === 'GET' && sub === 'user-data') return handleOAuthUserData(req, res, urlObj);
  return false;
}

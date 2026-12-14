import { BodyTooLargeError, readBody, sendJson } from './proxy.mjs';
import { handleCardRequest } from './card-encoding.mjs';
import { handleRepoRead, handleRepoSearch } from './repo-knowledge.mjs';
import { canReuseLocalZhihu, readLocalZhihu } from './zhihu-cli.mjs';
import { getOAuthToken, handleZhihuOAuthRequest } from './zhihu-oauth.mjs';
import {
  peekHostedQuota,
  readHostedZhihuLimits,
  reserveHostedQuota,
  resolveClientIp,
} from './hosted-quota.mjs';

import { applyZhihuAuthorDefaults, readZhihuAuthorDefaults } from './zhihu-author-defaults.mjs';
import { readZhihuAuthorIdentity, zhihuProfileUrl } from '../src/editions/hackathon/zhihu-author-identity.mjs';
import { hasBlockedKeyword, keywordKey, readZhihuKeywords } from '../src/editions/hackathon/zhihu-keyword-preferences.mjs';
import { ZHIHU_EXPLORE_KEYWORD_POOL } from '../src/editions/hackathon/zhihu-keyword-pool.mjs';

const ZHIHU_API_ROOT = 'https://developer.zhihu.com';

const keywordBags = new Map();
function nextRandomKeywords(preferred, blocked, count = 3) {
  const pool = readZhihuKeywords([...ZHIHU_EXPLORE_KEYWORD_POOL, ...preferred]).filter(word => !hasBlockedKeyword(word, blocked));
  if (!pool.length) return [];
  const key = JSON.stringify(pool.map(keywordKey));
  let bag = keywordBags.get(key);
  if (!bag?.length) {
    bag = pool;
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [bag[i], bag[j]] = [bag[j], bag[i]];
    }
    if (!keywordBags.has(key) && keywordBags.size >= 32) keywordBags.delete(keywordBags.keys().next().value);
    keywordBags.set(key, bag);
  }
  return bag.splice(0, count);
}

function zhihuSearchText(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/<\s*(?:br|\/p|\/li|\/div)\b[^>]*>/gi, ' ').replace(/<[^>]+>/g, '')
    .replace(/&(?:nbsp|amp|lt|gt|quot|apos|#(x[\da-f]+|\d+));/gi, (entity, numeric) => {
      if (!numeric) return { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[entity.slice(1, -1).toLowerCase()];
      const code = numeric[0].toLowerCase() === 'x' ? Number.parseInt(numeric.slice(1), 16) : Number(numeric);
      return code <= 0x10ffff ? String.fromCodePoint(code) : '\ufffd';
    });
}

// In-memory TTL cache (no DB, no disk persistence)
const ttlCache = new Map();
function cacheGet(key) {
  const entry = ttlCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    ttlCache.delete(key);
    return null;
  }
  return entry.value;
}
function cacheSet(key, value, ttlMs) {
  if (ttlCache.size > 500) {
    const oldestKey = ttlCache.keys().next().value;
    if (oldestKey !== undefined) ttlCache.delete(oldestKey);
  }
  ttlCache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function resolveZhihuSecret(req) {
  const byok = req.headers['x-zhihu-byok-secret'];
  if (typeof byok === 'string' && byok.trim().length > 0) {
    return { secret: byok.trim(), isByok: true };
  }
  const envSecret = (process.env.ZHIHU_ACCESS_SECRET || '').trim();
  return { secret: envSecret, isByok: false };
}

function createRequestAbort(res) {
  const controller = new AbortController();
  res.once('close', () => {
    if (!res.writableEnded) controller.abort();
  });
  return controller.signal;
}

async function fetchZhihuJson(pathWithQuery, secret, signal, oauthToken = '') {
  if (!secret) {
    return {
      ok: false,
      fallback: true,
      code: 'NO_SECRET',
      message: '可在探索面板输入个人 Access Secret，或在启动服务时设置 ZHIHU_ACCESS_SECRET',
    };
  }
  if (signal?.aborted) {
    return { ok: false, fallback: true, code: 'ABORTED', message: '请求已取消' };
  }
  const ts = String(Math.floor(Date.now() / 1000));
  const reqSignal = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(18000)])
    : AbortSignal.timeout(18000);
  const headers = {
    Authorization: `Bearer ${secret}`,
    'X-Request-Timestamp': ts,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  if (oauthToken) {
    headers['X-OAuth-Token'] = oauthToken;
  }
  try {
    const upstream = await fetch(`${ZHIHU_API_ROOT}${pathWithQuery}`, {
      method: 'GET',
      redirect: 'error',
      signal: reqSignal,
      headers,
    });
    const text = await upstream.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      return { ok: false, code: 'INVALID_RESPONSE' };
    }
    const apiCode = json?.Code ?? json?.code ?? json?.error?.code;
    if (upstream.status === 429 || String(apiCode) === '30001' || String(apiCode) === '30002') {
      const numericCode = String(apiCode) === '30002' ? 30002 : 30001;
      return {
        ok: false,
        fallback: true,
        code: numericCode,
        message: '知乎开放平台接口达到频率或当日配额限制',
      };
    }
    if (!upstream.ok || (apiCode !== undefined && apiCode !== null && Number(apiCode) !== 0)) {
      return {
        ok: false,
        fallback: true,
        code: apiCode ?? upstream.status,
        message: `知乎开放平台接口未完成请求 (${apiCode ?? upstream.status})`,
      };
    }
    return { ok: true, fallback: false, source: 'zhihu-openapi', data: json };
  } catch {
    if (signal?.aborted) {
      return { ok: false, fallback: true, code: 'ABORTED', message: '请求已取消' };
    }
    return {
      ok: false,
      fallback: true,
      code: 'NETWORK_ERROR',
      message: '知乎开放平台接口网络异常',
    };
  }
}

function reserveHostedZhihuSearch(req, isByok, secret, opts) {
  if (isByok || !secret) return { ok: true, reservation: null };
  const limits = readHostedZhihuLimits();
  const clientIp = resolveClientIp(req, opts);
  const reservation = reserveHostedQuota('zhihu_search', clientIp, limits.searchDailyLimit);
  if (!reservation.allowed) {
    return {
      ok: false,
      payload: reservation.busy
        ? {
            ok: false,
            fallback: true,
            code: 'HOSTED_ZHIHU_BUSY',
            message: '当前已有知乎检索正在进行，请稍候片刻重试。',
          }
        : {
            ok: false,
            fallback: true,
            code: 'HOSTED_ZHIHU_SEARCH_LIMIT',
            limit: reservation.limit,
            used: reservation.used,
            remaining: 0,
            message: `今日免登录知乎检索额度（${limits.searchDailyLimit} 次/日）已用完，请点击右上角「连接配置」填写个人 Access Secret 继续检索。`,
          },
    };
  }
  return { ok: true, reservation };
}

async function handleZhihuSearch(req, res, urlObj, opts = {}) {
  const q = (urlObj.searchParams.get('q') || '').trim();
  const count = Math.min(10, Math.max(1, Math.trunc(Number(urlObj.searchParams.get('count'))) || 10));
  if (!q || q.length > 320 || /[\u0000-\u001f\u007f]/u.test(q)) {
    return sendJson(res, 400, { ok: false, code: 'INVALID_QUERY' });
  }
  const { secret, isByok } = resolveZhihuSecret(req);
  if (!secret && !canReuseLocalZhihu(req)) return sendJson(res, 200, { ok: false, code: 'NO_SECRET' });
  const gate = reserveHostedZhihuSearch(req, isByok, secret, opts);
  if (!gate.ok) return sendJson(res, 200, gate.payload);
  const { reservation } = gate;
  const signal = createRequestAbort(res);
  try {
    const preferences = await readZhihuAuthorDefaults();
    if (signal.aborted || res.destroyed) return;
    const cacheKey = `search:${secret ? 'server' : 'cli'}:${q}:${count}`;
    if (!isByok) {
      const cached = cacheGet(cacheKey);
      if (cached) {
        reservation?.release();
        const quota = reservation
          ? peekHostedQuota('zhihu_search', resolveClientIp(req, opts), readHostedZhihuLimits().searchDailyLimit)
          : null;
        return sendJson(res, 200, {
          ...applyZhihuAuthorDefaults(cached, preferences),
          cached: true,
          ...(quota ? { _hostedQuota: { kind: 'zhihu_search', ...quota } } : {}),
        });
      }
    }
    const apiPath = `/api/v1/content/zhihu_search?Query=${encodeURIComponent(q)}&Count=${count}`;
    const result = secret
      ? await fetchZhihuJson(apiPath, secret, signal)
      : await readLocalZhihu(req, 'search', q, count, signal);
    if (signal.aborted || res.destroyed) return;
    if (result.ok && !isByok) {
      cacheSet(cacheKey, result, 5 * 60 * 1000);
    }
    const quota = result.ok && reservation ? reservation.commit() : null;
    return sendJson(res, 200, {
      ...applyZhihuAuthorDefaults(result, preferences),
      ...(quota ? { _hostedQuota: { kind: 'zhihu_search', ...quota } } : {}),
    });
  } finally {
    reservation?.release();
  }
}

async function handleZhihuProfile(res, urlObj) {
  const profileUrl = zhihuProfileUrl(urlObj.searchParams.get('url'));
  if (!profileUrl) return sendJson(res, 400, { ok: false, code: 'INVALID_PROFILE_URL' });
  const cacheKey = `profile:${profileUrl}`;
  const cached = cacheGet(cacheKey);
  if (cached) return sendJson(res, 200, cached);

  const signal = createRequestAbort(res);
  const token = profileUrl.split('/').at(-1);
  try {
    const upstream = await fetch(`https://www.zhihu.com/api/v4/members/${token}?include=name,url_token,avatar_url`, {
      headers: { Accept: 'application/json', 'User-Agent': 'VoxFigura/0.1' },
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]),
    });
    if (signal.aborted || res.destroyed) return;
    if (upstream.ok) {
      const member = await upstream.json();
      if (signal.aborted || res.destroyed) return;
      const returnedUrl = typeof member?.url_token === 'string'
        ? zhihuProfileUrl(`https://www.zhihu.com/${member.type === 'organization' ? 'org' : 'people'}/${encodeURIComponent(member.url_token)}`)
        : undefined;
      if (profileUrl === returnedUrl) {
        const author = readZhihuAuthorIdentity({
          AuthorName: member.name, AuthorId: member.id, AuthorAvatar: member.avatar_url, AuthorProfileUrl: profileUrl,
        });
        if (author.name) {
          const result = { ok: true, author };
          cacheSet(cacheKey, result, 5 * 60 * 1000);
          return sendJson(res, 200, result);
        }
      }
    }
  } catch { /* The caller can still save the validated profile URL. */ }
  if (!signal.aborted && !res.destroyed) return sendJson(res, 200, { ok: false, code: 'PROFILE_UNAVAILABLE' });
}

async function handleZhihuRandom(req, res, opts = {}) {
  let personal = {};
  if (req.method === 'POST') {
    try {
      personal = JSON.parse(await readBody(req, 64 * 1024));
      if (!personal || typeof personal !== 'object' || Array.isArray(personal)) throw new Error('Invalid preferences');
    } catch (err) {
      if (err instanceof BodyTooLargeError) {
        res.setHeader('Connection', 'close');
        return sendJson(res, 413, { ok: false, code: 'BODY_TOO_LARGE' });
      }
      return sendJson(res, 400, { ok: false, code: 'INVALID_PREFERENCES' });
    }
  }
  const blocked = readZhihuKeywords(personal.keywords?.blocked);
  const candidates = nextRandomKeywords(readZhihuKeywords(personal.keywords?.preferred), blocked);
  if (!candidates.length) return sendJson(res, 200, { ok: false, code: 'NO_RANDOM_KEYWORDS' });
  const { secret, isByok } = resolveZhihuSecret(req);
  if (!secret && !canReuseLocalZhihu(req)) return sendJson(res, 200, { ok: false, code: 'NO_SECRET' });
  const gate = reserveHostedZhihuSearch(req, isByok, secret, opts);
  if (!gate.ok) return sendJson(res, 200, { ...gate.payload, items: [] });
  const { reservation } = gate;
  const signal = createRequestAbort(res);
  try {
    const preferences = await readZhihuAuthorDefaults();
    if (signal.aborted || res.destroyed) return;

    for (const kw of candidates) {
      if (signal.aborted || res.destroyed) return;
      const cacheKey = `search:${secret ? 'server' : 'cli'}:${kw}:10`;
      let result = !isByok ? cacheGet(cacheKey) : null;
      const fromCache = Boolean(result);
      if (!result) {
        const apiPath = `/api/v1/content/zhihu_search?Query=${encodeURIComponent(kw)}&Count=10`;
        result = secret
          ? await fetchZhihuJson(apiPath, secret, signal)
          : await readLocalZhihu(req, 'search', kw, 10, signal);
        if (signal.aborted || res.destroyed) return;
        if (result.ok && !isByok) {
          cacheSet(cacheKey, result, 10 * 60 * 1000);
        }
      }
      if (result.ok) {
        const ranked = applyZhihuAuthorDefaults(result, preferences, { random: true, personal: personal.authors });
        const items = ranked.items.filter(item => !hasBlockedKeyword(zhihuSearchText(item.Title), blocked) &&
          !hasBlockedKeyword(zhihuSearchText(item.ContentText ?? item.Summary), blocked));
        if (items.length) {
          let quota = null;
          if (reservation) {
            if (fromCache) {
              reservation.release();
              quota = peekHostedQuota('zhihu_search', resolveClientIp(req, opts), readHostedZhihuLimits().searchDailyLimit);
            } else {
              quota = reservation.commit();
            }
          }
          return sendJson(res, 200, {
            ...ranked,
            items,
            keyword: kw,
            ...(quota ? { _hostedQuota: { kind: 'zhihu_search', ...quota } } : {}),
          });
        }
      } else if (result.fallback) {
        return sendJson(res, 200, { ...result, keyword: kw, items: [] });
      }
    }

    if (!signal.aborted && !res.destroyed) {
      return sendJson(res, 200, {
        ok: false,
        fallback: true,
        code: 'NO_RANDOM_RESULTS',
        items: [],
        message: '随机主题暂无可用结果',
      });
    }
  } finally {
    reservation?.release();
  }
}

async function handleZhihuHot(req, res, opts = {}) {
  const { secret, isByok } = resolveZhihuSecret(req);
  if (!secret && !canReuseLocalZhihu(req)) return sendJson(res, 200, { ok: false, code: 'NO_SECRET' });
  const gate = reserveHostedZhihuSearch(req, isByok, secret, opts);
  if (!gate.ok) return sendJson(res, 200, gate.payload);
  const { reservation } = gate;
  const signal = createRequestAbort(res);
  try {
    const key = `hot:${secret ? 'server' : 'cli'}`;
    const existing = !isByok && cacheGet(key);
    const result = existing || (secret
      ? await fetchZhihuJson('/api/v1/content/hot_list?Limit=10', secret, signal)
      : await readLocalZhihu(req, 'hot', null, 10, signal));
    if (signal.aborted || res.destroyed) return;
    if (!result.ok) return sendJson(res, 200, result);
    if (!isByok && !existing) cacheSet(key, result, 5 * 60 * 1000);
    let quota = null;
    if (reservation) {
      if (existing) {
        reservation.release();
        quota = peekHostedQuota('zhihu_search', resolveClientIp(req, opts), readHostedZhihuLimits().searchDailyLimit);
      } else {
        quota = reservation.commit();
      }
    }
    const hits = result.data?.Data?.Items;
    const items = Array.isArray(hits) ? hits.map(item => ({
      Title: item.Title, Url: item.Url, Summary: item.Summary,
      ContentType: String(item.Url ?? '').includes('/answer/') ? 'Answer' : String(item.Url ?? '').includes('/p/') ? 'Article' : 'Question',
    })) : [];
    return sendJson(res, 200, {
      ok: true,
      source: result.source,
      items,
      ...(quota ? { _hostedQuota: { kind: 'zhihu_search', ...quota } } : {}),
    });
  } finally {
    reservation?.release();
  }
}

async function handleZhihuRecommendations(req, res, urlObj) {
  const q = (urlObj.searchParams.get('q') || '').trim();
  const count = Math.min(20, Math.max(1, Math.trunc(Number(urlObj.searchParams.get('count'))) || 10));
  if (!q || q.length > 320 || /[\u0000-\u001f\u007f]/u.test(q)) {
    return sendJson(res, 400, { ok: false, error: { code: 'validation_error', hint: '主题推荐 Query 须为 1–320 字符且不含控制字符' } });
  }
  // Personalized recommendations under /api/v1/user/* require BYOK or an authorized OAuth session with an Access Secret,
  // and must never be placed in the shared cross-user TTL cache.
  const { secret, isByok } = resolveZhihuSecret(req);
  const oauthToken = getOAuthToken(req);
  if (!isByok && !(oauthToken && secret)) {
    return sendJson(res, 200, { ok: false, code: 'NO_SECRET' });
  }
  const signal = createRequestAbort(res);
  const apiPath = `/api/v1/user/question_recommendations?Query=${encodeURIComponent(q)}&Count=${count}`;
  const result = await fetchZhihuJson(apiPath, secret, signal, oauthToken);
  if (signal.aborted || res.destroyed) return;
  return sendJson(res, 200, result);
}

async function handleZhihuAnswers(req, res, urlObj, opts = {}) {
  const questionUrl = (urlObj.searchParams.get('questionUrl') || '').trim();
  const rawOffsetParam = urlObj.searchParams.get('offset');
  const offset = rawOffsetParam === null || rawOffsetParam === '' ? 0 : Number(rawOffsetParam);
  if (Number.isFinite(offset) && offset < 0) {
    return sendJson(res, 400, {
      ok: false,
      error: {
        code: 'out_of_range',
        field: 'offset',
        value: offset,
        allowed: { min: 0, max: Number.MAX_SAFE_INTEGER, unit: 'items' },
        hint: '分页偏移 offset 不能小于 0',
      },
    });
  }
  if (questionUrl.length > 512
      || !/^https:\/\/(?:www\.)?zhihu\.com\/question\/\d+\/?(?:\?[^#]*)?(?:#.*)?$/.test(questionUrl)
      || !Number.isSafeInteger(offset)) {
    return sendJson(res, 400, { ok: false, error: { code: 'validation_error', hint: '请填写知乎问题链接和有效分页偏移' } });
  }
  const { secret, isByok } = resolveZhihuSecret(req);
  if (!secret) {
    return sendJson(res, 200, {
      ok: false,
      fallback: true,
      code: 'NO_SECRET',
      message: '可在探索面板输入个人 Access Secret，或在启动服务时设置 ZHIHU_ACCESS_SECRET',
    });
  }
  const gate = reserveHostedZhihuSearch(req, isByok, secret, opts);
  if (!gate.ok) return sendJson(res, 200, gate.payload);
  const { reservation } = gate;
  const signal = createRequestAbort(res);
  try {
    const preferences = await readZhihuAuthorDefaults();
    if (signal.aborted || res.destroyed) return;
    const cacheKey = `ans:${questionUrl}:${offset}`;
    if (!isByok) {
      const cached = cacheGet(cacheKey);
      if (cached) {
        reservation?.release();
        const quota = reservation
          ? peekHostedQuota('zhihu_search', resolveClientIp(req, opts), readHostedZhihuLimits().searchDailyLimit)
          : null;
        return sendJson(res, 200, {
          ...applyZhihuAuthorDefaults(cached, preferences),
          cached: true,
          ...(quota ? { _hostedQuota: { kind: 'zhihu_search', ...quota } } : {}),
        });
      }
    }
    const apiPath = `/api/v1/content/question_answers?QuestionUrl=${encodeURIComponent(questionUrl)}&Offset=${offset}&Limit=10`;
    const result = await fetchZhihuJson(apiPath, secret, signal);
    if (signal.aborted || res.destroyed) return;
    if (result.ok && !isByok) {
      cacheSet(cacheKey, result, 30 * 60 * 1000);
    }
    const quota = result.ok && reservation ? reservation.commit() : null;
    return sendJson(res, 200, {
      ...applyZhihuAuthorDefaults(result, preferences),
      ...(quota ? { _hostedQuota: { kind: 'zhihu_search', ...quota } } : {}),
    });
  } finally {
    reservation?.release();
  }
}

async function handleZhihuContentDetail(req, res, urlObj) {
  const contentUrl = (urlObj.searchParams.get('contentUrl') || '').trim();
  if (contentUrl.length > 512
      || !/^https:\/\/(?:(?:www\.)?zhihu\.com\/(?:question\/\d+\/answer|answer)\/\d+|zhuanlan\.zhihu\.com\/p\/\d+)\/?(?:\?[^#]*)?(?:#.*)?$/.test(contentUrl)) {
    return sendJson(res, 400, { ok: false, error: { code: 'validation_error', hint: '请填写知乎回答或文章链接' } });
  }
  // Author-owned content requires either the caller's BYOK credential or an authorized OAuth session with an Access Secret.
  const { secret, isByok } = resolveZhihuSecret(req);
  const oauthToken = getOAuthToken(req);
  if (!isByok && !(oauthToken && secret)) return sendJson(res, 200, { ok: false, code: 'NO_SECRET' });
  const signal = createRequestAbort(res);
  const apiPath = `/api/v1/user/content_detail?ContentUrl=${encodeURIComponent(contentUrl)}`;
  const result = await fetchZhihuJson(apiPath, secret, signal, oauthToken);
  if (signal.aborted || res.destroyed) return;
  return sendJson(res, 200, result);
}

async function handleZhidaChat(req, res, opts = {}) {
  const { secret, isByok } = resolveZhihuSecret(req);
  if (!secret) return sendJson(res, 401, { hint: '请在连接配置中填写个人 Access Secret。' });

  let messages;
  try {
    messages = JSON.parse((await readBody(req, 256 * 1024)).toString('utf8'))?.messages;
  } catch (err) {
    if (err instanceof BodyTooLargeError) {
      res.setHeader('Connection', 'close');
      return sendJson(res, 413, { hint: '直答请求过大或读取中断。' });
    }
    return err instanceof SyntaxError
      ? sendJson(res, 400, { hint: '直答请求须为 JSON。' })
      : sendJson(res, 413, { hint: '直答请求过大或读取中断。' });
  }
  if (!Array.isArray(messages) || !messages.length || messages.at(-1)?.role !== 'user' ||
      messages.some(m => !['user', 'assistant'].includes(m?.role) || typeof m.content !== 'string' || !m.content.trim())) {
    return sendJson(res, 400, { hint: '请提供有效的对话和问题。' });
  }

  let reservation = null;
  if (!isByok) {
    const limits = readHostedZhihuLimits();
    const clientIp = resolveClientIp(req, opts);
    reservation = reserveHostedQuota('zhihu_zhida', clientIp, limits.zhidaDailyLimit);
    if (!reservation.allowed) {
      if (reservation.busy) {
        return sendJson(res, 429, {
          ok: false,
          code: 'HOSTED_ZHIHU_BUSY',
          hint: '当前已有知乎直答请求正在处理，请稍等完成后再试。',
        });
      }
      return sendJson(res, 429, {
        ok: false,
        code: 'HOSTED_ZHIHU_ZHIDA_LIMIT',
        limit: reservation.limit,
        used: reservation.used,
        remaining: 0,
        hint: `今日免登录知乎直答额度（${limits.zhidaDailyLimit} 次/日）已用完，请填写个人 Access Secret 或切换至 DeepSeek / 自备 API Key 继续对话。`,
      });
    }
  }

  const cancel = new AbortController();
  res.once('close', () => cancel.abort());
  try {
    const upstream = await fetch(ZHIHU_API_ROOT + '/v1/chat/completions', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(90000)]),
      headers: {
        Authorization: 'Bearer ' + secret,
        'X-Request-Timestamp': String(Math.floor(Date.now() / 1000)),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'zhida-fast-1p5', stream: false,
        messages: messages.map(({ role, content }) => ({ role, content })),
      }),
    });
    const data = await upstream.json().catch(() => null);
    const code = data?.error?.code ?? data?.Code;
    if (upstream.status === 429 || String(code) === '30001' || String(code) === '30002') {
      reservation?.release();
      return sendJson(res, 429, {
        hint: isByok
          ? '知乎直答已达到频率或额度上限，请查看个人中心的用量统计。'
          : '托管知乎直答今日总配额已达上限，请切换至 DeepSeek 或填写个人 Access Secret 继续使用。',
      });
    }
    if ([401, 403].includes(upstream.status) || code === 'model_not_found') {
      reservation?.release();
      return sendJson(res, 403, {
        hint: isByok
          ? '请检查个人 Access Secret 以及该账号的直答模型权限。'
          : '托管知乎直答凭据暂不可用，请填写个人 Access Secret 或切换至 DeepSeek。',
      });
    }
    const reply = data?.choices?.[0]?.message?.content;
    if (!upstream.ok || data?.error || typeof reply !== 'string' || !reply.trim()) {
      reservation?.release();
      return sendJson(res, 502, { hint: '知乎直答未返回有效回答，请稍后重试。' });
    }
    const quota = reservation ? reservation.commit() : null;
    return sendJson(res, 200, {
      reply,
      ...(quota ? { _hostedQuota: { kind: 'zhihu_zhida', ...quota } } : {}),
    });
  } catch {
    reservation?.release();
    if (!res.destroyed) return sendJson(res, 502, { hint: '知乎直答连接失败或超时，请稍后重试。' });
  } finally {
    reservation?.release();
  }
}

async function handleZhihuQuota(req, res) {
  const { secret } = resolveZhihuSecret(req);
  const signal = createRequestAbort(res);
  const result = await fetchZhihuJson('/api/v1/quota', secret, signal);
  if (signal.aborted || res.destroyed) return;
  if (result.ok && Array.isArray(result.data?.Data)) {
    const quotas = {};
    for (const entry of result.data.Data) {
      const id = entry?.APIID || entry?.api_id;
      if (!id) continue;
      quotas[id] = {
        limit: Number(entry.TotalQuota ?? 0),
        used: Number(entry.TotalUsed ?? 0),
        remaining: Number(entry.RemainingQuota ?? 0),
        name: entry.APIName ?? id,
      };
    }
    return sendJson(res, 200, { ...result, quotas });
  }
  return sendJson(res, 200, result);
}

export function handleContestRequest(req, res, urlObj, opts = {}) {
  const cardResponse = handleCardRequest(req, res, urlObj);
  if (cardResponse !== false) return cardResponse;
  const path = urlObj.pathname;
  if (req.method === 'GET' && path === '/api/explore/repo-search') return handleRepoSearch(req, res, urlObj);
  if (req.method === 'GET' && path === '/api/explore/repo-read') return handleRepoRead(req, res, urlObj);
  if (path.startsWith('/api/zhihu/oauth/')) return handleZhihuOAuthRequest(req, res, urlObj, opts);
  if (req.method === 'GET' && path === '/api/zhihu/search') return handleZhihuSearch(req, res, urlObj, opts);
  if (req.method === 'GET' && path === '/api/zhihu/profile') return handleZhihuProfile(res, urlObj);
  if ((req.method === 'GET' || req.method === 'POST') && path === '/api/zhihu/random') return handleZhihuRandom(req, res, opts);
  if (req.method === 'GET' && path === '/api/zhihu/hot') return handleZhihuHot(req, res, opts);
  if (req.method === 'GET' && path === '/api/zhihu/recommendations') return handleZhihuRecommendations(req, res, urlObj);
  if (req.method === 'GET' && path === '/api/zhihu/answers') return handleZhihuAnswers(req, res, urlObj, opts);
  if (req.method === 'GET' && path === '/api/zhihu/content-detail') return handleZhihuContentDetail(req, res, urlObj);
  if (req.method === 'POST' && path === '/api/zhihu/zhida') return handleZhidaChat(req, res, opts);
  if (req.method === 'GET' && path === '/api/zhihu/quota') return handleZhihuQuota(req, res);

  return false;
}

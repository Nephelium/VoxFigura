import { randomBytes } from 'node:crypto';

export const DEFAULT_HOSTED_LLM_BASE_URL = 'https://api.deepseek.com';
export const DEFAULT_HOSTED_LLM_MODEL = 'deepseek-flash';
export const DEFAULT_HOSTED_AI_DAILY_LIMIT = 10;
export const DEFAULT_HOSTED_ZHIHU_SEARCH_DAILY_LIMIT = 50;
export const DEFAULT_HOSTED_ZHIHU_ZHIDA_DAILY_LIMIT = 5;

const MAX_IP_BUCKETS = 20_000;
const MAX_TURN_TOKENS = 4_000;
const TURN_TOKEN_TTL_MS = 2 * 60 * 1000;
const MAX_TURN_CONTINUATIONS = 5;
const MAX_INFLIGHT_PER_IP = 3;

function parsePositiveInt(raw, fallback) {
  const n = Number.parseInt(String(raw ?? '').trim(), 10);
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

export function readHostedLlmConfig() {
  const apiKey = String(
    process.env.DEEPSEEK_API_KEY || process.env.HOSTED_LLM_API_KEY || process.env.LLM_API_KEY || '',
  ).trim();
  const baseUrl = String(
    process.env.HOSTED_LLM_BASE_URL || process.env.LLM_API_BASE_URL || DEFAULT_HOSTED_LLM_BASE_URL,
  ).trim() || DEFAULT_HOSTED_LLM_BASE_URL;
  const model = String(
    process.env.HOSTED_LLM_MODEL || process.env.LLM_MODEL || DEFAULT_HOSTED_LLM_MODEL,
  ).trim() || DEFAULT_HOSTED_LLM_MODEL;
  const dailyLimit = parsePositiveInt(process.env.HOSTED_AI_DAILY_LIMIT, DEFAULT_HOSTED_AI_DAILY_LIMIT);
  let providerName = 'DeepSeek';
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    if (!host.includes('deepseek')) providerName = host;
  } catch {
    providerName = '默认模型';
  }
  return {
    available: Boolean(apiKey),
    apiKey,
    baseUrl,
    model,
    providerName,
    dailyLimit,
  };
}

export function readHostedZhihuLimits() {
  return {
    searchDailyLimit: parsePositiveInt(
      process.env.HOSTED_ZHIHU_SEARCH_DAILY_LIMIT,
      DEFAULT_HOSTED_ZHIHU_SEARCH_DAILY_LIMIT,
    ),
    zhidaDailyLimit: parsePositiveInt(
      process.env.HOSTED_ZHIHU_ZHIDA_DAILY_LIMIT,
      DEFAULT_HOSTED_ZHIHU_ZHIDA_DAILY_LIMIT,
    ),
  };
}

function normalizeIp(raw) {
  let ip = String(raw ?? '').trim();
  if (!ip) return '';
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip === '::1') ip = '127.0.0.1';
  if (ip.length > 64 || /[\s\r\n]/.test(ip)) return '';
  return ip;
}

export function resolveClientIp(req, { trustProxy = false } = {}) {
  const useProxyHeaders = trustProxy || process.env.HOSTED_TRUST_PROXY === '1';
  if (useProxyHeaders) {
    const realIp = normalizeIp(req?.headers?.['x-real-ip']);
    if (realIp) return realIp;
    const xff = String(req?.headers?.['x-forwarded-for'] || '').trim();
    if (xff) {
      const parts = xff.split(',').map((item) => normalizeIp(item)).filter(Boolean);
      if (parts.length) return parts[parts.length - 1];
    }
  }
  return normalizeIp(req?.socket?.remoteAddress) || '127.0.0.1';
}

export function getBeijingDayKey(nowMs = Date.now()) {
  return new Date(nowMs + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

const bucketMaps = new Map();
const turnTokens = new Map();

function getBucketMap(bucket, day) {
  let holder = bucketMaps.get(bucket);
  if (!holder || holder.day !== day) {
    holder = { day, records: new Map() };
    bucketMaps.set(bucket, holder);
  }
  return holder.records;
}

function getOrCreateRecord(records, ip) {
  let rec = records.get(ip);
  if (rec) {
    // Refresh insertion order for LRU eviction.
    records.delete(ip);
    records.set(ip, rec);
    return rec;
  }
  while (records.size >= MAX_IP_BUCKETS) {
    const oldest = records.keys().next().value;
    if (oldest === undefined) break;
    records.delete(oldest);
  }
  rec = { used: 0, inflight: 0 };
  records.set(ip, rec);
  return rec;
}

export function peekHostedQuota(bucket, ip, limit, nowMs = Date.now()) {
  const day = getBeijingDayKey(nowMs);
  const records = getBucketMap(bucket, day);
  const rec = records.get(ip);
  const used = rec ? rec.used : 0;
  return {
    day,
    limit,
    used,
    remaining: Math.max(0, limit - used),
  };
}

export function reserveHostedInflight(bucket, ip, nowMs = Date.now(), maxInflight = MAX_INFLIGHT_PER_IP) {
  const day = getBeijingDayKey(nowMs);
  const records = getBucketMap(bucket, day);
  const rec = getOrCreateRecord(records, ip);
  if (rec.inflight >= maxInflight) {
    return {
      allowed: false,
      busy: true,
      release() {},
    };
  }
  rec.inflight += 1;
  let settled = false;
  return {
    allowed: true,
    busy: false,
    release() {
      if (settled) return;
      settled = true;
      rec.inflight = Math.max(0, rec.inflight - 1);
    },
  };
}

export function reserveHostedQuota(bucket, ip, limit, nowMs = Date.now()) {
  const day = getBeijingDayKey(nowMs);
  const records = getBucketMap(bucket, day);
  const rec = getOrCreateRecord(records, ip);
  if (rec.inflight >= MAX_INFLIGHT_PER_IP) {
    return {
      allowed: false,
      busy: true,
      day,
      limit,
      used: rec.used,
      remaining: Math.max(0, limit - rec.used),
    };
  }
  if (rec.used + rec.inflight >= limit) {
    return {
      allowed: false,
      busy: false,
      day,
      limit,
      used: rec.used,
      remaining: Math.max(0, limit - rec.used),
    };
  }
  rec.inflight += 1;
  let settled = false;
  return {
    allowed: true,
    busy: false,
    day,
    limit,
    used: rec.used,
    remaining: Math.max(0, limit - rec.used),
    commit() {
      if (settled) {
        return { day, limit, used: rec.used, remaining: Math.max(0, limit - rec.used) };
      }
      settled = true;
      rec.inflight = Math.max(0, rec.inflight - 1);
      rec.used += 1;
      return { day, limit, used: rec.used, remaining: Math.max(0, limit - rec.used) };
    },
    release() {
      if (settled) return;
      settled = true;
      rec.inflight = Math.max(0, rec.inflight - 1);
    },
  };
}

function purgeExpiredTurnTokens(nowMs) {
  for (const [token, entry] of turnTokens) {
    if (entry.expiresAt <= nowMs || entry.remainingContinuations <= 0) {
      turnTokens.delete(token);
    }
  }
  while (turnTokens.size >= MAX_TURN_TOKENS) {
    const oldest = turnTokens.keys().next().value;
    if (oldest === undefined) break;
    turnTokens.delete(oldest);
  }
}

export function issueHostedTurnToken(ip, nowMs = Date.now()) {
  purgeExpiredTurnTokens(nowMs);
  const token = randomBytes(24).toString('base64url');
  turnTokens.set(token, {
    ip,
    day: getBeijingDayKey(nowMs),
    remainingContinuations: MAX_TURN_CONTINUATIONS,
    expiresAt: nowMs + TURN_TOKEN_TTL_MS,
  });
  return token;
}

export function consumeHostedTurnToken(rawToken, ip, nowMs = Date.now()) {
  const token = String(rawToken || '').trim();
  if (!token || token.length > 96) return null;
  const entry = turnTokens.get(token);
  if (!entry) return null;
  if (entry.expiresAt <= nowMs || entry.ip !== ip || entry.day !== getBeijingDayKey(nowMs) || entry.remainingContinuations <= 0) {
    turnTokens.delete(token);
    return null;
  }
  entry.remainingContinuations -= 1;
  entry.expiresAt = nowMs + TURN_TOKEN_TTL_MS;
  if (entry.remainingContinuations <= 0) {
    turnTokens.delete(token);
    return { token: null, remainingContinuations: 0 };
  }
  return { token, remainingContinuations: entry.remainingContinuations };
}

export function resetHostedQuotasForTest() {
  bucketMaps.clear();
  turnTokens.clear();
}

import { ref } from 'vue';

export * from '@/components/phonetic-card/session';

export type KanshanMood = 'idle' | 'greet' | 'sway' | 'computer' | 'sleepy' | 'dribble';

export const HOSTED_ZHIHU_SEARCH_LIMIT = 'HOSTED_ZHIHU_SEARCH_LIMIT';
export const HOSTED_ZHIHU_ZHIDA_LIMIT = 'HOSTED_ZHIHU_ZHIDA_LIMIT';

export interface ZhihuOAuthProfile {
  name: string | null;
  avatarUrl: string | null;
  headline: string | null;
  url: string | null;
}

export interface HostedZhihuQuotaState {
  checked: boolean;
  searchAvailable: boolean;
  searchLimit: number;
  searchUsed: number;
  searchRemaining: number;
  zhidaAvailable: boolean;
  zhidaLimit: number;
  zhidaUsed: number;
  zhidaRemaining: number;
  day: string;
}

export interface ZhihuOAuthStatus {
  configured: boolean;
  callbackConfigured: boolean;
  authorized: boolean;
  appId: string | null;
  redirectUri: string | null;
  hasServerAccessSecret: boolean;
  hosted?: Partial<HostedZhihuQuotaState> | null;
  profile: ZhihuOAuthProfile | null;
  stateVerified: boolean | null;
  expiresAt: string | null;
  error: { code: string; message: string } | null;
}

const DEFAULT_HOSTED_ZHIHU_QUOTA: HostedZhihuQuotaState = {
  checked: false,
  searchAvailable: false,
  searchLimit: 50,
  searchUsed: 0,
  searchRemaining: 0,
  zhidaAvailable: false,
  zhidaLimit: 5,
  zhidaUsed: 0,
  zhidaRemaining: 0,
  day: '',
};

export const exploreKanshanMood = ref<KanshanMood>('idle');
export const exploreKanshanText = ref('拖动声道控制点或底部过渡条，观察构型形变与模型共振峰位移。');

export const oauthStatus = ref<ZhihuOAuthStatus | null>(null);
export const oauthChecked = ref(false);
export const hostedZhihuQuota = ref<HostedZhihuQuotaState>({ ...DEFAULT_HOSTED_ZHIHU_QUOTA });

export function applyHostedZhihuStatus(raw?: Partial<HostedZhihuQuotaState> | null): void {
  if (!raw || typeof raw !== 'object') return;
  const cur = hostedZhihuQuota.value;
  const num = (v: unknown, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback;
  hostedZhihuQuota.value = {
    checked: true,
    searchAvailable: typeof raw.searchAvailable === 'boolean' ? raw.searchAvailable : cur.searchAvailable,
    searchLimit: num(raw.searchLimit, cur.searchLimit) || cur.searchLimit,
    searchUsed: num(raw.searchUsed, cur.searchUsed),
    searchRemaining: num(raw.searchRemaining, cur.searchRemaining),
    zhidaAvailable: typeof raw.zhidaAvailable === 'boolean' ? raw.zhidaAvailable : cur.zhidaAvailable,
    zhidaLimit: num(raw.zhidaLimit, cur.zhidaLimit) || cur.zhidaLimit,
    zhidaUsed: num(raw.zhidaUsed, cur.zhidaUsed),
    zhidaRemaining: num(raw.zhidaRemaining, cur.zhidaRemaining),
    day: typeof raw.day === 'string' ? raw.day : cur.day,
  };
}

export function applyHostedZhihuQuotaFromPayload(payload: unknown): void {
  if (!payload || typeof payload !== 'object') return;
  const obj = payload as Record<string, unknown>;
  const code = obj.code;
  const cur = hostedZhihuQuota.value;
  if (code === HOSTED_ZHIHU_SEARCH_LIMIT) {
    const limit = typeof obj.limit === 'number' && obj.limit > 0 ? obj.limit : cur.searchLimit;
    hostedZhihuQuota.value = {
      ...cur,
      checked: true,
      searchAvailable: true,
      searchLimit: limit,
      searchUsed: limit,
      searchRemaining: 0,
    };
    return;
  }
  if (code === HOSTED_ZHIHU_ZHIDA_LIMIT) {
    const limit = typeof obj.limit === 'number' && obj.limit > 0 ? obj.limit : cur.zhidaLimit;
    hostedZhihuQuota.value = {
      ...cur,
      checked: true,
      zhidaAvailable: true,
      zhidaLimit: limit,
      zhidaUsed: limit,
      zhidaRemaining: 0,
    };
    return;
  }
  const quota = obj._hostedQuota as Record<string, unknown> | undefined;
  if (!quota || typeof quota !== 'object') return;
  const kind = quota.kind;
  const limit = Number(quota.limit);
  const used = Number(quota.used);
  const remaining = Number(quota.remaining);
  if (kind === 'zhihu_search') {
    hostedZhihuQuota.value = {
      ...cur,
      checked: true,
      searchAvailable: true,
      searchLimit: Number.isFinite(limit) && limit > 0 ? limit : cur.searchLimit,
      searchUsed: Number.isFinite(used) && used >= 0 ? used : cur.searchUsed,
      searchRemaining: Number.isFinite(remaining) && remaining >= 0 ? remaining : cur.searchRemaining,
      day: typeof quota.day === 'string' ? quota.day : cur.day,
    };
  } else if (kind === 'zhihu_zhida') {
    hostedZhihuQuota.value = {
      ...cur,
      checked: true,
      zhidaAvailable: true,
      zhidaLimit: Number.isFinite(limit) && limit > 0 ? limit : cur.zhidaLimit,
      zhidaUsed: Number.isFinite(used) && used >= 0 ? used : cur.zhidaUsed,
      zhidaRemaining: Number.isFinite(remaining) && remaining >= 0 ? remaining : cur.zhidaRemaining,
      day: typeof quota.day === 'string' ? quota.day : cur.day,
    };
  }
}

export function resetHostedZhihuQuotaForTest(): void {
  hostedZhihuQuota.value = { ...DEFAULT_HOSTED_ZHIHU_QUOTA };
}

// The competition credential lives only in this tab's memory.
export const accessSecret = ref('');
export function getZhihuHeaders(): Record<string, string> {
  return accessSecret.value.trim() ? { 'X-Zhihu-BYOK-Secret': accessSecret.value.trim() } : {};
}

import { ref } from 'vue';
import { hostedAiFallbackPaths } from '@vocalcut/edition';
import { publicAssetUrl } from '@/utils/asset-url';

export const HOSTED_AI_LIMIT_EXCEEDED = 'HOSTED_AI_LIMIT_EXCEEDED';

export interface HostedAiStatus {
  checked: boolean;
  available: boolean;
  providerName: string;
  model: string;
  limit: number;
  used: number;
  remaining: number;
  day: string;
  chatPath: string;
}

const DEFAULT_STATUS: HostedAiStatus = {
  checked: false,
  available: false,
  providerName: 'DeepSeek',
  model: 'deepseek-flash',
  limit: 10,
  used: 0,
  remaining: 0,
  day: '',
  chatPath: '/api/ai/chat',
};

export const hostedAiStatus = ref<HostedAiStatus>({ ...DEFAULT_STATUS });

let inflightProbe: Promise<HostedAiStatus> | null = null;

function applyHostedPayload(
  raw: Record<string, unknown> | null | undefined,
  chatPath?: string,
): void {
  if (!raw || typeof raw !== 'object') return;
  const limit = Number(raw.limit);
  const used = Number(raw.used);
  const remaining = Number(raw.remaining);
  const current = hostedAiStatus.value;
  hostedAiStatus.value = {
    checked: true,
    available: typeof raw.available === 'boolean'
      ? raw.available
      : raw.usedDefault === true
        ? true
        : current.available,
    providerName:
      typeof raw.providerName === 'string' && raw.providerName.trim()
        ? raw.providerName.trim()
        : current.providerName,
    model:
      typeof raw.model === 'string' && raw.model.trim()
        ? raw.model.trim()
        : current.model,
    limit: Number.isFinite(limit) && limit > 0 ? limit : current.limit,
    used: Number.isFinite(used) && used >= 0 ? used : current.used,
    remaining: Number.isFinite(remaining) && remaining >= 0 ? remaining : current.remaining,
    day: typeof raw.day === 'string' ? raw.day : current.day,
    chatPath: chatPath || current.chatPath,
  };
}

async function probeEndpoint(
  statusPath: string,
  chatPath: string,
): Promise<{ matched: boolean; status: HostedAiStatus | null }> {
  try {
    const resp = await fetch(publicAssetUrl(statusPath), {
      credentials: 'same-origin',
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok || !resp.headers.get('content-type')?.includes('application/json')) {
      return { matched: false, status: null };
    }
    const json = (await resp.json()) as { ok?: boolean; hosted?: Record<string, unknown> };
    if (!json?.ok || !json.hosted) {
      return { matched: false, status: null };
    }
    applyHostedPayload(json.hosted, chatPath);
    return { matched: true, status: hostedAiStatus.value };
  } catch {
    return { matched: false, status: null };
  }
}

export async function refreshHostedAiStatus(
  force = false,
  fallbackOverride?: { status: string; chat: string } | null,
): Promise<HostedAiStatus> {
  if (!force && hostedAiStatus.value.checked) {
    return hostedAiStatus.value;
  }
  if (inflightProbe) return inflightProbe;
  const fallbackPaths = fallbackOverride !== undefined ? fallbackOverride : hostedAiFallbackPaths;
  inflightProbe = (async () => {
    const primary = await probeEndpoint('/api/ai/status', '/api/ai/chat');
    if (primary.matched && primary.status) return primary.status;

    if (fallbackPaths) {
      const fallback = await probeEndpoint(fallbackPaths.status, fallbackPaths.chat);
      if (fallback.matched && fallback.status) return fallback.status;
    }

    hostedAiStatus.value = {
      ...hostedAiStatus.value,
      checked: true,
      available: false,
      remaining: 0,
    };
    return hostedAiStatus.value;
  })().finally(() => {
    inflightProbe = null;
  });
  return inflightProbe;
}

export function syncHostedAiFromResponse(payload: unknown): { turnToken?: string } {
  if (!payload || typeof payload !== 'object') return {};
  const obj = payload as Record<string, unknown>;
  const meta = (obj._hosted ?? obj.hosted) as Record<string, unknown> | undefined;
  if (meta && typeof meta === 'object') {
    applyHostedPayload(meta);
    const turnToken = typeof meta.turnToken === 'string' && meta.turnToken.trim() ? meta.turnToken.trim() : undefined;
    return { turnToken };
  }
  return {};
}

export function markHostedAiExhausted(limit?: number): void {
  const current = hostedAiStatus.value;
  const resolvedLimit = typeof limit === 'number' && Number.isFinite(limit) && limit > 0 ? limit : current.limit;
  hostedAiStatus.value = {
    ...current,
    checked: true,
    available: true,
    limit: resolvedLimit,
    used: resolvedLimit,
    remaining: 0,
  };
}

export function getHostedAiChatEndpoint(): string {
  return publicAssetUrl(hostedAiStatus.value.chatPath || '/api/ai/chat');
}

export function resetHostedAiStatusForTest(): void {
  inflightProbe = null;
  hostedAiStatus.value = { ...DEFAULT_STATUS };
}

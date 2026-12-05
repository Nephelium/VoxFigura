import { ref } from 'vue';

export * from '@/components/phonetic-card/session';

export type KanshanMood = 'idle' | 'greet' | 'sway' | 'computer' | 'sleepy' | 'dribble';

export interface ZhihuOAuthProfile {
  name: string | null;
  avatarUrl: string | null;
  headline: string | null;
  url: string | null;
}

export interface ZhihuOAuthStatus {
  configured: boolean;
  callbackConfigured: boolean;
  authorized: boolean;
  appId: string | null;
  redirectUri: string | null;
  hasServerAccessSecret: boolean;
  profile: ZhihuOAuthProfile | null;
  stateVerified: boolean | null;
  expiresAt: string | null;
  error: { code: string; message: string } | null;
}

export const exploreKanshanMood = ref<KanshanMood>('idle');
export const exploreKanshanText = ref('拖动声道控制点或底部过渡条，观察构形形变与模型共振峰位移。');

export const oauthStatus = ref<ZhihuOAuthStatus | null>(null);
export const oauthChecked = ref(false);

// The competition credential lives only in this tab's memory.
export const accessSecret = ref('');
export function getZhihuHeaders(): Record<string, string> {
  return accessSecret.value.trim() ? { 'X-Zhihu-BYOK-Secret': accessSecret.value.trim() } : {};
}

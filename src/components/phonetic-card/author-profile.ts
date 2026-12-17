import { computed, ref, watch } from 'vue';
import type { CardSignaturePlatformOption } from '@/components/phonetic-card/card-options';
import { t } from '@/i18n';

export const AUTHOR_PLATFORM_NONE = '__none__';
export const AUTHOR_PLATFORM_CUSTOM = '__custom__';

const DEFAULT_PLATFORM_PRESET = AUTHOR_PLATFORM_NONE;
const NICKNAME_STORAGE_KEY = 'vocalcut.card.authorNickname';
const SHOW_SIG_STORAGE_KEY = 'vocalcut.card.showSignature';
const PLATFORM_PRESET_STORAGE_KEY = 'vocalcut.card.authorPlatform';
const CUSTOM_PLATFORM_STORAGE_KEY = 'vocalcut.card.authorCustomPlatform';

const AUTHOR_PLATFORM_SPECS: ReadonlyArray<{ value: string; labelKey: string }> = [
  { value: '知乎', labelKey: 'card.signature.platform.zhihu' },
  { value: 'Bilibili', labelKey: 'card.signature.platform.bilibili' },
  { value: '小红书', labelKey: 'card.signature.platform.xiaohongshu' },
  { value: '微博', labelKey: 'card.signature.platform.weibo' },
  { value: '抖音', labelKey: 'card.signature.platform.douyin' },
  { value: '豆瓣', labelKey: 'card.signature.platform.douban' },
  { value: '微信公众号', labelKey: 'card.signature.platform.wechat' },
  { value: '快手', labelKey: 'card.signature.platform.kuaishou' },
  { value: 'YouTube', labelKey: 'card.signature.platform.youtube' },
  { value: 'X', labelKey: 'card.signature.platform.x' },
  { value: 'GitHub', labelKey: 'card.signature.platform.github' },
  { value: AUTHOR_PLATFORM_NONE, labelKey: 'card.signature.platform.none' },
  { value: AUTHOR_PLATFORM_CUSTOM, labelKey: 'card.signature.platform.custom' },
];

export function getAuthorPlatformOptions(): readonly CardSignaturePlatformOption[] {
  return AUTHOR_PLATFORM_SPECS.map((spec) => ({
    value: spec.value,
    label: t(spec.labelKey),
  }));
}

export const AUTHOR_PLATFORM_OPTIONS: readonly CardSignaturePlatformOption[] = AUTHOR_PLATFORM_SPECS.map((spec) => ({
  value: spec.value,
  get label() {
    return t(spec.labelKey);
  },
}));

const VALID_PLATFORM_VALUES = new Set(AUTHOR_PLATFORM_OPTIONS.map((o) => o.value));

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function cleanCustomPlatform(raw: string): string {
  return raw
    .trim()
    .replace(/@+$/u, '')
    .trim()
    .slice(0, 24);
}

function cleanNickname(raw: string, activePlatform = ''): string {
  let cleaned = raw.trim();
  if (activePlatform) {
    cleaned = cleaned.replace(new RegExp(`^${escapeRegExp(activePlatform)}\\s*@+`, 'iu'), '');
  }
  return cleaned
    .replace(/^@+/u, '')
    .trim()
    .slice(0, 48);
}

function readStoredPlatformPreset(): string {
  if (typeof localStorage === 'undefined') return DEFAULT_PLATFORM_PRESET;
  try {
    const raw = (localStorage.getItem(PLATFORM_PRESET_STORAGE_KEY) ?? '').trim();
    return VALID_PLATFORM_VALUES.has(raw) ? raw : DEFAULT_PLATFORM_PRESET;
  } catch {
    return DEFAULT_PLATFORM_PRESET;
  }
}

function readStoredCustomPlatform(): string {
  if (typeof localStorage === 'undefined') return '';
  try {
    return cleanCustomPlatform(localStorage.getItem(CUSTOM_PLATFORM_STORAGE_KEY) ?? '');
  } catch {
    return '';
  }
}

function readStoredNickname(): string {
  if (typeof localStorage === 'undefined') return '';
  try {
    const raw = localStorage.getItem(NICKNAME_STORAGE_KEY);
    return cleanNickname(raw ?? '');
  } catch {
    return '';
  }
}

function readStoredShowSig(): boolean {
  if (typeof localStorage === 'undefined') return true;
  try {
    const raw = localStorage.getItem(SHOW_SIG_STORAGE_KEY);
    return raw !== '0';
  } catch {
    return true;
  }
}

export const authorPlatformPreset = ref<string>(readStoredPlatformPreset());
export const authorCustomPlatform = ref<string>(readStoredCustomPlatform());
export const authorNickname = ref<string>(readStoredNickname());
export const showAuthorSignature = ref<boolean>(readStoredShowSig());

const activePlatformName = computed<string>(() => {
  if (authorPlatformPreset.value === AUTHOR_PLATFORM_NONE) return '';
  if (authorPlatformPreset.value === AUTHOR_PLATFORM_CUSTOM) {
    return cleanCustomPlatform(authorCustomPlatform.value);
  }
  return authorPlatformPreset.value;
});

export const authorSignaturePrefix = computed<string>(() =>
  activePlatformName.value ? `${activePlatformName.value}@` : '@',
);

watch(authorPlatformPreset, (val) => {
  const safeVal = VALID_PLATFORM_VALUES.has(val) ? val : DEFAULT_PLATFORM_PRESET;
  if (safeVal !== val) {
    authorPlatformPreset.value = safeVal;
    return;
  }
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(PLATFORM_PRESET_STORAGE_KEY, safeVal);
  } catch {
    // Ignore storage quota issues in private browsing
  }
});

watch(authorCustomPlatform, (val) => {
  const cleaned = cleanCustomPlatform(val);
  if (typeof localStorage === 'undefined') return;
  try {
    if (cleaned) localStorage.setItem(CUSTOM_PLATFORM_STORAGE_KEY, cleaned);
    else localStorage.removeItem(CUSTOM_PLATFORM_STORAGE_KEY);
  } catch {
    // Ignore storage quota issues in private browsing
  }
});

watch(authorNickname, (val) => {
  const cleaned = cleanNickname(val, activePlatformName.value);
  if (cleaned !== val && val.startsWith('@')) {
    authorNickname.value = cleaned;
    return;
  }
  if (typeof localStorage === 'undefined') return;
  try {
    if (cleaned) localStorage.setItem(NICKNAME_STORAGE_KEY, cleaned);
    else localStorage.removeItem(NICKNAME_STORAGE_KEY);
  } catch {
    // Ignore storage quota issues in private browsing
  }
});

watch(showAuthorSignature, (val) => {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(SHOW_SIG_STORAGE_KEY, val ? '1' : '0');
  } catch {
    // Ignore storage quota issues
  }
});

/**
 * Formats the author credit as `Platform@Nickname` (or `@Nickname` when platform is hidden).
 * Never falls back to any application brand watermark.
 */
export const formattedAuthorSignature = computed<string>(() => {
  if (!showAuthorSignature.value) return '';
  const nick = cleanNickname(authorNickname.value, activePlatformName.value);
  return nick ? `${authorSignaturePrefix.value}${nick}` : '';
});

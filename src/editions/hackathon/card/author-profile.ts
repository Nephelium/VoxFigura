import { computed, ref, watch } from 'vue';
import type { CardSignaturePlatformOption } from '@/components/phonetic-card/card-options';

export const AUTHOR_PLATFORM_NONE = '__none__';
export const AUTHOR_PLATFORM_CUSTOM = '__custom__';

const DEFAULT_PLATFORM_PRESET =
  typeof __APP_EDITION__ !== 'undefined' && __APP_EDITION__ === 'hackathon' ? '知乎' : AUTHOR_PLATFORM_NONE;
const NICKNAME_STORAGE_KEY = 'vocalcut.card.authorNickname';
const SHOW_SIG_STORAGE_KEY = 'vocalcut.card.showSignature';
const PLATFORM_PRESET_STORAGE_KEY = 'vocalcut.card.authorPlatform';
const CUSTOM_PLATFORM_STORAGE_KEY = 'vocalcut.card.authorCustomPlatform';

export const AUTHOR_PLATFORM_OPTIONS: readonly CardSignaturePlatformOption[] = [
  { value: '知乎', label: '知乎' },
  { value: 'Bilibili', label: 'Bilibili' },
  { value: '小红书', label: '小红书' },
  { value: '微博', label: '微博' },
  { value: '抖音', label: '抖音' },
  { value: '豆瓣', label: '豆瓣' },
  { value: '微信公众号', label: '微信公众号' },
  { value: '快手', label: '快手' },
  { value: 'YouTube', label: 'YouTube' },
  { value: 'X', label: 'X' },
  { value: 'GitHub', label: 'GitHub' },
  { value: AUTHOR_PLATFORM_NONE, label: '不显示平台（仅 @昵称）' },
  { value: AUTHOR_PLATFORM_CUSTOM, label: '自定义平台…' },
];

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
    let raw = localStorage.getItem(NICKNAME_STORAGE_KEY);
    if (raw == null && typeof __APP_EDITION__ !== 'undefined' && __APP_EDITION__ === 'hackathon') {
      raw = localStorage.getItem('vocalcut.hackathon.zhihuNickname');
    }
    return cleanNickname(raw ?? '');
  } catch {
    return '';
  }
}

function readStoredShowSig(): boolean {
  if (typeof localStorage === 'undefined') return true;
  try {
    let raw = localStorage.getItem(SHOW_SIG_STORAGE_KEY);
    if (raw == null && typeof __APP_EDITION__ !== 'undefined' && __APP_EDITION__ === 'hackathon') {
      raw = localStorage.getItem('vocalcut.hackathon.showSignature');
    }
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
    else {
      localStorage.removeItem(NICKNAME_STORAGE_KEY);
      if (typeof __APP_EDITION__ !== 'undefined' && __APP_EDITION__ === 'hackathon') {
        localStorage.removeItem('vocalcut.hackathon.zhihuNickname');
      }
    }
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

export const zhihuAuthorNickname = authorNickname;
export const showZhihuSignature = showAuthorSignature;
export const formattedZhihuSignature = formattedAuthorSignature;

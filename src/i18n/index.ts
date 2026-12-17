import { ref, readonly } from 'vue';
import type { AppLocale, I18nNamespace, LocaleOption, LocaleParams, LocaleShortCode, LocalizedTextMap, MessageCatalog } from './types';

import zhCore from './locales/zh-CN/core';
import zhResearch from './locales/zh-CN/research';
import zhStudio from './locales/zh-CN/studio';
import zhExplore from './locales/zh-CN/explore';
import zhCard from './locales/zh-CN/card';
import zhAi from './locales/zh-CN/ai';

export type { AppLocale, I18nNamespace, LocaleOption, LocaleParams, LocaleShortCode, LocalizedTextMap, MessageCatalog };

export const LOCALE_STORAGE_KEY = 'vc.locale.v1';

export const SUPPORTED_LOCALES: readonly LocaleOption[] = [
  { code: 'zh-CN', shortParam: 'zh', badge: '中文', autonym: '简体中文' },
  { code: 'en', shortParam: 'en', badge: 'EN', autonym: 'English' },
  { code: 'ja', shortParam: 'ja', badge: '日本語', autonym: '日本語' },
] as const;

const EAGER_NAMESPACES: readonly I18nNamespace[] = ['core', 'research', 'studio', 'explore', 'card', 'ai'];

const zhMessages: MessageCatalog = {
  ...zhCore,
  ...zhResearch,
  ...zhStudio,
  ...zhExplore,
  ...zhCard,
  ...zhAi,
};

const localeTables = new Map<AppLocale, MessageCatalog>([
  ['zh-CN', zhMessages],
  ['en', {}],
  ['ja', {}],
]);

const loadedNamespaces = new Map<AppLocale, Set<I18nNamespace>>([
  ['zh-CN', new Set<I18nNamespace>(EAGER_NAMESPACES)],
  ['en', new Set<I18nNamespace>()],
  ['ja', new Set<I18nNamespace>()],
]);

const pendingLoads = new Map<string, Promise<void>>();

const NAMESPACE_LOADERS: Record<AppLocale, Partial<Record<I18nNamespace, () => Promise<{ default: MessageCatalog }>>>> = {
  'zh-CN': {
    prose: () => import('./locales/zh-CN/prose'),
  },
  en: {
    core: () => import('./locales/en/core'),
    research: () => import('./locales/en/research'),
    studio: () => import('./locales/en/studio'),
    explore: () => import('./locales/en/explore'),
    card: () => import('./locales/en/card'),
    ai: () => import('./locales/en/ai'),
    prose: () => import('./locales/en/prose'),
  },
  ja: {
    core: () => import('./locales/ja/core'),
    research: () => import('./locales/ja/research'),
    studio: () => import('./locales/ja/studio'),
    explore: () => import('./locales/ja/explore'),
    card: () => import('./locales/ja/card'),
    ai: () => import('./locales/ja/ai'),
    prose: () => import('./locales/ja/prose'),
  },
};

const activeLocale = ref<AppLocale>('zh-CN');
const catalogRevision = ref(0);
let switchSeq = 0;
let initialized = false;
const listeners = new Set<(locale: AppLocale) => void>();

export const currentLocale = readonly(activeLocale);

export function normalizeLocale(raw?: string | null): AppLocale | null {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase().replace(/_/g, '-');
  if (!cleaned) return null;
  if (cleaned === 'zh' || cleaned.startsWith('zh-')) return 'zh-CN';
  if (cleaned === 'ja' || cleaned.startsWith('ja-') || cleaned === 'jp') return 'ja';
  if (cleaned === 'en' || cleaned.startsWith('en-')) return 'en';
  return null;
}

export function shortLocaleParam(locale: AppLocale = activeLocale.value): LocaleShortCode {
  if (locale === 'en') return 'en';
  if (locale === 'ja') return 'ja';
  return 'zh';
}

export function getLocaleOption(locale: AppLocale = activeLocale.value): LocaleOption {
  return SUPPORTED_LOCALES.find(item => item.code === locale) ?? SUPPORTED_LOCALES[0];
}

export function detectInitialLocale(): AppLocale {
  if (typeof window === 'undefined') return 'zh-CN';
  try {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = normalizeLocale(params.get('lang'));
    if (fromQuery) {
      try {
        window.localStorage.setItem(LOCALE_STORAGE_KEY, fromQuery);
      } catch {
        // Ignore storage restrictions
      }
      return fromQuery;
    }
  } catch {
    // Ignore malformed location
  }
  try {
    const stored = normalizeLocale(window.localStorage.getItem(LOCALE_STORAGE_KEY));
    if (stored) return stored;
  } catch {
    // Ignore storage restrictions
  }
  try {
    const langs = Array.isArray(window.navigator?.languages) && window.navigator.languages.length > 0
      ? window.navigator.languages
      : [window.navigator?.language ?? ''];
    for (const candidate of langs) {
      const normalized = normalizeLocale(candidate);
      if (normalized) return normalized;
    }
    if (langs.some(Boolean)) return 'en';
  } catch {
    // Fallback to zh-CN
  }
  return 'zh-CN';
}

async function loadNamespace(locale: AppLocale, ns: I18nNamespace): Promise<void> {
  const loaded = loadedNamespaces.get(locale)!;
  if (loaded.has(ns)) return;
  const loader = NAMESPACE_LOADERS[locale]?.[ns];
  if (!loader) {
    loaded.add(ns);
    return;
  }
  const cacheKey = `${locale}:${ns}`;
  let pending = pendingLoads.get(cacheKey);
  if (!pending) {
    pending = loader()
      .then(mod => {
        const target = localeTables.get(locale)!;
        Object.assign(target, mod.default ?? {});
        loaded.add(ns);
        catalogRevision.value += 1;
      })
      .finally(() => {
        pendingLoads.delete(cacheKey);
      });
    pendingLoads.set(cacheKey, pending);
  }
  await pending;
}

export async function ensureNamespace(ns: I18nNamespace, locale: AppLocale = activeLocale.value): Promise<void> {
  await Promise.all([
    loadNamespace('zh-CN', ns),
    locale === 'zh-CN' ? Promise.resolve() : loadNamespace(locale, ns),
  ]);
}

function applyDocumentLocale(locale: AppLocale): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = locale;
  document.documentElement.dataset.locale = locale;
}

function syncUrlLangIfPresent(locale: AppLocale): void {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('lang')) return;
    url.searchParams.set('lang', shortLocaleParam(locale));
    window.history.replaceState(window.history.state, '', url.toString());
  } catch {
    // Ignore history API restrictions
  }
}

export async function setLocale(next: AppLocale | string, options?: { persist?: boolean }): Promise<AppLocale> {
  const normalized = normalizeLocale(next) ?? 'zh-CN';
  const seq = ++switchSeq;
  if (normalized !== 'zh-CN') {
    await Promise.all(EAGER_NAMESPACES.map(ns => loadNamespace(normalized, ns)));
  }
  // If prose was already loaded for previous locale, preload it for the new locale too.
  if (loadedNamespaces.get(activeLocale.value)?.has('prose')) {
    await ensureNamespace('prose', normalized);
  }
  if (seq !== switchSeq) return activeLocale.value;

  const changed = activeLocale.value !== normalized;
  activeLocale.value = normalized;
  catalogRevision.value += 1;
  applyDocumentLocale(normalized);

  if (options?.persist !== false && typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, normalized);
    } catch {
      // Ignore storage restrictions
    }
    syncUrlLangIfPresent(normalized);
  }

  if (changed || !initialized) {
    for (const listener of listeners) {
      try {
        listener(normalized);
      } catch {
        // Isolate subscriber failures
      }
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('vocalcut:locale-change', { detail: { locale: normalized } }));
    }
  }
  return normalized;
}

export async function initI18n(): Promise<AppLocale> {
  if (initialized) return activeLocale.value;
  const initial = detectInitialLocale();
  const applied = await setLocale(initial, { persist: false });
  initialized = true;
  return applied;
}

export function onLocaleChange(listener: (locale: AppLocale) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function interpolate(template: string, params?: LocaleParams): string {
  if (!params) return template;
  return template.replace(/\{([A-Za-z_][A-Za-z0-9_]*|[0-9]+)\}/g, (match, name) => {
    if (!Object.prototype.hasOwnProperty.call(params, name)) return match;
    const val = params[name];
    return val === null || val === undefined ? '' : String(val);
  });
}

export function te(key: string, locale: AppLocale = activeLocale.value): boolean {
  void catalogRevision.value;
  const table = localeTables.get(locale);
  if (table && Object.prototype.hasOwnProperty.call(table, key)) return true;
  return Object.prototype.hasOwnProperty.call(zhMessages, key);
}

export function t(key: string, params?: LocaleParams, fallback?: string): string {
  void catalogRevision.value;
  const loc = activeLocale.value;
  const table = localeTables.get(loc);
  const raw = (table && Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined)
    ?? (Object.prototype.hasOwnProperty.call(zhMessages, key) ? zhMessages[key] : undefined)
    ?? fallback
    ?? key;
  return interpolate(raw, params);
}

export function tp(baseKey: string, count: number, params?: LocaleParams): string {
  const merged: LocaleParams = { count, ...(params ?? {}) };
  const formKey = activeLocale.value === 'en' && Math.abs(count) === 1
    ? `${baseKey}.one`
    : `${baseKey}.other`;
  if (te(formKey)) return t(formKey, merged);
  return t(baseKey, merged);
}

export function pickLocalized(text: LocalizedTextMap, params?: LocaleParams): string {
  const loc = activeLocale.value;
  const raw = loc === 'en' ? text.en : loc === 'ja' ? text.ja : text.zh;
  return interpolate(raw || text.zh, params);
}

export function withLocaleParam(url: string, locale: AppLocale = activeLocale.value): string {
  try {
    const base = typeof window !== 'undefined' ? window.location.href : 'https://www.phonetictoolbox.com/voxfigura/app/';
    const parsed = new URL(url, base);
    parsed.searchParams.set('lang', shortLocaleParam(locale));
    if (!/^https?:\/\//i.test(url)) {
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
    return parsed.toString();
  } catch {
    const sep = url.includes('?') ? '&' : '?';
    return `${url}${sep}lang=${shortLocaleParam(locale)}`;
  }
}

export function getAcceptLanguageHeader(locale: AppLocale = activeLocale.value): string {
  if (locale === 'en') return 'en-US,en;q=0.9';
  if (locale === 'ja') return 'ja-JP,ja;q=0.9';
  return 'zh-CN,zh;q=0.9';
}

export function useI18n() {
  return {
    locale: currentLocale,
    locales: SUPPORTED_LOCALES,
    t,
    te,
    tp,
    pick: pickLocalized,
    setLocale,
    ensureNamespace,
    withLocaleParam,
  };
}

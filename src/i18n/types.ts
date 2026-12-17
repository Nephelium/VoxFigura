export type AppLocale = 'zh-CN' | 'en' | 'ja';

export type LocaleShortCode = 'zh' | 'en' | 'ja';

export type I18nNamespace = 'core' | 'research' | 'studio' | 'explore' | 'card' | 'ai' | 'prose';

export type LocaleParams = Record<string, string | number | boolean | null | undefined>;

export type MessageCatalog = Record<string, string>;

export interface LocalizedTextMap {
  zh: string;
  en: string;
  ja: string;
}

export interface LocaleOption {
  code: AppLocale;
  shortParam: LocaleShortCode;
  badge: string;
  autonym: string;
}

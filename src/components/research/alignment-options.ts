import type { M27AlignmentLanguage } from '@vocalcut/model-adapters';
import { t } from '@/i18n';

export const ALIGNMENT_LANG_OPTIONS: ReadonlyArray<{ value: M27AlignmentLanguage; label: string }> = [
  { value: 'auto', get label() { return t('research.align.lang.auto'); } },
  { value: 'ipa', get label() { return t('research.align.lang.ipa'); } },
  { value: 'zh', get label() { return t('research.align.lang.zh'); } },
  { value: 'en', get label() { return t('research.align.lang.en'); } },
  { value: 'ja', get label() { return t('research.align.lang.ja'); } },
  { value: 'ko', get label() { return t('research.align.lang.ko'); } },
];

export function isPurePhoneLang(lang: M27AlignmentLanguage): boolean {
  return lang === 'ipa';
}

export function toTranscriptionLang(lang: M27AlignmentLanguage): 'auto' | 'zh' | 'en' | 'ja' | 'ko' {
  return lang === 'ipa' ? 'auto' : lang;
}

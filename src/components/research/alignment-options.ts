import type { M27AlignmentLanguage } from '@vocalcut/model-adapters';

export const ALIGNMENT_LANG_OPTIONS: ReadonlyArray<{ value: M27AlignmentLanguage; label: string }> = [
  { value: 'auto', label: '自动识别语种' },
  { value: 'ipa', label: '纯音素（不限语种）' },
  { value: 'zh', label: '普通话' },
  { value: 'en', label: '英语' },
  { value: 'ja', label: '日语' },
  { value: 'ko', label: '韩语' },
];

export function isPurePhoneLang(lang: M27AlignmentLanguage): boolean {
  return lang === 'ipa';
}

export function toTranscriptionLang(lang: M27AlignmentLanguage): 'auto' | 'zh' | 'en' | 'ja' | 'ko' {
  return lang === 'ipa' ? 'auto' : lang;
}

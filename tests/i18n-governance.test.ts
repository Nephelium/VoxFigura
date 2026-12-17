import { describe, expect, it } from 'vitest';
import { formatApiError } from '@/i18n/errors';
import { normalizeLocale, setLocale, t, withLocaleParam } from '@/i18n';

interface CheckResult {
  ok: boolean;
  errors: string[];
  totalKeys?: number;
}

interface CheckI18nModule {
  checkAppLocales: () => CheckResult;
  checkWebsiteLocales: () => CheckResult;
  checkVocalTractViewMirror: () => Promise<CheckResult>;
  checkReadmeParity: () => CheckResult;
}

const checkUrl = new URL('../scripts/check-i18n.mjs', import.meta.url).href;
const check = (await import(checkUrl)) as CheckI18nModule;

describe('i18n runtime & governance invariants', () => {
  it('keeps app locale catalogs in strict zh-CN / en / ja parity', () => {
    const res = check.checkAppLocales();
    expect(res.errors).toEqual([]);
    expect(res.totalKeys).toBeGreaterThan(20);
  });

  it('keeps website locale catalogs synchronized when present', () => {
    const res = check.checkWebsiteLocales();
    expect(res.errors).toEqual([]);
  });

  it('keeps vocal-tract-view locales byte-identical to public/vocal-tract mirror', async () => {
    const res = await check.checkVocalTractViewMirror();
    expect(res.errors).toEqual([]);
  });

  it('keeps trilingual README files synchronized when present', () => {
    const res = check.checkReadmeParity();
    expect(res.errors).toEqual([]);
  });

  it('normalizes locale aliases, switches languages cleanly, and formats structured errors', async () => {
    expect(normalizeLocale('zh')).toBe('zh-CN');
    expect(normalizeLocale('zh-Hans-CN')).toBe('zh-CN');
    expect(normalizeLocale('en-US')).toBe('en');
    expect(normalizeLocale('ja-JP')).toBe('ja');

    await setLocale('en', { persist: false });
    expect(t('lang.button')).toBe('Language');
    expect(formatApiError({ code: 'out_of_range', field: 'f0_hz', value: 0, allowed: { exclusiveMin: 0, unit: 'Hz' } }))
      .toContain('f0_hz');
    expect(withLocaleParam('https://www.phonetictoolbox.com/voxfigura/lisao/', 'en')).toContain('lang=en');

    await setLocale('ja', { persist: false });
    expect(t('lang.button')).toBe('言語');

    await setLocale('zh-CN', { persist: false });
    expect(t('lang.button')).toBe('语言');
  });
});

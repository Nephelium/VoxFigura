import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyDialectSandhi, msToSamples } from '@vocalcut/core';
import { analyzeJapaneseAccent } from '@vocalcut/g2p';
import { builtInDialectProfile } from '@/data/pronunciation-dictionaries';
import { coreDialect } from '@/data/dialect-user-library';
import { BUILTIN_FULL_CANTONESE_ID, directiveToBracketLanguageTag } from '@/data/dictionary-registry';
import { buildSyllableQtaTargets } from '@/data/ipa-segments';
import { buildJapaneseAccentClipData, extractMixedProsodyRuns } from '@/data/prosody-model';
import { classifySentenceLanguage } from '@/data/sentence-compiler';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Cantonese, Japanese & Mixed-Prosody Boundary Rules', () => {
  it('analyzes Tokyo pitch accent for 今日はいい天気ですね with corrected いい and accentPhraseEnd', async () => {
    const plan = await analyzeJapaneseAccent('今日はいい天気ですね。');
    expect(plan.moras.length).toBeGreaterThanOrEqual(11);
    // 今日 (1) -> は (particle L, phrase end)
    expect(plan.moras[0].tone).toBe('H↘');
    expect(plan.moras[2].tone).toBe('L');
    expect(plan.moras[2].accentPhraseEnd).toBe(true);
    // いい (1): H↘ then L, ending accent phrase
    expect(plan.moras[3].text).toBe('い');
    expect(plan.moras[3].tone).toBe('H↘');
    expect(plan.moras[4].text).toBe('い');
    expect(plan.moras[4].tone).toBe('L');
    expect(plan.moras[4].accentPhraseEnd).toBe(true);
    // 天気 (1)
    expect(plan.moras[5].text).toBe('て');
    expect(plan.moras[5].tone).toBe('H↘');
  });

  it('classifies inline-accented Japanese as ja and bracketed Cantonese as rule', () => {
    expect(classifySentenceLanguage('はし(H↘L)')).toBe('ja');
    expect(classifySentenceLanguage('あꜜめ')).toBe('ja');
    expect(classifySentenceLanguage('【粤语】三九四零五二七八六')).toBe('rule');
  });

  it('emits 2 plateau/drop F0 knots per voiced Japanese mora and skips voiceless geminate/devoiced moras on Web', async () => {
    const originalFetch = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/models/text-prosody') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { ja_moras?: Array<{ text: string; ipa: string; tone: string }> };
        const moras = body.ja_moras ?? [];
        let tMs = 50;
        const keyframes: Array<{ ipa: string; duration_ms: number; f0_hz: number; role: string; syl_id: string }> = [
          { ipa: 'sil', duration_ms: 50, f0_hz: 165, role: 'silence', syl_id: '' },
        ];
        const syllables: Array<{ id: string; text: string; tone: string; candidates: { ipa_display: string }[] }> = [];
        moras.forEach((m, idx) => {
          const sid = `ja_${String(idx + 1).padStart(2, '0')}`;
          const phones = m.ipa.split(/\s+/u).filter(Boolean);
          syllables.push({ id: sid, text: m.text, tone: m.tone, candidates: [{ ipa_display: phones.join(' ') }] });
          phones.forEach((ph) => {
            const dur = idx === moras.length - 1 ? 275 : 85;
            keyframes.push({ ipa: ph, duration_ms: dur, f0_hz: 165, role: 'normal', syl_id: sid });
            tMs += dur;
          });
        });
        keyframes.push({ ipa: 'sil', duration_ms: 60, f0_hz: 165, role: 'silence', syl_id: '' });
        return new Response(
          JSON.stringify({
            ok: true,
            ja_accent_native: false,
            syllables,
            keyframes,
            f0_knots: [{ t: 0.08, hz: 165 }, { t: tMs / 1000, hz: 165 }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return originalFetch(input, init);
    }));

    const clip = await buildJapaneseAccentClipData('きってです。', 'JD2', 1, 165, undefined, true);
    expect(clip.prosodySource).toBe('hybrid_dur');
    // Devoiced き (kʲi̥), geminate っ (t̚), and final devoiced す (sɯ̥̈ᵝ) should have no voiced vowel knots;
    // only て (t e̞) + で (d e̞) remain voiced (4 interior knots + boundary holds = 6 total points).
    const firstEnd = clip.syllables[clip.syllableOrder[0]].end_smp;
    const gemEnd = clip.syllables[clip.syllableOrder[1]].end_smp;
    const interiorPointsInFirstTwo = clip.pitch.filter((pt) => pt.t_smp > 0 && pt.t_smp < gemEnd);
    expect(interiorPointsInFirstTwo).toHaveLength(0);
    // て + で emit 2 knots each inside their voiced nuclei (> 0 and < clip.totalSmp)
    const teSyl = clip.syllables[clip.syllableOrder[2]];
    const teKnots = clip.pitch.filter((pt) => pt.t_smp >= teSyl.start_smp && pt.t_smp <= teSyl.end_smp);
    expect(teKnots).toHaveLength(2);
    // Utterance-final non-long mora must be clamped <= 195 ms
    const lastSyl = clip.syllables[clip.syllableOrder[clip.syllableOrder.length - 1]];
    expect(lastSyl.end_smp - lastSyl.start_smp).toBeLessThanOrEqual(msToSamples(195) + 1);
    expect(firstEnd).toBeGreaterThan(0);
  });

  it('resolves yue directive tag for full Cantonese built-in and personal base books', () => {
    expect(
      directiveToBracketLanguageTag({
        rawTag: '【粤语】',
        label: '粤语',
        kind: 'dictionary',
        dictionaryId: BUILTIN_FULL_CANTONESE_ID,
      }),
    ).toBe('yue');
  });

  it('maps all 9 Cantonese tones cleanly and raises qTA lambda on checked tones', () => {
    const tones = ['55', '35', '33', '21', '13', '22', '5', '3', '2'];
    for (const tone of tones) {
      const checked = tone.length === 1;
      const targets = buildSyllableQtaTargets(`c_${tone}`, 0, msToSamples(checked ? 140 : 220), {
        effectiveTone: tone,
        fRefHz: 165,
        voiced: true,
        checked,
      });
      expect(targets.length).toBeGreaterThanOrEqual(1);
      if (checked) {
        expect(targets[0].candidates.default?.lambda_per_s).toBe(50);
      }
    }
  });

  it('applies Cantonese dialect sandhi 53+55 -> 55+55 and marks checked tones', () => {
    const pack = coreDialect(builtInDialectProfile('yue'));
    const t53 = pack.categories.find((c) => c.levels === '53')?.id ?? 'level:53';
    if (!pack.categories.some((c) => c.id === t53)) {
      pack.categories.push({ id: t53, label: '53', levels: '53', dur_scale: 1, checked: false, coda_release: 'released' });
    }
    const t55 = pack.categories.find((c) => c.levels === '55')!.id;
    const t5 = pack.categories.find((c) => c.levels === '5' && c.checked)!.id;
    const res = applyDialectSandhi(pack, [
      { text: '三', tone_id: t53, domain_id: '0', is_prepausal: false },
      { text: '一', tone_id: t55, domain_id: '0', is_prepausal: false },
      { text: '七', tone_id: t5, domain_id: '0', is_prepausal: true },
    ]);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value[0].levels).toBe('55');
      expect(res.value[1].levels).toBe('55');
      expect(res.value[2].checked).toBe(true);
      expect(res.value[2].dur_scale).toBe(0.55);
    }
  });

  it('merges embedded untoned [IPA] inside a trained-language sentence while keeping standalone [IPA] separate', () => {
    const mergedRuns = extractMixedProsodyRuns([
      { word: '我', language: 'zh', ipaPhones: ['w', 'o'], prosodyTone: '214', pause: 0, eligible: true, groupKey: 'plain' },
      { word: '[pʰiŋ]', language: 'ipa', ipaPhones: ['pʰ', 'i', 'ŋ'], pause: 0, eligible: true, groupKey: 'plain' },
      { word: '果', language: 'zh', ipaPhones: ['k', 'w', 'o'], prosodyTone: '214', pause: 0, eligible: true, groupKey: 'plain' },
    ]);
    expect(mergedRuns).toHaveLength(1);
    expect(mergedRuns[0].startIndex).toBe(0);
    expect(mergedRuns[0].endIndex).toBe(3);

    const standaloneRuns = extractMixedProsodyRuns([
      { word: '[nɔ]', language: 'ipa', ipaPhones: ['n', 'ɔ'], pause: 0, eligible: true, groupKey: 'plain' },
      { word: '[məl]', language: 'ipa', ipaPhones: ['m', 'ə', 'l'], pause: 0, eligible: true, groupKey: 'plain' },
    ]);
    expect(standaloneRuns).toHaveLength(1);
    expect(standaloneRuns[0].ipaSyllables).toBeUndefined();
  });
});

import { describe, expect, it } from 'vitest';
import { analyzeJapaneseAccent } from '@vocalcut/g2p';
import { msToSamples } from '@vocalcut/core';
import { buildAnnotationSynthesis } from '@/components/research/annotation-audio';
import { buildSegmentsForSyllable } from '@/components/research/research-utils';
import { compileArrangement } from '@/components/studio/arranger-compile';
import { createInitialProject, defaultTractParams, tractRecordToArray19 } from '@/stores/workbench';
import {
  alignPredictedPhonesToRow,
  bpmToProsodySpeedScale,
  resolveArrangerSegmentTiming,
} from '@/components/studio/arranger-prosody';
import {
  extractMixedProsodyRuns,
  mapProsodyRunDurationsMs,
  mapProsodyRunPhoneDurationsMs,
  mapProsodyRunPitchToTimeline,
  mapProsodyRunTrailingPausesMs,
  type MixedProsodyRowInput,
} from './prosody-model';

describe('Mixed-language Text2Prosody run extraction and timeline mapping', () => {
  it('keeps Mandarin and English runs intact when [IPA] segments appear in the same utterance', () => {
    const rows: MixedProsodyRowInput[] = [
      { word: '你', language: 'zh', pause: 0, eligible: true, groupKey: 'plain' },
      { word: '好', language: 'zh', pause: 0, eligible: true, groupKey: 'plain' },
      { word: 'hel', language: 'en', sourceWord: 'hello', syllableIndex: 0, syllableCount: 2, pause: 0, eligible: true, groupKey: 'plain' },
      { word: 'lo', language: 'en', sourceWord: 'hello', syllableIndex: 1, syllableCount: 2, pause: 0, eligible: true, groupKey: 'plain' },
      { word: '[pʰa]', language: 'ipa', pause: 0, eligible: false, groupKey: 'plain' },
      { word: '谢', language: 'zh', pause: 0, eligible: true, groupKey: 'plain' },
      { word: '谢', language: 'zh', pause: 0, eligible: true, groupKey: 'plain' },
    ];

    const runs = extractMixedProsodyRuns(rows);
    expect(runs).toEqual([
      { startIndex: 0, endIndex: 4, text: '你好 hello' },
      { startIndex: 5, endIndex: 7, text: '谢谢' },
    ]);
  });

  it('splits runs across VoQS scope changes and preserves internal punctuation pauses', () => {
    const rows: MixedProsodyRowInput[] = [
      { word: '今', language: 'zh', pause: 0, eligible: true, groupKey: 'plain' },
      { word: '天', language: 'zh', pause: 180, phraseEnd: true, eligible: true, groupKey: 'plain' },
      { word: 'world', language: 'en', pause: 0, eligible: true, groupKey: 'plain' },
      { word: '好', language: 'zh', pause: 0, eligible: true, groupKey: 'breathy:' },
    ];

    const runs = extractMixedProsodyRuns(rows);
    expect(runs).toEqual([
      { startIndex: 0, endIndex: 3, text: '今天，world' },
      { startIndex: 3, endIndex: 4, text: '好' },
    ]);
  });

  it('maps predicted run F0 knots strictly inside target syllable bounds without leaking into adjacent IPA', () => {
    const predicted = {
      syllableOrder: ['s1', 's2'],
      syllables: {
        s1: { start_smp: 2880, end_smp: 12000 },
        s2: { start_smp: 12000, end_smp: 22000 },
      },
      pitch: [
        { t_smp: 0, f0_hz: 165 },
        { t_smp: 4000, f0_hz: 155 },
        { t_smp: 10000, f0_hz: 210 },
        { t_smp: 16000, f0_hz: 140 },
        { t_smp: 21000, f0_hz: 185 },
        { t_smp: 26000, f0_hz: 185 },
      ],
    };
    const targetSyllables = [
      { start_smp: 4800, end_smp: 14400 },
      { start_smp: 14400, end_smp: 24000 },
    ];

    const mapped = mapProsodyRunPitchToTimeline(predicted, targetSyllables);
    expect(mapped.length).toBeGreaterThanOrEqual(4);
    expect(mapped[0].t_smp).toBe(4800);
    expect(mapped[mapped.length - 1].t_smp).toBe(24000);
    // Every point stays strictly within [4800, 24000] and is strictly increasing in time.
    for (let i = 0; i < mapped.length; i++) {
      expect(mapped[i].t_smp).toBeGreaterThanOrEqual(4800);
      expect(mapped[i].t_smp).toBeLessThanOrEqual(24000);
      if (i > 0) expect(mapped[i].t_smp).toBeGreaterThan(mapped[i - 1].t_smp);
    }
    // Preserves the natural pitch contour excursion (not flattened).
    const f0s = mapped.map((p) => p.f0_hz);
    expect(Math.max(...f0s) - Math.min(...f0s)).toBeGreaterThan(50);
  });

  it('distributes Text2Prosody-Lite word durations across multi-syllable English words proportionally', () => {
    const predicted = {
      syllableOrder: ['w1', 'w2', 'w3', 'w4'],
      syllables: {
        w1: { start_smp: 0, end_smp: 16800 },      // 350 ms (`Welcome`)
        w2: { start_smp: 16800, end_smp: 24000 },  // 150 ms (`to`)
        w3: { start_smp: 24000, end_smp: 38400 },  // 300 ms (`speech`)
        w4: { start_smp: 38400, end_smp: 57600 },  // 400 ms (`science`)
      },
    };
    const rows = [
      { sourceWord: 'Welcome', syllableIndex: 0, syllableCount: 2 },
      { sourceWord: 'Welcome', syllableIndex: 1, syllableCount: 2 },
      { sourceWord: 'to', syllableIndex: 0, syllableCount: 1 },
      { sourceWord: 'speech', syllableIndex: 0, syllableCount: 1 },
      { sourceWord: 'science', syllableIndex: 0, syllableCount: 2 },
      { sourceWord: 'science', syllableIndex: 1, syllableCount: 2 },
    ];
    const weights = [240, 160, 120, 260, 250, 150];

    const mapped = mapProsodyRunDurationsMs(rows, predicted, weights);
    expect(mapped).toEqual([210, 140, 150, 300, 250, 150]);

    // Exact 1:1 count preserves direct model millisecond durations
    expect(mapProsodyRunDurationsMs(rows.slice(0, 4), predicted)).toEqual([350, 150, 300, 400]);

    // Mismatched group count returns null
    expect(mapProsodyRunDurationsMs(rows.slice(0, 3), predicted, weights.slice(0, 3))).toBeNull();
  });

  it('extracts eligible unmarked [IPA] runs separated by VoQS scopes for Text2Prosody-Lite LANG_IPA=3', () => {
    const rows: MixedProsodyRowInput[] = [
      { word: 'ˈnɔ', language: 'ipa', ipaPhones: ['n', 'ɔ'], pause: 0, eligible: true, groupKey: 'plain' },
      { word: 'məl', language: 'ipa', ipaPhones: ['m', 'ə', 'l'], pause: 0, eligible: true, groupKey: 'plain' },
      { word: 'ˈvɔɪs', language: 'ipa', ipaPhones: ['v', 'ɔ', 'ɪ', 's'], pause: 350, phraseEnd: true, eligible: true, groupKey: 'plain' },
      { word: 'fɔl', language: 'ipa', ipaPhones: ['f', 'ɔ', 'l'], pause: 0, eligible: true, groupKey: 'F:' },
      { word: 'ˈsɛ', language: 'ipa', ipaPhones: ['s', 'ɛ'], pause: 0, eligible: true, groupKey: 'F:' },
      { word: 'toʊ', language: 'ipa', ipaPhones: ['t', 'oʊ'], pause: 0, eligible: true, groupKey: 'F:' },
      { word: 'ma⁵⁵', language: 'ipa', ipaPhones: ['m', 'a'], pause: 0, eligible: false, groupKey: 'plain' },
    ];
    const runs = extractMixedProsodyRuns(rows);
    expect(runs).toEqual([
      { startIndex: 0, endIndex: 3, text: '[n ɔ] [m ə l] [v ɔ ɪ s].' },
      { startIndex: 3, endIndex: 6, text: '[f ɔ l] [s ɛ] [t oʊ].' },
    ]);
  });

  it('keeps continuous IPA prosody across 175 ms space short-pauses while splitting dot boundaries and keeping commas', () => {
    const rows: MixedProsodyRowInput[] = [
      { word: '[ˈnɔməl]', language: 'ipa', ipaPhones: ['n', 'ɔ', 'm', 'ə', 'l'], pause: 175, eligible: true, groupKey: 'plain' },
      { word: '[ˈvɔɪs]', language: 'ipa', ipaPhones: ['v', 'ɔ', 'ɪ', 's'], pause: 350, phraseEnd: true, eligible: true, groupKey: 'plain' },
      { word: '[ˈtɛst]', language: 'ipa', ipaPhones: ['t', 'ɛ', 's', 't'], pause: 180, phraseEnd: true, eligible: true, groupKey: 'plain' },
      { word: '[ˈwʌn]', language: 'ipa', ipaPhones: ['w', 'ʌ', 'n'], pause: 0, eligible: true, groupKey: 'plain' },
    ];
    expect(extractMixedProsodyRuns(rows)).toEqual([
      { startIndex: 0, endIndex: 2, text: '[n ɔ m ə l] [v ɔ ɪ s].' },
      { startIndex: 2, endIndex: 4, text: '[t ɛ s t], [w ʌ n].' },
    ]);
  });

  it('maps per-phoneme natural durations from Text2Prosody runs', () => {
    const predicted = {
      syllableOrder: ['s1', 's2'],
      syllables: {
        s1: {
          segments: [
            { start_smp: 0, end_smp: 4320 },      // 90 ms
            { start_smp: 4320, end_smp: 10560 },  // 130 ms
          ],
        },
        s2: {
          segments: [
            { start_smp: 10560, end_smp: 13440 }, // 60 ms
            { start_smp: 13440, end_smp: 18240 }, // 100 ms
            { start_smp: 18240, end_smp: 21600 }, // 70 ms
          ],
        },
      },
    };
    const mapped = mapProsodyRunPhoneDurationsMs(
      [{ phonemeCount: 2 }, { phonemeCount: 3 }],
      predicted as never,
    );
    expect(mapped).toEqual([
      [90, 130],
      [60, 100, 70],
    ]);
  });

  it('parses explicit Japanese accent drop marks, numeric kernels, and L/H patterns', async () => {
    const dropPlan = await analyzeJapaneseAccent('あ＼め');
    expect(dropPlan.moras.map((m) => m.tone)).toEqual(['H↘', 'L']);

    const numPlan = await analyzeJapaneseAccent('さくら(0)');
    expect(numPlan.moras.map((m) => m.tone)).toEqual(['L', 'H', 'H']);

    const lhPlan = await analyzeJapaneseAccent('こころ(LHL)');
    expect(lhPlan.moras.map((m) => m.tone)).toEqual(['L', 'H↘', 'L']);
  });

  it('uses Text2Prosody natural durations for arranger onset/nucleus/coda at active BPM', () => {
    expect(bpmToProsodySpeedScale(108)).toBe(1);
    expect(bpmToProsodySpeedScale(72)).toBeCloseTo(0.67, 2);

    const poses = buildSegmentsForSyllable('s1', ['tɕʰ', 'j', 'a', 'ŋ'], 0, 24000, 'JD2');
    const resolved = resolveArrangerSegmentTiming({
      poses,
      spanMs: 500,
      bpm: 108,
      breath: false,
      anticipates: true,
      leadMs: 60,
      predictedPhoneMs: { ipa: 'tɕʰ j a ŋ', durationsMs: [115, 45, 160, 75], bpm: 108 },
      rowIpa: 'tɕʰ j a ŋ',
    });

    // Aspirated affricate onset preserves ~115 ms natural duration instead of being clamped to 60 ms;
    // medial glide `j` stays on-beat so `lead_ms` reflects only the voiceless affricate `tɕʰ` (115 ms);
    // nasal coda stays compact (~75 ms) instead of hardcoded 140 ms.
    expect(resolved.pre_beat_count).toBe(1);
    expect(resolved.segments[0].preferred_ms).toBe(115);
    expect(resolved.segments[3].preferred_ms).toBe(75);
    expect(resolved.lead_ms).toBe(115);

    // Alignment across mismatched phone counts preserves onset/nucleus/coda budgets cleanly
    const aligned = alignPredictedPhonesToRow(
      [
        { ipa: 'tʰ', role: 'onset', start_smp: 0, end_smp: 4800 },       // 100 ms
        { ipa: 'jɛ', role: 'nucleus', start_smp: 4800, end_smp: 12000 }, // 150 ms
        { ipa: 'n', role: 'coda', start_smp: 12000, end_smp: 15840 },    // 80 ms
      ],
      ['tʰ', 'j', 'ɛ', 'n'],
    );
    expect(aligned).toHaveLength(4);
    expect(aligned[0] + aligned[1] + aligned[2] + aligned[3]).toBe(330);
    expect(aligned[3]).toBe(80);
  });

  it('extracts timing-only runs with ipaSyllables for toned [IPA] and maps predicted inter-syllable micro-pauses', () => {
    const rows: MixedProsodyRowInput[] = [
      { word: '[lu˥˩]', language: 'ipa', ipaPhones: ['l', 'u'], ipaTone: '51', ipaTimingOnly: true, pause: 0, eligible: true, groupKey: 'plain' },
      { word: '[jɑŋ˥]', language: 'ipa', ipaPhones: ['j', 'ɑ', 'ŋ'], ipaTone: '55', ipaTimingOnly: true, pause: 0, eligible: true, groupKey: 'plain' },
      { word: '[tɕi˥˩]', language: 'ipa', ipaPhones: ['tɕ', 'i'], ipaTone: '51', ipaTimingOnly: true, pause: 180, phraseEnd: true, eligible: true, groupKey: 'plain' },
      { word: '[wuo˨˩˦]', language: 'ipa', ipaPhones: ['w', 'u', 'o'], ipaTone: '214', ipaTimingOnly: true, pause: 0, eligible: true, groupKey: 'plain' },
    ];
    const runs = extractMixedProsodyRuns(rows);
    expect(runs).toHaveLength(1);
    expect(runs[0].timingOnly).toBe(true);
    expect(runs[0].ipaSyllables).toEqual([
      { text: '[lu˥˩]', phones: ['l', 'u'], tone: '51', lang_hint: 'ipa', pause_ms: 0, phrase_end: false },
      { text: '[jɑŋ˥]', phones: ['j', 'ɑ', 'ŋ'], tone: '55', lang_hint: 'ipa', pause_ms: 0, phrase_end: false },
      { text: '[tɕi˥˩]', phones: ['tɕ', 'i'], tone: '51', lang_hint: 'ipa', pause_ms: 180, phrase_end: true },
      { text: '[wuo˨˩˦]', phones: ['w', 'u', 'o'], tone: '214', lang_hint: 'ipa', pause_ms: 0, phrase_end: false },
    ]);

    const predicted = {
      syllableOrder: ['ipa_01', 'ipa_02', 'ipa_03', 'ipa_04'],
      syllables: {
        ipa_01: { start_smp: 2880, end_smp: 11520 },
        ipa_02: { start_smp: 11520, end_smp: 23040 },
        ipa_03: { start_smp: 28800, end_smp: 38400 }, // 120 ms gap after ipa_02
        ipa_04: { start_smp: 48000, end_smp: 62400 }, // 200 ms gap after ipa_03
      },
    };
    expect(mapProsodyRunTrailingPausesMs(rows, predicted)).toEqual([0, 120, 200, 0]);
  });

  it('builds speech prosody clips cleanly for short normal-role stops like [pa˥] and [ɡa˥] while enforcing 11 ms floor', async () => {
    const { buildSpeechProsodyClipData } = await import('./prosody-model');
    const okData = {
      ok: true as const,
      text: '[pa˥ ɡa˥]',
      syllables: [
        { id: 'ipa_01', text: '[pa˥]', tone: '55', candidates: [] },
        { id: 'ipa_02', text: '[ɡa˥]', tone: '55', candidates: [] },
      ],
      keyframes: [
        { ipa: 'p', role: 'normal' as const, duration_ms: 48, f0_hz: 165, voiced: false, syl_id: 'ipa_01' },
        { ipa: 'a', role: 'normal' as const, duration_ms: 169, f0_hz: 210, voiced: true, syl_id: 'ipa_01' },
        { ipa: 'ɡ', role: 'normal' as const, duration_ms: 75, f0_hz: 165, voiced: true, syl_id: 'ipa_02' },
        { ipa: 'a', role: 'normal' as const, duration_ms: 257, f0_hz: 210, voiced: true, syl_id: 'ipa_02' },
      ],
      f0_knots: [
        { t: 0.05, hz: 210 },
        { t: 0.5, hz: 210 },
      ],
      total_s: 0.55,
    };
    const clip = buildSpeechProsodyClipData(okData, 'JD2', 1.0, 165);
    expect(clip.syllableOrder).toEqual(['ipa_01', 'ipa_02']);
    const pStop = clip.syllables.ipa_01.segments[0].stop_timing;
    expect(pStop).toBeDefined();
    expect(pStop!.closure_ms + pStop!.release_ms).toBeLessThanOrEqual(48);
    expect(pStop!.closure_ms).toBeGreaterThanOrEqual(10);
    expect(pStop!.release_ms).toBeGreaterThanOrEqual(1);

    // Even a very short predicted stop (e.g. 12 ms -> scaled 15 ms) still respects the 10 ms closure + 1 ms release floor
    const shortStopData = {
      ...okData,
      keyframes: [
        { ipa: 'p', role: 'normal' as const, duration_ms: 12, f0_hz: 165, voiced: false, syl_id: 'ipa_01' },
        { ipa: 'a', role: 'normal' as const, duration_ms: 169, f0_hz: 210, voiced: true, syl_id: 'ipa_01' },
      ],
      syllables: [{ id: 'ipa_01', text: '[pa˥]', tone: '55', candidates: [] }],
    };
    const shortClip = buildSpeechProsodyClipData(shortStopData, 'JD2', 1.0, 165);
    const shortStop = shortClip.syllables.ipa_01.segments[0].stop_timing!;
    expect(shortStop.closure_ms).toBeGreaterThanOrEqual(10);
    expect(shortStop.release_ms).toBeGreaterThanOrEqual(1);
    expect(shortStop.closure_ms + shortStop.release_ms).toBeLessThanOrEqual(15);
  });

  it('supports inline Mandarin parenthetical polyphone/tone overrides without affecting ordinary parentheses', async () => {
    const { reviewText, sandhiSuggestions } = await import('@vocalcut/g2p');
    const { classifySentenceLanguage } = await import('./sentence-compiler');

    expect(classifySentenceLanguage('这道题不（bu2）对')).toBe('zh');
    expect(classifySentenceLanguage('去银行（hang2）行不行？')).toBe('zh');
    expect(classifySentenceLanguage('去银行（háng）行不行？')).toBe('zh');
    expect(classifySentenceLanguage('这道题不(2)对')).toBe('zh');
    expect(classifySentenceLanguage('去银行（hang2）open account')).toBe('zh_en');

    const empty = new Map<string, string[]>();
    const rowsBu = reviewText('这道题不（bu2）对', 'Standard Chinese (Beijing)', empty, empty);
    expect(rowsBu.map((r) => r.word)).toEqual(['这', '道', '题', '不', '对']);
    expect(rowsBu[3].explicitReading).toBe(true);
    expect(rowsBu[3].explicitAnnotation).toBe('bu2');
    expect(rowsBu[3].ipa).toMatch(/˧˥$/u);
    expect(sandhiSuggestions(rowsBu)[3]).toBeUndefined();

    const rowsBank = reviewText('去银行（hang2）行不行？', 'Standard Chinese (Beijing)', empty, empty);
    expect(rowsBank.map((r) => r.word)).toEqual(['去', '银', '行', '行', '不', '行']);
    expect(rowsBank[2].explicitReading).toBe(true);
    expect(rowsBank[2].explicitAnnotation).toBe('hang2');
    expect(rowsBank[2].ipa).toMatch(/^x/u); // hang2 starts with /x/, NOT xing2 /ɕ/!
    expect(rowsBank[2].ipa).toMatch(/˧˥$/u);

    // Pure tone digit and tone-marked pinyin also resolve cleanly
    const rowsToneOnly = reviewText('这道题不(2)对', 'Standard Chinese (Beijing)', empty, empty);
    expect(rowsToneOnly[3].explicitAnnotation).toBe('2');
    expect(rowsToneOnly[3].ipa).toMatch(/˧˥$/u);

    const rowsToneMark = reviewText('去银行（háng）行不行？', 'Standard Chinese (Beijing)', empty, empty);
    expect(rowsToneMark[2].explicitAnnotation).toBe('hang2');
    expect(rowsToneMark[2].ipa).toMatch(/^x.*˧˥$/u);

    // Mixed prosody runs preserve explicit annotations when forwarding to Text2Prosody-Lite
    const mixedRuns = extractMixedProsodyRuns([
      { word: '银', language: 'zh', pause: 0, eligible: true, groupKey: 'plain' },
      { word: '行', language: 'zh', explicitAnnotation: 'hang2', pause: 0, eligible: true, groupKey: 'plain' },
      { word: 'open', language: 'en', pause: 0, eligible: true, groupKey: 'plain' },
    ]);
    expect(mixedRuns).toHaveLength(1);
    expect(mixedRuns[0].text).toBe('银行(hang2) open');

    // Ordinary prose / English parentheses are NOT misidentified as pinyin annotations
    const rowsProse = reviewText('今天（周三）很开心', 'Standard Chinese (Beijing)', empty, empty);
    expect(rowsProse.map((r) => r.word)).toEqual(['今', '天', '周', '三', '很', '开', '心']);
    const rowsEnParen = reviewText('银行(world)', 'Standard Chinese (Beijing)', empty, empty);
    expect(rowsEnParen.map((r) => r.word)).toEqual(['银', '行', 'world']);
    expect(rowsEnParen[2].language).toBe('en');
  });

  it('keeps ballad singing consonants crisp and scales short-note onset/coda budgets to spanMs', () => {
    // 1. Slow ballad (84 BPM) fallback priors must NOT stretch voiceless fricative `s` or nasal onset `n` to 150-165 ms
    const sePoses = buildSegmentsForSyllable('s_se', ['s', 'ɤ'], 0, 34286, 'JD2');
    const seTiming = resolveArrangerSegmentTiming({
      poses: sePoses,
      spanMs: 714,
      bpm: 84,
      breath: false,
      anticipates: true,
      leadMs: 60,
      rowIpa: 'sɤ',
    });
    expect(seTiming.segments[0].preferred_ms).toBeLessThanOrEqual(108);
    expect(seTiming.segments[0].preferred_ms).toBeGreaterThanOrEqual(48);

    const niPoses = buildSegmentsForSyllable('s_ni', ['n', 'i'], 0, 34286, 'JD2');
    const niTiming = resolveArrangerSegmentTiming({
      poses: niPoses,
      spanMs: 714,
      bpm: 84,
      breath: false,
      anticipates: false,
      leadMs: 60,
      rowIpa: 'ni',
    });
    expect(niTiming.segments[0].preferred_ms).toBeLessThanOrEqual(82);

    // 2. Voiceless fricative + voiced glide onset (`皇 x w a ŋ`): only voiceless `x` anticipates before the beat,
    // while voiced medial `w` sits on-beat within crisp glide bounds (30..68 ms).
    const huangPoses = buildSegmentsForSyllable('s_huang', ['x', 'w', 'a', 'ŋ'], 0, 34286, 'JD2');
    const huangTiming = resolveArrangerSegmentTiming({
      poses: huangPoses,
      spanMs: 714,
      bpm: 84,
      breath: false,
      anticipates: true,
      leadMs: 60,
      rowIpa: 'xwaŋ',
    });
    expect(huangTiming.pre_beat_count).toBe(1);
    expect(huangTiming.lead_ms).toBeLessThanOrEqual(108);
    expect(huangTiming.segments[1].preferred_ms).toBeGreaterThanOrEqual(30);
    expect(huangTiming.segments[1].preferred_ms).toBeLessThanOrEqual(68);
    // Nasal coda `-ŋ` on a 714 ms ballad note gets a natural resonant share (~28-32% of rime),
    // much fuller than an entering-tone stop while leaving the main vowel clearly dominant.
    expect(huangTiming.segments[3].preferred_ms).toBeGreaterThanOrEqual(160);
    expect(huangTiming.segments[3].preferred_ms).toBeLessThanOrEqual(240);
    expect(huangTiming.segments[3].preserve_preferred_ms).toBe(true);

    // 2b. Multi-segment voiceless cluster (`sky s k a ɪ`) still bounds total pre-beat cluster cleanly (<= 125 ms)
    const skyPoses = buildSegmentsForSyllable('s_sky', ['s', 'k', 'a', 'ɪ'], 0, 34286, 'JD2');
    const skyTiming = resolveArrangerSegmentTiming({
      poses: skyPoses,
      spanMs: 714,
      bpm: 84,
      breath: false,
      anticipates: true,
      leadMs: 60,
      rowIpa: 'skaɪ',
    });
    expect(skyTiming.pre_beat_count).toBe(2);
    expect(skyTiming.segments[0].preferred_ms + skyTiming.segments[1].preferred_ms).toBeLessThanOrEqual(125);

    // 3. Short note (160 ms) with consonant lead OFF compresses onset+coda so the vowel nucleus keeps room
    const shortPoses = buildSegmentsForSyllable('s_short', ['x', 'a', 'n'], 0, 7680, 'JD2');
    const shortTiming = resolveArrangerSegmentTiming({
      poses: shortPoses,
      spanMs: 160,
      bpm: 120,
      breath: false,
      anticipates: false,
      leadMs: 60,
      rowIpa: 'xan',
    });
    expect(shortTiming.segments[0].preferred_ms + shortTiming.segments[2].preferred_ms).toBeLessThanOrEqual(90);
    expect(shortTiming.lead_ms).toBeNull();
  });

  it('emits structured per-syllable ipaSyllables for mixed ZH+EN rows carrying narrow IPA phones and stress/tones', () => {
    const rows: MixedProsodyRowInput[] = [
      { word: '我', language: 'zh', ipaPhones: ['w', 'o'], prosodyTone: '214', pause: 0, eligible: true, groupKey: 'plain' },
      { word: '去', language: 'zh', ipaPhones: ['tɕʰ', 'y'], prosodyTone: '51', pause: 0, eligible: true, groupKey: 'plain' },
      {
        word: 'Ap', language: 'en', ipaPhones: ['æ'], prosodyTone: '1',
        sourceWord: 'Apple', syllableIndex: 0, syllableCount: 2, pause: 0, eligible: true, groupKey: 'plain',
      },
      {
        word: 'ple', language: 'en', ipaPhones: ['p', 'ə', 'l'], prosodyTone: '0',
        sourceWord: 'Apple', syllableIndex: 1, syllableCount: 2, pause: 0, eligible: true, groupKey: 'plain',
      },
      {
        word: 'Store', language: 'en', ipaPhones: ['s', 't', 'ɔ', 'ɹ'], prosodyTone: '1',
        sourceWord: 'Store', syllableIndex: 0, syllableCount: 1, pause: 350, phraseEnd: true, eligible: true, groupKey: 'plain',
      },
    ];
    const runs = extractMixedProsodyRuns(rows);
    expect(runs).toHaveLength(1);
    expect(runs[0].startIndex).toBe(0);
    expect(runs[0].endIndex).toBe(5);
    expect(runs[0].ipaSyllables).toEqual([
      { text: '我', phones: ['w', 'o'], tone: '214', lang_hint: 'zh', pause_ms: 0, phrase_end: false },
      { text: '去', phones: ['tɕʰ', 'y'], tone: '51', lang_hint: 'zh', pause_ms: 0, phrase_end: false },
      { text: 'Ap', phones: ['æ'], tone: '1', lang_hint: 'en', pause_ms: 0, phrase_end: false },
      { text: 'ple', phones: ['p', 'ə', 'l'], tone: '0', lang_hint: 'en', pause_ms: 0, phrase_end: false },
      { text: 'Store', phones: ['s', 't', 'ɔ', 'ɹ'], tone: '1', lang_hint: 'en', pause_ms: 350, phrase_end: true },
    ]);

    // Word-grouped pitch mapping still succeeds when a backend returns word-level syllables for multi-syllable EN words
    const wordLevelPred = {
      syllableOrder: ['s1', 's2', 's3', 's4'],
      syllables: {
        s1: { start_smp: 0, end_smp: 9600 },
        s2: { start_smp: 9600, end_smp: 19200 },
        s3: { start_smp: 19200, end_smp: 33600 }, // Apple (2 target syllables)
        s4: { start_smp: 33600, end_smp: 48000 }, // Store
      },
      pitch: [
        { t_smp: 0, f0_hz: 150 },
        { t_smp: 14000, f0_hz: 195 },
        { t_smp: 26000, f0_hz: 170 },
        { t_smp: 42000, f0_hz: 140 },
      ],
    };
    const targetSyls = [
      { start_smp: 0, end_smp: 9600 },
      { start_smp: 9600, end_smp: 19200 },
      { start_smp: 19200, end_smp: 26400 },
      { start_smp: 26400, end_smp: 33600 },
      { start_smp: 33600, end_smp: 48000 },
    ];
    const mapped = mapProsodyRunPitchToTimeline(wordLevelPred, targetSyls, rows);
    expect(mapped.length).toBeGreaterThanOrEqual(4);
    expect(mapped[0].t_smp).toBe(0);
    expect(mapped[mapped.length - 1].t_smp).toBe(48000);
  });

  it('protects alveolo-palatal ji/qi/xi/jia singing onset bounds and keeps coda glottal stops unreleased in arranger', () => {
    const jiTiming = resolveArrangerSegmentTiming({
      poses: buildSegmentsForSyllable('s_ji', ['tɕ', 'i'], 0, 24000, 'JD2'),
      spanMs: 420,
      bpm: 120,
      breath: false,
      anticipates: true,
      leadMs: 60,
      rowIpa: 'tɕi',
    });
    expect(jiTiming.segments[0].preferred_ms).toBeGreaterThanOrEqual(56);
    expect(jiTiming.segments[0].stop_timing?.release_ms).toBeGreaterThanOrEqual(38);

    const qiTiming = resolveArrangerSegmentTiming({
      poses: buildSegmentsForSyllable('s_qi', ['tɕʰ', 'i'], 0, 24000, 'JD2'),
      spanMs: 420,
      bpm: 120,
      breath: false,
      anticipates: true,
      leadMs: 60,
      rowIpa: 'tɕʰi',
    });
    expect(qiTiming.segments[0].preferred_ms).toBeGreaterThanOrEqual(82);

    const xiTiming = resolveArrangerSegmentTiming({
      poses: buildSegmentsForSyllable('s_xi', ['ɕ', 'i'], 0, 24000, 'JD2'),
      spanMs: 420,
      bpm: 120,
      breath: false,
      anticipates: true,
      leadMs: 60,
      rowIpa: 'ɕi',
    });
    expect(xiTiming.segments[0].preferred_ms).toBeGreaterThanOrEqual(96);

    const jiaTiming = resolveArrangerSegmentTiming({
      poses: buildSegmentsForSyllable('s_jia', ['tɕ', 'i', 'a'], 0, 24000, 'JD2'),
      spanMs: 420,
      bpm: 120,
      breath: false,
      anticipates: true,
      leadMs: 60,
      rowIpa: 'tɕia',
    });
    expect(jiaTiming.segments[1].preferred_ms).toBeGreaterThanOrEqual(44);

    // Default arranger compilation (without checkedCodaPolicy) must still keep coda `ʔ` unreleased (`closure` only)
    // while allowing onset hard-attack `ʔ` to release normally.
    const spb = Math.round((48000 * 60) / 100);
    const leadSmp = msToSamples(100);
    const roll = {
      ok: true,
      issueMsg: '',
      notes: [
        { rowIdx: 0, hz: 261.63, startSmp: leadSmp, endSmp: leadSmp + spb, dynamic: 0, pressurePa: 800 },
        { rowIdx: 1, hz: 293.66, startSmp: leadSmp + spb, endSmp: leadSmp + 2 * spb, dynamic: 0, pressurePa: 800 },
      ],
      endSmp: leadSmp + 2 * spb,
      voice: {
        rows: [
          { char: '格', ipa: 'k ə ʔ', phraseEnd: false },
          { char: '阿', ipa: 'ʔ a', phraseEnd: true },
        ],
        lyricsText: '格阿',
        fullScoreStr: '《1》 《2》',
      },
    };
    const project = createInitialProject();
    const voiceId = project.voice_order[0];
    const compiled = compileArrangement(roll, {
      clipId: 'c_glot',
      speakerId: voiceId,
      speaker: 'JD2',
      bpm: 100,
      tonic: 'C3',
      referenceHz: 261.63,
      leadEnabled: true,
      leadMs: 60,
      biasMs: 0,
      dampingRate: 18,
      vibrato: false,
    });
    expect(compiled.clip).toBeDefined();
    if (compiled.clip) {
      const clip = compiled.clip;
      const syl1 = clip.syllables[clip.syllable_order[0]];
      const syl2 = clip.syllables[clip.syllable_order[1]];
      expect(syl1.coda_release).toBe('glottal');
      expect(syl1.segments.at(-1)?.stop_timing?.release_ms).toBe(1);
      expect(syl2.coda_release).toBeUndefined();

      project.clips[clip.id] = clip;
      const params19 = tractRecordToArray19(defaultTractParams());
      const synth = buildAnnotationSynthesis(
        project,
        clip,
        Object.values(clip.annotation_controls?.phonation_anchors ?? {}),
        clip.start_smp,
        clip.end_smp,
        {
          f0Hz: 261.63,
          tract: params19,
          releaseTract: params19,
          lipWidth: 1,
          larynxHeight: 0,
        },
        undefined,
        'model',
        undefined,
        'neural',
      );
      expect(synth.ok).toBe(true);
      if (synth.ok) {
        const spans = 'articulation_spans' in synth.value ? (synth.value.articulation_spans ?? []) : [];
        const codaGlotSpans = spans.filter((sp) => sp.ipa === 'ʔ' && sp.start_sample < syl2.start_smp);
        expect(codaGlotSpans.length).toBeGreaterThan(0);
        expect(codaGlotSpans.every((sp) => sp.phase === 'closure')).toBe(true);
        const onsetGlotSpans = spans.filter((sp) => sp.ipa === 'ʔ' && sp.start_sample >= syl2.start_smp - 4800);
        expect(onsetGlotSpans.some((sp) => sp.phase === 'release')).toBe(true);
      }
    }
  });

  it('splits neural-prosody aspirated stops/affricates into 3 distinct phases (closure + release >= 23/36 ms + aspiration) with valid VOT', async () => {
    const { buildSpeechProsodyClipData } = await import('./prosody-model');
    const pred = {
      ok: true as const,
      syllables: [
        { id: 's1', text: '怕', tone: '51', candidates: [{ ipa_display: 'pʰ a' }] },
        { id: 's2', text: '欺', tone: '55', candidates: [{ ipa_display: 'tɕʰ i' }] },
        { id: 's3', text: '积', tone: '55', candidates: [{ ipa_display: 'tɕ i' }] },
        { id: 's4', text: 'potato', tone: '', candidates: [{ ipa_display: 'pʰ ə tʰ eɪ tʰ oʊ' }] },
      ],
      keyframes: [
        { ipa: 'pʰ', duration_ms: 46, f0_hz: 180, role: 'closure', syl_id: 's1' },
        { ipa: 'pʰ', duration_ms: 66, f0_hz: 180, role: 'aspiration', syl_id: 's1' },
        { ipa: 'a', duration_ms: 170, f0_hz: 180, role: 'normal', syl_id: 's1' },
        { ipa: 'tɕʰ', duration_ms: 50, f0_hz: 200, role: 'closure', syl_id: 's2' },
        { ipa: 'tɕʰ', duration_ms: 90, f0_hz: 200, role: 'aspiration', syl_id: 's2' },
        { ipa: 'i', duration_ms: 160, f0_hz: 200, role: 'normal', syl_id: 's2' },
        { ipa: 'tɕ', duration_ms: 34, f0_hz: 200, role: 'closure', syl_id: 's3' },
        { ipa: 'tɕ', duration_ms: 42, f0_hz: 200, role: 'release', syl_id: 's3' },
        { ipa: 'i', duration_ms: 150, f0_hz: 200, role: 'normal', syl_id: 's3' },
        { ipa: 'pʰ', duration_ms: 42, f0_hz: 170, role: 'closure', syl_id: 's4' },
        { ipa: 'pʰ', duration_ms: 66, f0_hz: 170, role: 'aspiration', syl_id: 's4' },
        { ipa: 'ə', duration_ms: 70, f0_hz: 170, role: 'normal', syl_id: 's4' },
        { ipa: 'tʰ', duration_ms: 42, f0_hz: 190, role: 'closure', syl_id: 's4' },
        { ipa: 'tʰ', duration_ms: 66, f0_hz: 190, role: 'aspiration', syl_id: 's4' },
        { ipa: 'eɪ', duration_ms: 150, f0_hz: 190, role: 'normal', syl_id: 's4' },
        { ipa: 'tʰ', duration_ms: 42, f0_hz: 155, role: 'closure', syl_id: 's4' },
        { ipa: 'tʰ', duration_ms: 66, f0_hz: 155, role: 'aspiration', syl_id: 's4' },
        { ipa: 'oʊ', duration_ms: 140, f0_hz: 155, role: 'normal', syl_id: 's4' },
      ],
      f0_knots: [{ t: 0.05, hz: 180 }, { t: 1.0, hz: 165 }],
    };

    for (const rateScale of [1.0, 1 / 1.3]) {
      const built = buildSpeechProsodyClipData(pred, 'JD2', rateScale, 165);
      const ph = built.syllables.s1.segments[0].stop_timing!;
      expect(ph.closure_ms).toBeGreaterThanOrEqual(20);
      expect(ph.release_ms).toBeGreaterThanOrEqual(23);
      expect(ph.aspiration_ms).toBeGreaterThanOrEqual(30);
      expect(ph.vot_ms).toBe(ph.release_ms + ph.aspiration_ms);

      const tch = built.syllables.s2.segments[0].stop_timing!;
      expect(tch.closure_ms).toBeGreaterThanOrEqual(20);
      expect(tch.release_ms).toBeGreaterThanOrEqual(36);
      expect(tch.aspiration_ms).toBeGreaterThanOrEqual(35);
      expect(tch.vot_ms).toBe(tch.release_ms + tch.aspiration_ms);

      const tc = built.syllables.s3.segments[0].stop_timing!;
      expect(tc.closure_ms).toBeGreaterThanOrEqual(20);
      expect(tc.release_ms).toBeGreaterThanOrEqual(38);
      expect(tc.aspiration_ms).toBe(0);

      // Medial English onset tʰ in `potato` must use onset aspiration split (aspiration >= 40 ms at 1.0x), not coda split
      const medialTh = built.syllables.s4.segments[2].stop_timing!;
      expect(medialTh.release_ms).toBeGreaterThanOrEqual(23);
      if (rateScale === 1.0) {
        expect(medialTh.aspiration_ms).toBeGreaterThanOrEqual(45);
      }
    }
  });
});

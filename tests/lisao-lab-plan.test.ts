import { describe, it, expect, afterEach } from 'vitest';
import {
  M27_GLOTTIS_BOUNDS,
  SAMPLE_RATE_HZ,
  TRACT_PARAM_LIMITS,
  msToSamples,
  type TractParamName,
} from '@vocalcut/core';
import { parseCustomSentence, type CustomVarietyMatch, type ParsedCustomSentence } from '@/lisao-lab/lexicon-hub';
import {
  clearLabAssetMemoryCache,
  computeSha256Hex,
  encodeMonoWavBuffer,
  loadLabAssetBytes,
  loadSpeakerEmbedding,
  resolveAppAssetsBase,
  resolveAppAssetUrl,
  type LabAssetDownloadProgress,
} from '@/lisao-lab/lab-assets';
import {
  DEFAULT_VOICE_REF_HZ,
  buildCustomSpeechPlan,
} from '@/lisao-lab/speech-plan';
import {
  PACKED_STAGE_FRAME_KEYS,
  packVtlBatchContoursToStageFrames,
  packVtlContourToStageFrame,
  type Point2D,
  type VtlBatchContoursResponse,
  type VtlContourMap,
} from '@/lisao-lab/tract-frame-packer';

const TRACT_NAMES: readonly TractParamName[] = [
  'HX', 'HY', 'JX', 'JA', 'LP', 'LD', 'VS', 'VO',
  'TCX', 'TCY', 'TTX', 'TTY', 'TBX', 'TBY', 'TRX', 'TRY',
  'TS1', 'TS2', 'TS3',
];

const GLOTTIS_LIMIT_PAIRS: ReadonlyArray<readonly [number, number]> = [
  [M27_GLOTTIS_BOUNDS.xb_cm.min, M27_GLOTTIS_BOUNDS.xb_cm.max],
  [M27_GLOTTIS_BOUNDS.xt_cm.min, M27_GLOTTIS_BOUNDS.xt_cm.max],
  [M27_GLOTTIS_BOUNDS.ca_cm2.min, M27_GLOTTIS_BOUNDS.ca_cm2.max],
  [M27_GLOTTIS_BOUNDS.lag_rad.min, M27_GLOTTIS_BOUNDS.lag_rad.max],
  [M27_GLOTTIS_BOUNDS.ra.min, M27_GLOTTIS_BOUNDS.ra.max],
  [M27_GLOTTIS_BOUNDS.ps.min, M27_GLOTTIS_BOUNDS.ps.max],
  [M27_GLOTTIS_BOUNDS.fl.min, M27_GLOTTIS_BOUNDS.fl.max],
  [M27_GLOTTIS_BOUNDS.shim.min, M27_GLOTTIS_BOUNDS.shim.max],
];

function makeDialectVariety(): CustomVarietyMatch {
  return {
    id: 'test_cmn_dialect',
    source: 'builtin',
    kind: 'dialect',
    title: '普通话',
    seal: '测试',
    subtitle: '官话 · 普通话测试',
    category: '方言 · 官话',
    partition: '北京官话',
    subPartition: '京师片',
    province: '北京',
    regionTag: '北京官话 · 北京',
    isIsland: false,
    isNaturalIntonation: false,
    toneNote: '',
    footnoteText: '',
    wordCount: 5000,
    previewIpa: 'tɕʰi˧˥ ɕiou˥˥ lu˥˩ suo˨˩˦',
    syllables: [
      { char: '其', displayIpa: 'tɕʰi˧˥', rawIpa: 'tɕʰi˧˥', synthIpa: 'tɕʰi˧˥', toneLevels: '35', retroflexFixed: false, candidates: [{ ipa: 'tɕʰi˧˥', raw: 'tɕʰi˧˥', toneLevels: '35' }] },
      { char: '修', displayIpa: 'ɕiou˥˥', rawIpa: 'ɕiou˥˥', synthIpa: 'ɕiou˥˥', toneLevels: '55', retroflexFixed: false, candidates: [{ ipa: 'ɕiou˥˥', raw: 'ɕiou˥˥', toneLevels: '55' }] },
      { char: '路', displayIpa: 'lu˥˩', rawIpa: 'lu˥˩', synthIpa: 'lu˥˩', toneLevels: '51', retroflexFixed: false, candidates: [{ ipa: 'lu˥˩', raw: 'lu˥˩', toneLevels: '51' }] },
      { char: '索', displayIpa: 'suo˨˩˦', rawIpa: 'suo˨˩˦', synthIpa: 'suo˨˩˦', toneLevels: '214', retroflexFixed: false, candidates: [{ ipa: 'suo˨˩˦', raw: 'suo˨˩˦', toneLevels: '214' }] },
      { char: '而', displayIpa: 'əɻ˧˥', rawIpa: 'ər˧˥', synthIpa: 'əɻ˧˥', toneLevels: '35', retroflexFixed: true, candidates: [{ ipa: 'əɻ˧˥', raw: 'ər˧˥', toneLevels: '35' }] },
    ],
    sortOrder: 1,
  };
}

function makeOldChineseVariety(id: string, readings: Array<[string, string]>): CustomVarietyMatch {
  return {
    id,
    source: 'builtin',
    kind: 'historical',
    title: '郑张上古',
    seal: 'OC',
    subtitle: '上古拟音 · 测试',
    category: '拟音 · 上古汉语',
    partition: '上古汉语',
    subPartition: '',
    province: '历史音',
    regionTag: '先秦上古汉语',
    isIsland: false,
    isNaturalIntonation: true,
    toneNote: '上古拟音无声调，采用统一平缓自然语调演示',
    footnoteText: '',
    wordCount: 8000,
    previewIpa: readings.map(([, ipa]) => ipa).join(' '),
    syllables: readings.map(([char, ipa]) => ({
      char,
      displayIpa: ipa,
      rawIpa: ipa,
      synthIpa: ipa,
      toneLevels: '',
      retroflexFixed: false,
      candidates: [{ ipa, raw: ipa, toneLevels: '' }],
    })),
    sortOrder: 1,
  };
}

function makeRealisticVtlContours(openVelum = false): VtlContourMap {
  // 18 upper_cover points: glottis [-2.2, -8.08] -> posterior wall -> velum free [9] -> hard palate root [13] -> alveolar ridge [4.7, 0]
  const upper_cover: Point2D[] = [
    [-2.20, -8.08], [-2.16, -6.08], [-3.37, -5.88], [-3.25, -4.60],
    [-3.12, -3.40], [-2.95, -2.20], [-2.78, -1.20], [-2.62, -0.45],
    [-2.51, 0.20], [-1.73, 0.20], [-1.51, 0.57], [-1.11, 0.79],
    [-0.59, 0.93], [0.00, 1.06], [0.90, 1.12], [1.80, 1.42],
    [2.80, 1.60], [3.50, 1.40], [4.15, 0.70], [4.70, 0.00],
  ];
  // 15 lower_cover points: glottis anterior [-1.0, -8.08] -> hyoid [4] -> floor -> anchor [10] -> lower teeth root [4.24, -1.92]
  const lower_cover: Point2D[] = [
    [-1.00, -8.08], [-1.71, -6.08], [-1.72, -5.88], [-1.78, -5.08],
    [-0.84, -4.88], [-0.40, -4.30], [0.10, -3.80], [0.50, -3.40],
    [0.77, -3.19], [1.30, -3.22], [1.80, -3.26], [2.79, -3.32],
    [3.53, -2.87], [4.18, -2.04], [4.24, -1.92],
  ];
  const upper_teeth: Point2D[] = [
    [4.70, 0.00], [5.21, -0.64], [5.37, -0.64], [5.37, 0.00],
  ];
  const lower_teeth: Point2D[] = [
    [4.24, -1.92], [4.84, -1.39], [5.00, -1.40], [4.96, -1.96],
  ];
  const upper_lip: Point2D[] = [
    [5.35, 0.25], [5.55, 0.00], [5.62, -0.45], [5.85, -0.60],
    [6.18, -0.60], [6.62, -0.42], [6.92, 0.02], [7.04, 0.45],
  ];
  const lower_lip: Point2D[] = [
    [5.05, -2.10], [5.16, -1.97], [5.22, -1.35], [5.48, -1.10],
    [5.86, -1.06], [6.28, -1.20], [6.62, -1.68], [6.75, -2.45],
  ];
  // 34 dorsal tongue ribs from hyoid/root [-0.84, -4.88] arching smoothly over dorsum to tip [4.45, -0.45]
  const tongue: Point2D[] = Array.from({ length: 34 }, (_, i) => {
    const u = i / 33;
    const angle = Math.PI * (1.05 - 0.92 * u);
    const x = 1.65 + 2.75 * Math.cos(angle);
    const y = -2.20 + 2.90 * Math.sin(angle) - (1 - u) * 2.2;
    return [x, y] as Point2D;
  });
  const uvulaShiftX = openVelum ? 0.14 : 0;
  const uvula: Point2D[] = [
    [-2.40 + uvulaShiftX, 0.22],
    [-2.36 + uvulaShiftX, -0.18],
    [-2.22 + uvulaShiftX, -0.52],
    [-2.08 + uvulaShiftX, -0.65],
  ];
  const epiglottis: Point2D[] = [
    [-1.78, -5.08], [-1.86, -4.45], [-1.92, -3.95], [-1.84, -3.50],
  ];
  return {
    upper_cover,
    lower_cover,
    upper_teeth,
    lower_teeth,
    upper_lip,
    lower_lip,
    tongue,
    uvula,
    epiglottis,
  };
}

const SAMPLE_TRACT_19: number[] = [
  0.28, -4.88, -0.08, -3.77, 0.20, 0.23, 0.56, -0.10,
  0.08, -2.16, 4.17, -0.29, 2.08, -0.78, -1.80, -2.40, 0.18, 0.13, 0.03,
];

describe('speech-plan: buildCustomSpeechPlan', () => {
  it('compiles a tonal dialect with punctuation pauses, 300ms equal duration, >=25% asp/fric floor, and valid 200 Hz controls', () => {
    const sentence = parseCustomSentence('其修，路索。而。');
    const variety = makeDialectVariety();
    const plan = buildCustomSpeechPlan(variety, sentence, {
      voice: 'male',
      equalMs: 300,
      minConsonantPct: 25,
    });

    expect(plan.voice).toBe('male');
    expect(plan.refHz).toBe(DEFAULT_VOICE_REF_HZ.male);
    expect(plan.refHz).toBe(165);
    expect(plan.syllables).toHaveLength(5);

    // Check leading pad (140ms), comma pause (220ms), period pause (300ms), trailing pad (220ms)
    // Note: trailing period after final char '而' stays visual in tokens without adding extra pause
    expect(plan.syllables[0].start_smp).toBe(msToSamples(140));
    expect(plan.syllables[1].start_smp).toBe(plan.syllables[0].end_smp);
    expect(plan.syllables[2].start_smp - plan.syllables[1].end_smp).toBe(msToSamples(220));
    expect(plan.syllables[3].start_smp).toBe(plan.syllables[2].end_smp);
    expect(plan.syllables[4].start_smp - plan.syllables[3].end_smp).toBe(msToSamples(300));
    expect(plan.sampleCount - plan.syllables[4].end_smp).toBe(msToSamples(220));

    // Check 300ms equal duration & 48 kHz integer half-open invariants
    for (const syl of plan.syllables) {
      expect(Number.isInteger(syl.start_smp)).toBe(true);
      expect(Number.isInteger(syl.end_smp)).toBe(true);
      expect(syl.end_smp - syl.start_smp).toBe(msToSamples(300));
      expect(syl.dur_ms).toBe(300);

      let prevEnd = syl.start_smp;
      for (const seg of syl.segments) {
        expect(Number.isInteger(seg.start_smp)).toBe(true);
        expect(Number.isInteger(seg.end_smp)).toBe(true);
        expect(seg.start_smp).toBe(prevEnd);
        expect(seg.end_smp).toBeGreaterThan(seg.start_smp);
        prevEnd = seg.end_smp;

        // >=25% aspirated/fricative floor (75 ms on 300 ms syllable)
        if (seg.isAspOrFric) {
          expect(seg.dur_ms).toBeGreaterThanOrEqual(75);
        }
        // Rigid stop floors: closure >= 10 ms, release >= 1 ms
        if (seg.stop_timing) {
          expect(seg.stop_timing.closure_ms).toBeGreaterThanOrEqual(10);
          expect(seg.stop_timing.release_ms).toBeGreaterThanOrEqual(1);
          expect(seg.stop_timing.aspiration_ms).toBeGreaterThanOrEqual(0);
        }
      }
      expect(prevEnd).toBe(syl.end_smp);
    }

    // Verify PlannedToken[] structure matches sentence tokens (5 han + 3 punct)
    expect(plan.tokens).toHaveLength(8);
    expect(plan.tokens.filter((t) => t.type === 'syl')).toHaveLength(5);
    expect(plan.tokens.filter((t) => t.type === 'punct')).toHaveLength(3);
    const lastTok = plan.tokens[plan.tokens.length - 1];
    expect(lastTok.type).toBe('punct');
    if (lastTok.type === 'punct') {
      expect(lastTok.pauseMs).toBe(0);
    }

    // Verify 200 Hz request contract for engine/keyframe_lite.py & browser-ipa2tract-bridge.py
    const req = plan.request;
    expect(req.speaker).toBe('JD2');
    expect(req.step_hz).toBe(200);
    expect(req.synth_mode).toBe('neural');
    expect(req.predict_articulation).toBe(true);
    expect(req.pose_source).toBe('model');
    expect(req.reference_evidence_mode).toBe('auto');

    const n200 = req.f0_hz.length;
    expect(req.sample_count).toBeGreaterThan((n200 - 1) * 240);
    expect(req.sample_count).toBeLessThanOrEqual(n200 * 240);
    expect(req.pressure_pa).toHaveLength(n200);
    expect(req.tract_frames).toHaveLength(n200);
    expect(req.glottis_frames).toHaveLength(n200);

    for (let i = 0; i < n200; i++) {
      expect(Number.isFinite(req.f0_hz[i])).toBe(true);
      expect(req.f0_hz[i]).toBeGreaterThan(0);
      expect(req.pressure_pa[i]).toBeGreaterThanOrEqual(0);
      expect(req.pressure_pa[i]).toBeLessThanOrEqual(1600);

      expect(req.tract_frames[i]).toHaveLength(19);
      for (let d = 0; d < 19; d++) {
        const [lo, hi] = TRACT_PARAM_LIMITS[TRACT_NAMES[d]];
        expect(req.tract_frames[i][d]).toBeGreaterThanOrEqual(lo);
        expect(req.tract_frames[i][d]).toBeLessThanOrEqual(hi);
      }

      expect(req.glottis_frames[i]).toHaveLength(8);
      for (let g = 0; g < 8; g++) {
        const [lo, hi] = GLOTTIS_LIMIT_PAIRS[g];
        expect(req.glottis_frames[i][g]).toBeGreaterThanOrEqual(lo);
        expect(req.glottis_frames[i][g]).toBeLessThanOrEqual(hi);
      }
    }

    // Verify silence padding has 0 Pa and active syllable has >0 Pa
    expect(req.pressure_pa[0]).toBe(0);
    expect(req.pressure_pa[Math.floor(plan.syllables[0].start_smp / 240) + 5]).toBeGreaterThan(0);
    expect(req.pressure_pa[n200 - 1]).toBe(0);

    // Verify articulation_spans are ordered, non-overlapping, and strictly within bounds
    expect(req.articulation_spans.length).toBeGreaterThan(5);
    let prevSample = 0;
    for (const sp of req.articulation_spans) {
      expect(Number.isInteger(sp.start_frame)).toBe(true);
      expect(Number.isInteger(sp.end_frame)).toBe(true);
      expect(sp.start_frame).toBeGreaterThanOrEqual(0);
      expect(sp.end_frame).toBeGreaterThanOrEqual(sp.start_frame);
      expect(sp.end_frame).toBeLessThanOrEqual(n200);
      expect(sp.start_sample).toBeGreaterThanOrEqual(prevSample);
      expect(sp.end_sample).toBeGreaterThan(sp.start_sample);
      expect(sp.end_sample).toBeLessThanOrEqual(req.sample_count);
      prevSample = sp.end_sample;
    }

    // Verify tonal contour reflects 55 > 51 tail (falling tone drops significantly)
    const syl55 = plan.syllables[1]; // ɕiou˥˥
    const syl51 = plan.syllables[2]; // lu˥˩
    const f0_55_end = req.f0_hz[Math.floor((syl55.end_smp - 480) / 240)];
    const f0_51_start = req.f0_hz[Math.floor((syl51.start_smp + 480) / 240)];
    const f0_51_end = req.f0_hz[Math.floor((syl51.end_smp - 480) / 240)];
    expect(f0_55_end).toBeGreaterThan(f0_51_end + 30);
    expect(f0_51_start).toBeGreaterThan(f0_51_end + 30);
  });

  it('produces unified gentle natural intonation for Old Chinese schemes and scales cleanly for female refHz = 248 Hz', () => {
    const sentence = parseCustomSentence('路漫其修，吾将求索');
    const ocA = makeOldChineseVariety('oc_zz', [
      ['路', 'ɡraːɡs'], ['漫', 'moːns'], ['其', 'ɡɯ'], ['修', 'slɯw'],
      ['吾', 'ŋaː'], ['将', 'ʔsaŋ'], ['求', 'ɡu'], ['索', 'slaːɡ'],
    ]);
    const ocB = makeOldChineseVariety('oc_bs', [
      ['路', 'rˤaks'], ['漫', 'mˤans'], ['其', 'ɡə'], ['修', 'sliw'],
      ['吾', 'ŋˤa'], ['将', 'tsaŋ'], ['求', 'ɡu'], ['索', 'sˤrak'],
    ]);

    const maleA = buildCustomSpeechPlan(ocA, sentence, { voice: 'male', equalMs: 300, minConsonantPct: 25 });
    const maleB = buildCustomSpeechPlan(ocB, sentence, { voice: 'male', equalMs: 300, minConsonantPct: 25 });
    const femaleA = buildCustomSpeechPlan(ocA, sentence, { voice: 'female', equalMs: 300, minConsonantPct: 25 });

    expect(maleA.isNaturalIntonation).toBe(true);
    expect(femaleA.refHz).toBe(248);
    expect(maleA.syllables.every((s) => s.toneLevels === '')).toBe(true);

    // Gentle natural contour stays within a smooth, narrow prosodic band around refHz
    const activeMaleF0 = maleA.f0_50.filter((_, i) => maleA.v_50[i] === 1);
    const activeFemaleF0 = femaleA.f0_50.filter((_, i) => femaleA.v_50[i] === 1);
    expect(Math.min(...activeMaleF0)).toBeGreaterThan(135);
    expect(Math.max(...activeMaleF0)).toBeLessThan(195);
    expect(Math.min(...activeFemaleF0)).toBeGreaterThan(205);
    expect(Math.max(...activeFemaleF0)).toBeLessThan(295);

    // Female/male active mean F0 ratio closely tracks 248 / 165
    const mean = (arr: number[]) => arr.reduce((a, b) => a + b, 0) / arr.length;
    const ratio = mean(activeFemaleF0) / mean(activeMaleF0);
    expect(ratio).toBeCloseTo(248 / 165, 1);

    // Unified intonation across distinct Old Chinese reconstructions (close median & trajectory)
    expect(Math.abs(mean(maleA.f0_50) - mean(maleB.f0_50))).toBeLessThan(3.0);
  });

  it('supports natural timing (equalMs = 0) and rejects out-of-range options without silent clamping', () => {
    const sentence = parseCustomSentence('其修路索而');
    const variety = makeDialectVariety();

    const naturalPlan = buildCustomSpeechPlan(variety, sentence, {
      voice: 'male',
      equalMs: 0,
      minConsonantPct: 0,
    });
    const durs = new Set(naturalPlan.syllables.map((s) => s.dur_ms));
    expect(durs.size).toBeGreaterThan(1);

    expect(() => buildCustomSpeechPlan(variety, sentence, { equalMs: 50 })).toThrow(RangeError);
    expect(() => buildCustomSpeechPlan(variety, sentence, { minConsonantPct: 80 })).toThrow(RangeError);
    expect(() => buildCustomSpeechPlan(variety, sentence, { refHz: 0 })).toThrow(RangeError);
  });

  it('emits closure-only spans for checked glottal stop codas while keeping release on onset glottal stops', () => {
    const sentence = parseCustomSentence('一七');
    const variety: CustomVarietyMatch = {
      ...makeDialectVariety(),
      id: 'glottal_coda_check',
      title: '喉塞测试',
      regionTag: '晋语',
      syllables: [
        {
          char: '一',
          displayIpa: 'ʔiəʔ˦˧',
          rawIpa: 'ʔiəʔ˦˧',
          synthIpa: 'ʔiəʔ˦˧',
          toneLevels: '43',
          retroflexFixed: false,
          candidates: [{ ipa: 'ʔiəʔ˦˧', raw: 'ʔiəʔ˦˧', toneLevels: '43' }],
        },
        {
          char: '七',
          displayIpa: 'tɕʰiəʔ˦˧',
          rawIpa: 'tɕʰiəʔ˦˧',
          synthIpa: 'tɕʰiəʔ˦˧',
          toneLevels: '43',
          retroflexFixed: false,
          candidates: [{ ipa: 'tɕʰiəʔ˦˧', raw: 'tɕʰiəʔ˦˧', toneLevels: '43' }],
        },
      ],
    };
    const plan = buildCustomSpeechPlan(variety, sentence, {
      voice: 'male',
      equalMs: 320,
      minConsonantPct: 30,
      interCharGapMs: 120,
    });
    const syl0 = plan.syllables[0];
    const syl1 = plan.syllables[1];
    // Onset `ʔ` on `一` must still have both closure and release spans; coda `ʔ` on both syllables must be closure-only!
    const syl0Spans = plan.request.articulation_spans.filter(
      (sp) => sp.start_sample >= syl0.start_smp && sp.end_sample <= syl0.end_smp,
    );
    const syl1Spans = plan.request.articulation_spans.filter(
      (sp) => sp.start_sample >= syl1.start_smp && sp.end_sample <= syl1.end_smp,
    );
    const onsetGlottals = syl0Spans.filter((sp) => sp.ipa === 'ʔ' && sp.start_sample < syl0.segments[1].start_smp);
    const coda0Glottals = syl0Spans.filter((sp) => sp.ipa === 'ʔ' && sp.start_sample >= syl0.segments[syl0.segments.length - 1].start_smp);
    const coda1Glottals = syl1Spans.filter((sp) => sp.ipa === 'ʔ');

    expect(onsetGlottals.map((sp) => sp.phase)).toContain('closure');
    expect(onsetGlottals.map((sp) => sp.phase)).toContain('release');
    expect(coda0Glottals.map((sp) => sp.phase)).toEqual(['closure']);
    expect(coda1Glottals.map((sp) => sp.phase)).toEqual(['closure']);
    // Checked syllable aspiration floor strictly >= 30%
    const aspSeg = syl1.segments[0];
    expect(aspSeg.dur_ms).toBeGreaterThanOrEqual(Math.ceil(syl1.dur_ms * 0.3));
  });

  it('guarantees >= 40 ms release on unaspirated affricates and >= 20 ms release on released plosives while keeping unreleased codas at 1 ms', () => {
    const sentence = parseCustomSentence('八九十');
    const variety: CustomVarietyMatch = {
      ...makeDialectVariety(),
      id: 'stop_release_floor_check',
      title: '除阻下限测试',
      regionTag: '官话',
      syllables: [
        {
          char: '八',
          displayIpa: 'paʔ˧',
          rawIpa: 'paʔ˧',
          synthIpa: 'paʔ˧',
          toneLevels: '3',
          retroflexFixed: false,
          candidates: [{ ipa: 'paʔ˧', raw: 'paʔ˧', toneLevels: '3' }],
        },
        {
          char: '九',
          displayIpa: 'tɕiou˨˩˦',
          rawIpa: 'tɕiou˨˩˦',
          synthIpa: 'tɕiou˨˩˦',
          toneLevels: '214',
          retroflexFixed: false,
          candidates: [{ ipa: 'tɕiou˨˩˦', raw: 'tɕiou˨˩˦', toneLevels: '214' }],
        },
        {
          char: '十',
          displayIpa: 'tsiaʔ˧',
          rawIpa: 'tsiaʔ˧',
          synthIpa: 'tsiaʔ˧',
          toneLevels: '3',
          retroflexFixed: false,
          candidates: [{ ipa: 'tsiaʔ˧', raw: 'tsiaʔ˧', toneLevels: '3' }],
        },
      ],
    };
    for (const equalMs of [0, 300, 400]) {
      const plan = buildCustomSpeechPlan(variety, sentence, {
        voice: 'male',
        equalMs,
        minConsonantPct: 30,
        interCharGapMs: 120,
      });
      const pOnset = plan.syllables[0].segments[0];
      const pCoda = plan.syllables[0].segments[plan.syllables[0].segments.length - 1];
      const tcOnset = plan.syllables[1].segments[0];
      const tsOnset = plan.syllables[2].segments[0];
      const tsCoda = plan.syllables[2].segments[plan.syllables[2].segments.length - 1];

      expect(pOnset.stop_timing?.release_ms, `equalMs=${equalMs} p release`).toBeGreaterThanOrEqual(20);
      expect(pOnset.stop_timing?.release_ms).toBeLessThanOrEqual(50);
      expect(tcOnset.stop_timing?.release_ms, `equalMs=${equalMs} tɕ release`).toBeGreaterThanOrEqual(40);
      expect(tcOnset.stop_timing?.release_ms).toBeLessThanOrEqual(50);
      expect(tsOnset.stop_timing?.release_ms, `equalMs=${equalMs} ts release`).toBeGreaterThanOrEqual(40);
      expect(tsOnset.stop_timing?.release_ms).toBeLessThanOrEqual(50);
      expect(pCoda.stop_timing?.release_ms, `equalMs=${equalMs} coda ʔ`).toBe(1);
      expect(tsCoda.stop_timing?.release_ms, `equalMs=${equalMs} coda ʔ`).toBe(1);
    }
  });

  it('uses absolute min-ms instead of percentage floor on long compound numerals (Ambulas / Aguaruna)', () => {
    const sentence: ParsedCustomSentence = {
      rawText: '7 6',
      cleanText: '76',
      hanChars: ['7', '6'],
      tokens: [
        { type: 'han', char: '7', hanIndex: 0 },
        { type: 'punct', char: ' ', pauseAfterMs: 140 },
        { type: 'han', char: '6', hanIndex: 1 },
      ],
    };
    const variety: CustomVarietyMatch = {
      ...makeDialectVariety(),
      id: 'long_compound_numerals',
      title: '长复合数词测试',
      regionTag: '世界语料',
      isNaturalIntonation: true,
      syllables: [
        {
          char: '7',
          displayIpa: 'nak+tɑba+sɨkɨt+nak+tɑbaba+kajɨk+vɨtik',
          rawIpa: 'nak+tɑba+sɨkɨt+nak+tɑbaba+kajɨk+vɨtik',
          synthIpa: 'naktɑbasɨkɨtnaktɑbabakajɨkvɨtik',
          toneLevels: '',
          retroflexFixed: false,
          candidates: [{ ipa: 'naktɑbasɨkɨtnaktɑbabakajɨkvɨtik', raw: 'nak+tɑba+sɨkɨt+nak+tɑbaba+kajɨk+vɨtik', toneLevels: '' }],
        },
        {
          char: '6',
          displayIpa: 'huinia+uwɨha+makitʃik+ihuk',
          rawIpa: 'huinia+uwɨha+makitʃik+ihuk',
          synthIpa: 'huiniauwɨhamakitʃikihuk',
          toneLevels: '',
          retroflexFixed: false,
          candidates: [{ ipa: 'huiniauwɨhamakitʃikihuk', raw: 'huinia+uwɨha+makitʃik+ihuk', toneLevels: '' }],
        },
      ],
    };

    const plan = buildCustomSpeechPlan(variety, sentence, {
      voice: 'male',
      equalMs: 0,
      minConsonantPct: 30,
      interCharGapMs: 0,
    });

    const ambulas7 = plan.syllables[0];
    const aguaruna6 = plan.syllables[1];
    const sSeg = ambulas7.segments.find((s) => s.ipa === 's');
    expect(sSeg).toBeDefined();
    expect(sSeg!.dur_ms).toBeGreaterThanOrEqual(74);
    expect(sSeg!.dur_ms).toBeLessThan(160);

    const hSegs = aguaruna6.segments.filter((s) => s.ipa === 'h');
    expect(hSegs.length).toBe(3);
    for (const hSeg of hSegs) {
      expect(hSeg.dur_ms).toBeGreaterThanOrEqual(74);
      expect(hSeg.dur_ms).toBeLessThan(150);
    }
    const aguarunaVowels = aguaruna6.segments.filter((s) => 'aeiouɨ'.includes(s.ipa));
    expect(aguarunaVowels.length).toBeGreaterThan(5);
    for (const v of aguarunaVowels) {
      expect(v.dur_ms, `vowel ${v.ipa} must stay healthy`).toBeGreaterThanOrEqual(45);
    }
  });
});

describe('lab-assets: WAV encoding, URL resolution, and verified asset loading', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    clearLabAssetMemoryCache();
    delete (globalThis as { __LISAO_APP_BASE__?: string }).__LISAO_APP_BASE__;
  });

  it('encodes mono 16-bit PCM WAV with valid RIFF/WAVE header and 0.80 peak normalization', () => {
    const sr = SAMPLE_RATE_HZ;
    const samples = new Float32Array(sr / 10); // 100 ms = 4800 samples
    for (let i = 0; i < samples.length; i++) {
      samples[i] = 0.25 * Math.sin((2 * Math.PI * 440 * i) / sr);
    }

    const buf = encodeMonoWavBuffer(samples, sr);
    expect(buf.byteLength).toBe(44 + samples.length * 2);

    const u8 = new Uint8Array(buf);
    const view = new DataView(buf);
    const ascii = (off: number, len: number) => String.fromCharCode(...u8.slice(off, off + len));

    expect(ascii(0, 4)).toBe('RIFF');
    expect(view.getUint32(4, true)).toBe(36 + samples.length * 2);
    expect(ascii(8, 4)).toBe('WAVE');
    expect(ascii(12, 4)).toBe('fmt ');
    expect(view.getUint32(16, true)).toBe(16);
    expect(view.getUint16(20, true)).toBe(1); // PCM
    expect(view.getUint16(22, true)).toBe(1); // mono
    expect(view.getUint32(24, true)).toBe(sr);
    expect(view.getUint32(28, true)).toBe(sr * 2);
    expect(view.getUint16(32, true)).toBe(2);
    expect(view.getUint16(34, true)).toBe(16);
    expect(ascii(36, 4)).toBe('data');
    expect(view.getUint32(40, true)).toBe(samples.length * 2);

    // Verify peak normalization to 0.80 (~26214 in int16)
    let maxAbs = 0;
    for (let i = 0; i < samples.length; i++) {
      const pcm = Math.abs(view.getInt16(44 + i * 2, true));
      if (pcm > maxAbs) maxAbs = pcm;
    }
    expect(maxAbs).toBeGreaterThanOrEqual(26200);
    expect(maxAbs).toBeLessThanOrEqual(26220);

    // Rejects invalid sample rates
    expect(() => encodeMonoWavBuffer(samples, 0)).toThrow(RangeError);
  });

  it('resolves appAssetsBase, verifies SHA-256, reports progress, caches bytes, and L2-normalizes speaker embeddings', async () => {
    expect(resolveAppAssetsBase()).toBe('/voxfigura/app/');
    (globalThis as { __LISAO_APP_BASE__?: string }).__LISAO_APP_BASE__ = '/custom/app';
    expect(resolveAppAssetsBase()).toBe('/custom/app/');
    expect(resolveAppAssetUrl('browser-models/manifest.json', 'https://example.test/app')).toBe(
      'https://example.test/app/browser-models/manifest.json',
    );

    // Prepare a synthetic 512-dim raw float32 speaker embedding
    const rawEmb = new Float32Array(512);
    for (let i = 0; i < 512; i++) rawEmb[i] = (i % 7) - 3;
    const embBytes = new Uint8Array(new ArrayBuffer(rawEmb.byteLength));
    embBytes.set(new Uint8Array(rawEmb.buffer));
    const embSha = await computeSha256Hex(embBytes);

    const manifest = {
      'synthesis-preview-embedding': {
        path: 'browser-models/emb-male.f32',
        bytes: embBytes.byteLength,
        sha256: embSha,
      },
      'corrupt-asset': {
        path: 'browser-models/corrupt.bin',
        bytes: embBytes.byteLength,
        sha256: '0'.repeat(64),
      },
    };

    let embFetchCount = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('browser-models/manifest.json')) {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      if (url.endsWith('emb-male.f32')) {
        embFetchCount++;
        return new Response(embBytes, {
          status: 200,
          headers: { 'Content-Length': String(embBytes.byteLength) },
        });
      }
      if (url.endsWith('corrupt.bin')) {
        return new Response(embBytes, { status: 200 });
      }
      return new Response('not found', { status: 404 });
    }) as typeof fetch;

    const progressEvents: LabAssetDownloadProgress[] = [];
    const vec1 = await loadSpeakerEmbedding('male', 'https://example.test/voxfigura/app/', {
      onProgress: (p) => progressEvents.push(p),
    });
    expect(vec1).toBeInstanceOf(Float32Array);
    expect(vec1.length).toBe(512);
    const l2Norm = Math.sqrt(vec1.reduce((acc, v) => acc + v * v, 0));
    expect(l2Norm).toBeCloseTo(1.0, 5);
    expect(progressEvents.length).toBeGreaterThan(0);
    expect(progressEvents[progressEvents.length - 1].assetId).toBe('synthesis-preview-embedding');
    expect(progressEvents[progressEvents.length - 1].loadedBytes).toBe(embBytes.byteLength);

    // Second read hits in-memory cache without another network fetch
    const vec2 = await loadSpeakerEmbedding('male', 'https://example.test/voxfigura/app/');
    expect(embFetchCount).toBe(1);
    expect(vec2[0]).toBeCloseTo(vec1[0], 6);

    // Corrupt SHA-256 must fail verification
    await expect(
      loadLabAssetBytes('corrupt-asset', { appBase: 'https://example.test/voxfigura/app/' }),
    ).rejects.toThrow(/SHA-256/);
  });
});

describe('tract-frame-packer: packVtlContourToStageFrame', () => {
  const SVG_PATH_KEYS = [
    'air', 'or', 'lw2', 'to', 'ts', 'tf', 'tr', 'ltm', 'lt', 'ulr', 'llr', 'vf', 've', 'ep',
  ] as const;

  it('produces all 23 exact keys with finite SVG paths for both closed and open velopharyngeal ports', () => {
    const closedContours = makeRealisticVtlContours(false);
    const openContours = makeRealisticVtlContours(true);

    const closedFrame = packVtlContourToStageFrame(
      { contours: closedContours, nasal_port_area_cm2: 0 },
      SAMPLE_TRACT_19,
      0.04,
    );
    const openFrame = packVtlContourToStageFrame(
      { contours: openContours, nasal_port_area_cm2: 0.25 },
      SAMPLE_TRACT_19,
      0.08,
    );

    // Exact 23-key contract
    expect(Object.keys(closedFrame).sort()).toEqual([...PACKED_STAGE_FRAME_KEYS].sort());
    expect(Object.keys(openFrame).sort()).toEqual([...PACKED_STAGE_FRAME_KEYS].sort());

    // Numeric scalar fields
    expect(closedFrame.t).toBe(0.04);
    expect(closedFrame.nas).toBe(0);
    expect(openFrame.t).toBe(0.08);
    expect(openFrame.nas).toBe(0.25);
    expect(closedFrame.ja).toBe(-3.77);
    expect(closedFrame.jx).toBe(-0.08);
    expect(Number.isFinite(closedFrame.nc)).toBe(true);
    expect(closedFrame.nc).toBeLessThan(0); // y-down cm above velum
    expect(Number.isFinite(closedFrame.vr)).toBe(true);

    // Coordinate array fields in VTL y-up cm
    for (const frame of [closedFrame, openFrame]) {
      expect(frame.lc5).toHaveLength(5);
      expect(frame.ulp.length).toBeGreaterThanOrEqual(4);
      expect(frame.llp.length).toBeGreaterThanOrEqual(4);
      for (const pts of [frame.ulp, frame.llp, frame.lc5]) {
        for (const [x, y] of pts) {
          expect(Number.isFinite(x)).toBe(true);
          expect(Number.isFinite(y)).toBe(true);
        }
      }
      // Every SVG path field must be non-empty, start with M, and contain zero NaN/Infinity
      for (const key of SVG_PATH_KEYS) {
        const d = frame[key];
        expect(typeof d).toBe('string');
        expect(d.length).toBeGreaterThan(8);
        expect(d.startsWith('M')).toBe(true);
        expect(d).not.toMatch(/NaN|Infinity|undefined/i);
      }
    }

    // Closed port separates nasal + oral into 2 disjoint subpaths; open port welds them into 1 continuous path
    expect(closedFrame.air.split('M').length - 1).toBe(2);
    expect(openFrame.air.split('M').length - 1).toBe(1);
  });

  it('unpacks and packs a VTL batch-contours response at 25 fps', () => {
    const contours = makeRealisticVtlContours();
    const parts = [
      'upper_cover', 'lower_cover', 'upper_teeth', 'lower_teeth',
      'upper_lip', 'lower_lip', 'tongue', 'uvula', 'epiglottis',
    ] as const;
    const partSizes = parts.map((p) => contours[p]!.length);
    const flatPts: number[] = [];
    for (const p of parts) {
      for (const [x, y] of contours[p]!) {
        flatPts.push(x, y);
      }
    }

    const batchResp: VtlBatchContoursResponse = {
      ok: true,
      parts,
      part_sizes: partSizes,
      items: [
        { pts: flatPts, nasal: 0, frib: 10 },
        { pts: flatPts, nasal: 0.18, frib: 10 },
      ],
    };

    const packed = packVtlBatchContoursToStageFrames(batchResp, [SAMPLE_TRACT_19, SAMPLE_TRACT_19], 25, 0);
    expect(packed).toHaveLength(2);
    expect(packed[0].t).toBe(0);
    expect(packed[0].nas).toBe(0);
    expect(packed[1].t).toBe(0.04);
    expect(packed[1].nas).toBe(0.18);
  });
});

describe('lab-assets: subpath URL resolution', () => {
  const originalLocation = globalThis.location;

  afterEach(() => {
    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      writable: true,
      value: originalLocation,
    });
  });

  it('resolves ../app/ relative to /voxfigura/lisao/ subpath rather than domain root', () => {
    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      writable: true,
      value: new URL('https://www.phonetictoolbox.com/voxfigura/lisao/'),
    });
    expect(resolveAppAssetsBase('../app/')).toBe('https://www.phonetictoolbox.com/voxfigura/app/');
    expect(resolveAppAssetsBase()).toBe('/voxfigura/app/');
    expect(resolveAppAssetUrl('browser-models/manifest.json')).toBe(
      'https://www.phonetictoolbox.com/voxfigura/app/browser-models/manifest.json',
    );
    expect(resolveAppAssetUrl('browser-models/manifest.json', '../app/')).toBe(
      'https://www.phonetictoolbox.com/voxfigura/app/browser-models/manifest.json',
    );
    expect(resolveAppAssetUrl('vocal-wasm/runtime/', '../app/')).toBe(
      'https://www.phonetictoolbox.com/voxfigura/app/vocal-wasm/runtime/',
    );
  });
});

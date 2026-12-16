import { describe, expect, it, vi } from 'vitest';
import { SAMPLE_RATE_HZ, type Clip, type SegmentAnchor } from '@vocalcut/core';
import {
  VOWEL_TRAIL_WINDOW_S,
  drawVowelSpaceBlock,
  type VowelTrailPoint,
} from '../src/components/phonetic-card/card/blocks/acoustic-blocks';
import { resolveCardTheme } from '../src/components/phonetic-card/card/card-themes';
import {
  LiveVowelTrailTracker,
  evaluateDynamicCardState,
  resolvePlaybackAudioBuffer,
} from '../src/components/phonetic-card/card/playback-sources';
import { DEFAULT_JD2_VOWEL_REFS } from '../src/components/phonetic-card/card/vowel-ref-data';
import { isVowelOrApproximant } from '../src/data/ipa-segments';
import { panelSnapshots, publishPanelSnapshot } from '../src/data/panel-snapshots';
import { computeAnalyticalMetrics, useWorkbenchStore } from '../src/stores/workbench';

function renderPlot(
  symbol: string,
  f1_hz: number,
  f2_hz: number,
  comparison?: string,
  trailPoints: readonly VowelTrailPoint[] = [],
) {
  const fillText = vi.fn<(text: string, x: number, y: number) => void>();
  const arcCalls: Array<{ x: number; y: number; r: number; alpha: number }> = [];
  const strokeCalls: Array<{ alpha: number; lineWidth: number }> = [];
  const arc = vi.fn((x: number, y: number, r: number) => {
    arcCalls.push({ x, y, r, alpha: state.globalAlpha });
  });
  const state = { globalAlpha: 1, lineWidth: 1 };
  const savedStack: Array<{ globalAlpha: number; lineWidth: number }> = [];
  const noop = () => {};
  const canvasMethods: Record<string, unknown> = {
    fillText,
    arc,
    save: () => savedStack.push({ ...state }),
    restore: () => {
      const prev = savedStack.pop();
      if (prev) Object.assign(state, prev);
    },
    stroke: () => strokeCalls.push({ alpha: state.globalAlpha, lineWidth: state.lineWidth }),
    measureText: (text: string) => ({ width: text.length * 6 }),
  };
  const ctx = new Proxy(canvasMethods, {
    get: (target, name) => {
      if (name === 'globalAlpha') return state.globalAlpha;
      if (name === 'lineWidth') return state.lineWidth;
      return Reflect.get(target, name) ?? noop;
    },
    set: (_target, name, value) => {
      if (name === 'globalAlpha' && typeof value === 'number') state.globalAlpha = value;
      else if (name === 'lineWidth' && typeof value === 'number') state.lineWidth = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  const store = useWorkbenchStore();
  const params = store.currentTractParams.value;
  const metrics = computeAnalyticalMetrics(params);

  drawVowelSpaceBlock({
    ctx,
    box: { x: 0, y: 0, w: 400, h: 320 },
    theme: resolveCardTheme('mono-light', 'follow-site'),
    u: 1,
    fontFamily: 'sans-serif',
    textScale: 1,
    compare: Boolean(comparison),
    labelA: '', ipaA: '', labelB: '', ipaB: '',
    vowelSymbolA: symbol,
    vowelSymbolB: comparison ?? '',
    metricsA: { ...metrics, f1_hz, f2_hz },
    metricsB: { ...metrics, f1_hz: 450, f2_hz: 1350 },
    paramsA: params, paramsB: params, extrasA: store.currentTractExtras.value,
    glottis: store.currentGlottisParams.value,
    snapshotA: null, vtlImageA: null, vtlImageB: null,
    tractZoom: 1, offsetA: { x: 0, y: 0 }, offsetB: { x: 0, y: 0 },
    showOrientationCompass: false,
    showVowelReferenceCloud: false,
    crossLipDirection: 'auto', glottisDirection: 'auto',
    vowelRefs: DEFAULT_JD2_VOWEL_REFS,
    trailPoints,
    time_s: 0,
  });

  return {
    arc,
    arcCalls,
    strokeCalls,
    ticks: fillText.mock.calls.filter(([label]) => /^\d+$/.test(label)),
    labels: fillText.mock.calls.map(([label]) => label),
  };
}

describe('发音卡声学元音图', () => {
  it('识别元音、近音及边近音，排除阻碍音、鼻音、颤音、闪音和静音', () => {
    for (const ipa of ['[ãː]', 'ɚ', 'aɪ̯', 'j', 'w', 'ɹ', 'ɫ', 'ʎ', 'β̞']) {
      expect(isVowelOrApproximant(ipa), ipa).toBe(true);
    }
    for (const ipa of ['x', 't͡s', 'ŋ', 'n̩', 'r', 'ɾ', 'ɬ', 'ɺ', 'sil', '[swan⁵¹]', '']) {
      expect(isVowelOrApproximant(ipa), ipa).toBe(false);
    }
  });

  it('保持相同刻度和位置，裁掉越界点，并独立筛选 A/B', () => {
    const inView = renderPlot('j', 400, 1600);
    const outside = renderPlot('j', 1500, 3800);
    const comparison = renderPlot('x', 400, 1600, 'l');
    expect(inView.ticks.length).toBeGreaterThan(0);
    expect(outside.ticks).toEqual(inView.ticks);
    expect(comparison.ticks).toEqual(inView.ticks);
    expect(inView.labels).toContain('[j]');
    expect(inView.arc).toHaveBeenCalled();
    expect(outside.arc).not.toHaveBeenCalled();
    expect(outside.labels).not.toContain('[j]');
    expect(comparison.labels).toContain('B [l]');
    expect(comparison.labels).not.toContain('A [x]');
    expect(comparison.arc).not.toHaveBeenCalled();
  });

  it('在 2 秒窗口内保留元音与近音的历史淡出轨迹，排除辅音与静音且跨静音断开连线', () => {
    const store = useWorkbenchStore();
    const start = SAMPLE_RATE_HZ;
    const length = SAMPLE_RATE_HZ / 4; // 0.25s each
    const segments: SegmentAnchor[] = ['x', 'a', 'sil', 'w', 's', 's', 's', 's', 's', 's', 's', 's'].map((ipa, i) => ({
      id: `${ipa}_${i}`, ipa, start_smp: start + i * length, end_smp: start + (i + 1) * length,
      role: 'nucleus', elastic: true, voiced: true,
    }));
    const clip: Clip = {
      id: 'synthesis', kind: 'phrase', start_smp: start, end_smp: start + segments.length * length,
      syllable_order: ['s'], syllables: {
        s: {
          id: 's', text: '', ipa: ['x', 'a', 'w'], nucleus_index: 1,
          start_smp: start, end_smp: start + segments.length * length, segments, targets: [],
          anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
          overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
        },
      },
    };
    const original = panelSnapshots.synthesis.value;
    publishPanelSnapshot('synthesis', {
      lyrics: '', standardLabel: '', clip, startSmp: start, audioBuffer: null, tractFrames: [],
      m27RowsPa: Array.from({ length: 160 }, () => Array(27).fill(0)),
    });
    try {
      const frame = (localTime_s: number) => evaluateDynamicCardState({
        source: 'synthesis', localTime_s, rangeStart_s: 0, rangeDuration_s: 3.0, store,
      });

      // Before any vowel/approximant (during fricative [x]): no trail points
      expect(frame(0.24).trailPoints).toEqual([]);

      // Entering vowel [a] at 0.25s: active symbol is 'a', single fresh point
      const atA = frame(0.25);
      expect(atA.vowelSymbolA).toBe('a');
      expect(atA.trailPoints).toHaveLength(1);
      expect(atA.trailPoints[0].symbol).toBe('a');
      expect(atA.trailPoints[0].age_s).toBeCloseTo(0, 2);

      // Entering [sil] at 0.50s: no active consonant/silence marker, yet [a] trail persists & fades instead of vanishing
      const atSil = frame(0.5);
      expect(atSil.vowelSymbolA).toBe('');
      expect(atSil.trailPoints.length).toBeGreaterThan(1);
      expect(atSil.trailPoints.every((pt) => pt.symbol === 'a')).toBe(true);
      expect(atSil.trailPoints[0].age_s!).toBeGreaterThan(atSil.trailPoints.at(-1)!.age_s!);

      // Entering approximant [w] at 0.75s: keeps [a] trail in run 0 and starts [w] in a new run (broken across [sil])
      const atW = frame(0.75);
      expect(atW.vowelSymbolA).toBe('w');
      const aPts = atW.trailPoints.filter((pt) => pt.symbol === 'a');
      const wPts = atW.trailPoints.filter((pt) => pt.symbol === 'w');
      expect(aPts.length).toBeGreaterThan(0);
      expect(wPts.length).toBeGreaterThan(0);
      expect(wPts[0].runId).not.toBe(aPts[0].runId);
      expect(atW.trailPoints.every((pt) => pt.symbol === 'a' || pt.symbol === 'w')).toBe(true);

      // At 2.60s (> 2.0s after [a] ended at 0.50s, < 2.0s after [w] ended at 1.00s): [a] expired, [w] remains
      const atExpireA = frame(2.6);
      expect(atExpireA.trailPoints.some((pt) => pt.symbol === 'a')).toBe(false);
      expect(atExpireA.trailPoints.some((pt) => pt.symbol === 'w')).toBe(true);
      expect(atExpireA.trailPoints.every((pt) => (pt.age_s ?? 0) <= VOWEL_TRAIL_WINDOW_S)).toBe(true);
    } finally {
      publishPanelSnapshot('synthesis', original);
    }
  });

  it('轨迹时间越久越淡、越新越深，当前为辅音时仍保留 2 秒内元音残迹且不绘辅音点', () => {
    const trail: VowelTrailPoint[] = [
      { f1: 720, f2: 1250, age_s: 2.3, runId: 0, symbol: 'a' }, // expired (> 2.0s)
      { f1: 680, f2: 1300, age_s: 1.5, runId: 0, symbol: 'a' }, // old
      { f1: 520, f2: 1650, age_s: 0.2, runId: 0, symbol: 'e' }, // recent
      { f1: 420, f2: 1900, age_s: 0.1, runId: 1, symbol: 's' }, // non-vowel consonant (must be ignored)
    ];
    // Current symbol is a stop 't' (not vowel/approximant)
    const plotted = renderPlot('t', 400, 1600, undefined, trail);
    expect(plotted.labels).not.toContain('[t]');
    // Only the two valid in-window points (age 1.5s and age 0.2s) draw dots
    expect(plotted.arcCalls).toHaveLength(2);
    expect(plotted.arcCalls[0].alpha).toBeLessThan(plotted.arcCalls[1].alpha);
    expect(plotted.arcCalls[0].r).toBeLessThan(plotted.arcCalls[1].r);
  });

  it('LiveVowelTrailTracker 仅记录元音与近音、跨辅音断开 runId 并在超出 2 秒后淘汰', () => {
    const tracker = new LiveVowelTrailTracker();
    const key = 'JD2|synthesis';
    const r0 = tracker.recordAndBuild({ sourceKey: key, time_s: 0.1, symbol: 's', f1_hz: 400, f2_hz: 1500 });
    expect(r0).toEqual([]);
    const r1 = tracker.recordAndBuild({ sourceKey: key, time_s: 0.2, symbol: 'a', f1_hz: 700, f2_hz: 1200 });
    expect(r1).toHaveLength(1);
    const r2 = tracker.recordAndBuild({ sourceKey: key, time_s: 0.4, symbol: 't', f1_hz: 450, f2_hz: 1700 });
    expect(r2).toHaveLength(1);
    expect(r2[0].symbol).toBe('a');
    expect(r2[0].age_s).toBeCloseTo(0.2, 2);
    const r3 = tracker.recordAndBuild({ sourceKey: key, time_s: 0.6, symbol: 'j', f1_hz: 310, f2_hz: 2150 });
    expect(r3).toHaveLength(2);
    expect(r3[1].runId).toBeGreaterThan(r3[0].runId!);
    const r4 = tracker.recordAndBuild({ sourceKey: key, time_s: 2.35, symbol: 'k', f1_hz: 400, f2_hz: 1500 });
    expect(r4).toHaveLength(1);
    expect(r4[0].symbol).toBe('j');
  });

  it('语音合成卡按需合成时保留当前工程 f0_pins 语调且不误传剥离语调的 phrase 副本', async () => {
    const store = useWorkbenchStore();
    const activeId = store.activeClipId.value;
    const clip: Clip = {
      id: activeId,
      kind: 'phrase',
      start_smp: 0,
      end_smp: SAMPLE_RATE_HZ,
      syllable_order: ['s1'],
      syllables: {
        s1: {
          id: 's1',
          text: '[the]',
          ipa: ['ð', 'ə'],
          nucleus_index: 1,
          start_smp: 0,
          end_smp: SAMPLE_RATE_HZ,
          segments: [
            { id: 'seg1', ipa: 'ð', start_smp: 0, end_smp: SAMPLE_RATE_HZ / 3, role: 'onset', elastic: false, voiced: true },
            { id: 'seg2', ipa: 'ə', start_smp: SAMPLE_RATE_HZ / 3, end_smp: SAMPLE_RATE_HZ, role: 'nucleus', elastic: true, voiced: true },
          ],
          targets: [],
          anchor: { policy: 'speech_timing', lead_ms: null, bias_ms: 0 },
          overrides: { poses: [], f0_resid: [], pressure: [], glottis: [] },
        },
      },
    };
    const prevSnapshot = panelSnapshots.synthesis.value;
    const prevAudio = store.annotationAudioBuffer.value;
    const fakeAudio = {
      sampleRate: SAMPLE_RATE_HZ,
      numberOfChannels: 1,
      length: SAMPLE_RATE_HZ,
      duration: 1,
      getChannelData: () => new Float32Array(SAMPLE_RATE_HZ),
    } as unknown as AudioBuffer;
    const prevAudioBufferCtor = globalThis.AudioBuffer;
    globalThis.AudioBuffer = class {
      readonly sampleRate: number;
      readonly numberOfChannels: number;
      readonly length: number;
      readonly duration: number;
      private readonly channels: Float32Array[];
      constructor(opts: { length: number; numberOfChannels: number; sampleRate: number }) {
        this.length = opts.length;
        this.numberOfChannels = opts.numberOfChannels;
        this.sampleRate = opts.sampleRate;
        this.duration = opts.length / opts.sampleRate;
        this.channels = Array.from({ length: opts.numberOfChannels }, () => new Float32Array(opts.length));
      }
      getChannelData(ch: number) {
        return this.channels[ch];
      }
    } as unknown as typeof AudioBuffer;
    const synthSpy = vi.spyOn(store, 'synthesizeRange').mockResolvedValue(fakeAudio);
    store.annotationAudioBuffer.value = null;
    publishPanelSnapshot('synthesis', {
      lyrics: '[the]',
      standardLabel: '词典管理',
      clip,
      startSmp: 0,
      audioBuffer: null,
      tractFrames: [],
    });
    try {
      const out = await resolvePlaybackAudioBuffer({
        source: 'synthesis',
        rangeStart_s: 0,
        rangeDuration_s: 1,
        store,
      });
      expect(out).not.toBeNull();
      expect(synthSpy).toHaveBeenCalledTimes(1);
      const callOpts = synthSpy.mock.calls[0]?.[0];
      expect(callOpts).toBeDefined();
      expect(callOpts?.annotation).toBe(true);
      expect(callOpts?.clipId).toBe(activeId);
      // Active clip without detached annotation_controls must NOT pass `phrase` so workbench uses live project.f0_pins
      expect(callOpts?.phrase).toBeUndefined();
      expect(callOpts?.returnControlTrack).toBe(true);
    } finally {
      synthSpy.mockRestore();
      globalThis.AudioBuffer = prevAudioBufferCtor;
      store.annotationAudioBuffer.value = prevAudio;
      publishPanelSnapshot('synthesis', prevSnapshot);
    }
  });
});

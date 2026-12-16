import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CURATED_NARROW_IPA_DEMO_ID, buildCuratedExploreDocuments } from '@/components/explore/curated-showcase';
import { findSourceSounds, validIpa } from '@/components/explore/explore-content';
import { buildSourcePronunciation, formatSourceIpaForSynthesis } from '@/components/explore/source-pronunciation';
import { buildClipTextGridForHandoff } from '@/data/workspace-transfer';
import {
  resolveEffectiveAnnotationSpeakerWav,
  shouldUseAnnotationSourceSpeaker,
} from '@/components/research/annotation-reference-context';
import { m27Session } from '@/components/research/m27-session';
import { canSynthesizeQuickIpa } from '@/components/research/quick-ipa';
import * as cardSession from '@/components/phonetic-card/session';
import { hasAnyRealExperimentData } from '@/components/phonetic-card/card/playback-sources';
import { resolveExploreCaseAudioBuffer } from '@/components/phonetic-card/card/explore-case-media';
import {
  activeBrowserModelTasks,
  applyBrowserModelActivityEvent,
  browserModelStatusSummary,
  isBrowserModelBusy,
  resetBrowserModelActivityForTest,
  setBrowserModelToastSink,
  setBrowserWarmupActive,
  trackForegroundModelAction,
} from '@/data/browser-model-activity';

describe('Phonetic Explore curated showcase, VoQS parsing & showcase expansion', () => {
  const curatedDocs = buildCuratedExploreDocuments();

  it('provides the narrow-IPA sample article first with auto-detected bracketed tokens', () => {
    const demo = curatedDocs[0];
    expect(demo).toBeDefined();
    expect(demo.id).toBe(CURATED_NARROW_IPA_DEMO_ID);
    expect(demo.plainText).toContain('发音探索');

    const detected = findSourceSounds(demo.plainText);
    const detectedTokens = detected.map((s) => s.ipa);
    for (const expected of ['swan⁵¹', 'w', 'swɒn', 'tsʰa̠⁵⁵', 'tɕʰi⁵⁵', 'i', 'y', 'ɬaːm⁵⁵', 'saːm⁵⁵']) {
      expect(detectedTokens).toContain(expected);
      expect(validIpa(expected)).toBe(true);
    }
  });

  it('leaves bare drag-select IPA tokens unbracketed while keeping them valid and synthesizable', () => {
    const demo = curatedDocs[0];
    const detectedTokens = new Set(findSourceSounds(demo.plainText).map((s) => s.ipa));

    for (const bareTarget of ['tɕʰy̯ɛn³⁵', 'tʂʰwən⁵⁵']) {
      expect(demo.plainText).toContain(bareTarget);
      expect(detectedTokens.has(bareTarget)).toBe(false);
      expect(validIpa(bareTarget)).toBe(true);
      expect(formatSourceIpaForSynthesis(bareTarget)).toBe(bareTarget);
    }
  });

  it('detects VoQS scoped phrases and rejects fake or uppercase tags', () => {
    const voqsText = '测试 [ˈnɔ˞məl ˈvɔɪs. {F fɔlˈsɛtoʊ F}. {W ˈwɪspəɹi W}]、[{3V̤ ˈvɛɹi ˈbɹɛθi 3V̤}]、[{L̝ ˈɹeɪzd L̝}] 与无效 [PDF] [J] [{INVALID test INVALID}]。';
    const found = findSourceSounds(voqsText).map((s) => s.ipa);
    expect(found).toEqual([
      'ˈnɔ˞məl ˈvɔɪs. {F fɔlˈsɛtoʊ F}. {W ˈwɪspəɹi W}',
      '{3V̤ ˈvɛɹi ˈbɹɛθi 3V̤}',
      '{L̝ ˈɹeɪzd L̝}',
    ]);

    const clip = buildSourcePronunciation(found[0], 'JD2', 'v0', 165);
    expect(clip.syllable_order.length).toBeGreaterThanOrEqual(4);
    expect(clip.annotation_controls?.phonation_anchor_order.length ?? 0).toBeGreaterThan(0);

    expect(validIpa('{foo bar}')).toBe(false);
    expect(validIpa('F')).toBe(false);
    expect(validIpa('{INVALID test INVALID}')).toBe(false);
  });

  it('ships >= 5 rich showcase articles whose detected IPA tokens and table IPA columns all compile cleanly', () => {
    expect(curatedDocs.length).toBeGreaterThanOrEqual(5);
    for (const doc of curatedDocs) {
      const sheetTokens = (doc.sheets ?? []).flatMap((sheet) =>
        sheet.rows.flatMap((row) =>
          sheet.ipaColumnIndices.map((idx) => (row[idx] ?? '').trim()).filter(Boolean),
        ),
      );
      const tokens = doc.format === 'table' && sheetTokens.length
        ? sheetTokens
        : findSourceSounds(doc.plainText).map((s) => s.ipa);
      expect(tokens.length, `${doc.id}: expected >= 3 IPA tokens`).toBeGreaterThanOrEqual(3);
      for (const ipa of tokens) {
        expect(validIpa(ipa), `${doc.id}: invalid IPA "${ipa}"`).toBe(true);
        const synthInput = formatSourceIpaForSynthesis(ipa);
        expect(canSynthesizeQuickIpa(synthInput), `${doc.id}: non-pulmonic "${ipa}"`).toBe(true);
        const clip = buildSourcePronunciation(synthInput, 'JD2', 'v0', 165);
        expect(clip.syllable_order.length, `${doc.id}: empty syllables for "${ipa}"`).toBeGreaterThan(0);
      }
    }
  });
});

describe('Phonetic Card explore demo notice and dual-channel stereo fallback', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('treats active Explore case or synthesized source audio as real card preview data', () => {
    const fakeStore = {
      activeWorkspace: { value: 'explore' },
      project: { value: { clips: {}, tracks: {} } },
      activeClipId: { value: 'none' },
      annotationAudioBuffer: { value: null },
    } as any;
    cardSession.exploreActiveCaseId.value = 'swan';
    cardSession.exploreSourceAudio.value = null;
    cardSession.exploreContrastAudio.value = null;
    cardSession.exploreUsesSourcePose.value = false;

    expect(hasAnyRealExperimentData(fakeStore, 'explore')).toBe(true);
  });

  it('produces 2-channel stereo audio (Left=suan, Right=swan) from prewarm MP3s even when recordings asset is absent', async () => {
    class MockAudioBuffer {
      readonly sampleRate: number;
      readonly length: number;
      readonly numberOfChannels: number;
      readonly duration: number;
      private readonly chs: Float32Array[];
      constructor(opts: { length: number; numberOfChannels?: number; sampleRate?: number }) {
        this.length = opts.length;
        this.numberOfChannels = opts.numberOfChannels ?? 1;
        this.sampleRate = opts.sampleRate ?? 48000;
        this.duration = this.length / this.sampleRate;
        this.chs = Array.from({ length: this.numberOfChannels }, () => new Float32Array(this.length));
      }
      getChannelData(c: number): Float32Array {
        return this.chs[c];
      }
    }
    class MockOfflineAudioContext {
      constructor(_ch: number, _len: number, _sr: number) {}
      async decodeAudioData(ab: ArrayBuffer) {
        const tag = new TextDecoder().decode(ab);
        const buf = new MockAudioBuffer({ length: 48000, numberOfChannels: 1, sampleRate: 48000 });
        buf.getChannelData(0).fill(tag.includes('swan') ? 0.5 : 0.25);
        return buf;
      }
    }

    vi.stubGlobal('AudioBuffer', MockAudioBuffer as unknown as typeof AudioBuffer);
    vi.stubGlobal('OfflineAudioContext', MockOfflineAudioContext as unknown as typeof OfflineAudioContext);
    vi.stubGlobal('fetch', (async (input: string) => {
      const label = String(input).includes('swan') ? 'swan' : 'suan';
      return new Response(new TextEncoder().encode(label), { status: 200 });
    }) as typeof fetch);

    const stereo = await resolveExploreCaseAudioBuffer('swan', true, 0.85);
    expect(stereo).not.toBeNull();
    expect(stereo!.numberOfChannels).toBe(2);

    const leftPeak = Math.max(...Array.from(stereo!.getChannelData(0), Math.abs));
    const rightPeak = Math.max(...Array.from(stereo!.getChannelData(1), Math.abs));
    expect(leftPeak).toBeGreaterThan(0.1);
    expect(rightPeak).toBeGreaterThan(0.1);
  });
});

describe('browser-model-activity hub', () => {
  beforeEach(() => {
    resetBrowserModelActivityForTest();
    vi.stubGlobal('window', { setTimeout, clearTimeout });
    vi.stubGlobal('document', {});
  });

  afterEach(() => {
    resetBrowserModelActivityForTest();
    vi.unstubAllGlobals();
  });

  it('aggregates download progress, prepare state, warmup, and clears on done', () => {
    expect(isBrowserModelBusy.value).toBe(false);

    setBrowserWarmupActive(true);
    expect(isBrowserModelBusy.value).toBe(true);
    expect(browserModelStatusSummary.value.active).toBe(true);

    applyBrowserModelActivityEvent({
      type: 'download',
      id: 'Tract2Vox-Lite',
      loadedBytes: 10 * 1048576,
      totalBytes: 40 * 1048576,
    });
    expect(activeBrowserModelTasks.value).toHaveLength(1);
    expect(browserModelStatusSummary.value.pct).toBe(25);
    expect(browserModelStatusSummary.value.title).toContain('Tract2Vox-Lite');

    applyBrowserModelActivityEvent({
      type: 'prepare',
      id: 'session:Tract2Vox-Lite',
    });
    expect(activeBrowserModelTasks.value).toHaveLength(2);

    applyBrowserModelActivityEvent({ type: 'done', id: 'Tract2Vox-Lite' });
    applyBrowserModelActivityEvent({ type: 'done', id: 'session:Tract2Vox-Lite' });
    setBrowserWarmupActive(false);

    expect(activeBrowserModelTasks.value).toHaveLength(0);
    expect(isBrowserModelBusy.value).toBe(false);
  });

  it('notifies foreground waiting actions immediately when models are downloading and clears waiter cleanly', async () => {
    const toasts: Array<{ message: string; kind: string }> = [];
    setBrowserModelToastSink((message, kind = 'info') => toasts.push({ message, kind }));

    applyBrowserModelActivityEvent({
      type: 'download',
      id: 'IPA2Tract-Lite',
      loadedBytes: 5 * 1048576,
      totalBytes: 20 * 1048576,
    });

    let capturedWaiting = false;
    let capturedAction = '';
    const result = await trackForegroundModelAction(
      '语音合成',
      async () => {
        capturedWaiting = browserModelStatusSummary.value.foregroundWaiting;
        capturedAction = browserModelStatusSummary.value.actionLabel;
        return 42;
      },
      { force: true },
    );

    expect(result).toBe(42);
    expect(capturedWaiting).toBe(true);
    expect(capturedAction).toBe('语音合成');
    expect(toasts).toHaveLength(1);
    expect(toasts[0].message).toContain('25%');
    expect(toasts[0].message).toContain('语音合成');
    expect(browserModelStatusSummary.value.foregroundWaiting).toBe(false);
  });

  it('suppresses toast/waiter for background tasks and clears waiter even if work throws', async () => {
    const toasts: string[] = [];
    setBrowserModelToastSink((message) => toasts.push(message));
    setBrowserWarmupActive(true);

    await trackForegroundModelAction(
      '后台预热',
      async () => {
        expect(browserModelStatusSummary.value.foregroundWaiting).toBe(false);
      },
      { background: true, force: true },
    );
    expect(toasts).toHaveLength(0);

    await expect(
      trackForegroundModelAction(
        '点选试听',
        async () => {
          throw new Error('simulated failure');
        },
        { force: true },
      ),
    ).rejects.toThrow('simulated failure');
    expect(browserModelStatusSummary.value.foregroundWaiting).toBe(false);
  });
});

describe('buildClipTextGridForHandoff', () => {
  it('returns undefined for clips without syllables and builds non-overlapping tiers otherwise', () => {
    const emptyClip = buildSourcePronunciation('', 'JD2', 'v0', 165);
    expect(buildClipTextGridForHandoff(emptyClip, 24000)).toBeUndefined();

    const clip = buildSourcePronunciation('pa.ta', 'JD2', 'v0', 165);
    const firstId = clip.syllable_order[0];
    const firstSeg = clip.syllables[firstId].segments[0];
    firstSeg.ipa = 'sil';
    const durationSmp = clip.end_smp + 4800;
    const grid = buildClipTextGridForHandoff(clip, durationSmp);

    expect(grid).toBeDefined();
    expect(grid!.xmin).toBe(0);
    expect(grid!.xmax).toBeCloseTo(durationSmp / 48000, 6);
    expect(grid!.tiers.map((t) => t.name)).toEqual(['syllables', 'phones']);

    for (const tier of grid!.tiers) {
      expect(tier.kind).toBe('IntervalTier');
      if (tier.kind !== 'IntervalTier') continue;
      expect(tier.intervals[0].xmin).toBe(0);
      expect(tier.intervals.at(-1)!.xmax).toBeCloseTo(grid!.xmax, 6);
      for (let i = 1; i < tier.intervals.length; i++) {
        expect(tier.intervals[i].xmin).toBeCloseTo(tier.intervals[i - 1].xmax, 6);
        expect(tier.intervals[i].xmax).toBeGreaterThan(tier.intervals[i].xmin);
      }
    }

    const phoneTier = grid!.tiers[1];
    expect(phoneTier.kind).toBe('IntervalTier');
    if (phoneTier.kind !== 'IntervalTier') return;
    const phoneTexts = phoneTier.intervals.map((iv) => iv.text);
    expect(phoneTexts).not.toContain('sil');
    expect(phoneTexts[0]).toBe('');
    expect(phoneTexts.at(-1)).toBe('');
  });
});

describe('Global default speaker propagation helpers', () => {
  it('overrides imported annotation source speaker when static-web default-female has empty wavBase64', () => {
    const source = {
      projectId: 'p1',
      baseline: buildSourcePronunciation('pa', 'JD2', 'v0', 165),
      controls: '{}',
      speakerWavBase64: 'UklGRg==',
      speakerRevAtLoad: 2,
    };
    expect(shouldUseAnnotationSourceSpeaker(null, source, 2, 'default')).toBe(true);
    expect(resolveEffectiveAnnotationSpeakerWav(null, source, 2, 'default')).toBe('UklGRg==');

    // Static web built-in female uses empty wavBase64 + speakerRefId='default-female'.
    expect(shouldUseAnnotationSourceSpeaker('', source, 2, 'default-female')).toBe(false);
    expect(resolveEffectiveAnnotationSpeakerWav('', source, 2, 'default-female')).toBeUndefined();
  });

  it('initializes m27Session.syncedGlobalSpeakerRev to -1 to preserve T-11 cold-start default', () => {
    expect(m27Session.syncedGlobalSpeakerRev.value).toBe(-1);
  });
});

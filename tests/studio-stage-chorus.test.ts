import { describe, expect, it, vi } from 'vitest';
import { SAMPLE_RATE_HZ, type Clip, type Syllable, type VcProject } from '@vocalcut/core';
import { createInitialProject } from '@/stores/workbench';
import { stageLayer, timelineKeys, type NleClip } from '@/components/studio/nle-timeline';
import {
  assignChorusVoiceColors,
  chorusVoiceBadge,
  collectFiguraChorusVoices,
  drawFiguraChorusHud,
  drawFiguraChorusLyrics,
  drawFiguraChorusOverview,
  drawFiguraChorusPianoRoll,
  formatMidiPitch,
  resolveChorusLyricState,
  shortChorusVoiceLabel,
} from '@/components/studio/stage-figura-chorus';

function makeSungClip(
  id: string,
  voiceId: string,
  items: Array<{ text: string; ipa: string; startSec: number; endSec: number; st: number }>,
  lyrics?: string,
): Clip {
  const syllables: Record<string, Syllable> = {};
  const syllable_order: string[] = [];
  let maxEnd = 0;
  items.forEach((item, idx) => {
    const sid = `${id}_s${idx}`;
    const start_smp = Math.round(item.startSec * SAMPLE_RATE_HZ);
    const end_smp = Math.round(item.endSec * SAMPLE_RATE_HZ);
    maxEnd = Math.max(maxEnd, end_smp);
    syllable_order.push(sid);
    syllables[sid] = {
      id: sid,
      text: item.text,
      ipa: [item.ipa],
      start_smp,
      end_smp,
      nucleus_index: 0,
      anchor: { policy: 'nucleus_on_beat', lead_ms: 0, bias_ms: 0 },
      segments: [{
        id: `${sid}_p0`,
        ipa: item.ipa,
        role: 'nucleus',
        start_smp,
        end_smp,
        voiced: true,
        elastic: true,
      }],
      targets: [{
        id: `${sid}_t0`,
        span_id: `${sid}_p0`,
        start_smp,
        end_smp,
        voiced: true,
        candidates: {
          score: { m_st_per_s: 0, b_end_st: item.st, lambda_per_s: 40, source: 'score' },
        },
      }],
      overrides: { f0_resid: [], pressure: [], glottis: [], poses: [] },
    };
  });
  return {
    id,
    kind: 'phrase',
    voice_id: voiceId,
    start_smp: 0,
    end_smp: maxEnd,
    syllable_order,
    syllables,
    source: {
      lyrics: lyrics ?? items.map(i => i.text).join(''),
      score_tonic: 'F3',
      score_bpm: 68,
      transcription: 'jianpu-arranger',
    },
  };
}

function mockCanvasCtx(): CanvasRenderingContext2D {
  const grad = { addColorStop: vi.fn() };
  return {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    roundRect: vi.fn(),
    arc: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    fillText: vi.fn(),
    createLinearGradient: vi.fn(() => grad),
    measureText: vi.fn((text: string) => ({ width: text.length * 14 })),
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    lineJoin: 'round',
    lineCap: 'round',
    globalAlpha: 1,
    font: '16px sans-serif',
    textAlign: 'left',
    textBaseline: 'middle',
  } as unknown as CanvasRenderingContext2D;
}

function buildChorusProject(
  voiceDefs: Array<{
    track: `a${number}`;
    lane: number;
    label: string;
    voiceId: string;
    refHz: number;
    items: Array<{ text: string; ipa: string; startSec: number; endSec: number; st: number }>;
    lyrics?: string;
  }>,
): { project: VcProject; clips: NleClip[] } {
  const project = createInitialProject();
  const clips: NleClip[] = [];
  for (const def of voiceDefs) {
    project.voices[def.voiceId] = {
      ...project.voices[project.voice_order[0]],
      id: def.voiceId,
      f0_ref_hz: def.refHz,
    };
    const phraseId = `phrase_${def.track}`;
    const phrase = makeSungClip(phraseId, def.voiceId, def.items, def.lyrics);
    project.clips[phraseId] = phrase;
    project.clip_order.push(phraseId);
    const audioId = `audio_${def.track}`;
    clips.push(
      {
        id: audioId,
        track: def.track,
        label: def.label,
        startSmp: 0,
        endSmp: phrase.end_smp,
        sourceStartSmp: 0,
        phraseId,
        arranged: true,
      },
      {
        id: `v1_${def.track}`,
        track: 'v1',
        label: def.label,
        startSmp: 0,
        endSmp: phrase.end_smp,
        sourceStartSmp: 0,
        phraseId,
        linkedAudioId: audioId,
        visualLane: def.lane,
      },
      {
        id: `v3_${def.track}`,
        track: 'v3',
        label: def.label,
        startSmp: 0,
        endSmp: phrase.end_smp,
        sourceStartSmp: 0,
        phraseId,
        linkedAudioId: audioId,
        visualLane: def.lane,
      },
    );
  }
  const v0 = stageLayer(project, 'v0');
  if (v0) v0.keys = { ...(v0.keys ?? {}), nle_meta: timelineKeys(clips) };
  return { project, clips };
}

describe('Studio Stage Multi-Voice Figura Chorus', () => {
  it('assigns semantic unique colors and clean short labels/badges for multi-part voices', () => {
    const colors = assignChorusVoiceColors([
      '主唱女声 · 飞天吟叹',
      '主唱男声 · 千年观者',
      '天籁和声 · 飞天复调',
      '童声伴唱',
    ]);
    expect(colors.map(c => c.id)).toEqual(['vermilion', 'azure', 'gold', 'jade']);
    expect(new Set(colors.map(c => c.accent)).size).toBe(4);
    expect(shortChorusVoiceLabel('主唱女声 · 飞天吟叹', 0)).toBe('主唱女声');
    expect(shortChorusVoiceLabel('Lead Soprano (Verse)', 0)).toBe('Lead So…');
    expect(chorusVoiceBadge('主唱女声 · 飞天吟叹', 0)).toBe('女');
    expect(chorusVoiceBadge('主唱男声 · 千年观者', 1)).toBe('男');
    expect(chorusVoiceBadge('天籁和声 · 飞天复调', 2)).toBe('和');
    expect(chorusVoiceBadge('Harmony Tenor', 3)).toBe('H');
  });

  it('stays disabled for single-voice timelines and maps multi-voice refHz to exact MIDI pitches', () => {
    const single = buildChorusProject([{
      track: 'a1',
      lane: 0,
      label: '主唱女声',
      voiceId: 'v_f',
      refHz: 220,
      items: [
        { text: '壁', ipa: 'pek', startSec: 1.0, endSec: 2.0, st: 12 }, // 440 Hz = A4 = MIDI 69
        { text: '上', ipa: 'dʑaŋ', startSec: 2.0, endSec: 3.0, st: 14 },
      ],
    }]);
    expect(collectFiguraChorusVoices(single.project, single.clips, 'clip_1', Math.round(1.5 * SAMPLE_RATE_HZ))).toEqual([]);

    const duet = buildChorusProject([
      {
        track: 'a1',
        lane: 0,
        label: '主唱女声',
        voiceId: 'v_f',
        refHz: 220,
        items: [
          { text: '壁', ipa: 'pek', startSec: 1.0, endSec: 2.0, st: 12 }, // A4 = 69
          { text: '上', ipa: 'dʑaŋ', startSec: 2.0, endSec: 3.0, st: 14 },
        ],
      },
      {
        track: 'a2',
        lane: 1,
        label: '主唱男声',
        voiceId: 'v_m',
        refHz: 110,
        items: [
          { text: '壁', ipa: 'pek', startSec: 1.0, endSec: 2.0, st: 12 }, // A3 = 57
          { text: '上', ipa: 'dʑaŋ', startSec: 2.0, endSec: 3.0, st: 14 },
        ],
      },
    ]);
    const voices = collectFiguraChorusVoices(duet.project, duet.clips, 'clip_1', Math.round(1.5 * SAMPLE_RATE_HZ));
    expect(voices).toHaveLength(2);
    expect(Math.round(voices[0].notes[0].midi)).toBe(69);
    expect(Math.round(voices[1].notes[0].midi)).toBe(57);
    expect(voices[0].pitchLabel).toBe('A4');
    expect(voices[1].pitchLabel).toBe('A3');
    expect(formatMidiPitch(69, 'hz')).toBe('440');
  });

  it('merges identical-lyric harmony (including subset harmony entries) into one unison group', () => {
    const { project, clips } = buildChorusProject([
      {
        track: 'a1',
        lane: 0,
        label: '主唱女声',
        voiceId: 'v_f',
        refHz: 220,
        items: [
          { text: '错', ipa: 'tsʰɑ', startSec: 1.0, endSec: 1.5, st: 12 },
          { text: '问', ipa: 'mjun', startSec: 1.5, endSec: 2.0, st: 12 },
          { text: '今', ipa: 'kim', startSec: 2.0, endSec: 3.0, st: 14 },
          { text: '夕', ipa: 'zjek', startSec: 3.0, endSec: 4.0, st: 12 },
        ],
        lyrics: '错问今夕',
      },
      {
        track: 'a2',
        lane: 1,
        label: '主唱男声',
        voiceId: 'v_m',
        refHz: 110,
        items: [
          { text: '错', ipa: 'tsʰɑ', startSec: 1.0, endSec: 1.5, st: 12 },
          { text: '问', ipa: 'mjun', startSec: 1.5, endSec: 2.0, st: 12 },
          { text: '今', ipa: 'kim', startSec: 2.0, endSec: 3.0, st: 14 },
          { text: '夕', ipa: 'zjek', startSec: 3.0, endSec: 4.0, st: 12 },
        ],
        lyrics: '错问今夕',
      },
      {
        track: 'a4',
        lane: 2,
        label: '天籁和声',
        voiceId: 'v_h',
        refHz: 220,
        items: [
          { text: '今', ipa: 'kim', startSec: 2.0, endSec: 3.0, st: 9 },
          { text: '夕', ipa: 'zjek', startSec: 3.0, endSec: 4.0, st: 7 },
        ],
        lyrics: '今夕',
      },
    ]);

    // At 0.3s (before singing) -> interlude
    const vInter = collectFiguraChorusVoices(project, clips, 'clip_1', Math.round(0.3 * SAMPLE_RATE_HZ));
    expect(resolveChorusLyricState(vInter).mode).toBe('interlude');

    // At 2.5s -> all 3 sing '今', harmony has subset line '今夕' -> merged into 1 unison group keeping fuller '错问今夕'
    const vTrio = collectFiguraChorusVoices(project, clips, 'clip_1', Math.round(2.5 * SAMPLE_RATE_HZ));
    const state = resolveChorusLyricState(vTrio);
    expect(state.mode).toBe('unison');
    expect(state.groups).toHaveLength(1);
    expect(state.groups[0].voices).toHaveLength(3);
    expect(state.groups[0].activeChar).toBe('今');
    expect(state.groups[0].lineNorm).toBe('错问今夕');
  });

  it('handles divergent / polyphonic counterpoint lyrics and merges matching subsets', () => {
    const { project, clips } = buildChorusProject([
      {
        track: 'a1',
        lane: 0,
        label: '主唱女声',
        voiceId: 'v_f',
        refHz: 220,
        items: [
          { text: '壁', ipa: 'pek', startSec: 1.0, endSec: 2.0, st: 12 },
          { text: '上', ipa: 'dʑaŋ', startSec: 2.0, endSec: 3.0, st: 14 },
          { text: '观', ipa: 'kwan', startSec: 3.0, endSec: 4.0, st: 12 },
        ],
        lyrics: '壁上观',
      },
      {
        track: 'a4',
        lane: 1,
        label: '天籁和声',
        voiceId: 'v_h',
        refHz: 220,
        items: [
          { text: '壁', ipa: 'pek', startSec: 1.0, endSec: 2.0, st: 8 },
          { text: '上', ipa: 'dʑaŋ', startSec: 2.0, endSec: 3.0, st: 9 },
          { text: '云', ipa: 'jun', startSec: 3.0, endSec: 4.0, st: 8 },
        ],
        lyrics: '壁上云',
      },
      {
        track: 'a2',
        lane: 2,
        label: '主唱男声',
        voiceId: 'v_m',
        refHz: 110,
        items: [
          { text: '梦', ipa: 'mjuŋ', startSec: 1.0, endSec: 2.0, st: 12 },
          { text: '醒', ipa: 'sjeŋ', startSec: 2.0, endSec: 3.0, st: 10 },
          { text: '来', ipa: 'laj', startSec: 3.0, endSec: 4.0, st: 7 },
        ],
        lyrics: '梦醒来',
      },
    ]);

    // At 1.5s: Female='壁' ('壁上观'), Harmony='壁' ('壁上云'), Male='梦' ('梦醒来')
    // Female & Harmony have different full lines -> split cleanly; check all 3 distinct at 3.5s
    const v35 = collectFiguraChorusVoices(project, clips, 'clip_1', Math.round(3.5 * SAMPLE_RATE_HZ));
    const st35 = resolveChorusLyricState(v35);
    expect(st35.mode).toBe('polyphonic');
    expect(st35.groups).toHaveLength(3);
    expect(st35.groups.map(g => g.activeChar)).toEqual(['观', '来', '云']);

    // Hybrid 2+1 case: Female & Harmony share identical phrase '壁上观' while Male sings '梦醒来'
    const hybrid = buildChorusProject([
      {
        track: 'a1',
        lane: 0,
        label: '主唱女声',
        voiceId: 'v_f',
        refHz: 220,
        items: [
          { text: '壁', ipa: 'pek', startSec: 1.0, endSec: 2.0, st: 12 },
          { text: '上', ipa: 'dʑaŋ', startSec: 2.0, endSec: 3.0, st: 14 },
        ],
        lyrics: '壁上',
      },
      {
        track: 'a4',
        lane: 1,
        label: '天籁和声',
        voiceId: 'v_h',
        refHz: 220,
        items: [
          { text: '壁', ipa: 'pek', startSec: 1.0, endSec: 2.0, st: 8 },
          { text: '上', ipa: 'dʑaŋ', startSec: 2.0, endSec: 3.0, st: 9 },
        ],
        lyrics: '壁上',
      },
      {
        track: 'a2',
        lane: 2,
        label: '主唱男声',
        voiceId: 'v_m',
        refHz: 110,
        items: [
          { text: '梦', ipa: 'mjuŋ', startSec: 1.0, endSec: 2.0, st: 12 },
          { text: '醒', ipa: 'sjeŋ', startSec: 2.0, endSec: 3.0, st: 10 },
        ],
        lyrics: '梦醒',
      },
    ]);
    const vh = collectFiguraChorusVoices(hybrid.project, hybrid.clips, 'clip_1', Math.round(1.5 * SAMPLE_RATE_HZ));
    const sth = resolveChorusLyricState(vh);
    expect(sth.mode).toBe('polyphonic');
    expect(sth.groups).toHaveLength(2);
    expect(sth.groups[0].voices).toHaveLength(2);
    expect(sth.groups[0].isMerged).toBe(true);
    expect(sth.groups[0].activeChar).toBe('壁');
    expect(sth.groups[1].voices).toHaveLength(1);
    expect(sth.groups[1].activeChar).toBe('梦');

    // Smoke-test Canvas 2D drawing across all chorus draw helpers without throwing
    const ctx = mockCanvasCtx();
    expect(drawFiguraChorusPianoRoll(ctx, vh, Math.round(1.5 * SAMPLE_RATE_HZ), SAMPLE_RATE_HZ, { x: 480, y: 54, w: 960, h: 572 }, 6, { keyLabel: 'note' })).toBe(true);
    drawFiguraChorusLyrics(ctx, sth, vh, { x: 480, y: 664, w: 960, h: 275 }, true);
    drawFiguraChorusOverview(ctx, vh, Math.round(1.5 * SAMPLE_RATE_HZ), SAMPLE_RATE_HZ, { x: 596, y: 974, w: 844, h: 56 }, 6);
    drawFiguraChorusHud(ctx, vh, 1920, 1080);
    expect((ctx.fillText as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(10);
  });

  it('uses the same V1 clip crop window as localSmp when V3 subtitle clip bounds differ', () => {
    const { project, clips } = buildChorusProject([
      {
        track: 'a1',
        lane: 0,
        label: '主唱女声',
        voiceId: 'v_f',
        refHz: 220,
        items: [
          { text: '观', ipa: 'kwan', startSec: 0.5, endSec: 1.5, st: 12 },
          { text: '山', ipa: 'ʂan', startSec: 1.5, endSec: 2.5, st: 14 },
          { text: '海', ipa: 'xaj', startSec: 2.5, endSec: 3.5, st: 15 },
        ],
        lyrics: '观山海',
      },
      {
        track: 'a2',
        lane: 1,
        label: '主唱男声',
        voiceId: 'v_m',
        refHz: 110,
        items: [
          { text: '梦', ipa: 'mjuŋ', startSec: 0.5, endSec: 1.5, st: 12 },
          { text: '醒', ipa: 'sjeŋ', startSec: 1.5, endSec: 2.5, st: 10 },
          { text: '来', ipa: 'laj', startSec: 2.5, endSec: 3.5, st: 7 },
        ],
        lyrics: '梦醒来',
      },
    ]);
    // Keep V3 active at t=2.8s with a mismatched sourceStartSmp window that excludes '海' (2.5..3.5s).
    const v3Clip = clips.find(c => c.track === 'v3' && (c.visualLane ?? 0) === 0)!;
    v3Clip.startSmp = Math.round(2.4 * SAMPLE_RATE_HZ);
    v3Clip.endSmp = Math.round(3.6 * SAMPLE_RATE_HZ);
    v3Clip.sourceStartSmp = Math.round(0.0 * SAMPLE_RATE_HZ);

    const voices = collectFiguraChorusVoices(project, clips, 'clip_1', Math.round(2.8 * SAMPLE_RATE_HZ));
    const state = resolveChorusLyricState(voices);
    const femaleGroup = state.groups.find(g => g.voices.some(v => v.label === '主唱女声'))!;
    expect(femaleGroup.lineTokens.map(tok => tok.text).join('')).toBe('观山海');
    expect(femaleGroup.lineTokens.some(tok => tok.text === '海' && tok.active)).toBe(true);

    // Also verify V3-only fallback when V1 clips are absent (using uncropped V3 clips).
    const v3OnlySet = buildChorusProject([
      {
        track: 'a1',
        lane: 0,
        label: '主唱女声',
        voiceId: 'v_f',
        refHz: 220,
        items: [
          { text: '观', ipa: 'kwan', startSec: 0.5, endSec: 1.5, st: 12 },
          { text: '山', ipa: 'ʂan', startSec: 1.5, endSec: 2.5, st: 14 },
        ],
        lyrics: '观山',
      },
      {
        track: 'a2',
        lane: 1,
        label: '主唱男声',
        voiceId: 'v_m',
        refHz: 110,
        items: [
          { text: '梦', ipa: 'mjuŋ', startSec: 0.5, endSec: 1.5, st: 12 },
          { text: '醒', ipa: 'sjeŋ', startSec: 1.5, endSec: 2.5, st: 10 },
        ],
        lyrics: '梦醒',
      },
    ]);
    const v3OnlyClips = v3OnlySet.clips.filter(c => c.track !== 'v1');
    const v3Voices = collectFiguraChorusVoices(v3OnlySet.project, v3OnlyClips, 'clip_1', Math.round(1.8 * SAMPLE_RATE_HZ));
    expect(v3Voices).toHaveLength(2);
    expect(v3Voices[0].activeV1Clip).toBeUndefined();
    expect(v3Voices[0].activeV3Clip).toBeDefined();
    expect(resolveChorusLyricState(v3Voices).groups.length).toBeGreaterThanOrEqual(1);
  });
});

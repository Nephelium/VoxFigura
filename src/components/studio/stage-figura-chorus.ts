/**
 * Multi-voice chorus renderer for the 「声形海报」(Figura) stage look.
 *
 * Pure Canvas 2D (no DOM / CSS token dependencies), so monitor preview and MP4/WebM export match
 * pixel-for-pixel. Handles:
 *  - Layered single-head multi-voice vocal tract specs + lower-left voice legend HUD
 *  - Unified multi-voice scrolling piano roll in absolute MIDI pitch with chord beams and
 *    deduplicated / polyphonic note lyrics
 *  - Adaptive chorus lyric spotlight supporting both identical-lyric harmony (merged single row
 *    with ensemble pitch pill) and divergent / polyphonic counterpoint (color-coded stacked rows,
 *    merging any subset of voices singing identical lyrics)
 *  - Whole-song multi-voice overview strip with section voice-texture bar and overlaid contours
 */
import { SAMPLE_RATE_HZ, type Clip, type Syllable, type VcProject } from '@vocalcut/core';
import { t as tr } from '@/i18n';
import { isStageAudioTrack, stageAudioSettings, type NleClip } from './nle-timeline';
import { stageLyricTokens, LYRIC_FONT_STACK, stageSansFont, stageSerifFont } from './stage-caption';
import {
  FIGURA_COLORS,
  figuraKeyColumnWidth,
  figuraRollNotes,
  type FiguraKeyLabel,
  type FiguraRollBox,
} from './stage-figura';
import { stagePhraseId } from './stage-tract-renderer';

const MONO = '"JetBrains Mono","Consolas",monospace';
const LYRIC_SERIF = LYRIC_FONT_STACK + ',serif';
const NOTE_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const JIANPU_DEGREE: Record<number, string> = { 0: '1', 2: '2', 4: '3', 5: '4', 7: '5', 9: '6', 11: '7' };

export interface ChorusVoicePaletteEntry {
  id: string;
  accent: string;
  bar: string;
  contour: string;
  tint: string;
  edge: string;
  soft: string;
  textTint: string;
}

export const CHORUS_VOICE_PALETTE: readonly ChorusVoicePaletteEntry[] = [
  {
    id: 'vermilion',
    accent: '#e5482b',
    bar: '#f4ead8',
    contour: '#ff6a4d',
    tint: '#dd583f',
    edge: '#d94227',
    soft: 'rgba(229,72,43,0.22)',
    textTint: '#ffd8cc',
  },
  {
    id: 'azure',
    accent: '#4fb0e2',
    bar: '#c4e4f7',
    contour: '#6bc4f0',
    tint: '#469ac8',
    edge: '#3489ba',
    soft: 'rgba(79,176,226,0.22)',
    textTint: '#cdeeff',
  },
  {
    id: 'gold',
    accent: '#e4b24c',
    bar: '#f6e1ae',
    contour: '#f0c467',
    tint: '#d49d37',
    edge: '#c98f28',
    soft: 'rgba(228,178,76,0.22)',
    textTint: '#fce9ba',
  },
  {
    id: 'jade',
    accent: '#4ec4a5',
    bar: '#c0efe2',
    contour: '#6ad8ba',
    tint: '#3da88b',
    edge: '#2f967a',
    soft: 'rgba(78,196,165,0.22)',
    textTint: '#c8f5e8',
  },
  {
    id: 'orchid',
    accent: '#b784f5',
    bar: '#e4d2fc',
    contour: '#c99eff',
    tint: '#9e6ad9',
    edge: '#8b55c9',
    soft: 'rgba(183,132,245,0.22)',
    textTint: '#eadbff',
  },
  {
    id: 'rose',
    accent: '#f06292',
    bar: '#fad0de',
    contour: '#ff82ac',
    tint: '#d84f7f',
    edge: '#c73e6f',
    soft: 'rgba(240,98,146,0.22)',
    textTint: '#ffd6e4',
  },
  {
    id: 'lime',
    accent: '#9ccc4c',
    bar: '#e1f2be',
    contour: '#b2df65',
    tint: '#82b038',
    edge: '#709c2b',
    soft: 'rgba(156,204,76,0.22)',
    textTint: '#e7f7c8',
  },
  {
    id: 'tangerine',
    accent: '#f28b3c',
    bar: '#fce0c5',
    contour: '#ffa35c',
    tint: '#d97629',
    edge: '#c4651c',
    soft: 'rgba(242,139,60,0.22)',
    textTint: '#ffe3c9',
  },
];

export interface ChorusRollNote {
  /** Global timeline samples (48 kHz). */
  startSmp: number;
  endSmp: number;
  /** Absolute MIDI pitch (e.g. A4 = 69, G4 = 67). */
  midi: number;
  text: string;
  ipa: string;
}

export interface ChorusVoiceInfo {
  key: string;
  index: number;
  label: string;
  shortLabel: string;
  badge: string;
  color: ChorusVoicePaletteEntry;
  notes: ChorusRollNote[];
  /** Active V1 / V3 clip covering `tSmp`, when present. */
  activeV1Clip?: NleClip;
  activeV3Clip?: NleClip;
  activePhrase?: Clip;
  /** Phrase-local sample time inside `activePhrase`, when active. */
  localSmp?: number;
  /** Currently sounding note at `tSmp`, when singing. */
  activeNote?: ChorusRollNote;
  /** True when the voice is actively phonating at `tSmp` (or within a short syllable bridge). */
  isSinging: boolean;
  /** Live pitch label (e.g. `G♯4`, `1`, `440`) when singing, else empty. */
  pitchLabel: string;
}

export interface ChorusLyricToken {
  text: string;
  lit: boolean;
  active: boolean;
}

export interface ChorusLyricGroup {
  voices: ChorusVoiceInfo[];
  primaryVoice: ChorusVoiceInfo;
  activeChar: string;
  activeIpa: string;
  lineTokens: ChorusLyricToken[];
  lineNorm: string;
  isMerged: boolean;
}

export interface ChorusLyricState {
  mode: 'interlude' | 'solo' | 'unison' | 'polyphonic';
  groups: ChorusLyricGroup[];
  textureLabel: string;
}

type Pt = [number, number];

function chaikin(pts: readonly Pt[], iterations: number): Pt[] {
  let out: Pt[] = pts.map(p => [p[0], p[1]]);
  for (let k = 0; k < iterations && out.length > 2; k++) {
    const next: Pt[] = [out[0]];
    for (let i = 0; i < out.length - 1; i++) {
      const a = out[i], b = out[i + 1];
      next.push(
        [a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25],
        [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75],
      );
    }
    next.push(out[out.length - 1]);
    out = next;
  }
  return out;
}

const GENERIC_TRACK_NAME_RE = /^(?:主声部|声部\s*\d+|伴奏|lead\s+vocal|voice\s*\d+|vocal\s*\d+|accompaniment|メインボーカル|パート\s*\d+)$/iu;

export function shortChorusVoiceLabel(raw: string, index: number): string {
  const trimmed = (raw || '').trim();
  const base = trimmed.split(/\s*[·•|｜(（]\s*/u)[0]?.trim() || trimmed;
  if (!base) return tr('studio.figura.chorus.voiceFallback', { n: index + 1 });
  const chars = [...base];
  return chars.length > 8 ? chars.slice(0, 7).join('') + '…' : base;
}

export function chorusVoiceBadge(label: string, index: number): string {
  const s = (label || '').trim();
  if (/和声|伴唱|コーラス/u.test(s)) return '和';
  if (/harmony|chorus|backing/iu.test(s)) return 'H';
  if (/女声|女高|女中|女低|ソプラノ|アルト/u.test(s)) return '女';
  if (/男声|男高|男中|男低|テノール|バリトン|バス/u.test(s)) return '男';
  if (/female|soprano|alto/iu.test(s)) return 'F';
  if (/male|tenor|baritone|bass/iu.test(s)) return 'M';
  const first = [...s].find(ch => /[\p{L}\p{N}]/u.test(ch));
  return first ? first.toUpperCase() : `V${index + 1}`;
}

export function assignChorusVoiceColors(labels: readonly string[]): ChorusVoicePaletteEntry[] {
  const used = new Set<string>();
  const picked: Array<ChorusVoicePaletteEntry | undefined> = labels.map(() => undefined);

  const pickById = (id: string): ChorusVoicePaletteEntry | undefined => {
    if (used.has(id)) return undefined;
    const found = CHORUS_VOICE_PALETTE.find(c => c.id === id);
    if (found) used.add(found.id);
    return found;
  };

  // Pass 1: semantic hints (harmony -> gold, male -> azure, female/lead -> vermilion)
  labels.forEach((lbl, i) => {
    const s = lbl || '';
    if (/和声|伴唱|harmony|chorus|コーラス/iu.test(s)) {
      picked[i] = pickById('gold');
    } else if (/男|male|tenor|baritone|bass|テノール|バス/iu.test(s)) {
      picked[i] = pickById('azure');
    } else if (/女|female|soprano|alto|主唱|lead|メイン/iu.test(s)) {
      picked[i] = pickById('vermilion');
    }
  });

  // Pass 2: assign remaining unique colors in palette order
  let cursor = 0;
  return picked.map((entry) => {
    if (entry) return entry;
    while (cursor < CHORUS_VOICE_PALETTE.length && used.has(CHORUS_VOICE_PALETTE[cursor].id)) {
      cursor++;
    }
    const chosen = CHORUS_VOICE_PALETTE[cursor % CHORUS_VOICE_PALETTE.length];
    used.add(chosen.id);
    cursor++;
    return chosen;
  });
}

function midiFromSt(st: number, refHz: number): number {
  return 69 + 12 * Math.log2((Math.max(20, refHz) * 2 ** (st / 12)) / 440);
}

export function formatMidiPitch(
  midiFloat: number,
  keyLabel: FiguraKeyLabel = 'note',
  tonicMidi?: number,
): string {
  const midi = Math.round(midiFloat);
  if (keyLabel === 'hz') return `${Math.round(440 * 2 ** ((midi - 69) / 12))}`;
  if (keyLabel === 'jianpu' && tonicMidi !== undefined) {
    const rel = midi - (tonicMidi + 12);
    const pc = ((rel % 12) + 12) % 12;
    const degree = JIANPU_DEGREE[pc] ?? ('♯' + JIANPU_DEGREE[pc - 1]);
    const oct = Math.floor(rel / 12);
    if (oct > 0) return degree + '˙'.repeat(Math.min(2, oct));
    if (oct < 0) return degree + '̣'.repeat(Math.min(2, -oct));
    return degree;
  }
  return NOTE_NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
}

function formatMidiKeyAxis(
  midiInt: number,
  keyLabel: FiguraKeyLabel,
  tonicMidi?: number,
): { text: string; dots: number } {
  if (keyLabel === 'note') {
    return { text: NOTE_NAMES[((midiInt % 12) + 12) % 12] + (Math.floor(midiInt / 12) - 1), dots: 0 };
  }
  if (keyLabel === 'hz') {
    return { text: String(Math.round(440 * 2 ** ((midiInt - 69) / 12))), dots: 0 };
  }
  if (keyLabel === 'jianpu' && tonicMidi !== undefined) {
    const rel = midiInt - (tonicMidi + 12);
    const pc = ((rel % 12) + 12) % 12;
    const degree = JIANPU_DEGREE[pc] ?? ('♯' + JIANPU_DEGREE[pc - 1]);
    return { text: degree, dots: Math.floor(rel / 12) };
  }
  return { text: '', dots: 0 };
}

function normLyricText(raw: string): string {
  return raw.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
}

const notesByPhraseCache = new WeakMap<Clip, ReturnType<typeof figuraRollNotes>>();
function cachedPhraseRollNotes(phrase: Clip) {
  let cached = notesByPhraseCache.get(phrase);
  if (!cached) {
    cached = figuraRollNotes(phrase);
    notesByPhraseCache.set(phrase, cached);
  }
  return cached;
}

function clipSourceTime(clip: NleClip, tSmp: number): number {
  return tSmp - clip.startSmp + clip.sourceStartSmp;
}

function syllableIpaMap(phrase: Clip): Map<number, string> {
  const out = new Map<number, string>();
  for (const id of phrase.syllable_order) {
    const syl = phrase.syllables[id];
    if (!syl) continue;
    const ipa = syl.ipa.join('').trim();
    if (!ipa) continue;
    for (const target of syl.targets ?? []) {
      if (target.candidates?.score && target.voiced !== false) {
        out.set(target.start_smp, ipa);
      }
    }
  }
  return out;
}

const ipaByPhraseCache = new WeakMap<Clip, Map<number, string>>();
function cachedIpaMap(phrase: Clip): Map<number, string> {
  let cached = ipaByPhraseCache.get(phrase);
  if (!cached) {
    cached = syllableIpaMap(phrase);
    ipaByPhraseCache.set(phrase, cached);
  }
  return cached;
}

/**
 * Discover all sung vocal voices across the Stage timeline (using visible V1 / V3 clips)
 * so colors, legend order, and overview contours stay 100% stable across solo & chorus passages.
 * Returns an empty array when fewer than 2 distinct sung vocal voices exist (falls back to solo Figura).
 */
export function collectFiguraChorusVoices(
  project: VcProject,
  clips: readonly NleClip[],
  clipId: string,
  tSmp: number,
  options: {
    v1Hidden?: ReadonlySet<number>;
    v3Hidden?: ReadonlySet<number>;
    v1Visible?: boolean;
    v3Visible?: boolean;
    keyLabel?: FiguraKeyLabel;
    tonicMidi?: number;
  } = {},
): ChorusVoiceInfo[] {
  const v1Hidden = options.v1Hidden ?? new Set<number>();
  const v3Hidden = options.v3Hidden ?? new Set<number>();
  const v1Vis = options.v1Visible !== false;
  const v3Vis = options.v3Visible !== false;
  const audioTracks = stageAudioSettings(project);
  const trackNameById = new Map(audioTracks.map(row => [row.id, row.name]));
  const audioById = new Map(clips.map(c => [c.id, c]));

  interface VoiceBucket {
    key: string;
    order: number;
    label: string;
    v1Clips: NleClip[];
    v3Clips: NleClip[];
    notes: ChorusRollNote[];
  }

  const buckets = new Map<string, VoiceBucket>();
  const ensureBucket = (clip: NleClip): VoiceBucket => {
    const linked = clip.linkedAudioId ? audioById.get(clip.linkedAudioId) : undefined;
    const key = linked ? `track:${linked.track}` : `lane:${clip.visualLane ?? 0}`;
    let b = buckets.get(key);
    if (!b) {
      const trackNum = linked ? Number(linked.track.replace(/\D/g, '')) || 99 : 100 + (clip.visualLane ?? 0);
      const trackSettingName = linked && isStageAudioTrack(linked.track) ? (trackNameById.get(linked.track) ?? '') : '';
      const rawLabel = (linked?.label && !GENERIC_TRACK_NAME_RE.test(linked.label.trim()) ? linked.label : '')
        || (trackSettingName && !GENERIC_TRACK_NAME_RE.test(trackSettingName.trim()) ? trackSettingName : '')
        || clip.label
        || trackSettingName
        || '';
      b = { key, order: trackNum * 10 + (clip.visualLane ?? 0), label: rawLabel, v1Clips: [], v3Clips: [], notes: [] };
      buckets.set(key, b);
    }
    return b;
  };

  for (const clip of clips) {
    if (clip.track === 'v1' && v1Vis && !v1Hidden.has(clip.visualLane ?? 0)) {
      ensureBucket(clip).v1Clips.push(clip);
    } else if (clip.track === 'v3' && v3Vis && !v3Hidden.has(clip.visualLane ?? 0)) {
      ensureBucket(clip).v3Clips.push(clip);
    }
  }

  const ordered = [...buckets.values()].sort((a, b) => a.order - b.order);
  const validBuckets: VoiceBucket[] = [];

  for (const b of ordered) {
    // Prefer V1 clips for note extraction (fall back to V3 when V1 is absent/hidden)
    const sourceClips = b.v1Clips.length ? b.v1Clips : b.v3Clips;
    const noteList: ChorusRollNote[] = [];
    for (const sc of sourceClips) {
      const pid = stagePhraseId(sc, clips, clipId);
      const phrase = pid ? project.clips[pid] : undefined;
      if (!phrase) continue;
      const rawNotes = cachedPhraseRollNotes(phrase);
      if (rawNotes.length < 2) continue;
      const ipaMap = cachedIpaMap(phrase);
      const refHz = project.voices[phrase.voice_id ?? '']?.f0_ref_hz ?? 165;
      const srcEnd = sc.sourceStartSmp + (sc.endSmp - sc.startSmp);
      for (const n of rawNotes) {
        if (n.endSmp <= sc.sourceStartSmp || n.startSmp >= srcEnd) continue;
        const gStart = sc.startSmp + Math.max(0, n.startSmp - sc.sourceStartSmp);
        const gEnd = sc.startSmp + Math.min(sc.endSmp - sc.startSmp, n.endSmp - sc.sourceStartSmp);
        if (gEnd <= gStart) continue;
        noteList.push({
          startSmp: gStart,
          endSmp: gEnd,
          midi: midiFromSt(n.st, refHz),
          text: n.text,
          ipa: ipaMap.get(n.startSmp) ?? '',
        });
      }
    }
    noteList.sort((a, b2) => a.startSmp - b2.startSmp);
    if (noteList.length >= 2) {
      b.notes = noteList;
      validBuckets.push(b);
    }
  }

  if (validBuckets.length < 2) return [];

  const labels = validBuckets.map((b, i) => shortChorusVoiceLabel(b.label, i));
  const colors = assignChorusVoiceColors(validBuckets.map((b, i) => b.label || labels[i]));
  const bridgeSmp = Math.round(SAMPLE_RATE_HZ * 0.08);
  const keyLabel = options.keyLabel ?? 'note';

  return validBuckets.map((b, idx) => {
    const activeV1Clip = b.v1Clips.find(c => c.startSmp <= tSmp && tSmp < c.endSmp);
    const activeV3Clip = b.v3Clips.find(c => c.startSmp <= tSmp && tSmp < c.endSmp);
    const primaryClip = activeV1Clip ?? activeV3Clip;
    const pid = primaryClip ? stagePhraseId(primaryClip, clips, clipId) : undefined;
    const activePhrase = pid ? project.clips[pid] : undefined;
    const localSmp = primaryClip ? clipSourceTime(primaryClip, tSmp) : undefined;

    const exactNote = b.notes.find(n => n.startSmp <= tSmp && tSmp < n.endSmp);
    const nearNote = exactNote ?? b.notes.find(n => n.startSmp - bridgeSmp <= tSmp && tSmp < n.endSmp + bridgeSmp);
    const isSinging = Boolean(nearNote);
    const pitchLabel = exactNote
      ? formatMidiPitch(exactNote.midi, keyLabel, options.tonicMidi)
      : nearNote
        ? formatMidiPitch(nearNote.midi, keyLabel, options.tonicMidi)
        : '';

    const shortLabel = labels[idx];
    return {
      key: b.key,
      index: idx,
      label: b.label || shortLabel,
      shortLabel,
      badge: chorusVoiceBadge(b.label || shortLabel, idx),
      color: colors[idx],
      notes: b.notes,
      activeV1Clip,
      activeV3Clip,
      activePhrase,
      localSmp,
      activeNote: exactNote ?? nearNote,
      isSinging,
      pitchLabel,
    };
  });
}

function findActiveSyllable(phrase: Clip | undefined, localSmp: number | undefined): Syllable | undefined {
  if (!phrase || localSmp === undefined) return undefined;
  const bridge = Math.round(SAMPLE_RATE_HZ * 0.08);
  let fallback: Syllable | undefined;
  for (const id of phrase.syllable_order) {
    const syl = phrase.syllables[id];
    if (!syl || !syl.text.trim() || /^(?:sp|sil|<sil>|pause|br)$/iu.test(syl.text.trim())) continue;
    if (syl.start_smp <= localSmp && localSmp < syl.end_smp) return syl;
    if (!fallback && syl.start_smp - bridge <= localSmp && localSmp < syl.end_smp + bridge) {
      fallback = syl;
    }
  }
  return fallback;
}

/**
 * Group currently active voices into lyric groups:
 * - Voices singing the exact same character/word within compatible phrase lines merge cleanly into
 *   a single group (so identical-lyric chorus never prints duplicated 3x text).
 * - Voices singing divergent characters/words or staggered counterpoint split into separate
 *   color-coded rows (while still merging any subset that shares identical lyrics).
 */
export function resolveChorusLyricState(voices: readonly ChorusVoiceInfo[]): ChorusLyricState {
  const singing = voices.filter(v => v.isSinging);
  if (!singing.length) {
    return {
      mode: 'interlude',
      groups: [],
      textureLabel: tr('studio.figura.chorus.interlude'),
    };
  }

  interface RawVoiceLyric {
    voice: ChorusVoiceInfo;
    activeChar: string;
    charNorm: string;
    activeIpa: string;
    lineTokens: ChorusLyricToken[];
    lineNorm: string;
  }

  const extracted: RawVoiceLyric[] = singing.map(voice => {
    const clip = voice.activeV1Clip ?? voice.activeV3Clip;
    const phrase = voice.activePhrase;
    const localSmp = voice.localSmp;
    const syl = findActiveSyllable(phrase, localSmp);
    const rawTokens = phrase && localSmp !== undefined
      ? stageLyricTokens(
        phrase,
        localSmp,
        'char_by_char',
        clip ? { startSmp: clip.sourceStartSmp, endSmp: clip.sourceStartSmp + clip.endSmp - clip.startSmp } : undefined,
      )
      : [];
    const lineTokens: ChorusLyricToken[] = rawTokens.map(tok => ({
      text: tok.text,
      lit: tok.lit,
      active: tok.active,
    }));
    const activeTok = rawTokens.find(tok => tok.active);
    const activeChar = (syl?.text || activeTok?.text || voice.activeNote?.text || '').trim();
    const activeIpaRaw = (syl?.ipa.join('') || activeTok?.ipa || voice.activeNote?.ipa || '').trim();
    const activeIpa = activeIpaRaw ? `[${activeIpaRaw.replace(/^\[|\]$/g, '')}]` : '';
    const lineNorm = normLyricText(lineTokens.map(tk => tk.text).join('')) || normLyricText(activeChar);
    return {
      voice,
      activeChar,
      charNorm: normLyricText(activeChar),
      activeIpa,
      lineTokens,
      lineNorm,
    };
  });

  const groups: ChorusLyricGroup[] = [];
  for (const item of extracted) {
    const match = groups.find(g => {
      const gCharNorm = normLyricText(g.activeChar);
      const linesCompatible = !item.lineNorm || !g.lineNorm
        || item.lineNorm === g.lineNorm
        || g.lineNorm.includes(item.lineNorm)
        || item.lineNorm.includes(g.lineNorm);
      if (!linesCompatible) return false;
      if (item.charNorm && gCharNorm) return item.charNorm === gCharNorm;
      // If one voice is in a brief transition gap on the exact same line, still merge cleanly
      return Boolean(item.lineNorm && g.lineNorm && item.lineNorm === g.lineNorm);
    });
    if (match) {
      match.voices.push(item.voice);
      match.isMerged = true;
      // Prefer the fuller line (e.g. lead's full 7-char line over harmony's 5-char suffix)
      if (item.lineNorm.length > match.lineNorm.length && item.lineTokens.length) {
        match.lineTokens = item.lineTokens;
        match.lineNorm = item.lineNorm;
      }
      if (!match.activeChar && item.activeChar) match.activeChar = item.activeChar;
      if (!match.activeIpa && item.activeIpa) match.activeIpa = item.activeIpa;
    } else {
      groups.push({
        voices: [item.voice],
        primaryVoice: item.voice,
        activeChar: item.activeChar,
        activeIpa: item.activeIpa,
        lineTokens: item.lineTokens,
        lineNorm: item.lineNorm,
        isMerged: false,
      });
    }
  }

  let mode: ChorusLyricState['mode'];
  let textureLabel: string;
  if (singing.length === 1) {
    mode = 'solo';
    textureLabel = `${singing[0].shortLabel} · ${tr('studio.figura.chorus.solo')}`;
  } else if (groups.length === 1) {
    mode = 'unison';
    textureLabel = singing.length === 2
      ? tr('studio.figura.chorus.duet')
      : singing.length === 3
        ? tr('studio.figura.chorus.trio')
        : tr('studio.figura.chorus.ensemble', { n: singing.length });
  } else {
    mode = 'polyphonic';
    textureLabel = `${tr('studio.figura.chorus.polyphony')} · ${singing.length}`;
  }

  return { mode, groups, textureLabel };
}

// ---------------------------------------------------------------------------
// Lower-left Voice Legend HUD (inside the pale head neck, zero lip arcs)
// ---------------------------------------------------------------------------

export function drawFiguraChorusHud(
  ctx: CanvasRenderingContext2D,
  voices: readonly ChorusVoiceInfo[],
  w: number,
  h: number,
): void {
  if (voices.length < 2) return;
  const shown = voices.slice(0, 6);
  const pillH = 34;
  const gap = 8;
  const padX = 14;
  const x = Math.round(w * 0.018);
  const totalH = shown.length * pillH + (shown.length - 1) * gap;
  const startY = Math.round(h - totalH - h * 0.036);

  ctx.save();
  ctx.font = `700 17px ${stageSansFont(shown.map(v => v.shortLabel).join(''))}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';

  shown.forEach((voice, i) => {
    const y = startY + i * (pillH + gap);
    const labelW = Math.min(136, ctx.measureText(voice.shortLabel).width);
    const pillW = Math.max(88, Math.round(padX * 2 + 16 + labelW));
    ctx.globalAlpha = voice.isSinging ? 1 : 0.46;
    ctx.fillStyle = voice.isSinging ? 'rgba(22, 18, 18, 0.84)' : 'rgba(28, 22, 22, 0.56)';
    ctx.strokeStyle = voice.isSinging ? voice.color.accent : 'rgba(244, 234, 216, 0.22)';
    ctx.lineWidth = voice.isSinging ? 1.8 : 1;
    ctx.beginPath();
    ctx.roundRect(x, y, pillW, pillH, pillH / 2);
    ctx.fill();
    ctx.stroke();

    // Colored dot
    ctx.fillStyle = voice.color.accent;
    ctx.beginPath();
    ctx.arc(x + padX + 4, y + pillH / 2, 5, 0, Math.PI * 2);
    ctx.fill();

    // Clean short voice name
    ctx.fillStyle = FIGURA_COLORS.cream;
    ctx.fillText(voice.shortLabel, x + padX + 16, y + pillH / 2 + 0.5, 136);
  });
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Unified Multi-Voice Scrolling Piano Roll
// ---------------------------------------------------------------------------

function chorusFollowRange(
  voices: readonly ChorusVoiceInfo[],
  t0: number,
  span: number,
  sampleRate: number,
): { rows: number; top: number } {
  const allNotes = voices.flatMap(v => v.notes);
  if (!allNotes.length) return { rows: 14, top: 72 };
  const onScreen = allNotes.filter(n => n.endSmp > t0 && n.startSmp < t0 + span);
  const tc = t0 + span / 2;
  const sigma = 2.4 * sampleRate;
  let sw = 0, sp = 0;
  for (const n of allNotes) {
    const d = ((n.startSmp + n.endSmp) / 2 - tc) / sigma;
    if (Math.abs(d) > 3) continue;
    const wgt = Math.max(1, n.endSmp - n.startSmp) * Math.exp(-d * d);
    sw += wgt;
    sp += wgt * n.midi;
  }
  const sortedMidi = allNotes.map(n => n.midi).sort((a, b) => a - b);
  const median = sortedMidi[Math.floor(sortedMidi.length / 2)];
  let centre = sw > 0 ? sp / sw : median;

  let targetSpan = 12;
  if (onScreen.length) {
    const vmin = Math.min(...onScreen.map(n => n.midi));
    const vmax = Math.max(...onScreen.map(n => n.midi));
    targetSpan = vmax - vmin;
    const rows = Math.min(24, Math.max(13, Math.ceil(targetSpan) + 4));
    const half = rows / 2 - 1.3;
    if (vmax - vmin <= half * 2) {
      centre = Math.min(Math.max(centre, vmax - half), vmin + half);
    } else {
      centre = (vmin + vmax) / 2;
    }
    return { rows, top: centre + rows / 2 };
  }
  const rows = Math.min(20, Math.max(13, Math.ceil(targetSpan) + 4));
  return { rows, top: centre + rows / 2 };
}

export function drawFiguraChorusPianoRoll(
  ctx: CanvasRenderingContext2D,
  voices: readonly ChorusVoiceInfo[],
  tSmp: number,
  sampleRate: number,
  box: FiguraRollBox,
  windowSec = 6,
  pitch: { keyLabel: FiguraKeyLabel; tonicMidi?: number } = { keyLabel: 'note' },
): boolean {
  if (voices.length < 2) return false;
  const span = windowSec * sampleRate;
  const t0 = tSmp - span * 0.35;
  const { rows, top } = chorusFollowRange(voices, t0, span, sampleRate);
  const labelled = pitch.keyLabel !== 'none' && (pitch.keyLabel !== 'jianpu' || pitch.tonicMidi !== undefined);
  const keyW = figuraKeyColumnWidth(box.w, pitch);
  const blackW = Math.round(keyW * (labelled ? 0.72 : 0.62));
  const gx0 = box.x + keyW + 6;
  const gx1 = box.x + box.w;
  const rowH = box.h / rows;
  const gx = (smp: number) => gx0 + ((smp - t0) / span) * (gx1 - gx0);
  const gy = (midi: number) => box.y + (top - midi - 0.5) * rowH;
  const isBlack = (midiInt: number) => [1, 3, 6, 8, 10].includes(((midiInt % 12) + 12) % 12);
  const kLo = Math.floor(top - rows - 1);
  const kHi = Math.ceil(top + 1);

  // 1. Grid & Keyboard
  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, box.y, box.w, box.h);
  ctx.clip();

  for (let k = kLo; k <= kHi; k++) {
    if (isBlack(k)) {
      ctx.fillStyle = FIGURA_COLORS.blackRow;
      ctx.fillRect(gx0, gy(k), gx1 - gx0, rowH);
    }
  }
  ctx.strokeStyle = FIGURA_COLORS.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let k = kLo; k <= kHi; k++) {
    ctx.moveTo(gx0, gy(k));
    ctx.lineTo(gx1, gy(k));
  }
  const secStep = sampleRate * 0.5;
  for (let s = Math.ceil(t0 / secStep) * secStep; s < t0 + span; s += secStep) {
    ctx.moveTo(gx(s), box.y);
    ctx.lineTo(gx(s), box.y + box.h);
  }
  ctx.stroke();

  // Piano keys
  for (let k = kLo; k <= kHi; k++) {
    if (isBlack(k)) continue;
    ctx.fillStyle = 'rgba(244,234,216,0.92)';
    ctx.fillRect(box.x, gy(k) + 0.5, keyW, rowH - 1);
  }
  for (let k = kLo; k <= kHi; k++) {
    if (!isBlack(k)) continue;
    ctx.fillStyle = FIGURA_COLORS.ink;
    ctx.fillRect(box.x, gy(k) + 1.5, blackW, rowH - 3);
  }
  // Colored active pitch indicator dots on the keyboard edge
  for (const v of voices) {
    if (!v.activeNote) continue;
    const k = Math.round(v.activeNote.midi);
    const cy = gy(k) + rowH / 2;
    ctx.fillStyle = v.color.accent;
    ctx.beginPath();
    ctx.arc(box.x + keyW - 3, cy, Math.max(2.5, Math.min(4.2, rowH * 0.16)), 0, Math.PI * 2);
    ctx.fill();
  }

  if (labelled) {
    const baseSize = Math.round(Math.min(20, Math.max(11, rowH * 0.56)));
    const family = pitch.keyLabel === 'hz' ? MONO : stageSansFont();
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let k = kLo; k <= kHi; k++) {
      const { text, dots } = formatMidiKeyAxis(k, pitch.keyLabel, pitch.tonicMidi);
      if (!text) continue;
      const bk = isBlack(k);
      const size = dots ? Math.round(baseSize * (Math.abs(dots) > 1 ? 0.74 : 0.86)) : baseSize;
      ctx.font = `700 ${size}px ${family}`;
      ctx.fillStyle = bk ? 'rgba(244,234,216,0.94)' : FIGURA_COLORS.ink;
      const lx = bk ? box.x + blackW - 5 : box.x + keyW - 8;
      const maxW = bk ? Math.max(16, blackW - 9) : Math.max(18, keyW - 12);
      const yShift = dots > 0 ? rowH * 0.08 : dots < 0 ? -rowH * 0.08 : 0;
      const ly = gy(k) + rowH / 2 + yShift;
      ctx.fillText(text, lx, ly, maxW);
      if (dots) {
        const digit = text.replace(/^♯/, '');
        const dw = Math.min(maxW, ctx.measureText(digit).width);
        const dx = lx - dw / 2;
        const r = Math.max(1.5, Math.min(2.4, rowH * 0.07));
        for (let i = 0; i < Math.abs(dots); i++) {
          const dy = dots > 0
            ? ly - size * 0.48 - r - i * (r * 2.2)
            : ly + size * 0.48 + r + i * (r * 2.2);
          ctx.beginPath();
          ctx.arc(dx, dy, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }
  ctx.restore();

  // 2. Border, Multi-Voice Note Bars, Contours, Chord Beam & Smart Lyrics
  ctx.save();
  ctx.strokeStyle = 'rgba(244,234,216,0.22)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(gx0, box.y, gx1 - gx0, box.h);

  const radius = Math.min(6, Math.max(3, rowH * 0.28));

  // Clip note pills & contours inside grid box
  ctx.save();
  ctx.beginPath();
  ctx.rect(gx0, box.y, gx1 - gx0, box.h);
  ctx.clip();

  // Draw voices back-to-front so Voice 0 (lead) stays crisp on top
  const drawOrder = [...voices].reverse();
  for (const voice of drawOrder) {
    const visible = voice.notes.filter(n => n.endSmp > t0 && n.startSmp < t0 + span);
    for (const n of visible) {
      const x = gx(n.startSmp) + 1.5;
      const wN = Math.max(6, gx(n.endSmp) - gx(n.startSmp) - 3);
      const y = gy(n.midi) + 2;
      const hN = Math.max(4, rowH - 4);
      const active = n.startSmp <= tSmp && tSmp < n.endSmp;
      ctx.fillStyle = active ? voice.color.accent : voice.color.bar;
      ctx.globalAlpha = active ? 1 : (n.endSmp <= tSmp ? 0.45 : 0.88);
      ctx.beginPath();
      ctx.roundRect(x, y, wN, hN, radius);
      ctx.fill();
      if (active) {
        ctx.strokeStyle = 'rgba(255,255,255,0.45)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
    }
    // Pitch contour curve split cleanly across >1.1s rests
    ctx.globalAlpha = 0.92;
    ctx.strokeStyle = voice.color.contour;
    ctx.lineWidth = voice.index === 0 ? 3.2 : 2.5;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    const runs: Pt[][] = [];
    let curRun: Pt[] = [];
    let lastEnd = -Infinity;
    for (const n of visible) {
      if (curRun.length && n.startSmp - lastEnd > sampleRate * 1.1) {
        runs.push(curRun);
        curRun = [];
      }
      const yc = gy(n.midi) + rowH / 2;
      curRun.push([gx(n.startSmp) + 3, yc], [gx(n.endSmp) - 3, yc]);
      lastEnd = n.endSmp;
    }
    if (curRun.length) runs.push(curRun);
    for (const r of runs) {
      if (r.length < 2) continue;
      const smooth = chaikin(r, 3);
      ctx.beginPath();
      smooth.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
      ctx.stroke();
    }
  }

  // Vertical harmonic chord beam at playhead when >= 2 voices sound together
  const px = gx(tSmp);
  const soundingY = voices
    .filter(v => v.activeNote)
    .map(v => ({ y: gy(v.activeNote!.midi) + rowH / 2, color: v.color.accent }))
    .sort((a, b) => a.y - b.y);
  if (soundingY.length >= 2) {
    const topY = soundingY[0].y;
    const botY = soundingY[soundingY.length - 1].y;
    const grad = ctx.createLinearGradient(px, topY, px, botY);
    grad.addColorStop(0, soundingY[0].color);
    grad.addColorStop(1, soundingY[soundingY.length - 1].color);
    ctx.globalAlpha = 0.42;
    ctx.strokeStyle = grad;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(px, topY);
    ctx.lineTo(px, botY);
    ctx.stroke();
  }

  // Playhead line
  ctx.globalAlpha = 1;
  ctx.strokeStyle = 'rgba(229,72,43,0.78)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(px, box.y);
  ctx.lineTo(px, box.y + box.h);
  ctx.stroke();

  // Playhead active voice dots
  for (const pt of soundingY) {
    ctx.fillStyle = '#fff9f0';
    ctx.strokeStyle = pt.color;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(px, pt.y, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore(); // end grid clip

  // 3. Smart Note Lyrics (deduplicated unison + collision-aware polyphonic lyrics!)
  ctx.save();
  ctx.beginPath();
  ctx.rect(gx0, box.y - rowH * 1.5, gx1 - gx0, box.h + rowH * 2.2);
  ctx.clip();

  const lyricSize = Math.round(Math.min(30, Math.max(16, rowH * 0.95)));
  ctx.font = `700 ${lyricSize}px ${LYRIC_SERIF}`;
  ctx.textAlign = 'center';

  interface CandidateNoteLabel {
    x: number;
    yTop: number;
    yBot: number;
    startSmp: number;
    endSmp: number;
    text: string;
    norm: string;
    midi: number;
    voice: ChorusVoiceInfo;
  }

  const cands: CandidateNoteLabel[] = [];
  for (const voice of voices) {
    for (const n of voice.notes) {
      if (!n.text || n.endSmp <= t0 || n.startSmp >= t0 + span) continue;
      cands.push({
        x: (gx(n.startSmp) + gx(n.endSmp)) / 2,
        yTop: gy(n.midi),
        yBot: gy(n.midi) + rowH,
        startSmp: n.startSmp,
        endSmp: n.endSmp,
        text: n.text,
        norm: normLyricText(n.text),
        midi: n.midi,
        voice,
      });
    }
  }
  // Sort highest pitch first so unison dedup always labels the topmost voice cleanly
  cands.sort((a, b) => a.startSmp - b.startSmp || b.midi - a.midi);
  const placed: Array<{ x: number; y: number; startSmp: number; norm: string; voiceIdx: number }> = [];
  const onsetTol = Math.round(sampleRate * 0.09);

  for (const c of cands) {
    // Deduplicate identical lyric at essentially the same onset (unison/homophonic harmony)
    const isUnisonDup = c.norm && placed.some(
      p => p.norm === c.norm && Math.abs(p.startSmp - c.startSmp) <= onsetTol,
    );
    if (isUnisonDup) continue;

    // Check vertical collision against already placed labels from other voices
    let drawY = c.yTop - 5;
    ctx.textBaseline = 'alphabetic';
    const collidesAbove = placed.some(p => Math.abs(p.x - c.x) < lyricSize * 0.95 && Math.abs(p.y - drawY) < lyricSize * 0.95);
    if (collidesAbove) {
      drawY = c.yBot + lyricSize + 2;
    }
    const isDifferentFromOthers = c.norm && cands.some(
      o => o.voice.index !== c.voice.index && o.norm !== c.norm && Math.abs(o.startSmp - c.startSmp) <= onsetTol,
    );
    ctx.fillStyle = isDifferentFromOthers ? c.voice.color.textTint : FIGURA_COLORS.cream;
    ctx.globalAlpha = c.endSmp <= tSmp ? 0.56 : 0.98;
    ctx.fillText(c.text, c.x, drawY);
    placed.push({ x: c.x, y: drawY, startSmp: c.startSmp, norm: c.norm, voiceIdx: c.voice.index });
  }
  ctx.restore();

  ctx.restore();
  return true;
}

// ---------------------------------------------------------------------------
// Adaptive Chorus Lyric & IPA Spotlight (Unison + Divergent Polyphony!)
// ---------------------------------------------------------------------------

function drawEnsemblePitchPill(
  ctx: CanvasRenderingContext2D,
  voices: readonly ChorusVoiceInfo[],
  textureLabel: string,
  rightX: number,
  centerY: number,
): number {
  const shown = voices.slice(0, 4);
  const pillH = 38;
  const chipH = 26;
  const fontMain = `700 16px ${stageSansFont(textureLabel)}`;
  const fontMono = `700 14px ${MONO}`;
  const fontBadge = `800 14px ${stageSansFont()}`;

  ctx.save();
  ctx.font = fontMain;
  const texW = Math.min(132, ctx.measureText(textureLabel).width);

  const chipWidths = shown.map(v => {
    ctx.font = fontMono;
    const pw = ctx.measureText(v.pitchLabel || '—').width;
    return Math.max(48, Math.round(24 + pw + 12));
  });
  const chipsTotal = chipWidths.reduce((s, w) => s + w, 0) + Math.max(0, shown.length - 1) * 6;
  const totalW = Math.round(16 + texW + 14 + chipsTotal + 12);
  const x0 = rightX - totalW;
  const y0 = Math.round(centerY - pillH / 2);

  // Outer dark glass capsule
  ctx.fillStyle = 'rgba(13, 21, 42, 0.72)';
  ctx.strokeStyle = 'rgba(244, 234, 216, 0.22)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.roundRect(x0, y0, totalW, pillH, pillH / 2);
  ctx.fill();
  ctx.stroke();

  // Texture label
  ctx.font = fontMain;
  ctx.fillStyle = FIGURA_COLORS.gold;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(textureLabel, x0 + 14, centerY + 0.5, 132);

  // Vertical divider
  const divX = Math.round(x0 + 16 + texW + 6);
  ctx.strokeStyle = 'rgba(244, 234, 216, 0.18)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(divX, y0 + 8);
  ctx.lineTo(divX, y0 + pillH - 8);
  ctx.stroke();

  // Per-voice mini pitch badges
  let cx = divX + 8;
  shown.forEach((v, i) => {
    const cw = chipWidths[i];
    const cy = Math.round(centerY - chipH / 2);
    ctx.globalAlpha = v.isSinging ? 1 : 0.42;
    ctx.fillStyle = v.isSinging ? v.color.soft : 'rgba(244,234,216,0.06)';
    ctx.beginPath();
    ctx.roundRect(cx, cy, cw, chipH, 6);
    ctx.fill();

    // Small colored square badge
    ctx.fillStyle = v.color.accent;
    ctx.beginPath();
    ctx.roundRect(cx + 3, cy + 3, 20, chipH - 6, 4);
    ctx.fill();
    ctx.font = fontBadge;
    ctx.fillStyle = '#141216';
    ctx.textAlign = 'center';
    ctx.fillText(v.badge, cx + 13, centerY + 0.5, 18);

    // Pitch string
    ctx.font = fontMono;
    ctx.fillStyle = v.isSinging ? FIGURA_COLORS.cream : 'rgba(244,234,216,0.6)';
    ctx.textAlign = 'left';
    ctx.fillText(v.pitchLabel || '—', cx + 27, centerY + 0.5, cw - 30);
    cx += cw + 6;
  });

  ctx.restore();
  return totalW;
}

function drawHighlightedPhraseLine(
  ctx: CanvasRenderingContext2D,
  tokens: readonly ChorusLyricToken[],
  x: number,
  y: number,
  maxWidth: number,
  fontSize: number,
  baseColor: string,
  highlightColor: string,
): void {
  if (!tokens.length || maxWidth <= 20) return;
  const fullText = tokens.map(tk => tk.text).join('');
  ctx.save();
  ctx.font = `700 ${fontSize}px ${stageSerifFont(fullText)}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  const fullW = ctx.measureText(fullText).width;
  const scale = fullW > maxWidth && fullW > 0 ? Math.max(0.62, maxWidth / fullW) : 1;
  if (scale < 1) {
    ctx.font = `700 ${Math.round(fontSize * scale)}px ${stageSerifFont(fullText)}`;
  }

  let cursor = x;
  const rightLimit = x + maxWidth;
  for (const tok of tokens) {
    const w = ctx.measureText(tok.text).width;
    if (cursor + w > rightLimit + 2) {
      ctx.fillStyle = baseColor;
      ctx.globalAlpha = 0.65;
      ctx.fillText('…', Math.min(cursor, rightLimit - 14), y);
      break;
    }
    ctx.fillStyle = tok.active ? highlightColor : baseColor;
    ctx.globalAlpha = tok.active ? 1 : (tok.lit ? 0.92 : 0.48);
    ctx.fillText(tok.text, cursor, y);
    cursor += w;
  }
  ctx.restore();
}

export function drawFiguraChorusLyrics(
  ctx: CanvasRenderingContext2D,
  state: ChorusLyricState,
  voices: readonly ChorusVoiceInfo[],
  box: FiguraRollBox,
  showSubtitles = true,
): void {
  if (!showSubtitles) return;
  ctx.save();

  // Mode 1: Interlude (calm single row matching unison bar geometry)
  if (state.mode === 'interlude' || !state.groups.length) {
    const cy = Math.round(box.y + box.h * 0.48);
    const pillW = drawEnsemblePitchPill(ctx, voices, state.textureLabel, box.x + box.w, cy);
    ctx.fillStyle = 'rgba(244,234,216,0.72)';
    ctx.font = `700 44px ${LYRIC_SERIF}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('♪', box.x + 6, cy);

    const lbl = tr('studio.figura.chorus.interlude');
    ctx.font = `600 28px ${stageSerifFont(lbl)}`;
    ctx.fillStyle = 'rgba(244,234,216,0.68)';
    ctx.fillText(lbl, box.x + 56, cy, Math.max(120, box.w - pillW - 80));
    ctx.restore();
    return;
  }

  // Mode 2: Solo or Unison / Homophonic Harmony (single spotlight row — ZERO duplicate stacking!)
  if (state.mode === 'solo' || state.mode === 'unison') {
    const g = state.groups[0];
    const accent = state.mode === 'solo' ? g.primaryVoice.color.accent : FIGURA_COLORS.accent;
    const cy = Math.round(box.y + box.h * 0.48);
    const pillW = drawEnsemblePitchPill(ctx, voices, state.textureLabel, box.x + box.w, cy);
    const contentRight = box.x + box.w - pillW - 22;

    let curX = box.x + 4;
    if (g.activeChar) {
      const isLatin = /^[\x20-\x7E]+$/.test(g.activeChar);
      const charSize = isLatin ? 42 : 66;
      ctx.font = `900 ${charSize}px ${stageSerifFont(g.activeChar)}`;
      ctx.fillStyle = FIGURA_COLORS.cream;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const maxCharW = isLatin ? 180 : 90;
      const cw = Math.min(maxCharW, ctx.measureText(g.activeChar).width);
      ctx.fillText(g.activeChar, curX, cy + 2, maxCharW);
      curX += cw + 14;
    }

    if (g.activeIpa) {
      ctx.font = `600 24px ${stageSansFont()}`;
      ctx.fillStyle = 'rgba(244,234,216,0.76)';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const iw = Math.min(180, ctx.measureText(g.activeIpa).width);
      ctx.fillText(g.activeIpa, curX, cy + 4, 180);
      curX += iw + 22;
    }

    const availW = contentRight - curX;
    if (g.lineTokens.length && availW > 40) {
      drawHighlightedPhraseLine(ctx, g.lineTokens, curX, cy + 2, availW, 32, FIGURA_COLORS.cream, accent);
    }
    ctx.restore();
    return;
  }

  // Mode 3: Polyphonic / Divergent Lyrics (2..3 color-coded stacked cards — crystal clear separation!)
  const rows = state.groups.slice(0, 3);
  const gapY = rows.length >= 3 ? 7 : 10;
  const maxRowH = rows.length >= 3 ? 56 : 74;
  const rowH = Math.min(maxRowH, Math.floor((box.h - gapY * (rows.length - 1)) / rows.length));
  const totalH = rowH * rows.length + gapY * (rows.length - 1);
  const startY = Math.round(box.y + (box.h - totalH) / 2);

  rows.forEach((g, idx) => {
    const ry = startY + idx * (rowH + gapY);
    const cy = Math.round(ry + rowH / 2);
    const primary = g.primaryVoice;

    // Subtle translucent card + left color bar
    ctx.fillStyle = 'rgba(13, 21, 42, 0.62)';
    ctx.strokeStyle = primary.color.soft;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(box.x, ry, box.w, rowH, 10);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = primary.color.accent;
    ctx.beginPath();
    ctx.roundRect(box.x, ry, 5, rowH, [10, 0, 0, 10]);
    ctx.fill();

    // Left voice badge(s) — supports merged subset (e.g. Female + Harmony on one row, Male on second!)
    let curX = box.x + 16;
    const badgeText = g.voices.map(v => v.shortLabel).join(' · ');
    const badgeFont = `700 ${rows.length >= 3 ? 14 : 16}px ${stageSansFont(badgeText)}`;
    ctx.font = badgeFont;
    const badgeW = Math.min(180, Math.round(ctx.measureText(badgeText).width + g.voices.length * 14 + 16));
    const chipH = rows.length >= 3 ? 26 : 30;
    ctx.fillStyle = primary.color.soft;
    ctx.beginPath();
    ctx.roundRect(curX, Math.round(cy - chipH / 2), badgeW, chipH, chipH / 2);
    ctx.fill();

    // Color dot(s) for each voice in this group
    let dotX = curX + 11;
    for (const v of g.voices) {
      ctx.fillStyle = v.color.accent;
      ctx.beginPath();
      ctx.arc(dotX, cy, 4.2, 0, Math.PI * 2);
      ctx.fill();
      dotX += 11;
    }
    ctx.fillStyle = primary.color.textTint;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeText, dotX + 2, cy + 0.5, badgeW - (dotX - curX) - 10);
    curX += badgeW + 14;

    // Active char
    if (g.activeChar) {
      const charSize = rows.length >= 3 ? 28 : 36;
      ctx.font = `900 ${charSize}px ${stageSerifFont(g.activeChar)}`;
      ctx.fillStyle = FIGURA_COLORS.cream;
      const cw = Math.min(96, ctx.measureText(g.activeChar).width);
      ctx.fillText(g.activeChar, curX, cy + 1, 96);
      curX += cw + 10;
    }

    // Active IPA
    if (g.activeIpa) {
      ctx.font = `600 ${rows.length >= 3 ? 16 : 19}px ${stageSansFont()}`;
      ctx.fillStyle = 'rgba(244,234,216,0.72)';
      const iw = Math.min(140, ctx.measureText(g.activeIpa).width);
      ctx.fillText(g.activeIpa, curX, cy + 2, 140);
      curX += iw + 16;
    }

    // Right pitch badge(s) for voices in this row
    const pitchSummary = g.voices.map(v => v.pitchLabel).filter(Boolean).join(' / ');
    let rightLimit = box.x + box.w - 16;
    if (pitchSummary) {
      ctx.font = `700 ${rows.length >= 3 ? 14 : 15}px ${MONO}`;
      const pw = Math.min(110, ctx.measureText(pitchSummary).width);
      ctx.fillStyle = primary.color.textTint;
      ctx.textAlign = 'right';
      ctx.fillText(pitchSummary, rightLimit, cy + 1, 110);
      rightLimit -= pw + 18;
    }

    // Voice-specific phrase line
    const availW = rightLimit - curX;
    if (g.lineTokens.length && availW > 40) {
      drawHighlightedPhraseLine(
        ctx,
        g.lineTokens,
        curX,
        cy + 1,
        availW,
        rows.length >= 3 ? 22 : 26,
        FIGURA_COLORS.cream,
        primary.color.accent,
      );
    }
  });

  ctx.restore();
}

// ---------------------------------------------------------------------------
// Whole-Song Multi-Voice Overview Strip
// ---------------------------------------------------------------------------

export function drawFiguraChorusOverview(
  ctx: CanvasRenderingContext2D,
  voices: readonly ChorusVoiceInfo[],
  tSmp: number,
  sampleRate: number,
  box: FiguraRollBox,
  windowSec = 6,
): void {
  const allNotes = voices.flatMap(v => v.notes);
  if (allNotes.length < 2) return;
  const t0 = Math.min(...allNotes.map(n => n.startSmp));
  const t1 = Math.max(...allNotes.map(n => n.endSmp));
  const lo = Math.min(...allNotes.map(n => n.midi));
  const hi = Math.max(...allNotes.map(n => n.midi));
  const ox = (s: number) => box.x + ((s - t0) / Math.max(1, t1 - t0)) * box.w;
  const bandH = Math.min(12, Math.max(6, Math.round(box.h * 0.24)));
  const contourTop = box.y + bandH + 4;
  const contourH = Math.max(12, box.h - bandH - 4);
  const oy = (m: number) => contourTop + contourH - ((m - lo) / Math.max(1, hi - lo)) * contourH;

  ctx.save();
  // Subtle rounded trough backdrop
  ctx.fillStyle = 'rgba(10, 16, 34, 0.54)';
  ctx.strokeStyle = 'rgba(244, 234, 216, 0.14)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(box.x, box.y - 3, box.w, box.h + 6, 6);
  ctx.fill();
  ctx.stroke();

  // 1. Top voice-texture stripe bar (shows where each voice enters/choruses)
  const stripeH = Math.max(2, bandH / Math.min(4, voices.length));
  voices.slice(0, 4).forEach((v, vi) => {
    const sy = box.y + vi * stripeH;
    ctx.fillStyle = v.color.accent;
    ctx.globalAlpha = 0.72;
    let runS = -1, runE = -1;
    const flush = () => {
      if (runS < 0) return;
      const rx = ox(runS);
      const rw = Math.max(2, ox(runE) - rx);
      ctx.fillRect(rx, sy, rw, Math.max(1.5, stripeH - 0.5));
    };
    for (const n of v.notes) {
      if (runS >= 0 && n.startSmp - runE <= sampleRate * 1.4) {
        runE = Math.max(runE, n.endSmp);
      } else {
        flush();
        runS = n.startSmp;
        runE = n.endSmp;
      }
    }
    flush();
  });

  // 2. Overlaid multi-voice pitch contours (muted future, vivid played)
  const drawContours = (alpha: number) => {
    for (const v of [...voices].reverse()) {
      const runs: Pt[][] = [];
      let cur: Pt[] = [];
      let last = -Infinity;
      for (const n of v.notes) {
        if (cur.length && n.startSmp - last > sampleRate * 1.2) {
          runs.push(cur);
          cur = [];
        }
        cur.push([ox((n.startSmp + n.endSmp) / 2), oy(n.midi)]);
        last = n.endSmp;
      }
      if (cur.length) runs.push(cur);
      ctx.strokeStyle = v.color.contour;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = v.index === 0 ? 2 : 1.5;
      ctx.lineJoin = 'round';
      for (const r of runs) {
        if (r.length < 2) continue;
        const smooth = chaikin(r, 2);
        ctx.beginPath();
        smooth.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.stroke();
      }
    }
  };
  drawContours(0.36);

  ctx.save();
  ctx.beginPath();
  ctx.rect(box.x, contourTop - 3, Math.max(0, ox(tSmp) - box.x), contourH + 6);
  ctx.clip();
  drawContours(0.95);
  ctx.restore();

  // 3. Viewport lens
  const span = windowSec * sampleRate;
  const w0 = tSmp - span * 0.35;
  const wx = Math.max(box.x, ox(w0));
  const wr = Math.min(box.x + box.w, ox(w0 + span));
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(229,72,43,0.16)';
  ctx.strokeStyle = 'rgba(229,72,43,0.92)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(wx, box.y - 4, Math.max(3, wr - wx), box.h + 8, 4);
  ctx.fill();
  ctx.stroke();

  // Playhead tick
  const px = Math.max(box.x, Math.min(box.x + box.w, ox(tSmp)));
  ctx.strokeStyle = FIGURA_COLORS.cream;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(px, box.y - 4);
  ctx.lineTo(px, box.y + box.h + 4);
  ctx.stroke();

  // Timestamps
  const fmt = (s: number) => {
    const v = Math.max(0, s / sampleRate);
    return `${Math.floor(v / 60)}:${String(Math.floor(v % 60)).padStart(2, '0')}`;
  };
  ctx.font = `500 16px ${MONO}`;
  ctx.fillStyle = 'rgba(244,234,216,0.72)';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';
  ctx.fillText(fmt(tSmp - t0), box.x, box.y + box.h + 8);
  ctx.textAlign = 'right';
  ctx.fillText(fmt(t1 - t0), box.x + box.w, box.y + box.h + 8);

  ctx.restore();
}
